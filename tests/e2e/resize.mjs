// Change real Chromium window bounds. A device metrics override alone leaves
// AppKit's title bar and sidebar at their original size.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {DevTools,until} from '../../scripts/cdp.mjs';
import {fixture,log,withProfile} from './session.mjs';

const desktop=!!process.env.BROWSY_E2E_APP;
const server=createServer((req,res)=>{
  res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
  res.end(`<!doctype html><title>Resize</title>
    <style>body{margin:0;height:100vh;display:grid;place-items:center}textarea{width:50%;height:40vh}</style>
    <textarea></textarea><script>
      window.last=null;
      onclick=e=>last=[e.clientX,e.clientY,e.target.tagName,e.isTrusted];
    </script>`);
});

async function openWindow(page,draft) {
  await until(()=>page.evaluate('document.title==="Resize" && document.readyState==="complete"'),'editor');
  const {windowId,bounds}=await page.send('Browser.getWindowForTarget');
  const [width,height]=await page.evaluate('[innerWidth,innerHeight]');
  await page.evaluate('document.querySelector("textarea").value='+JSON.stringify(draft));
  return {page,draft,windowId,bounds,side:bounds.width-width,top:bounds.height-height};
}

async function resize(win,width,height) {
  const bounds={width,height};
  await win.page.send('Browser.setWindowBounds',{windowId:win.windowId,bounds});
  win.bounds=bounds;
}

async function changeState({page,windowId},windowState) {
  await page.send('Browser.setWindowBounds',{windowId,bounds:{windowState}});
  let last;
  return until(async()=>{
    const {bounds}=await page.send('Browser.getWindowBounds',{windowId});
    last=bounds;
    return bounds.windowState===windowState && bounds;
  },'window state '+windowState).catch(error=>{
    console.error({windowState,last});
    throw error;
  });
}

async function check({page,draft,windowId,bounds,side,top}) {
  const width=bounds.width-side,height=bounds.height-top;
  try {
    await until(()=>page.evaluate('innerWidth==='+width+' && innerHeight==='+height),'viewport in '+draft);
  } catch(error) {
    const actual=await page.send('Browser.getWindowBounds',{windowId});
    const viewport=await page.evaluate('[innerWidth,innerHeight,outerWidth,outerHeight,screen.availWidth,screen.availHeight]');
    console.error({draft,bounds,side,top,actual,viewport});
    throw error;
  }
  const {bounds:actual}=await page.send('Browser.getWindowBounds',{windowId});
  assert.deepEqual([actual.width,actual.height],[bounds.width,bounds.height]);
  const y=Math.floor(height/2);
  for (const [x,tag] of [[2,'BODY'],[Math.floor(width/2),'TEXTAREA'],[width-3,'BODY']]) {
    await page.evaluate('last=null');
    for (const type of ['mousePressed','mouseReleased']) {
      await page.send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
    }
    assert.deepEqual(await page.evaluate('last'),[x,y,tag,true]);
  }
  assert.equal(await page.evaluate('document.querySelector("textarea").value'),draft);
}

await fixture(server,origin=>withProfile(async({start})=>{
  const app=await start({url:origin+'/one'});
  const browser=await DevTools.connect(app.debug.webSocketDebuggerUrl);
  const first=await app.page();
  let second;
  try {
    const a=await openWindow(first,'First draft');
    const {targetId}=await browser.send('Target.createTarget',{url:origin+'/two',newWindow:true,background:true});
    second=await app.page(t=>t.id===targetId);
    const b=await openWindow(second,'Second draft');
    assert.notEqual(a.windowId,b.windowId);
    assert.ok(a.side>130 && a.top>0);
    assert.deepEqual([a.side,a.top],[b.side,b.top]);
    // Screen dimensions exposed to the page can be rounded for privacy.
    // The existing window bounds include AppKit’s menu bar and Dock limits.
    const maxW=desktop?Math.min(1340,a.bounds.width,b.bounds.width):1340;
    const maxH=desktop?Math.min(880,a.bounds.height,b.bounds.height):880;
    assert.ok(maxW>=800 && maxH>=520);
    const sizes=desktop?[[640,460],[maxW,maxH],[600,500]]:[[640,400],[960,760],[540,720]];
    for (const [win,other] of [[a,b],[b,a]]) {
      for (const [width,height] of sizes) {
        await resize(win,width,height);
        await check(win);
        await check(other);
      }
      const [w,h]=sizes.at(-1);
      for (let i=0;i<=20;i++) {
        await resize(win,w+Math.round((maxW-w)*i/20),h+Math.round((maxH-h)*i/20));
      }
      await check(win);
      await check(other);
    }
    log('Resized two windows independently and in bursts, kept both drafts and clicked both edges and the center of each page');
    await resize(a,desktop?700:800,desktop?460:560);
    await check(a);
    for (const state of ['maximized','fullscreen','minimized']) {
      const bounds=await changeState(a,state);
      if(desktop) console.log('Native window state',state,bounds);
      if (state!=='minimized') {
        assert.ok(bounds.width>a.bounds.width && bounds.height>a.bounds.height);
        await check({...a,bounds});
      }
      await check(b);
      await changeState(a,'normal');
      await check(a);
    }
    log('Restored the original viewport and editor after maximizing, full screen and minimizing');
  } finally {
    first.close();second?.close();browser.close();
  }
}));
