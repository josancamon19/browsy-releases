import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {isAbsolute,join,relative,resolve} from 'node:path';
import {DevTools,until} from '../../scripts/cdp.mjs';
import {binary,click,fixture,log,withProfile} from './session.mjs';

const env=process.env;
assert.ok(process.argv.length===2 && env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted' &&
  env.RUNNER_OS==='macOS' && env.RUNNER_ARCH==='ARM64' && process.platform==='darwin' && process.arch==='arm64' &&
  isAbsolute(env.RUNNER_TEMP??''),'Media prompts require a disposable hosted Apple silicon runner');
const bundle=resolve(env.BROWSY_E2E_APP??'');
assert.match(relative(resolve(import.meta.dirname,'../../.build'),bundle),
  /^call\.[A-Za-z0-9]{8}\/Browsy Call Tests\.app$/);
assert.equal(realpathSync(binary),join(bundle,'Contents/MacOS/Browsy'));
execFileSync('/usr/bin/codesign',['--verify','--strict','-R=identifier "com.browsy.desktop.test.call"',bundle]);

const requests=[{kind:'video'},{kind:'audio'},{kind:'call'},
  ...['browser','window','monitor'].map(surface=>({kind:'display',surface}))];
const server=createServer((req,res)=>{
  if(req.method!=='GET' || !requests.some(({kind})=>req.url==='/'+kind) || req.headers.host!=='127.0.0.1:'+req.socket.localPort)
    return res.writeHead(404).end();
  res.writeHead(200,{
    'Content-Type':'text/html','Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    'Permissions-Policy':'camera=(self), microphone=(self), display-capture=(self)',
  }).end('<!doctype html><title>Call test</title><button id="call">Request permission</button>');
});

async function verifyDesktop(browser,directory,url) {
  const {arguments:args}=await browser.send('Browser.getBrowserCommandLine');
  for(const expected of ['--enable-automation','--mute-audio','--use-fake-device-for-media-stream',
    '--remote-debugging-address=127.0.0.1','--user-data-dir='+directory]) {
    const [name]=expected.split('=');
    const matches=args.filter(arg=>arg.split('=')[0]===name);
    assert.ok(matches.length && matches.every(arg=>arg===expected),'Missing or conflicting '+name);
  }
  assert.ok(args.includes(url),'Expected the private loopback fixture');
  assert.ok(!args.some(arg=>/^--(?:headless|auto-select-|auto-accept-|use-fake-ui-|use-file-for-fake-)/.test(arg)),
    'Unexpected permission or capture override');
  const features=prefix=>(args.findLast(arg=>arg.startsWith(prefix))??'').slice(prefix.length).split(',');
  const enabled=features('--enable-features='),disabled=features('--disable-features=');
  assert.ok(enabled.includes('UseSCContentSharingPicker') && !disabled.includes('UseSCContentSharingPicker'),
    'Expected the system sharing picker feature to be enabled');
  assert.ok(disabled.includes('WarmScreenCaptureSequoia') && !enabled.includes('WarmScreenCaptureSequoia'),
    'Expected screen capture warm-up to be disabled');
}

function arm({kind,surface},attempt) {
  const button=document.querySelector('button');
  window.result=null;
  button.disabled=false;
  button.addEventListener('click',async e=>{
    button.disabled=true;
    if(!e.isTrusted || !navigator.userActivation.isActive || !isSecureContext || document.hidden || window!==top)
      return void (window.result='No user activation');
    document.title='prompt-'+attempt;
    try {
      // A display surface is a preference. Stop at Chromium's chooser,
      // without selecting anything or trying to automate a system picker.
      const stream=kind==='display' ? await navigator.mediaDevices.getDisplayMedia({
        video:{displaySurface:surface},audio:false,monitorTypeSurfaces:surface==='monitor'?'include':'exclude',
        selfBrowserSurface:'exclude',systemAudio:'exclude',surfaceSwitching:'exclude',
      }) : await navigator.mediaDevices.getUserMedia(kind==='call'?{video:true,audio:true}:{[kind]:true});
      stream.getTracks().forEach(t=>t.stop());
      window.result='Unexpected grant';
    } catch(err) {window.result=err.name;}
  },{once:true});
}

await fixture(server,async origin=>{
  const failures=[];
  for(const request of requests) {
    const {kind,surface}=request;
    const label=surface?surface+' sharing':kind;
    try {
      await withProfile(async({directory,start})=>{
        const url=origin+'/'+kind;
        const app=await start({url,signal:AbortSignal.timeout(45000)});
        const browser=await DevTools.connect(app.debug.webSocketDebuggerUrl);
        let tab;
        try {
          await verifyDesktop(browser,directory,url);
          tab=await app.page(t=>t.url===url && t.title==='Call test');
          const marker=file=>readFile(join(directory,file),'utf8').catch(()=>null);
          assert.equal(await until(()=>marker('panel-result'),'desktop panel'),'ready');
          log('The Mac permission panel showed its three statuses once and closed in the '+label+' profile.');
          assert.deepEqual(await tab.evaluate("Promise.all(['camera','microphone'].map(async name=>(await navigator.permissions.query({name})).state))"),
            ['prompt','prompt']);
          const outcome=()=>tab.evaluate('window.result');
          for(let attempt=1;attempt<=(surface?2:1);attempt++) {
            const token='prompt-'+attempt,name=label+' attempt '+attempt;
            await tab.evaluate('('+arm+')('+JSON.stringify(request)+','+attempt+')');
            await click(tab,'#call');
            const prompt=await until(async()=>{
              const result=await outcome();
              return await marker(token) || result;
            },'a visible Chromium prompt for '+name);
            assert.match(prompt,/^visible /);
            log('Chromium prompt for '+name+' '+prompt);
            assert.equal(await until(outcome,'Escape to cancel '+name,5000),'NotAllowedError');
            assert.equal(await until(()=>marker(token+'-closed'),name+' to stay dismissed',5000),'dismissed');
            log('Escape cancelled '+name+' without granting access and the prompt stayed closed.');
          }
        } finally {
          tab?.close();
          browser.close();
        }
      });
    } catch(error) {console.error(label,error);failures.push(label);}
  }
  assert.deepEqual(failures,[]);
});
