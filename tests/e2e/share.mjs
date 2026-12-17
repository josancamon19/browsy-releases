// Remote-only. The browser test build can select one named synthetic tab.
// Check its capture handle before reading any frame. Both peers live in the
// requester. Only the test status goes back to Node.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {createServer} from 'node:http';
import {isAbsolute,join,relative,resolve} from 'node:path';
import {DevTools,until} from '../../scripts/cdp.mjs';
import {callCheck} from '../../scripts/call-check.mjs';
import {binary,click,fixture,focus,log,visitCallCheck,withProfile} from './session.mjs';

const env=process.env;
assert.ok(process.argv.length===2 && process.platform==='darwin' && process.arch==='arm64' &&
  env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted' &&
  env.RUNNER_OS==='macOS' && env.RUNNER_ARCH==='ARM64' && isAbsolute(env.RUNNER_TEMP??''),
  'Tab sharing requires a disposable GitHub-hosted Apple silicon runner');
const bundle=resolve(env.BROWSY_E2E_APP??'');
assert.match(relative(resolve(import.meta.dirname,'../../.build'),bundle),
  /^share\.[A-Za-z0-9]{8}\/Browsy Share Tests\.app$/);
assert.equal(realpathSync(binary),join(bundle,'Contents/MacOS/Browsy'));
assert.equal(execFileSync('/usr/bin/plutil',['-extract','LSBackgroundOnly','raw',join(bundle,'Contents/Info.plist')],
  {encoding:'utf8',timeout:3000}).trim(),'true');
execFileSync('/usr/bin/codesign',['--verify','--strict','-R=identifier "com.browsy.desktop.test.share"',bundle],
  {timeout:10000});

const title='Browsy Synthetic Share Target';
const server=createServer((req,res)=>{
  const target=req.url==='/target';
  if(req.method!=='GET' || (!target && req.url!=='/') || req.headers.host!=='127.0.0.1:'+req.socket.localPort)
    return res.writeHead(404).end();
  res.writeHead(200,{
    'Content-Type':'text/html','Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    'Permissions-Policy':'camera=(), microphone=(), display-capture='+(target?'()':'(self)'),
  });
  res.end('<!doctype html>'+(target?
    '<title>'+title+'</title><style>html{height:100%;background:linear-gradient(to right,red 50%,blue 50%)}'+
      'html.changed{background:linear-gradient(to left,red 50%,blue 50%)}'+
      'html.pulse::after{content:"";position:fixed;top:0;left:0;width:8vw;height:8vh;background:white}</style>':
    '<title>Share test</title><button id="share">Share synthetic tab</button>'));
});

async function verifyHelper(browser,directory,url) {
  const {arguments:args}=await browser.send('Browser.getBrowserCommandLine');
  for(const expected of ['--auto-select-tab-capture-source-by-title='+title,'--enable-automation','--mute-audio',
    '--headless=new','--remote-debugging-address=127.0.0.1','--user-data-dir='+directory]) {
    const [name]=expected.split('=');
    const matches=args.filter(arg=>arg.split('=')[0]===name);
    assert.ok(matches.length && matches.every(arg=>arg===expected),'Missing or conflicting '+name);
  }
  assert.ok(args.includes(url),'Missing the local share page');
  assert.ok(!args.some(arg=>/^--(?:auto-select-(?:desktop|window)|auto-accept-|use-fake-|use-file-for-fake-)/.test(arg)),
    'Unexpected capture override');
}

// Installed in the requester after the target has identified itself. Only a
// trusted click can start the single request, and only a status is returned.
function arm(origin,handle) {
  const button=document.getElementById('share');
  button.addEventListener('click',async event=>{
    button.disabled=true;
    let stream,sender,receiver,cancelGathering,stage='activation',expired=false,frames=0;
    const readers=[];
    const video=document.createElement('video');
    video.muted=true;
    video.playsInline=true;
    document.body.append(video);
    let stats='',candidatesMasked=0;
    const sampleStats=async()=>{
      if(!sender || !receiver || expired)return;
      const readings=await Promise.all([sender.getStats(),receiver.getStats()]);
      if(!sender || !receiver || expired)return;
      const out=[...readings[0].values()].find(r=>r.type==='outbound-rtp');
      const inbound=[...readings[1].values()].find(r=>r.type==='inbound-rtp');
      stats=' host sets masked '+candidatesMasked+', peers '+sender.connectionState+'/'+receiver.connectionState+
        ', sent '+(out?.framesEncoded??0)+', decoded '+(inbound?.framesDecoded??0);
    };
    const pulse=setInterval(()=>sampleStats().catch(()=>{}),500);
    const stop=async()=>{
      clearInterval(pulse);
      video.srcObject=null;
      video.remove();
      cancelGathering?.();
      const stopTrack=track=>{if(track.readyState!=='ended')track.stop();};
      stream?.getTracks().forEach(stopTrack);
      receiver?.getReceivers().forEach(({track})=>stopTrack(track));
      sender?.close();
      receiver?.close();
      // A late capture can still resolve after timeout. The finally block
      // must stop that stream without closing the same peers twice.
      stream=sender=receiver=null;
      await Promise.allSettled(readers.splice(0).map(reader=>reader.cancel()));
    };
    window.cancelShare=()=>{expired=true;clearTimeout(timer);return stop();};
    const timer=setTimeout(()=>{
      window.cancelShare();
      window.shareResult='Timeout during '+stage+' ('+frames+' frames received in this phase)'+stats;
    },15000);
    try {
      if(!event.isTrusted || !navigator.userActivation.isActive || !isSecureContext ||
          window!==top || location.origin!==origin)throw Error();
      stage='tab selection';
      stream=await navigator.mediaDevices.getDisplayMedia({
        video:{displaySurface:'browser'},audio:false,monitorTypeSurfaces:'exclude',
        selfBrowserSurface:'exclude',surfaceSwitching:'exclude',systemAudio:'exclude',
      });
      if(expired)return;
      stage='tab identity';
      const [track]=stream.getTracks();
      const matches=()=>{
        if(track?.kind!=='video' || track.readyState!=='live' ||
            track.getSettings().displaySurface!=='browser')return false;
        const id=track.getCaptureHandle();
        return id?.origin===origin && id.handle===handle;
      };
      if(stream.getTracks().length!==1 || !matches())throw Error();
      stage='frame reader setup';
      const read=source=>{
        const reader=new MediaStreamTrackProcessor({track:source}).readable.getReader();
        readers.push(reader);
        return reader;
      };
      const captured=read(track);
      const context=new OffscreenCanvas(2,1).getContext('2d',{willReadFrequently:true});
      const sample=async(reader,swapped)=>{
        frames=0;
        while(!expired) {
          const {value:frame,done}=await reader.read();
          if(done)throw Error();
          try {
            if(!matches())throw Error();
            frames++;
            // Stay away from the edge and repaint pulse. Allow extra loss
            // after video encoding while still rejecting gray or black.
            const y=Math.floor(frame.displayHeight/2);
            for(const x of [0,1]) {
              const column=Math.floor(frame.displayWidth*(x?0.75:0.25));
              context.drawImage(frame,column,y,1,1,x,0,1,1);
            }
            const rgb=context.getImageData(0,0,2,1).data;
            const red=swapped?4:0,blue=4-red;
            const tolerance=reader===captured?80:100;
            if(rgb[red]>255-tolerance && rgb[red+1]<tolerance && rgb[red+2]<tolerance &&
                rgb[blue]<tolerance && rgb[blue+1]<tolerance && rgb[blue+2]>255-tolerance)return frame.timestamp;
          } finally {frame.close();}
        }
        throw Error();
      };
      stage='first captured frame';
      const first=await sample(captured,false);
      // Exchange complete host-only descriptions in this page. Never use a
      // signaling service, STUN server or TURN relay.
      stage='creating local peers';
      frames=0;
      const local={iceServers:[],bundlePolicy:'max-bundle'};
      sender=new RTCPeerConnection(local);
      receiver=new RTCPeerConnection(local);
      sender.addTrack(track,stream);
      for(const [from,to] of [[sender,receiver],[receiver,sender]]) {
        stage=from===sender?'gathering sender candidates':'gathering receiver candidates';
        await from.setLocalDescription();
        if(expired)return;
        if(from.iceGatheringState!=='complete') {
          await new Promise(done=>{
            cancelGathering=done;
            from.onicegatheringstatechange=()=>{if(from.iceGatheringState==='complete')done();};
          });
          from.onicegatheringstatechange=cancelGathering=null;
          if(expired)return;
        }
        const description=from.localDescription;
        const candidates=description.sdp.match(/^a=candidate:.*$/gm);
        if(!candidates?.every(line=>/\btyp host\b/.test(line)) || !matches())throw Error();
        if(candidates.some(line=>/\.local\b/.test(line)))candidatesMasked++;
        stage=from===sender?'setting offer':'setting answer';
        // Both peers run on this one disposable Mac. Address our own UDP
        // candidate ports via loopback if the VM cannot resolve multicast.
        const sdp=description.sdp.replace(
          /^(a=candidate:\S+ \d+ udp \d+ )\S+\.local( \d+ typ host\b)/gim,(_,start,end)=>start+'127.0.0.1'+end);
        await to.setRemoteDescription({type:description.type,sdp});
        if(expired)return;
      }
      stage='first decoded frame';
      const received=receiver.getReceivers().map(r=>r.track);
      if(received.length!==1 || received[0].kind!=='video' || received[0]===track)throw Error();
      video.srcObject=new MediaStream(received);
      const decoded=read(received[0]);
      await video.play();
      if(expired)return;
      stage='sampling first decoded frame';
      const peerFirst=await sample(decoded,false);
      window.shareResult='matched';
      stage='changed captured frame';
      const second=await sample(captured,true);
      if(!(second>first))throw Error();
      stage='changed decoded frame';
      if(!(await sample(decoded,true)>peerFirst))throw Error();
      stage='track shutdown';
      frames=0;
      await stop();
      if(expired)return;
      if(track.readyState!=='ended' || received[0].readyState!=='ended')throw Error();
      window.shareResult='stopped';
    } catch(error) {
      if(!expired)window.shareResult='Failure during '+stage+' ('+error.name+')';
    } finally {
      clearTimeout(timer);
      delete window.cancelShare;
      await stop();
    }
  },{once:true});
}

await fixture(server,origin=>withProfile(async({directory,start})=>{
  const url=origin+'/',targetURL=origin+'/target',handle=randomUUID();
  const app=await start({url,signal:AbortSignal.timeout(45000)});
  const browser=await DevTools.connect(app.debug.webSocketDebuggerUrl);
  let requester,target;
  try {
    await verifyHelper(browser,directory,url);
    requester=await app.page(t=>t.url===url && t.title==='Share test');
    const {targetId}=await browser.send('Target.createTarget',{url:targetURL,background:true});
    target=await app.page(t=>t.id===targetId && t.url===targetURL && t.title===title);
    await target.evaluate('navigator.mediaDevices.setCaptureHandleConfig('+JSON.stringify({
      exposeOrigin:true,handle,permittedOrigins:[origin],
    })+')');
    const pages=await app.pages();
    assert.ok(pages.length===2 && pages.some(t=>t.url===url && t.title==='Share test') &&
      pages.some(t=>t.id===targetId && t.url===targetURL && t.title===title),'Expected only the two fixture tabs');
    await focus(requester);
    await requester.evaluate('('+arm+')('+JSON.stringify(origin)+','+JSON.stringify(handle)+')');
    await click(requester,'#share');
    // A static background tab can miss its first captured paint. Change a
    // corner outside both sample points while waiting. Drive the repaint
    // from here so it doesn't depend on a background timer in the page.
    const nextResult=(previous,description)=>until(async()=>{
      const result=await requester.evaluate('window.shareResult');
      if(result && result!==previous)return result;
      await target.evaluate('document.documentElement.classList.toggle("pulse")');
    },description,17000);
    assert.equal(await nextResult(undefined,'the captured and decoded tab colors'),'matched');
    await target.evaluate('document.documentElement.className="changed"');
    assert.equal(await nextResult('matched','the changed colors at both peers and track shutdown'),'stopped');
    await target.evaluate('document.documentElement.classList.remove("pulse")');
    log('The identified synthetic tab and its WebRTC receiver showed both color patterns in order. Both tracks stopped.');
    // Reuse only this verified generated tab for the optional human check.
    // Validate its handle before releasing the stream to the page.
    const check=await callCheck();
    try {
      const local=new URL(check.url).origin;
      await target.evaluate('navigator.mediaDevices.setCaptureHandleConfig('+JSON.stringify({
        exposeOrigin:true,handle,permittedOrigins:[local],
      })+')');
      await visitCallCheck(requester,check.url);
      // Chromium can leave the captured tab active after the first share.
      // Focus emulation alone reports a visible page but does not change
      // the active tab. Re-select only this disposable runner's requester.
      const caller=(await app.pages()).find(page=>page.url===check.url);
      assert.ok(caller && caller.id!==targetId,'Expected the one-use caller');
      await browser.send('Target.activateTarget',{targetId:caller.id});
      await focus(requester);
      await requester.evaluate('('+function guard(origin,handle) {
        const devices=navigator.mediaDevices,request=devices.getDisplayMedia.bind(devices);
        devices.getUserMedia=async()=>{throw Error('No input allowed');};
        devices.getDisplayMedia=async options=>{
          if(options.audio!==false || options.monitorTypeSurfaces!=='exclude' ||
             options.video?.displaySurface!=='browser')throw Error('Expected a silent tab');
          const stream=await request(options);
          const [track]=stream.getTracks(),id=track?.getCaptureHandle?.();
          if(stream.getTracks().length!==1 || track?.getSettings().displaySurface!=='browser' ||
             id?.origin!==origin || id?.handle!==handle) {
            stream.getTracks().forEach(t=>t.stop());
            throw Error('Unexpected target');
          }
          window.shared=track;
          return stream;
        };
      }+')('+JSON.stringify(origin)+','+JSON.stringify(handle)+')');
      await target.evaluate('window.motion=setInterval(()=>document.documentElement.classList.toggle("changed"),140)');
      await click(requester,'#share');
      const outcome=await until(async()=>{
        const state=await requester.evaluate('document.querySelector("#share-status").dataset.state');
        return ['passed','failed','stopped'].includes(state) && state;
      },'one-use sharing test',15000);
      assert.equal(outcome,'passed',await requester.evaluate('document.querySelector("#share-status").textContent'));
      assert.equal(await requester.evaluate('shared.readyState'),'ended');
      log('The one-use call check received frames from its identified synthetic tab and stopped sharing.');
    } finally {
      check.close();
      await target.evaluate('clearInterval(window.motion)').catch(()=>{});
      await requester.evaluate('window.shared?.stop()').catch(()=>{});
    }
  } finally {
    // A controller failure between the two colors must also stop the stream.
    await requester?.evaluate('window.cancelShare?.()').catch(()=>{});
    target?.close();
    requester?.close();
    browser.close();
  }
}));
