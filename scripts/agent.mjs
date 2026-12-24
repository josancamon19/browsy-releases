#!/usr/bin/env node
import {spawn} from 'node:child_process';
import {access, chmod, lstat, mkdtemp, readFile, realpath, rm} from 'node:fs/promises';
import {basename,dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {DevTools,until} from './cdp.mjs';

// Background sessions cannot activate the app or display windows. A visible
// session still has the same disposable profile and loopback-only debugger.
export const executable = fileURLToPath(new URL('../.build/Browsy Agent.app/Contents/MacOS/Browsy',import.meta.url));
export const desktop = fileURLToPath(new URL('../dist/Browsy.app/Contents/MacOS/Browsy',import.meta.url));

export async function temporaryProfile() {
  const dir = await mkdtemp(join(tmpdir(),'browsy-agent.'));
  await chmod(dir,0o700);
  return dir;
}

async function validateDirectory(directory) {
  const root=resolve(directory);
  const info=await lstat(root);
  if (!basename(root).startsWith('browsy-agent.') || !info.isDirectory() ||
      info.uid!==process.getuid() || (info.mode&0o077)!==0 ||
      await realpath(dirname(root))!==await realpath(tmpdir())) {
    throw Error('Expected a private temporary agent folder.');
  }
  // Reject a live profile before touching its discovery file, including when
  // called from another development tool via the JavaScript API.
  const lock=await lstat(join(root,'SingletonLock')).catch(error=>{
    if(error.code!=='ENOENT') throw error;
  });
  if(lock) throw Error('An agent is already using that folder.');
  return root;
}

function debugAddress(input) {
  // A local development server is the only shorthand. Never search for a
  // mistyped command, or turn a non-web scheme into a navigation.
  const local=/^(?:(?:[a-z0-9-]+\.)*localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:[/?#]|$)/i;
  const url=URL.parse(local.test(input)?'http://'+input:input);
  if (!url || !/^https?:$/.test(url.protocol)) throw Error('Expected an HTTP or HTTPS address.');
  return url.href;
}

// A mock Chromium key store does not remove a Mac capability from a signed
// process. Visible agents need a separate executable on provisioned builds.
async function hasProfile(binary) {
  const path=join(dirname(binary),'..','embedded.provisionprofile');
  try {await lstat(path);return true;}
  catch(error) {if(error.code==='ENOENT')return false;throw error;}
}

export async function launch({url, show=false, binary=show?desktop:executable, directory, extension, devtools=false, signal} = {}) {
  signal?.throwIfAborted();
  if(binary===desktop && await hasProfile(desktop)) {
    binary=fileURLToPath(new URL('../.build/Browsy Preview.app/Contents/MacOS/Browsy',import.meta.url));
    if(await hasProfile(binary))throw Error('Unexpected provisioning profile on Browsy Preview. Rebuild Browsy.');
  }
  await access(binary);
  if (url) url=debugAddress(url);
  if (extension) {
    if(resolve(extension).includes(',')) throw Error('The extension path cannot contain commas.');
    await access(join(resolve(extension),'manifest.json'));
  }
  const root = directory ? await validateDirectory(directory) : await temporaryProfile();
  const portFile = join(root,'DevToolsActivePort');
  // This file can survive a clean quit when a test restarts the same profile.
  if (directory) await rm(portFile, {force:true});
  const args=['--agent',root];
  if (extension) args.push('--with-extension='+resolve(extension));
  if (url) args.push(url);
  // A separate macOS process group isolates the browser and any helpers it
  // forks from the terminal, other agents and the everyday browser. Keep the
  // child referenced so the CLI stays alive for the whole session.
  // Chromium's profile switch alone still lets Crashpad create the ordinary
  // app support folder. Keep its Mac home in the disposable directory too,
  // including visible debug sessions and later launches of the same profile.
  const env={...process.env,HOME:root,CFFIXED_USER_HOME:root};
  const child = spawn(binary,args,{env,detached:true,stdio:['ignore','ignore','pipe']});
  let diagnostics = '';
  child.stderr.on('data', bytes => { diagnostics = (diagnostics + bytes).slice(-3000); });
  let ended = false;
  // A browser's port may be reused as soon as it exits. Cancel pending
  // discovery requests and retries on both requested and unexpected exits.
  const discovery=new AbortController();
  const cancelDiscovery=()=>discovery.abort(signal?.reason ?? Error('Browsy debug session closed.'));
  const discover=async (url,timeout)=>{
    const signal=AbortSignal.any([discovery.signal,AbortSignal.timeout(timeout)]);
    const response=await fetch(url,{redirect:'error',signal});
    return response.json();
  };
  const closed=new Promise(resolve=>child.once('close',()=>resolve(true)));
  const drained=ms=>Promise.race([closed,delay(ms,false,{ref:false})]);
  const exit = new Promise(resolve => {
    child.once('error', err => { diagnostics += String(err); ended = true; resolve(1); });
    child.once('exit', code => { ended = true; resolve(code ?? 1); });
  }).then(async code => {
    cancelDiscovery();
    // A failed Chromium fork can leave stderr open after the main process
    // exits. Bound that wait and signal only our own isolated group.
    if (child.pid>1 && !await drained(300)) {
      for (const signal of ['SIGTERM','SIGKILL']) {
        try { process.kill(-child.pid,signal); }
        catch (error) {
          if (error.code!=='ESRCH') diagnostics+=String(error);
          break;
        }
        if (await drained(500)) break;
      }
      child.stderr.destroy();
    }
    if (!directory) await rm(root,{recursive:true,force:true,maxRetries:3});
    return code;
  });
  let debug,stopping;
  const wait=ms=>Promise.race([exit,delay(ms,null,{ref:false})]);
  const stop=()=>stopping??=shutdown();
  async function shutdown() {
    cancelDiscovery();
    if (!ended && debug) {
      const session = await DevTools.connect(debug.webSocketDebuggerUrl).catch(()=>null);
      if (session) {
        await session.send('Browser.close',{},3000).catch(()=>{});
        session.close();
        if (await wait(8000)!==null) return exit;
      }
    }
    // Only signal the child launched by this call. A debug session never
    // shares a process or a user-data directory with the daily browser.
    if(!ended) child.kill('SIGTERM');
    if(await wait(4000)===null && !ended) child.kill('SIGKILL');
    return exit;
  }
  const abort=()=>void stop();
  signal?.addEventListener('abort',abort,{once:true});
  const detach=()=>signal?.removeEventListener('abort',abort);
  void exit.then(detach,detach);
  try {
    signal?.throwIfAborted();
    const deadline=Date.now()+20000;
    while (!debug && !ended && Date.now()<deadline) {
      signal?.throwIfAborted();
      try {
        const [port,path]=(await readFile(portFile,'utf8')).trim().split('\n');
        if (/^\d+$/.test(port) && /^\/devtools\/browser\/[a-f0-9-]+$/i.test(path)) {
          const cdpURL='http://127.0.0.1:'+port;
          const version=await discover(cdpURL+'/json/version',1200);
          const ws='ws://127.0.0.1:'+port+path;
          if (version.webSocketDebuggerUrl===ws) {
            debug={cdpURL,webSocketDebuggerUrl:ws,pid:child.pid};
          }
        }
      } catch { /* Startup writes the file before the listener accepts connections. */ }
      if (!debug && !ended) await delay(40);
    }
    signal?.throwIfAborted();
    if (!debug) throw new Error('Browsy did not open its debug session. '+diagnostics);
    const pages = async () => {
      const targets=await discover(debug.cdpURL+'/json/list',2500);
      // Chromium exposes its own inspector as a second page. Never return it
      // instead of the development site to a caller using session.page().
      return targets.filter(t => t.type==='page' && !t.url.startsWith('devtools:'));
    };
    const findPage=(pick,message)=>until(async()=>pick(await pages()),message,12000,discovery.signal);
    const page = async match => {
      const target=await findPage(tabs=>{
        if (match) return tabs.find(match);
        // A popup can move ahead of the inspected site in /json/list.
        // Follow the console across navigations until its tab closes.
        return tabs.find(tab=>tab.id===debug.targetId) ?? tabs[0];
      },'a visible tab');
      return DevTools.connect(target.webSocketDebuggerUrl);
    };
    if (devtools) {
      const target=await findPage(tabs=>tabs[0],'the inspected page');
      const browser=await DevTools.connect(debug.webSocketDebuggerUrl);
      try {
        const tools=await browser.send('Target.openDevTools',{targetId:target.id,panelId:'console'});
        debug.targetId=target.id;
        debug.devToolsTargetId=tools.targetId;
      } finally { browser.close(); }
    }
    discovery.signal.throwIfAborted();
    return {debug,exit,stop,pages,page,diagnostics:()=>diagnostics};
  } catch (err) {
    await stop();
    throw err;
  }
}

export function parseArguments(args) {
  const options={};
  const usage='Usage: ./browsy debug [URL] [--show] [--devtools] [--extension DIRECTORY]';
  for(let i=0;i<args.length;i++) {
    const arg=args[i];
    if(arg==='--show' && !options.show) options.show=true;
    else if(arg==='--devtools' && !options.devtools) options.devtools=true;
    else if(arg==='--extension' && !options.extension && args[i+1] && !args[i+1].startsWith('--')) options.extension=args[++i];
    else if(!options.url && !arg.startsWith('-')) options.url=debugAddress(arg);
    else throw Error(usage);
  }
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller=new AbortController();
  for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.once(signal,()=>controller.abort());
  try {
    const session=await launch({...parseArguments(process.argv.slice(2)),signal:controller.signal});
    // console.log silently ignores a broken pipe. Stop the browser when
    // the caller disappears before receiving its only connection details.
    process.stdout.once('error',()=>{
      process.exitCode=1;
      controller.abort();
    });
    console.log(JSON.stringify(session.debug));
    const status=await session.exit;
    process.exitCode??=status;
  } catch (error) {
    if(!controller.signal.aborted) console.error(error.message);
    process.exitCode=1;
  }
}
