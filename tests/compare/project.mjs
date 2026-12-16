// A local editor after five signed-out coding sites have loaded in separate tabs.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdir,readFile,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {temporaryProfile} from '../../scripts/agent.mjs';
import {hasLocalMapping} from '../e2e/public-host.mjs';
import {fixture,tasks,viewport} from './fixture.mjs';
import {validateStep} from './trial.mjs';
import {sites} from './single.mjs';
import {validateLoad} from './evidence.mjs';
import {median,validateCounters} from './results.mjs';
import {startBrowser} from './process.mjs';

export async function project({signal,files,...engine}) {
  signal.throwIfAborted();
  const script=await readFile(new URL('project-controller.js',import.meta.url),'utf8');
  for(const site of sites) if(await hasLocalMapping(new URL(site.url).hostname))
    throw Error('Local mapping for '+site.name);
  const editor=tasks.at(-1);
  const arc=engine.kind==='arc-core';
  const profile=await temporaryProfile();
  const {promise,resolve,reject}=Promise.withResolvers();
  const stop=new AbortController();
  const sleep=ms=>delay(ms,undefined,{signal:stop.signal});
  const abort=()=>reject(signal.reason);
  const path='/'+randomUUID()+'/';
  // The controller queues one request from a hidden loopback tab. Only
  // the server advances it, ten seconds after each site's navigation.
  const samples=[],marks={},ready=sites.map(()=>Promise.withResolvers());
  let browser,local,interval,deadline,base,stage=-1,next=0,phase='starting';
  let urls,renderers;
  const server=createServer((req,res)=>void handle(req,res).catch(reject));
  function sample(mark) {
    // Only collect renderer IDs for the final check. Never save them to disk.
    const {renderers:live,...reading}=browser.sample(mark==='end');
    if(live)renderers=new Set(live);
    assert.ok(reading.count>=3 && reading.renderer.count>=1,'Incomplete process tree');
    if(mark) marks[mark]=reading;
    samples.push(reading);
  }
  async function handle(req,res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    if(req.headers.host!==base || !req.url.startsWith(path))return res.writeHead(404).end();
    const key=req.url.slice(path.length);
    const controller=key==='start';
    if(!controller && !sites.some((_,i)=>String(i)===key)) return res.writeHead(404).end();
    if(req.method==='GET')return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(
      '<!doctype html><link rel="icon" href="data:,"><title>Project</title><p>Opening project</p><script>'+script+'</script>');
    assert.equal(req.method,'POST');
    let body='';
    for await(const chunk of req) {
      body+=chunk;
      assert.ok(body.length<=1024,'Invalid size');
    }
    const event=JSON.parse(body);
    assert.equal(event.opener,false);
    assert.deepEqual(event.viewport,viewport);
    if(controller && event.phase==='ready') {
      assert.equal(phase,'starting');
      assert.equal(event.hidden,false);
      phase='settling';
      await sleep(20000);
      phase='loading';
      return res.end();
    }
    if(controller && next===urls.length && event.phase==='open') return res.end();
    assert.equal(phase,'loading');
    if(!controller) {
      assert.equal(event.phase,'ready');
      assert.equal(event.hidden,false,'Background staging page '+key);
      const loaded=Number(key);
      assert.equal(loaded,stage+1);
      assert.equal(loaded,next-1);
      stage=loaded;
      sample('site'+key);
      res.end(sites[loaded].url);
      await sleep(10000);
      return ready[loaded].resolve();
    }
    assert.equal(event.phase,'open');
    if(next)await ready[next-1].promise;
    if(!next) {
      assert.equal(event.hidden,false,'Hidden controller before first site');
      sample('start');
      interval=setInterval(()=>{try{sample();}catch(e){reject(e);}},400);
    }
    const url=urls[next++];
    if(next===urls.length)phase='editor';
    if(arc)browser.advance();
    res.end(arc?'native':url);
  }
  async function onEditor(event) {
    if(event.event==='error')throw Error(event.message);
    assert.equal(event.app,editor.app);
    const hash=validateStep(editor,event,engine.kind);
    if(event.event==='ready') {
      assert.equal(phase,'editor');
      assert.equal(next,sites.length+1);
      assert.equal(stage,sites.length-1);
      sample('loaded');
      phase='settle';
      // Let the common 80 second startup trace finish. The editor stays
      // visible while the five other sites and controller remain open.
      await sleep(20000);
      sample('idle');
      phase='idle';
      await sleep(60000);
      sample('edit');
      phase='editing';
      return;
    }
    assert.equal(phase,'editing');
    sample('end');
    clearInterval(interval);
    resolve({hash,count:editor.steps,lag:event.lag});
    return JSON.stringify({after:60000});
  }
  try {
    await mkdir(join(profile,'user'),{mode:0o700});
    local=await fixture(files,onEditor,reject);
    server.listen(0,'127.0.0.1');await once(server,'listening');
    base='127.0.0.1:'+server.address().port;
    const prefix='http://'+base+path;
    urls=[...sites.map((_,i)=>prefix+i),local.urls.at(-1)];
    signal.addEventListener('abort',abort,{once:true});
    deadline=setTimeout(()=>reject(Error(engine.name+' timed out at '+phase+' '+stage)),195000);
    browser=startBrowser({...engine,signal,profile,first:prefix+'start',more:urls,traceSite:true},reject);
    const edit=await promise;
    const log=join(profile,'load.json');
    const size=(await stat(log)).size;
    assert.ok(size<140*1048576,'Trace exceeded the 140 MiB reader limit');
    let data;
    try{data=JSON.parse(await readFile(log,'utf8'));}catch{throw Error('Unfinished startup trace');}
    assert.equal(renderers?.size,marks.end.renderer.count);
    const evidence=sites.map(site=>({name:site.name,...validateLoad(site,data.traceEvents??data,renderers)}));
    assert.ok(evidence.every(v=>v.paintMs>=0 && v.largestMs<=10000),'Late paint');
    return {name:engine.name,site:'Open project',edit,marks,samples,evidence};
  } finally {
    clearTimeout(deadline);clearInterval(interval);stop.abort();
    signal.removeEventListener('abort',abort);
    server.close();server.closeAllConnections();local?.close();
    await browser?.close();
    await rm(profile,{recursive:true,force:true,maxRetries:3});
  }
}

export function projectMetrics({samples,marks,edit}) {
  validateCounters(samples);
  const {start,loaded,idle,edit:begin,end}=marks;
  const sizes=(a,b)=>samples.filter(p=>p.ms>=a.ms && p.ms<=b.ms).map(p=>p.bytes/1048576);
  const ms=(a,b)=>b.ms-a.ms,cpu=(a,b)=>b.cpuMs-a.cpuMs;
  for(const [i,site] of sites.entries()) {
    const a=marks['site'+i], b=marks['site'+(i+1)]??loaded;
    assert.ok(ms(a,b)>=9990 && ms(a,b)<13000,'Bad navigation interval for '+site.name);
  }
  assert.ok(ms(loaded,idle)>=19990 && ms(loaded,idle)<=21000,'Unexpected settling duration');
  assert.ok(ms(idle,begin)>=59990 && ms(idle,begin)<=61000,'Unexpected idle duration');
  // The two Rust pages can share a renderer. This is a lower bound,
  // separate from the navigation and paint checks on all five documents.
  assert.ok(samples.filter(p=>p.ms>=idle.ms).every(p=>p.renderer.count>=sites.length+1),
    'Incomplete renderer set after loading the project');
  const editor=tasks.at(-1);
  assert.equal(edit.count,editor.steps);
  assert.equal(edit.hash,editor.hash);
  assert.ok(edit.lag.length===edit.count && edit.lag.every(Number.isFinite));
  assert.ok(ms(begin,end)>=(edit.count-1)*editor.period-5);
  return {loadMs:ms(start,loaded),loadCpuMs:cpu(start,loaded),peakMiB:Math.max(...sizes(start,loaded)),
    settleCpuMs:cpu(loaded,idle),
    idleMiB:median(sizes(idle,begin)),idleCpuMs:cpu(idle,begin),idleCorePct:100*cpu(idle,begin)/ms(idle,begin),
    editCpuMs:cpu(begin,end),editMs:ms(begin,end),editMiB:median(sizes(begin,end)),
    p95LagMs:edit.lag.toSorted((a,b)=>a-b)[Math.ceil(edit.count*.95)-1],wholeCpuMs:cpu(start,end)};
}

export function checkDocuments(first,current) {
  assert.equal(first.length,sites.length);
  assert.equal(current.length,sites.length);
  for(const [i,site] of sites.entries()) {
    assert.equal(first[i].name,site.name);
    assert.equal(current[i].name,site.name);
    assert.ok(Math.abs(current[i].bytes-first[i].bytes)<=first[i].bytes*0.01,
      site.name+' document size changed by more than 1%');
  }
}
