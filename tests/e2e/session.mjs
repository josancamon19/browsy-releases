// Unattended tests use the non-activating helper. Only attended checks need
// a desktop window. Both modes run with a temporary profile.
// The caller owns this isolated profile from creation through a real restart.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {rm} from 'node:fs/promises';
import {join} from 'node:path';
import {launch,desktop,executable,temporaryProfile} from '../../scripts/agent.mjs';
import {until} from '../../scripts/cdp.mjs';

export const home='chrome-extension://jnhchmlbkdhkogiogllhdbfhndmpjked/';
export const binary=process.env.BROWSY_E2E_APP
  ? join(process.env.BROWSY_E2E_APP,'Contents/MacOS/Browsy')
  : process.argv.includes('--interactive') ? desktop : executable;

export async function fixture(server,body) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    await body('http://127.0.0.1:'+server.address().port);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

export async function withProfile(body) {
  const directory=await temporaryProfile();
  let app;
  async function stop() {
    if (!app) return;
    const previous=app;
    app=null;
    const code=await previous.stop();
    assert.equal(code,0,previous.diagnostics());
    assert.doesNotMatch(previous.diagnostics(),/Teardown watchdog|FATAL:|Uncaught exception/);
  }
  async function start(options={}) {
    await stop();
    app=await launch({binary,...options,directory});
    return app;
  }
  try {await body({directory,start,stop});}
  finally {
    try {await stop();}
    finally {await rm(directory,{recursive:true,force:true,maxRetries:3});}
  }
}

export async function visit(tab,url,ready='document.readyState==="complete"') {
  const destination=new URL(url).href;
  const result=await tab.send('Page.navigate',{url:destination});
  assert.equal(result.errorText,undefined);
  await until(()=>tab.evaluate('location.href==='+JSON.stringify(destination)+' && ('+ready+')'),'navigation to '+url);
}

// Install these guards before the document exists. Neither loading the
// page nor a scripted click should touch permissions, inputs or screens.
export async function visitCallCheck(tab,url) {
  function protect() {
    const early=[];
    for(const [source,key] of [[navigator.permissions,'query'],[navigator.mediaDevices,'enumerateDevices'],
      [navigator.mediaDevices,'getDisplayMedia'],[navigator.mediaDevices,'getUserMedia']]) {
      source[key]=async()=>{early.push(key);throw Error('Unexpected call before a trusted click');};
    }
    window.beforeChecks=()=>{
      for(const button of document.querySelectorAll('section button'))button.click();
      for(const key of ['enumerateDevices','getUserMedia','getDisplayMedia'])delete navigator.mediaDevices[key];
      delete navigator.permissions.query;
      return early;
    };
  }
  await tab.send('Page.enable');
  const {identifier}=await tab.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+protect+')()'});
  try {
    await visit(tab,url);
    await focus(tab);
    assert.deepEqual(await tab.evaluate('beforeChecks()'),[]);
  } finally {
    await tab.send('Page.removeScriptToEvaluateOnNewDocument',{identifier});
    await tab.send('Page.disable');
  }
}

// In a hidden test window Chromium can pause animation frames. Focus emulation
// keeps the page interactive without moving the user's mouse or taking focus.
export async function focus(tab) {
  await tab.send('Emulation.setFocusEmulationEnabled',{enabled:true});
  await until(()=>tab.evaluate('!document.hidden && document.hasFocus()'),'a focused page');
}

export async function click(tab,selector) {
  return clickElement(tab,'document.querySelector('+JSON.stringify(selector)+')',selector);
}

export async function clickElement(tab,expression,label) {
  // A layout query reflects a scroll before the compositor has necessarily
  // presented it. Verify the actual hover target after moving the pointer,
  // then press only if the same control is still under it.
  const position=async function(element,hover) {
    if (!element || element.disabled) return;
    if (!hover) element.scrollIntoView({block:'center',behavior:'instant'});
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
    if (!element.isConnected || (hover && !element.matches(':hover'))) return;
    const rect=element.getBoundingClientRect();
    const x=rect.left+rect.width/2, y=rect.top+rect.height/2;
    if (!rect.width || !rect.height || !element.contains(element.getRootNode().elementFromPoint(x,y))) return;
    return {x,y};
  };
  const locate=hover=>tab.evaluate('('+position.toString()+')('+expression+','+hover+')');
  const point=await until(async()=>{
    const before=await locate(false);
    if (!before) return;
    await tab.send('Input.dispatchMouseEvent',{...before,type:'mouseMoved',button:'none'});
    const after=await locate(true);
    if(after && Math.abs(before.x-after.x)<1 && Math.abs(before.y-after.y)<1) return before;
  },'stable pointer over '+label);
  for (const type of ['mousePressed','mouseReleased']) {
    await tab.send('Input.dispatchMouseEvent',{...point,type,button:'left',clickCount:1});
  }
}

export async function enter(tab) {
  for(const type of ['keyDown','keyUp']) {
    await tab.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',text:type==='keyDown'?'\r':'',windowsVirtualKeyCode:13});
  }
}

export const log=message=>console.log('✓ '+message);
