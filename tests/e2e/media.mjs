// Only the media test build can run this fixture. Never open a system picker,
// request a default device, play sound, or put device IDs in the test log.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {createServer} from 'node:http';
import {join,relative,resolve} from 'node:path';
import {DevTools,until} from '../../scripts/cdp.mjs';
import {callCheck} from '../../scripts/call-check.mjs';
import {binary,click,clickElement,fixture,focus,home,log,visit,visitCallCheck,withProfile} from './session.mjs';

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
  const policies=new Map([
    ['/','camera=(self), microphone=(self)'],
    ['/no-camera','camera=(), microphone=(self)'],
    ['/no-mic','camera=(self), microphone=()'],
    ['/embedded','camera=(self), microphone=(self)'],
    ['/child','camera=(self), microphone=(self)'],
  ]);
  return createServer((req,res)=>{
    if(req.method!=='GET' || !policies.has(req.url) || req.headers.host!=='127.0.0.1:'+req.socket.localPort)
      return res.writeHead(404).end();
    const embedded=req.url==='/embedded';
    const frames=embedded?"frame-src 'self'; ":"";
    const parent=req.url==='/child'?"'self'":"'none'";
    const body=embedded?`<iframe allow="camera 'none'" src="/child"></iframe>`:'<video muted playsinline></video>';
    res.writeHead(200,{
      'Content-Type':'text/html','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'none'; media-src 'self' blob:; "+frames+"frame-ancestors "+parent+"; base-uri 'none'",
      'Permissions-Policy':policies.get(req.url)+', display-capture=()',
    }).end('<!doctype html><title>Synthetic media</title>'+body);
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
  let timer,reader,sender,receiver,stage='starting media';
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
      video.srcObject=new MediaStream([camera]);
      reader=new MediaStreamTrackProcessor({track:mic}).readable.getReader();
      await video.play();
      const [a,v]=await Promise.all([audio(),frame()]);
      const [b,w]=await Promise.all([audio(),frame()]);
      if(!(b>a && w>v && video.videoWidth && video.videoHeight))throw Error('Media did not advance');
    };
    const call=async()=>{
      stage='reading local tracks';
      await check();
      stage='creating local peers';
      // Both endpoints live in this page. Exchange only their own complete
      // descriptions, with no signaling service, STUN server or TURN relay.
      const local={iceServers:[],bundlePolicy:'max-bundle'};
      sender=new RTCPeerConnection(local);
      receiver=new RTCPeerConnection(local);
      for(const track of stream.getTracks())sender.addTrack(track,stream);
      for(const [from,to] of [[sender,receiver],[receiver,sender]]) {
        stage=from===sender?'gathering sender candidates':'gathering receiver candidates';
        await from.setLocalDescription();
        if(from.iceGatheringState!=='complete')await new Promise(done=>{
          from.onicegatheringstatechange=()=>{if(from.iceGatheringState==='complete')done();};
        });
        const description=from.localDescription;
        const candidates=description.sdp.match(/^a=candidate:.*$/gm);
        if(!candidates?.every(line=>/\btyp host\b/.test(line)))
          throw Error('Expected only local ICE candidates');
        stage=from===sender?'setting offer':'setting answer';
        await to.setRemoteDescription(description);
      }
      stage='releasing local reader';
      await reader.cancel();
      stage='decoding peer audio and video';
      const received=new MediaStream(receiver.getReceivers().map(r=>r.track));
      // Attach both received tracks to the muted player. The audio decoder
      // needs a playout sink even when we only inspect its counters.
      if(!received.getAudioTracks()[0] || !received.getVideoTracks()[0])
        throw Error('Missing received media tracks');
      video.srcObject=received;
      stage='starting the muted remote stream';
      await video.play();
      stage='waiting for two decoded peer video frames';
      const first=await frame();
      if(!(await frame()>first && video.videoWidth && video.videoHeight))
        throw Error('Remote video did not advance');
      // Check two readouts after playback starts. Concealed samples by
      // themselves cannot pass, and neither can a single frozen frame.
      let initial;
      for(let i=0;i<24;i++) {
        const inbound=[...(await receiver.getStats()).values()].filter(s=>
          s.type==='inbound-rtp' && s.packetsReceived>0 && s.bytesReceived>0);
        const a=inbound.find(s=>s.kind==='audio'),v=inbound.find(s=>s.kind==='video');
        const samples=(a?.totalSamplesReceived??0)-(a?.concealedSamples??0),frames=v?.framesDecoded??0;
        stage='checking incoming WebRTC samples '+samples+' and frames '+frames;
        if(samples>0 && frames>0) {
          initial??={samples,frames};
          if(samples>initial.samples && frames>initial.frames)return;
        }
        await new Promise(done=>setTimeout(done,100));
      }
      throw Error('No progress '+stage);
    };
    await Promise.race([call(),new Promise((_,reject)=>{
      timer=setTimeout(()=>{
        const describe=p=>p?[p.connectionState,p.iceConnectionState,p.iceGatheringState].join('/'):'n/a';
        reject(Error('Timed out '+stage+', sender '+describe(sender)+', receiver '+describe(receiver)));
      },8000);
    })]);
  } finally {
    clearTimeout(timer);
    sender?.close();
    receiver?.close();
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
    const policy=await tab.mediaPolicy();
    assert.match(policy.context,/^Secure(?:Localhost)?$/);
    assert.deepEqual(policy,{context:policy.context,camera:true,microphone:true,displayCapture:false});
    assert.deepEqual(await states(tab),['prompt','prompt']);
    // Before any DevTools override, compare the header with each input's
    // actual permission state. An entry in enumerateDevices alone is not
    // evidence that this document can request the device.
    const restrictions=[['no-camera',false,true],['no-mic',true,false]];
    for(const [path,camera,microphone] of restrictions) {
      await visit(tab,url+path);
      await focus(tab);
      assert.deepEqual(await tab.mediaPolicy(),{...policy,camera,microphone});
      assert.deepEqual(await states(tab),[camera?'prompt':'denied',microphone?'prompt':'denied']);
    }
    await visit(tab,url+'embedded');
    const {frameTree}=await tab.send('Page.getFrameTree');
    const child=frameTree.childFrames?.[0]?.frame;
    assert.equal(child?.url,url+'child');
    assert.deepEqual(await tab.mediaPolicy(),policy);
    assert.deepEqual(await tab.mediaPolicy(child.id),{...policy,camera:false});
    log('The call frame blocked camera access even though its parent page allowed requests.');
    await visit(tab,url);
    await focus(tab);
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
    log('Synthetic camera and microphone frames arrived locally and over a same-page WebRTC call. Both inputs stopped. Screen sharing API is present.');
    // The diagnostic reads the document policy independently of the
    // synthetic overrides and does not remove the origin's grants.
    for(const [path,camera,microphone] of restrictions) {
      await visit(tab,url+path);
      await focus(tab);
      assert.deepEqual(await tab.mediaPolicy(),{...policy,camera,microphone});
    }
    await visit(tab,url);
    await focus(tab);
    assert.deepEqual(await tab.mediaPolicy(),policy);
    assert.deepEqual(await states(tab),['granted','granted']);
    await tab.evaluate('('+selectInputs+')('+JSON.stringify(origin)+')');
    log('Document policy blocked each input independently and the diagnostic preserved both site grants.');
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

// Video discovery can finish after the buttons become interactive. The
// picker then moves the permission buttons down by one row. Wait for the
// actual named test input in Settings before aiming at either button.
function hasTestCamera(root=document) {
  const picker=root.getElementById('mediaPicker');
  if(picker?.checkVisibility() && picker.selectedIndex>=0 &&
     [...picker.options].some(item=>/fake_device_\d+/.test(item.label)))return true;
  for(const node of root.querySelectorAll('*')) {
    if(node.shadowRoot && hasTestCamera(node.shadowRoot))return true;
  }
  return false;
}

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
    if(name==='camera')
      await until(()=>page.evaluate('('+hasTestCamera+')()'),'synthetic video input in the camera picker');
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
  log('Camera settings listed the synthetic camera before and after blocking.');
  log('Camera and microphone controls changed independently. Block and Ask both survived restart.');
}));

// Check a saved block separately from the global Ask and Block defaults.
async function checkSite(tab,origin,expected) {
  if(await tab.evaluate('location.origin')!==origin)await visit(tab,origin);
  await until(async()=>{
    const actual=await states(tab);
    assert.deepEqual(actual,expected,'Camera and microphone at '+origin);
    return true;
  },'effective site permissions',3000);
}

// Use the visible dropdown for this exact origin, including its port. The
// default option removes the exception and restores the browser's Ask rule.
function permission(origin,category,root=document) {
  for(const el of root.querySelectorAll('*')) {
    if(!el.shadowRoot)continue;
    if(el.localName==='site-details-permission' && el.category===category && el.site?.origin &&
       new URL(el.site.origin).origin===origin) {
      const select=el.shadowRoot.querySelector('select#permission');
      if(select?.checkVisibility() && !select.disabled)return select;
    }
    const match=permission(origin,category,el.shadowRoot);
    if(match)return match;
  }
}

async function chooseSite(tab,origin,category,choice) {
  const url='chrome://settings/content/siteDetails?site='+encodeURIComponent(origin);
  assert.equal((await tab.send('Page.navigate',{url})).errorText,undefined);
  const control='('+permission+')('+JSON.stringify(origin)+','+JSON.stringify(category)+')';
  const before=choice==='block'?'default':'block';
  await until(()=>tab.evaluate(control+'?.value==="'+before+'"'),category+' site rule '+before);
  assert.equal(await tab.evaluate(`(()=>{
    const select=${control};
    select.value="${choice}";
    if(select.value!=="${choice}")return false;
    select.dispatchEvent(new Event("change",{bubbles:true}));
    return true;
  })()`),true);
}

await fixture(site(),origin=>fixture(site(),other=>withProfile(async({start,directory})=>{
  const url=origin+'/',expected=['prompt','prompt'];
  for(const choice of ['block','default',null]) {
    const app=await start({url,signal:AbortSignal.timeout(35000)});
    const browser=await DevTools.connect(app.debug.webSocketDebuggerUrl);
    let tab;
    try {
      await verifyHelper(browser,directory,url);
      tab=await app.page(t=>t.url===url && t.title==='Synthetic media');
      await focus(tab);
      await checkSite(tab,origin,expected);
      if(choice) {
        for(const [index,category] of ['media-stream-camera','media-stream-mic'].entries()) {
          await chooseSite(tab,origin,category,choice);
          expected[index]=choice==='block'?'denied':'prompt';
          await checkSite(tab,origin,expected);
        }
      }
      await checkSite(tab,other,['prompt','prompt']);
    } finally {
      tab?.close();
      browser.close();
    }
  }
  log('Camera and microphone blocks and resets to Ask survived restarts for just one loopback origin.');
})));

// Exercise the optional human check on a new loopback origin. Verify the
// helper first, then constrain each test to a named synthetic input. The
// local suite never opens a picker or starts a real display stream.
await fixture(site(),origin=>withProfile(async({directory,start})=>{
  const url=origin+'/',app=await start({url,signal:AbortSignal.timeout(35000)});
  const browser=await DevTools.connect(app.debug.webSocketDebuggerUrl);
  let tab,check;
  try {
    await verifyHelper(browser,directory,url);
    tab=await app.page(t=>t.url===url && t.title==='Synthetic media');
    check=await callCheck();
    const address=new URL(check.url).origin;
    await visitCallCheck(tab,check.url);
    assert.deepEqual(await states(tab),['prompt','prompt']);
    const set=(name,setting)=>browser.send('Browser.setPermission',{
      permission:{name},setting,origin:address,embeddedOrigin:address,
    });
    const status=id=>tab.evaluate('document.querySelector("#'+id+'-status").dataset.state');
    const result=id=>until(async()=>{
      const value=await status(id);
      return ['failed','passed','stopped'].includes(value) && value;
    },'call check '+id,8000);
    await tab.evaluate('('+function monitor(){
      const devices=navigator.mediaDevices,request=devices.getUserMedia.bind(devices);
      window.tracks=[];
      devices.getDisplayMedia=async()=>{window.attemptedDisplay=true;throw Error('Unexpected sharing request');};
      devices.getUserMedia=async({video,audio})=>{
        if(typeof video!=='boolean' || typeof audio!=='boolean' || video===audio)throw Error('Expected one kind');
        const kind=video?'video':'audio';
        if(!window.inputs?.[kind]?.deviceId?.exact)throw Error('Missing synthetic input');
        const stream=await request({[kind]:window.inputs[kind]});
        const [track]=stream.getTracks();
        if(stream.getTracks().length!==1 || track.kind!==kind ||
           track.getSettings().deviceId!==window.inputs[kind].deviceId.exact) {
          stream.getTracks().forEach(t=>t.stop());
          throw Error('Unexpected input');
        }
        tracks.push(track);
        return stream;
      };
    }+')()');
    for(const id of ['microphone','camera','share'])assert.equal(await status(id),'idle');
    await set('camera','denied');
    await click(tab,'#camera');
    assert.equal(await result('camera'),'failed');
    assert.ok(await tab.evaluate('document.querySelector("#camera-status").textContent.includes("blocked")'));
    await set('camera','granted');
    await set('microphone','granted');
    await tab.evaluate('('+selectInputs+')('+JSON.stringify(address)+')');
    for(const name of ['camera','microphone']) {
      await click(tab,'#'+name);
      assert.equal(await result(name),'passed');
      assert.equal(await tab.evaluate('tracks.every(t=>t.readyState==="ended") && document.querySelector("#stop").disabled'),true);
    }
    assert.deepEqual(await tab.evaluate('tracks.map(t=>t.kind)'),['video','audio']);
    assert.equal(await tab.evaluate('!!window.attemptedDisplay'),false);
    log('The one-use call check respected a saved block, checked both synthetic inputs and stopped their tracks.');

    // Simulate granting permission after the user stopped waiting. The
    // browser still returns a real synthetic track, which must end at once.
    await tab.evaluate('('+function holdGrant(){
      const devices=navigator.mediaDevices,open=devices.getUserMedia.bind(devices);
      devices.getUserMedia=async options=>{
        devices.getUserMedia=open;
        await new Promise(resolve=>{window.allowLate=resolve;});
        return open(options);
      };
    }+')()');
    await click(tab,'#camera');
    await until(()=>tab.evaluate('!!window.allowLate'),'the pending synthetic camera request');
    await click(tab,'#stop');
    assert.equal(await result('camera'),'stopped');
    await tab.evaluate('allowLate()');
    await until(()=>tab.evaluate('tracks.length===3 && tracks[2].readyState==="ended"'),'late camera shutdown');
    assert.equal(await status('camera'),'stopped');

    // Suspend the frame reader with the input live, then hide this page
    // inside the headless browser. Visibility alone must cancel the reader.
    await tab.evaluate('('+function waitForFrame(){
      window.MediaStreamTrackProcessor=class {
        readable=new ReadableStream({cancel(){window.cancelled=true;}});
      };
    }+')()');
    await click(tab,'#microphone');
    await until(async()=>await status('microphone')==='checking' &&
      tab.evaluate('tracks.length===4 && tracks[3].readyState==="live"'),'a pending audio read');
    await tab.send('Emulation.setFocusEmulationEnabled',{enabled:false});
    await browser.send('Target.createTarget',{url:'about:blank'});
    await until(()=>tab.evaluate('document.hidden && window.cancelled && tracks.every(t=>t.readyState==="ended")'),
      'the hidden call check to release the microphone');
    assert.equal(await status('microphone'),'stopped');
    log('Stop discarded a late camera grant and hiding the call check released its live microphone.');
  } finally {
    check?.close();
    tab?.close();
    browser.close();
  }
}));

// Simulate the window picker using only a generated canvas, even on hosted
// runners. This fixture must never open a picker, read the desktop or touch
// a default input. The real tab-sharing test runs separately on a fresh Mac.
function simulatePicker() {
  const lock=(object,key,value)=>Object.defineProperty(object,key,{value,writable:false,configurable:false});
  const devices=navigator.mediaDevices;
  lock(navigator.permissions,'query',async()=>({state:'prompt'}));
  lock(devices,'getUserMedia',async()=>{throw new DOMException('Test input','OverconstrainedError');});
  lock(devices,'getDisplayMedia',async options=>{
    if(!navigator.userActivation.isActive || options.video?.displaySurface!=='window' ||
       options.audio!==false || options.monitorTypeSurfaces!=='exclude' || options.systemAudio!=='exclude' ||
       options.selfBrowserSurface!=='exclude' || options.surfaceSwitching!=='exclude')throw Error('Wrong request');
    const outcome=window.choice;
    if(outcome.endsWith('Error'))throw new DOMException('Test picker',outcome);
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=16;
    const ctx=canvas.getContext('2d');
    const stream=canvas.captureStream(0);
    const [track]=stream.getTracks();
    window.generated=track;
    lock(track,'getSettings',()=>({displaySurface:outcome}));
    if(outcome==='window') {
      let frame=0;
      const tick=setInterval(()=>{
        if(track.readyState==='ended' || ++frame>60)return clearInterval(tick);
        ctx.fillStyle=frame%2?'black':'white';
        ctx.fillRect(0,0,16,16);
        track.requestFrame();
      },40);
    }
    return stream;
  });
  return ['getDisplayMedia','getUserMedia'].every(name=>{
    const p=Object.getOwnPropertyDescriptor(devices,name);
    return p && !p.configurable && !p.writable;
  });
}

await fixture(site(),origin=>withProfile(async({directory,start})=>{
  const url=origin+'/',app=await start({url,signal:AbortSignal.timeout(35000)});
  const browser=await DevTools.connect(app.debug.webSocketDebuggerUrl);
  let tab,check;
  try {
    await verifyHelper(browser,directory,url);
    tab=await app.page(t=>t.url===url && t.title==='Synthetic media');
    check=await callCheck();
    await visitCallCheck(tab,check.url);
    assert.equal(await tab.evaluate('('+simulatePicker+')()'),true);
    function controlSizes() {
      // Inner width can include a vertical scrollbar. Layout and the
      // button bounds must fit in the remaining page area.
      document.getElementById('share-window').scrollIntoView({block:'end'});
      const page=document.documentElement;
      const clipped=[];
      for(const button of document.querySelectorAll('button')) {
        const rect=button.getBoundingClientRect();
        const range=document.createRange();
        range.selectNodeContents(button);
        const label=range.getBoundingClientRect();
        if((button.id==='stop' || button.id==='share-window') &&
           (rect.top<0 || rect.bottom>page.clientHeight ||
            document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)!==button))
          clipped.push(button.id);
        if(!label.width || !label.height || rect.left<0 || rect.right>page.clientWidth ||
           label.left<rect.left || label.right>rect.right || label.top<rect.top || label.bottom>rect.bottom)
          clipped.push(button.id);
      }
      return {overflow:page.scrollWidth-page.clientWidth,clipped};
    }
    for(const width of [320,390,640]) {
      await tab.send('Emulation.setDeviceMetricsOverride',{width,height:466,deviceScaleFactor:1,mobile:false});
      await until(()=>tab.evaluate('innerWidth==='+width),'resized call check');
      assert.deepEqual(await tab.evaluate('('+controlSizes+')()'),{overflow:0,clipped:[]},'Call controls at '+width+'px');
    }
    const expect=async(id,state,message)=>{
      await click(tab,'#'+id);
      const status='document.getElementById("'+id+'-status")';
      assert.equal(await until(async()=>{
        const actual=await tab.evaluate(status+'.dataset.state');
        return ['failed','passed','stopped'].includes(actual) && actual;
      },id+' to reach '+state,8000),state);
      assert.match(await tab.evaluate(status+'.textContent'),message);
      assert.ok(await tab.evaluate('document.getElementById("stop").disabled && !document.getElementById("'+id+'").disabled'));
    };
    await expect('camera','failed',/available camera/);
    await expect('microphone','failed',/available microphone/);
    for(const [choice,message] of [
      ['NotAllowedError',/canceled or blocked/],['NotFoundError',/second window/],
      ['InvalidStateError',/Share a window again/],['monitor',/single window/],
      ['browser',/single window/],['window',/Window frames received/],
    ]) {
      await tab.evaluate('window.generated=null;window.choice='+JSON.stringify(choice));
      await expect('share-window',choice==='window'?'passed':'failed',message);
      assert.equal(await tab.evaluate('window.generated?.readyState??null'),choice.endsWith('Error')?null:'ended');
    }
    log('A generated window check rejected a tab and display, recovered after cancellation and stopped after two frames.');
  } finally {
    check?.close();
    tab?.close();
    browser.close();
  }
}));
