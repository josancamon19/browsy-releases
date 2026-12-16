import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join,relative,resolve} from 'node:path';
import {DevTools,until} from '../../scripts/cdp.mjs';
import {binary,click,fixture,log,withProfile} from './session.mjs';

const env=process.env;
assert.ok(process.argv.length===2 && env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted' &&
  env.RUNNER_OS==='macOS' && env.RUNNER_ARCH==='ARM64' && process.platform==='darwin' && process.arch==='arm64');
const bundle=resolve(env.BROWSY_E2E_APP??'');
assert.match(relative(resolve(import.meta.dirname,'../../.build'),bundle),
  /^call\.[A-Za-z0-9]{8}\/Browsy Call Tests\.app$/);
assert.equal(binary,join(bundle,'Contents/MacOS/Browsy'));
execFileSync('/usr/bin/codesign',['--verify','--strict','-R=identifier "com.browsy.desktop.test.call"',bundle]);

const kinds=['video','audio','call','display'];
const server=createServer((req,res)=>{
  if(req.method!=='GET' || !kinds.includes(req.url.slice(1)) || req.headers.host!=='127.0.0.1:'+req.socket.localPort)
    return res.writeHead(404).end();
  res.writeHead(200,{
    'Content-Type':'text/html','Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    'Permissions-Policy':'camera=(self), microphone=(self), display-capture=(self)',
  }).end('<!doctype html><title>Call test</title><button id="call">Request permission</button>');
});

function arm(kind) {
  const button=document.querySelector('button');
  button.addEventListener('click',async e=>{
    button.disabled=true;
    if(!e.isTrusted || !navigator.userActivation.isActive || !isSecureContext || document.hidden || window!==top)
      return void (window.result='No user activation');
    try {
      const stream=kind==='display' ? await navigator.mediaDevices.getDisplayMedia({
        video:{displaySurface:'browser'},audio:false,monitorTypeSurfaces:'exclude',
        selfBrowserSurface:'exclude',systemAudio:'exclude',surfaceSwitching:'exclude',
      }) : await navigator.mediaDevices.getUserMedia(kind==='call'?{video:true,audio:true}:{[kind]:true});
      stream.getTracks().forEach(t=>t.stop());
      window.result='Unexpected grant';
    } catch(err) {window.result=err.name;}
  },{once:true});
}

await fixture(server,async origin=>{
  const failures=[];
  for(const kind of kinds) {
    try {
      await withProfile(async({directory,start})=>{
        const url=origin+'/'+kind;
        const app=await start({url,signal:AbortSignal.timeout(45000)});
        const browser=await DevTools.connect(app.debug.webSocketDebuggerUrl);
        let tab;
        try {
          const {arguments:args}=await browser.send('Browser.getBrowserCommandLine');
          assert.ok(args.includes('--enable-automation') && args.includes('--mute-audio') &&
            args.includes('--user-data-dir='+directory) && args.includes('--use-fake-device-for-media-stream') &&
            args.includes(url) && !args.some(arg=>/^--(?:headless|auto-select-|auto-accept-|use-fake-ui-|use-file-for-fake-)/.test(arg)));
          tab=await app.page(t=>t.url===url && t.title==='Call test');
          const marker=file=>readFile(join(directory,file),'utf8').catch(()=>null);
          assert.equal(await until(()=>marker('panel-result'),'desktop panel'),'ready');
          log('The Mac permission panel showed its three statuses once and closed in the '+kind+' profile.');
          assert.deepEqual(await tab.evaluate("Promise.all(['camera','microphone'].map(async name=>(await navigator.permissions.query({name})).state))"),
            ['prompt','prompt']);
          await tab.evaluate('('+arm+')('+JSON.stringify(kind)+')');
          await click(tab,'#call');
          const outcome=()=>tab.evaluate('window.result');
          const prompt=await until(async()=>await marker('prompt-result') || await outcome(),'a visible '+kind+' prompt');
          assert.match(prompt,/^visible /);
          log(kind+' prompt '+prompt);
          assert.equal(await until(outcome,'Escape to cancel '+kind,5000),'NotAllowedError');
          log('The '+kind+' permission prompt cancelled without granting access.');
        } finally {
          tab?.close();
          browser.close();
        }
      });
    } catch(error) {console.error(kind,error);failures.push(kind);}
  }
  assert.deepEqual(failures,[]);
});
