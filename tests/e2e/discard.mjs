// Exercise Chromium's discard/reload path without exhausting memory on the
// developer's laptop. Do not attach DevTools to the tab being discarded.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {setTimeout as pause} from 'node:timers/promises';
import {until} from '../../scripts/cdp.mjs';
import {fixture,log,withProfile} from './session.mjs';

let navigations=0;
const visits=[];
const server=createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.url==='/work') {
    navigations++;
    res.writeHead(200,{'Content-Type':'text/html'}).end(`<!doctype html>
      <title>Discard check</title>
      <script>
        const visit=Number(sessionStorage.getItem('visit')||0)+1;
        sessionStorage.setItem('visit',visit);
        fetch('/ready?visit='+visit+'&discarded='+document.wasDiscarded);
      </script>`);
  } else if(req.url.startsWith('/ready?')) {
    visits.push(req.url);
    res.writeHead(204).end();
  } else res.writeHead(404).end();
});

await fixture(server,origin=>withProfile(async({start})=>{
  const app=await start();
  const home=await app.page();
  await until(()=>home.evaluate('!!document.querySelector("form[role=search]")'),'start page');
  let id=await home.evaluate('chrome.tabs.create({active:false,url:'+JSON.stringify(origin+'/work')+'}).then(t=>t.id)');
  assert.ok(Number.isSafeInteger(id));
  const read=()=>home.evaluate('chrome.tabs.get('+id+').then(t=>[t.active,t.discarded,t.autoDiscardable,t.status])');
  await until(async()=>visits.length && (await read())[3]==='complete','inactive page loaded');
  assert.deepEqual(visits,['/ready?visit=1&discarded=false']);
  assert.deepEqual(await read(),[false,false,true,'complete']);
  const discarded=await home.evaluate('chrome.tabs.discard('+id+').then(t=>[t.id,t.discarded])');
  assert.ok(Number.isSafeInteger(discarded[0]) && discarded[1]);
  // Chromium can replace WebContents and return a new tab identifier.
  id=discarded[0];
  assert.deepEqual((await read()).slice(0,2),[false,true]);
  assert.equal(navigations,1);
  assert.equal(await home.evaluate('chrome.tabs.query({currentWindow:true}).then(tabs=>tabs.length)'),2);
  log('Chromium discarded an eligible background page while keeping its tab and the active start page');
  const inactive=await home.evaluate('chrome.windows.getCurrent().then(w=>document.hidden || !w.focused)');
  await home.evaluate('chrome.tabs.update('+id+',{active:true}).then(t=>t.active)');
  let explicit=false;
  // An inactive window can defer loading until it becomes visible. Verify
  // explicit reload there and require automatic reload on a focused desktop.
  if (inactive) {
    await pause(800);
    const [active,sleeping,,state]=await read();
    assert.ok(active);
    if(sleeping && state==='unloaded' && navigations===1) {
      explicit=true;
      await home.evaluate('chrome.tabs.reload('+id+')');
    }
  }
  await until(async()=>visits.length===2 && (await read())[3]==='complete','background page restored');
  assert.deepEqual(visits,['/ready?visit=1&discarded=false','/ready?visit=2&discarded=true']);
  assert.deepEqual(await read(),[true,false,true,'complete']);
  assert.equal(navigations,2);
  log((explicit?'Explicit reload in an inactive window':'Automatic reload on activation')+
      ' restored the discarded tab exactly once with its session storage');
  home.close();
}));
