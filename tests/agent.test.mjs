import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chmod,copyFile,mkdir,mkdtemp,readFile,realpath,rm,stat,symlink,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {launch,parseArguments,temporaryProfile} from '../scripts/agent.mjs';
import {DevTools,until} from '../scripts/cdp.mjs';

test('the media policy check is read-only and keeps device, frame and page identities out of the result',async()=>{
  const tab=new DevTools();
  const main={id:'top',loaderId:'load',url:'https://example.org/private',secureContextType:'Secure'};
  const frame={id:'other',loaderId:'2',secureContextType:'InsecureAncestor'};
  const calls=[];
  let navigate=false;
  tab.send=async(method,params)=>{
    calls.push(method);
    if(method==='Page.getFrameTree')return {frameTree:{frame:{...main},childFrames:[{frame}]}};
    assert.equal(method,'Page.getPermissionsPolicyState');
    if(navigate)main.loaderId='next';
    return {states:[
      {feature:'microphone',allowed:true},
      {feature:'camera',allowed:params.frameId==='top',locator:{frameId:'private'}},
      {feature:'geolocation',allowed:true},
    ]};
  };
  assert.deepEqual(await tab.mediaPolicy(),{context:'Secure',camera:true,microphone:true,displayCapture:null});
  assert.deepEqual(await tab.mediaPolicy('other'),
    {context:'InsecureAncestor',camera:false,microphone:true,displayCapture:null});
  assert.deepEqual([...new Set(calls)],['Page.getFrameTree','Page.getPermissionsPolicyState']);
  await assert.rejects(tab.mediaPolicy('missing'),/Frame not found/);
  navigate=true;
  await assert.rejects(tab.mediaPolicy(),/changed during/);
});

test('debug CLI accepts one URL and an optional unpacked extension',()=>{
  const url='http://localhost:8000/';
  assert.deepEqual(parseArguments([url,'--extension','my project']),{url,extension:'my project'});
  assert.deepEqual(parseArguments(['--extension','fixture']),{extension:'fixture'});
  assert.deepEqual(parseArguments(['--devtools',url,'--extension','fixture']),{url,extension:'fixture',devtools:true});
  assert.deepEqual(parseArguments(['--show',url,'--devtools']),{show:true,url,devtools:true});
  assert.throws(()=>parseArguments(['--show','--show']),/Usage/);
  for(const bad of [[url,url],['--extension'],['--extension','--devtools'],['--devtools','--devtools'],['--no-sandbox'],['--remote-debugging-port=9222']])
    assert.throws(()=>parseArguments(bad),/Usage/);
});

test('agent accepts shorthand loopback addresses without treating arbitrary text as a site',()=>{
  for(const [input,url] of [
    ['localhost:5173','http://localhost:5173/'],
    ['127.0.0.1:8000/path with spaces','http://127.0.0.1:8000/path%20with%20spaces'],
    ['[::1]:3000?x=1','http://[::1]:3000/?x=1'],
    ['dev.localhost:443','http://dev.localhost:443/'],
    ['https://localhost:8443','https://localhost:8443/'],
  ]) assert.deepEqual(parseArguments(['--devtools',input]),{url,devtools:true});
  for(const input of ['localhost.evil.test:9000','localhost@external.invalid','search words','javascript:1','file:///tmp/test','localhost:65536']) {
    assert.throws(()=>parseArguments([input]),/HTTP or HTTPS/);
  }
});

test('invalid locations never lose their DevTools discovery file',async()=>{
  const ordinary=await mkdtemp(join(tmpdir(),'browsy-test.'));
  const profile=await temporaryProfile();
  const link=profile+'-link';
  const marker=join(ordinary,'DevToolsActivePort');
  const open=directory=>launch({binary:process.execPath,directory});
  try {
    await writeFile(marker,'keep');
    await symlink(ordinary,link);
    await assert.rejects(()=>open(ordinary),/private temporary/);
    await assert.rejects(()=>open(link),/private temporary/);
    assert.equal(await readFile(marker,'utf8'),'keep');
    await chmod(profile,0o755);
    await assert.rejects(()=>open(profile),/private temporary/);
    await chmod(profile,0o700);
    await symlink('lock',join(profile,'SingletonLock'));
    await assert.rejects(()=>open(profile),/already using/);
  } finally {
    await rm(link,{force:true});
    await rm(ordinary,{recursive:true,force:true});
    await rm(profile,{recursive:true,force:true});
  }
});

test('fresh and reused sessions give Mac helpers the isolated home before the browser starts',async()=>{
  const directory=await temporaryProfile();
  const binary=join(directory,'check-home');
  try {
    await writeFile(binary,`#!/bin/sh
if [ "$HOME" = "$2" ] && [ "$CFFIXED_USER_HOME" = "$2" ]; then
    echo 'using isolated home' >&2
else
    echo 'unexpected shared home' >&2
fi
exit 9
`,{mode:0o700});
    for(const options of [{},{directory}]) {
      await assert.rejects(()=>launch({binary,...options}),/using isolated home/);
    }
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('visible debugging never launches the passkey-enabled desktop build',async t=>{
  const root=await mkdtemp(join(tmpdir(),'browsy-preview.'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const scripts=join(root,'scripts');
  await mkdir(scripts);
  for(const name of ['agent.mjs','cdp.mjs']) {
    await copyFile(new URL('../scripts/'+name,import.meta.url),join(scripts,name));
  }
  const session=await import(join(scripts,'agent.mjs'));
  const preview=join(root,'.build/Browsy Preview.app/Contents/MacOS/Browsy');
  const stub=async (path,which)=>{
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,'#!/bin/sh\necho "' + which + '" >&2\nexit 1\n',{mode:0o700});
  };
  const profile=path=>join(dirname(path),'..','embedded.provisionprofile');
  await stub(session.desktop,'unprovisioned desktop');
  await assert.rejects(session.launch({show:true}),/unprovisioned desktop/);
  await writeFile(profile(session.desktop),'test profile');
  await assert.rejects(session.launch({show:true}),/Browsy Preview/);
  await stub(preview,'isolated preview');
  await assert.rejects(session.launch({show:true}),/isolated preview/);
  await writeFile(profile(preview),'unexpected profile');
  await assert.rejects(session.launch({show:true}),/provisioning profile/);
});

test('a failed debug launch reaps its helper even when it inherited the diagnostic pipe',async()=>{
  const temp=await mkdtemp(join(tmpdir(),'browsy-test.'));
  const binary=join(temp,'failed-launch');
  try {
    // This child imitates a hung pre-exec Chromium helper. Give it a short
    // lifetime even if an older launcher leaves the process behind.
    await writeFile(binary,`#!/bin/sh
/bin/sleep 5 &
printf '%s\\n%s\\n' "$!" "$2" > "$0.fixture"
echo 'fixture startup failure' >&2
exit 9
`,{mode:0o700});
    const start=performance.now();
    await assert.rejects(()=>launch({binary}),/fixture startup failure/);
    const [pid,profile]=(await readFile(binary+'.fixture','utf8')).trim().split('\n');
    assert.ok(performance.now()-start<3000,'Launcher waited for an inherited stderr pipe');
    assert.ok(Number(pid)>1);
    await until(()=>{
      try {process.kill(Number(pid),0);return false;}
      catch (error) {return error.code==='ESRCH';}
    },'the orphaned fixture process to exit',1000);
    await assert.rejects(()=>stat(profile),{code:'ENOENT'});
  } finally {await rm(temp,{recursive:true,force:true});}
});

// Keep a fake discovery endpoint alive even after the child exits. A stale
// session must never poll the same port after another process has taken it.
async function withDebugEndpoint(run) {
  const temp=await realpath(await mkdtemp(join(tmpdir(),'browsy-test.')));
  const binary=join(temp,'.build/Browsy Agent.app/Contents/MacOS/Browsy');
  const path='/devtools/browser/abc';
  const listing=Promise.withResolvers();
  let requests=0;
  const server=createServer((req,res)=>{
    if(req.url==='/json/version') {
      return res.end(JSON.stringify({webSocketDebuggerUrl:'ws://127.0.0.1:'+server.address().port+path}));
    }
    if(req.url==='/json/list') {
      requests++;
      listing.resolve();
      return res.end('[]');
    }
    res.writeHead(404).end();
  });
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    await mkdir(dirname(binary),{recursive:true});
    await writeFile(binary,`#!/bin/sh
echo "$2" > "$0.profile"
printf '%s\\n%s\\n' ${server.address().port} ${path} > "$2/DevToolsActivePort"
exec /bin/sleep 5
`,{mode:0o700});
    await run({temp,binary,listing:listing.promise});
    assert.ok(requests<=1,'No further discovery requests after shutdown');
  } finally {
    server.close();
    server.closeAllConnections();
    await rm(temp,{recursive:true,force:true});
  }
}

test('interrupting --devtools cancels the search for the first page',()=>withDebugEndpoint(async({binary,listing})=>{
  const controller=new AbortController();
  const pending=launch({binary,devtools:true,signal:controller.signal});
  await Promise.race([listing,pending]);
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
}));

test('browser exit cancels outstanding page requests and prevents new ones',()=>withDebugEndpoint(async({binary,listing})=>{
  const session=await launch({binary});
  try {
    const pending=assert.rejects(session.page(),/session closed/);
    await Promise.race([listing,pending]);
    process.kill(session.debug.pid,'SIGTERM');
    await session.exit;
    await pending;
    await assert.rejects(session.pages(),/session closed/);
    await assert.rejects(session.page(),/session closed/);
  } finally {await session.stop();}
}));

test('the CLI stops its helper if the caller disconnects before receiving the endpoint',()=>withDebugEndpoint(async({temp,binary})=>{
  const script=join(temp,'scripts/agent.mjs');
  await mkdir(dirname(script));
  await copyFile(new URL('../scripts/agent.mjs',import.meta.url),script);
  await copyFile(new URL('../scripts/cdp.mjs',import.meta.url),join(temp,'scripts/cdp.mjs'));
  const cli=spawn(process.execPath,[script],{env:{...process.env,TMPDIR:temp},stdio:['ignore','pipe','inherit']});
  cli.stdout.destroy();
  const status=await once(cli,'close');
  const profile=(await readFile(binary+'.profile','utf8')).trim();
  await assert.rejects(stat(profile),{code:'ENOENT'});
  assert.deepEqual(status,[1,null]);
}));
