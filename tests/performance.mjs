// Lightweight, repeatable measurements. No external URLs, artificial memory
// pressure, background loops, or more than three simultaneous tabs.
import assert from 'node:assert/strict';
import {sample,cpu,footprint,summary} from './processes.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {setTimeout as pause} from 'node:timers/promises';
import {launch,temporaryProfile} from '../scripts/agent.mjs';
import {DevTools,until} from '../scripts/cdp.mjs';
import {rm} from 'node:fs/promises';

const html='<!doctype html><style>body{font:13px monospace; margin:0} div{display:flex;gap:10px;line-height:20px} span{width:48px}</style>'+
  Array.from({length:1000},(_,i)=>'<div><span>'+i+'</span><code>let example = '+i+';</code></div>').join('');
const fixture=createServer((req,res)=>res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'}).end(html));
fixture.listen(0,'127.0.0.1');
await once(fixture,'listening');
const url='http://127.0.0.1:'+fixture.address().port+'/';
const directory=await temporaryProfile();
let session;
try {
  const t=performance.now();
  session=await launch({directory});
  const home=await session.page();
  await until(()=>home.evaluate('document.readyState==="complete" && !!document.querySelector("form[role=search]")'),'local new tab');
  console.log('First launch to local new tab, including CDP — '+Math.round(performance.now()-t)+' ms');
  const browser=await DevTools.connect(session.debug.webSocketDebuggerUrl);
  const initial=await sample(browser);
  const initStart=performance.now();
  // First-run component and rule index preparation can outlast the page load.
  // Measure that work separately instead of presenting it as steady idle CPU.
  await pause(15000);
  const settled=await sample(browser);
  cpu('One tab, first-run work',initial,settled,(performance.now()-initStart)/1000);
  console.log('New tab footprint — '+footprint(settled));
  const ids=await home.evaluate(`Promise.all(["a","b"].map(async suffix=>(await chrome.tabs.create({url:${JSON.stringify(url)}+suffix,active:false})).id))`);
  const local=await session.page(p=>p.url===url+'a');
  const select=id=>home.evaluate('chrome.tabs.update('+id+',{active:true}).then(t=>t.active)');
  assert.ok(await select(ids[0]));
  const load=[],paint=[];
  for(let i=0;i<7;i++) {
    const target=url+i;
    const start=performance.now();
    await local.send('Page.navigate',{url:target});
    const ms=await until(()=>local.evaluate(`location.href===${JSON.stringify(target)} && document.readyState==="complete" &&
      document.body.childElementCount===1000 && document.body.offsetHeight>=20000 &&
      performance.getEntriesByType("navigation")[0]?.loadEventEnd`),'layout');
    load.push(ms);
    assert.ok(performance.now()-start<12000);
    // A load event can fire before any code has appeared. Collect Chromium's
    // own paint timestamp for the same navigation before replacing the page.
    const timing=await until(()=>local.evaluate(`(() => {
      if (location.href!==${JSON.stringify(target)}) return;
      const entry=performance.getEntriesByName("first-contentful-paint","paint")[0];
      if (entry) return {ms:entry.startTime};
      if (document.hidden) return {hidden:true};
    })()`),'first contentful paint of the code page');
    if (!timing.hidden) {
      assert.ok(Number.isFinite(timing.ms) && timing.ms>=0);
      paint.push(timing.ms);
    }
  }
  summary('Loopback navigation to load event, 1,000 code lines',load);
  if(paint.length) summary('Loopback navigation to first contentful paint, 1,000 code lines',paint);
  if(paint.length!==load.length) console.log('SKIP First paint was unavailable for '+(load.length-paint.length)+' hidden page loads');
  const switches=[];
  for(let i=1;i<=16;i++) {
    const start=performance.now();
    assert.ok(await select(ids[i%2]));
    switches.push(performance.now()-start);
    await pause(85);
  }
  summary('Switch active tab via Chrome API and receive reply over CDP',switches);
  local.close();
  home.close();
  await pause(2000);
  const before=await sample(browser);
  const start=performance.now();
  await pause(8000);
  const after=await sample(browser);
  const seconds=(performance.now()-start)/1000;
  console.log('Three-tab footprint — '+footprint(after));
  cpu('Three tabs, idle',before,after,seconds);
  browser.close();
  assert.equal(await session.stop(),0);
  session=null;
  const reopen=performance.now();
  session=await launch({directory});
  const active=await session.page(p=>p.url===url+'6');
  await until(()=>active.evaluate('document.readyState==="complete" && document.body.childElementCount===1000'),'session restore');
  console.log('Relaunch to restored active local page, including CDP — '+Math.round(performance.now()-reopen)+' ms');
  console.log('Page visibility at completion — '+await active.evaluate('document.visibilityState'));
  active.close();
} finally {
  if(session && await session.stop()) process.exitCode=1;
  fixture.close();
  fixture.closeAllConnections();
  await rm(directory,{recursive:true,force:true});
}
