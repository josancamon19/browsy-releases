import assert from 'node:assert/strict';
import {test} from 'node:test';
import timers from 'node:timers/promises';
import {desktopWork} from './compare/desktop-work.mjs';
import {continuedEditor,desktopViewport,tasks} from './compare/fixture.mjs';

const assets=['calendar.js','markdown.js','editor.js','syntax.js','editor.css'];
const files=new Map(assets.map(name=>['/'+name,'fixture '+name]));

// Reproduce the expected actions independently. Even in a test the server
// checks every digest against the same shipped browser workload.
function output({app,steps,period},offset=0) {
  let size=0;
  const values=Array.from({length:steps},(_,n)=>{
    const i=n+offset;
    if(app==='inbox') {
      const topic=Math.floor(i/4)%4;
      return ['review','release','build','schedule'][topic]+' #'+((i*13%120)*4+topic);
    }
    if(app==='calendar') {
      const day=i<2?6:[5,5,12,19,12,5][i%6];
      return (i%6?'timeGridWeek':'dayGridMonth')+new Date(Date.UTC(2026,3,day)).toISOString();
    }
    if(app==='chat') {
      size+=('Result '+i+' on line '+i*3+' is ready. ').length+Number(i%3===0);
      return size;
    }
    const k=i*11%1600;
    return 'export const item'+k+' = {id: '+k+', name: "view"}; // edit '+i;
  });
  return {values,lag:values.map((_,i)=>i/10),elapsed:steps*period};
}

async function simulate(t,problem='') {
  const log=[],urls=[],clients=[],stop=new AbortController();
  t.mock.method(timers,'setTimeout',async ms=>{log.push(ms);});
  const post=(url,body)=>fetch(url,{method:'POST',headers:{Origin:url.origin},body:JSON.stringify(body)});
  function layout(width) {
    return {windowViewport:[width,634,1],frame:[(width-680)/2,67,680,500]};
  }
  async function client(url,index) {
    const task=tasks[index],{app}=task;
    const viewport=problem==='wrongSize'?[679,500,1]:desktopViewport;
    const dimensions=layout(problem==='tooSmall'?679:980-index);
    const child=new URL('work',url);
    const send=(event,extra={})=>post(child,{event,app,viewport,...dimensions,hidden:false,...extra});
    const outer=await fetch(url);
    const wrapper=await outer.text();
    assert.equal(wrapper.match(/<iframe /g)?.length,1);
    assert.match(wrapper,/<iframe width="680" height="500" src="work"/);
    assert.match(outer.headers.get('content-security-policy'),/frame-src 'self'.*frame-ancestors 'none'/);
    const response=await fetch(child);
    const html=await response.text();
    assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'self'/);
    assert.match(html,new RegExp('<main id="'+app+'"'));
    assert.ok(html.includes('data-desktop') && html.includes('data-viewport="680,500,1"'));
    if(!index) {
      if(problem==='reload') return fetch(url);
      if(problem==='frameReload') return fetch(child);
      assert.equal((await post(url,{})).status,403);
      assert.equal((await fetch(new URL('/inbox',url))).status,404);
      assert.equal((await fetch(new URL('calendar.js',url))).status,404);
      assert.equal((await fetch(child,{method:'POST',body:'{}'})).status,403);
    }
    if(index) {
      const last=new URL('work',urls[index-1]);
      const hidden={event:'visibility',app:tasks[index-1].app,hidden:true};
      await post(last,hidden);
      if(problem==='twice' && index===1) return post(last,hidden);
    }
    const ready=await send('ready',{rendered:problem!=='unpainted'});
    if(!ready.ok) return;
    const sample=output(task);
    if(problem==='output') sample.values[1]='different';
    if(problem==='resize') sample.viewport=[900,634,2];
    if(problem==='parentResize') Object.assign(sample,layout(920));
    if(problem==='clipped') sample.frame=[-1,67,680,500];
    if(problem==='offCenter') sample.frame=[10,67,680,500];
    const done=await send('done',sample);
    if(!done.ok) return;
    assert.ok(log.includes('idleEnd'),'retention started too early');
    assert.deepEqual(await done.json(),{after:0});
    const edit=app==='editor';
    const retained=await send('retained',{discarded:problem==='discard',hidden:!edit,started:Date.now()});
    if(edit && retained.ok) {
      const more=output(task,task.steps);
      if(problem==='resumeResize') Object.assign(more,layout(940));
      await send('done',more);
    }
  }
  const open=async href=>{
    const url=new URL(href);
    assert.equal(url.hostname,'127.0.0.1');
    assert.ok(!urls.some(u=>u.port===url.port));
    const index=urls.length;
    urls.push(url);
    log.push(tasks[index].app);
    clients.push(client(url,index).catch(error=>stop.abort(error)));
  };
  const note=label=>async ()=>{log.push(label);};
  try {
    const result=await desktopWork({files,open,begin:note('begin'),activeEnd:note('activeEnd'),
      idleEnd:note('idleEnd'),finish:note('finish'),signal:stop.signal});
    assert.deepEqual(log,['inbox',20000,'begin','calendar','chat','editor','activeEnd',30000,'idleEnd','finish']);
    return result;
  } finally {
    await Promise.all(clients);
    for(const url of urls) await assert.rejects(fetch(url));
  }
}

test('four independent loopback origins, validated outputs and a gated editor restart',{timeout:5000},async t=>{
  const result=await simulate(t);
  assert.equal(result.retained,4);
  for(const [index,task] of [...tasks,continuedEditor].entries()) {
    const step=index===4?result.resume:result.steps[index];
    assert.deepEqual(step,{app:task.app,hash:task.hash,count:task.steps,
      viewport:[680,500,1],windowViewport:[980-Math.min(index,3),634,1],
      elapsedMs:task.steps*task.period,p95Ms:(Math.ceil(task.steps*.95)-1)/10});
  }
});

for(const [problem,reason] of [
  ['reload',/reload/i],['frameReload',/reload/i],['twice',/visibility/i],['unpainted',/render/i],
  ['wrongSize',/viewport/i],['tooSmall',/window viewport/i],['clipped',/clip/i],['offCenter',/center/i],
  ['parentResize',/window viewport/i],['resumeResize',/window viewport/i],
  ['output',/output differs/],['resize',/viewport/i],['discard',/discard/i],
]) test('desktop workload rejects '+problem,{timeout:5000},async t=>{
  await assert.rejects(simulate(t,problem),reason);
});

test('cancellation closes the listening sockets even while opening',{timeout:3000},async ()=>{
  const stop=new AbortController();
  let url;
  const open=async href=>{
    url=href;
    await fetch(url);
    stop.abort(Error('cancelled'));
    await new Promise(()=>{});
  };
  await assert.rejects(desktopWork({files,open,signal:stop.signal}),/cancelled/);
  await assert.rejects(fetch(url));
});
