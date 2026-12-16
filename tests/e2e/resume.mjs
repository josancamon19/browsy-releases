// Keep the debugger on the local start page so the editor processes are
// eligible for the same background memory management as ordinary tabs.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {setTimeout as pause} from 'node:timers/promises';
import {until} from '../../scripts/cdp.mjs';
import {fixture,log,withProfile} from './session.mjs';

const page=`<!doctype html><title>Project</title><link rel="icon" href="data:,">
<style>textarea{height:420px;width:90%;font:15px/20px monospace}</style>
<textarea></textarea><script>
const editor=document.querySelector('textarea');
editor.value=Array.from({length:1600},(_,i)=>'export const index'+i+' = '+i+';').join('\\n');
editor.setRangeText('const unsaved = 42;',0,editor.value.indexOf('\\n'));
editor.setSelectionRange(6,13);
editor.scrollTop=3000;
const token=crypto.randomUUID();
function report(){
  if(document.hidden) return;
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    if(!document.hidden) fetch('/visible',{method:'POST',body:JSON.stringify({
      token,discarded:document.wasDiscarded,scroll:editor.scrollTop,
      line:editor.value.split('\\n')[0],selection:[editor.selectionStart,editor.selectionEnd],
      text:editor.value.slice(editor.selectionStart,editor.selectionEnd)
    })});
  }));
}
document.addEventListener('visibilitychange',report);
report();
</script>`;

let loads=0;
const seen=[];
const server=createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.url==='/work') {
    loads++;
    res.writeHead(200,{'Content-Type':'text/html'}).end(page);
  } else if(req.method==='POST' && req.url==='/visible') {
    let body='';
    req.on('data',chunk=>{body+=chunk;});
    req.on('end',()=>{
      seen.push({host:req.headers.host,time:performance.now(),state:JSON.parse(body)});
      res.writeHead(204).end();
    });
  } else res.writeHead(404).end();
});

await fixture(server,origin=>withProfile(async({start})=>{
  const app=await start();
  const home=await app.page();
  await until(()=>home.evaluate('!!document.querySelector("form[role=search]")'),'start page');
  const tabs=[],delays=[];
  for(const host of ['127.0.0.1','two.localhost','three.localhost']) {
    const url=new URL('/work',origin);
    url.hostname=host;
    const id=await home.evaluate('chrome.tabs.create({active:true,url:'+JSON.stringify(url.href)+'}).then(t=>t.id)');
    const first=await until(()=>seen.find(row=>row.host===url.host),'rendered editor');
    assert.deepEqual(first.state,{token:first.state.token,discarded:false,scroll:3000,
      line:'const unsaved = 42;',selection:[6,13],text:'unsaved'});
    assert.ok(first.state.token);
    tabs.push({id,...first});
  }
  // Leave the rendering processes alone long enough for early reclamation.
  await pause(16000);
  for(let i=0;i<12;i++) {
    const tab=tabs[i%tabs.length];
    const count=seen.length;
    const begin=performance.now();
    assert.equal(await home.evaluate('chrome.tabs.update('+tab.id+',{active:true}).then(t=>t.active)'),true);
    const next=await until(()=>seen.slice(count).find(row=>row.host===tab.host),'editor resumed');
    assert.deepEqual(next.state,tab.state);
    delays.push(next.time-begin);
  }
  assert.equal(loads,3,'Unexpected editor reload');
  const rounded=delays.map(Math.round);
  log('Three editors kept unsaved changes, selection and scroll across 12 switches without a reload');
  console.log('Switch to second animation frame and loopback receipt in ms — '+rounded.join(', '));
  home.close();
}));
