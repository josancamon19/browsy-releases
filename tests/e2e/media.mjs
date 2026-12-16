// Only the media test build can run this fixture. Never open a system picker,
// request a default device, play sound, or put device IDs in the test log.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {createServer} from 'node:http';
import {join,relative,resolve} from 'node:path';
import {DevTools,until} from '../../scripts/cdp.mjs';
import {binary,click,clickElement,fixture,focus,home,log,visit,withProfile} from './session.mjs';

assert.equal(process.argv.length,2,'Run the isolated media fixture without arguments');
const bundle=resolve(process.env.BROWSY_E2E_APP??'');
assert.match(relative(resolve(import.meta.dirname,'../../.build'),bundle),
  /^media\.[A-Za-z0-9]{8}\/Browsy Media Tests\.app$/);
assert.equal(realpathSync(binary),join(bundle,'Contents/MacOS/Browsy'));
const plist=join(bundle,'Contents/Info.plist');
assert.equal(execFileSync('/usr/bin/plutil',['-extract','LSBackgroundOnly','raw',plist],
  {encoding:'utf8',timeout:3000}).trim(),'true');
execFileSync('/usr/bin/codesign',['--verify','--strict','-R=identifier "com.browsy.desktop.test.media"',bundle],
  {timeout:10000});

function site() {
  return createServer((req,res)=>{
    if(req.method!=='GET' || req.url!=='/' || req.headers.host!=='127.0.0.1:'+req.socket.localPort)
      return res.writeHead(404).end();
    res.writeHead(200,{
      'Content-Type':'text/html','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'none'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'",
      'Permissions-Policy':'camera=(self), microphone=(self), display-capture=()',
    }).end('<!doctype html><title>Synthetic media</title><video muted playsinline></video>');
  });
}

async function verifyHelper(browser,directory,url) {
  // Verify the actual Chromium process before touching media permissions or devices.
  const {arguments:args}=await browser.send('Browser.getBrowserCommandLine');
  for(const expected of ['--use-fake-device-for-media-stream','--enable-automation','--mute-audio',
    '--headless=new','--remote-debugging-address=127.0.0.1','--user-data-dir='+directory]) {
    const [name]=expected.split('=');
    const matches=args.filter(arg=>arg.split('=')[0]===name);
    assert.ok(matches.length && matches.every(arg=>arg===expected),'Missing or conflicting '+name);
  }
  assert.ok(args.includes(url),'Expected the private loopback fixture');
  assert.ok(!args.some(arg=>/^--(?:use-fake-ui-for-media-stream|use-file-for-fake-|auto-accept-camera|auto-select-desktop)/.test(arg)),
    'Unexpected capture override');
}

const states=tab=>tab.evaluate("Promise.all(['camera','microphone'].map(async name=>(await navigator.permissions.query({name})).state))");

// These functions run only in the fresh loopback page. Keep the selected IDs
// there, and reuse exactly those IDs when testing denial after the stream stops.
async function selectInputs(origin) {
  if(location.origin!==origin || !isSecureContext || window!==top)throw Error('Unexpected media origin');
  const devices=await navigator.mediaDevices.enumerateDevices();
  const select=(kind,pattern)=>{
    const input=devices.find(d=>d.kind===kind && pattern.test(d.label) &&
      d.deviceId && d.deviceId!=='default' && d.deviceId!=='communications');
    if(!input)throw Error('No named synthetic '+kind);
    return {deviceId:{exact:input.deviceId}};
  };
  window.inputs={
    audio:select('audioinput',/^(?:Fake Audio Input \d+|fake_audio_input_\d+)$/i),
    video:select('videoinput',/^fake_device_\d+$/),
  };
}

async function playInputs() {
  const video=document.querySelector('video');
  const stream=await navigator.mediaDevices.getUserMedia(window.inputs);
  let timer,reader;
  try {
    const [mic]=stream.getAudioTracks(),[camera]=stream.getVideoTracks();
    if(stream.getTracks().length!==2 || !mic || !camera)throw Error('Missing media tracks');
    for(const track of [mic,camera]) {
      if(track.readyState!=='live' || track.getSettings().deviceId!==window.inputs[track.kind].deviceId.exact)
        throw Error('Unexpected '+track.kind+' track');
    }
    // Decode only the camera track in the muted element. Drain the synthetic
    // microphone directly into memory without an audio destination.
    video.muted=true;
    video.srcObject=new MediaStream([camera]);
    reader=new MediaStreamTrackProcessor({track:mic}).readable.getReader();
    const audio=async()=>{
      const {value}=await reader.read();
      if(!value)throw Error('Microphone ended before producing samples');
      try {
        if(!value.numberOfFrames || !value.sampleRate)throw Error('Empty microphone frame');
        return value.timestamp;
      } finally {value.close();}
    };
    const frame=()=>new Promise(done=>video.requestVideoFrameCallback((_,info)=>done(info.mediaTime)));
    const check=async()=>{
      await video.play();
      const [a,v]=await Promise.all([audio(),frame()]);
      const [b,w]=await Promise.all([audio(),frame()]);
      if(!(b>a && w>v && video.videoWidth && video.videoHeight))throw Error('Media did not advance');
    };
    await Promise.race([check(),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Timed out waiting for synthetic frames')),6000);
    })]);
  } finally {
    clearTimeout(timer);
    stream.getTracks().forEach(track=>track.stop());
    video.srcObject=null;
    await reader?.cancel();
  }
  return stream.getTracks().every(track=>track.readyState==='ended');
}

async function denied(kind) {
  try {
    const stream=await navigator.mediaDevices.getUserMedia({[kind]:window.inputs[kind]});
    stream.getTracks().forEach(track=>track.stop());
    return 'unexpected stream';
  } catch(error) {return error.name;}
}

await fixture(site(),origin=>fixture(site(),other=>withProfile(async({start,directory})=>{
  const url=origin+'/';
  const app=await start({url,signal:AbortSignal.timeout(35000)});
  const browser=await DevTools.connect(app.debug.webSocketDebuggerUrl);
  let tab;
  try {
    await verifyHelper(browser,directory,url);
    tab=await app.page(t=>t.url===url && t.title==='Synthetic media');
    await focus(tab);
    assert.equal(await tab.evaluate("typeof navigator.mediaDevices?.getDisplayMedia"),'function');
    assert.deepEqual(await states(tab),['prompt','prompt']);
    const set=(name,setting)=>browser.send('Browser.setPermission',{
      permission:{name},setting,origin,embeddedOrigin:origin,
    });
    await set('camera','granted');
    assert.deepEqual(await states(tab),['granted','prompt']);
    await set('microphone','granted');
    await visit(tab,other);
    assert.deepEqual(await states(tab),['prompt','prompt']);
    await visit(tab,url);
    await focus(tab);
    assert.deepEqual(await states(tab),['granted','granted']);
    await tab.evaluate('('+selectInputs+')('+JSON.stringify(origin)+')');
    assert.equal(await tab.evaluate('('+playInputs+')()'),true);
    log('Named synthetic camera and microphone delivered frames and stopped. Screen sharing API is present.');
    for(const name of ['camera','microphone'])await set(name,'denied');
    assert.deepEqual(await states(tab),['denied','denied']);
    for(const kind of ['audio','video'])
      assert.equal(await tab.evaluate('('+denied+')('+JSON.stringify(kind)+')'),'NotAllowedError');
    await visit(tab,other);
    assert.deepEqual(await states(tab),['prompt','prompt']);
    log('Both blocked inputs were denied. The second loopback origin still asks.');
  } finally {
    tab?.close();
    browser.close();
  }
})));

// Settings uses shadow roots and can retain hidden controls for other pages.
// Only use the visible Ask/Block pair on the selected permission page.
const radioGroup='('+function walk(root) {
  if(root.getElementById('askRadioOption')?.checkVisibility() &&
     root.getElementById('blockRadioOption')?.checkVisibility())return root;
  for(const node of root.querySelectorAll('*')) {
    const result=node.shadowRoot && walk(node.shadowRoot);
    if(result)return result;
  }
}.toString()+')(document)';

async function chooseDefault(app,tab,name,choice) {
  await visit(tab,home+'settings.html','!!document.getElementById("'+name+'")?.onclick');
  await focus(tab);
  await click(tab,'#media summary');
  await click(tab,'#'+name);
  const path='/content/'+name;
  const page=await app.page(t=>{
    const url=new URL(t.url);
    return url.hostname==='settings' && url.pathname===path;
  });
  try {
    await focus(page);
    await until(()=>page.evaluate('!!document.querySelector("settings-ui")'),'open '+name);
    assert.equal(await page.evaluate('location.pathname'),path);
    const option=id=>radioGroup+'?.getElementById("'+id+'RadioOption")';
    const selected=id=>page.evaluate(option(id)+'?.checked===true');
    await until(()=>selected(choice==='block'?'ask':'block'),'current '+name+' setting');
    await clickElement(page,option(choice),name+' '+choice);
    await until(()=>selected(choice),'updated '+name+' setting');
    await page.send('Page.close');
  } finally {
    page.close();
  }
}

// Use a separate profile with no DevTools permission overrides. Check the
// defaults through the page API without requesting any stream or prompt.
await fixture(site(),origin=>withProfile(async({start,directory})=>{
  const url=origin+'/';
  const expected=['prompt','prompt'];
  async function check(choice) {
    const app=await start({url,signal:AbortSignal.timeout(35000)});
    const browser=await DevTools.connect(app.debug.webSocketDebuggerUrl);
    let tab;
    try {
      await verifyHelper(browser,directory,url);
      tab=await app.page(t=>t.url===url && t.title==='Synthetic media');
      await focus(tab);
      assert.deepEqual(await states(tab),expected,'Camera and microphone defaults on launch');
      if(!choice)return;
      for(const [i,name] of ['camera','microphone'].entries()) {
        await chooseDefault(app,tab,name,choice);
        expected[i]=choice==='block'?'denied':'prompt';
        await visit(tab,url);
        await focus(tab);
        assert.deepEqual(await states(tab),expected,'Independent site defaults after '+name+' '+choice);
      }
    } finally {
      tab?.close();
      browser.close();
    }
  }
  await check('block');
  await check('ask');
  await check();
  log('Camera and microphone controls changed independently. Block and Ask both survived restart.');
}));
