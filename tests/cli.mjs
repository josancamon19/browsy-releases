// Exercise the command a coding agent actually runs, including Ctrl-C cleanup.
import assert from 'node:assert/strict';
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {cp,mkdtemp,readdir,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {DevTools,until} from '../scripts/cdp.mjs';
import {executable,launch} from '../scripts/agent.mjs';

const metadata=join(executable,'..','..','Info.plist');
const property=key=>execFileSync('plutil',['-extract',key,'raw',metadata],{encoding:'utf8'}).trim();
assert.equal(property('CFBundleIdentifier'),'com.browsy.desktop.agent');
assert.equal(property('LSBackgroundOnly'),'true');
const emptyHome=await mkdtemp(join(tmpdir(),'browsy-check-launch.'));
try {
  const direct=spawnSync(executable,[],{env:{...process.env,HOME:emptyHome},timeout:10000});
  assert.equal(direct.status,2,'The background helper requires a private agent session');
  assert.deepEqual(await readdir(emptyHome),[],'Direct launch must not create an ordinary profile');
} finally {await rm(emptyHome,{recursive:true,force:true});}

const server=createServer((_req,res)=>{
  res.writeHead(200,{'Content-Type':'text/html'});
  res.end('<!doctype html><title>Development server</title><button>Start</button><textarea></textarea><script>document.querySelector("button").onclick=()=>console.info("clicked")</script>');
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port+'/';
// Agents usually start in the application under test, outside the browser
// checkout. Only that project's relative extension path should be loaded.
const project=await mkdtemp(join(tmpdir(),'browsy-project.'));
await cp(new URL('extension/',import.meta.url),join(project,'dev extension'),{recursive:true});
await symlink(realpathSync('./browsy'),join(project,'browsy'));
const cli=spawn('./browsy',['debug',url.slice('http://'.length),'--devtools','--extension','./dev extension'],
  {cwd:project,stdio:['ignore','pipe','pipe']});
let diagnostics='';
cli.stderr.on('data',chunk=>{diagnostics=(diagnostics+chunk).slice(-2000);});
const done=once(cli,'close');
const lines=createInterface({input:cli.stdout});
let tab,tools;
try {
  const [line]=await Promise.race([
    once(lines,'line',{signal:AbortSignal.timeout(25000)}),
    done.then(()=>{throw Error('CLI exited before startup. '+diagnostics);})
  ]);
  const {cdpURL,pid,webSocketDebuggerUrl,targetId,devToolsTargetId}=JSON.parse(line);
  assert.match(cdpURL,/^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(webSocketDebuggerUrl.startsWith(cdpURL.replace('http:','ws:')+'/devtools/browser/'));
  assert.ok(Number.isSafeInteger(pid) && pid>1);
  const binary=execFileSync('ps',['-p',String(pid),'-o','comm='],{encoding:'utf8'}).trim();
  assert.equal(realpathSync(binary),realpathSync(executable));
  console.log('✓ The CLI used the background-only app and it refused to launch without a temporary profile');
  const listening=execFileSync('lsof',['-nP','-a','-p',String(pid),'-iTCP','-sTCP:LISTEN','-Fn'],{encoding:'utf8'});
  const port=new URL(cdpURL).port;
  const listeners=listening.split('\n').filter(s=>s.startsWith('n') && s.endsWith(':'+port));
  assert.deepEqual(listeners,['n127.0.0.1:'+port]);
  const target=await until(async()=>{
    const result=await fetch(cdpURL+'/json/list');
    return (await result.json()).find(t=>t.type==='page' && t.url===url);
  },'local page in agent window');
  assert.equal(target.id,targetId);
  const inspector=await until(async()=>{
    const result=await fetch(cdpURL+'/json/list');
    return (await result.json()).find(t=>t.id===devToolsTargetId && t.url.startsWith('devtools://'));
  },'separate DevTools target');
  tools=await DevTools.connect(inspector.webSocketDebuggerUrl);
  tab=await DevTools.connect(target.webSocketDebuggerUrl);
  await until(()=>tab.evaluate('document.documentElement.dataset.fixture==="1"'),'unpacked CLI extension');
  console.log('✓ Opened a bare loopback URL and a relative extension from a separate development project');
  const messages=new Set();
  tab.onEvent=({method,params})=>{
    if(method==='Runtime.consoleAPICalled') messages.add(params.args[0]?.value);
  };
  await tab.send('Runtime.enable');
  // A narrow toolbar moves the Console tab into its overflow menu.
  // Check the visible message itself at every width, plus the tab at full size.
  const consoleShows=(message,checkTab=true)=>messages.has(message) && tools.evaluate(`(()=>{
    let consoleOpen=${!checkTab},messageShown=false;
    function inspect(root) {
      if (root.querySelector('#tab-console[aria-selected="true"]')) consoleOpen=true;
      for(const line of root.querySelectorAll('.console-message-text')) {
        if(line.textContent!==${JSON.stringify(message)} || !line.checkVisibility()) continue;
        const r=line.getBoundingClientRect();
        if(r.width>0 && r.height>0 && r.left<innerWidth && r.right>0 && r.top<innerHeight && r.bottom>0)
          messageShown=true;
      }
      for (const element of root.querySelectorAll('*')) {
        if (consoleOpen && messageShown) return;
        if (element.shadowRoot) inspect(element.shadowRoot);
      }
    }
    inspect(document);
    return consoleOpen && messageShown;
  })()`);
  await tab.evaluate('document.querySelector("button").click()');
  await until(()=>consoleShows('clicked'),'the same click in the agent and the DevTools console');
  console.log('✓ --devtools opens the Console and shows the same message received by the agent');
  const {windowId,bounds}=await tab.send('Browser.getWindowForTarget');
  const viewport=()=>tab.evaluate('[innerWidth,innerHeight]');
  const initial=await viewport();
  await tab.evaluate('document.querySelector("textarea").value="unsaved edit"');
  for (const [width,height] of [[920,680],[600,460],[bounds.width,bounds.height]]) {
    await tab.send('Browser.setWindowBounds',{windowId,bounds:{width,height}});
    // With DevTools docked, window.outerWidth can describe the inspected
    // pane. Read the window bounds through the browser and the pane via JS.
    await until(async()=>{
      const {bounds:actual}=await tab.send('Browser.getWindowBounds',{windowId});
      const [w,h]=await viewport();
      return actual.width===width && actual.height===height && w>0 && h===initial[1]+height-bounds.height;
    },'editor at '+width+' × '+height);
    const message='build '+width+'x'+height;
    await tab.evaluate('console.info('+JSON.stringify(message)+')');
    await until(()=>consoleShows(message,width===bounds.width),'visible console message for '+message);
    assert.equal(await tab.evaluate('document.querySelector("textarea").value'),'unsaved edit');
    if (width<bounds.width) assert.ok((await viewport())[0]<initial[0]);
  }
  assert.deepEqual(await viewport(),initial);
  tools.close();
  console.log('✓ The editor, agent and docked console stayed connected through shrink and restore');
  console.log('✓ ./browsy debug, loopback-only listener, unpacked extension and live console');
  tab.close();
  cli.kill('SIGINT');
  const result=await Promise.race([done,delay(16000,null,{ref:false})]);
  assert.deepEqual(result,[0,null]);
  await assert.rejects(()=>fetch(cdpURL+'/json/version',{signal:AbortSignal.timeout(1000)}));
  console.log('✓ Ctrl-C closed the session and its DevTools port');

  // When a site opens a second tab, Chromium may list it before the editor.
  // The JS helper should still return the tab inspected by the console.
  const app=await launch({url,devtools:true});
  try {
    const current=async match=>{
      const page=await app.page(match);
      try {return (await page.send('Target.getTargetInfo')).targetInfo.targetId;}
      finally {page.close();}
    };
    const editor=await app.page();
    try {
      await until(()=>editor.evaluate('location.href==='+JSON.stringify(url)),'local editor');
      await editor.evaluate('history.pushState(null,"","/editor#draft")');
      const popup=await editor.send('Target.createTarget',{url:url+'preview'});
      assert.equal(await current(t=>t.url===url+'preview'),popup.targetId);
      assert.equal(await current(),app.debug.targetId,'The console and default page must inspect the same tab');
      await editor.send('Page.close');
      await until(async()=>!(await app.pages()).some(t=>t.id===app.debug.targetId),'editor to close');
      assert.equal(await current(),popup.targetId,'Use the remaining tab after closing the editor');
      console.log('✓ Kept the console and default agent page together across navigation and a popup');
    } finally {editor.close();}
    const searching=Promise.withResolvers();
    const pending=assert.rejects(app.page(()=>{searching.resolve();return false;}),/session closed/);
    await Promise.race([searching.promise,pending]);
    const [status]=await Promise.all([app.stop(),pending]);
    assert.equal(status,0);
    await assert.rejects(app.pages(),/session closed/);
    console.log('✓ Closing the browser canceled a pending tab search and rejected later requests');
  } finally {assert.equal(await app.stop(),0);}
} finally {
  tab?.close();
  tools?.close();
  if(cli.exitCode===null && cli.signalCode===null) cli.kill('SIGTERM');
  lines.close();
  server.close();
  server.closeAllConnections();
  await done;
  await rm(project,{recursive:true,force:true});
}
