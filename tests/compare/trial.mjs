import assert from 'node:assert/strict';
import {startBrowser} from './process.mjs';
import {createHash} from 'node:crypto';
import {mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {temporaryProfile} from '../../scripts/agent.mjs';
import {fixture,tasks,viewport} from './fixture.mjs';

const digest=values=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
const continuedEditor={...tasks.at(-1),hash:'29c6b802efdcc944c97a8e09a76649caaeff109f2c9ea00212949f6be48678d8'};

// Give first-run component updates time on the disposable profile before
// restarting. Every measured launch still waits the same 20 seconds.
export function tabTiming(warm) {
  return {preparationMs:warm?150000:0,settle:20000};
}

export function checkPreparation(reading,target) {
  assert.equal(reading?.pressure,1,'Missing preparation reading or elevated memory pressure');
  const {ms,elapsedMs}=reading;
  assert.ok(Number.isFinite(ms) && Number.isFinite(elapsedMs) && ms>=elapsedMs && ms<=target+25000 &&
    elapsedMs>=target-10 && elapsedMs<=target+1000,'Unexpected preparation duration');
}

export function recordRetention(seen,{app,hidden,discarded,started},idleEnd) {
  assert.ok(Number.isSafeInteger(started) && started>=idleEnd,'Check overlapped idle measurement');
  assert.ok(tasks.some(t=>t.app===app) && !seen.has(app),'Unexpected page after idle');
  assert.equal(discarded,false,'Browser discarded a page');
  assert.equal(hidden,app!==continuedEditor.app,'Unexpected visibility after idle');
  seen.add(app);
  return seen.size===tasks.length;
}

export function validateStep(task,event,kind) {
  assert.equal(event.hidden,false,task.app+' must be visible');
  assert.deepEqual(event.viewport,viewport,'Page viewport changed');
  if(event.event==='ready') {
    assert.ok(Number.isFinite(event.paint) && event.paint>=0,'No first contentful paint');
    if(task.app==='inbox') {
      // Shields can mask the GPU name on subsequent launches. Require the
      // same WebGL caveat check and readback, without relaxing protection.
      assert.equal(event.accelerated,true);
      if(kind!=='browsy' || event.renderer!=='Brave')
        assert.match(event.renderer,/ANGLE Metal Renderer: Apple/);
    }
    return;
  }
  assert.equal(event.event,'done');
  assert.equal(event.values.length,task.steps);
  assert.ok(event.lag.length===task.steps && event.lag.every(Number.isFinite));
  assert.ok(event.elapsed>=(task.steps-1)*task.period-5,'Work finished before its last action');
  const hash=digest(event.values);
  assert.equal(hash,task.hash,task.app+' output differs from the reference');
  return hash;
}

export async function trial({name,kind,binary,meter,files,signal,warm=false,idle=15000,trace=false}) {
  signal.throwIfAborted();
  const {preparationMs,settle}=tabTiming(warm);
  const result={name,warm,preparationMs,settle,idle,steps:[],marks:{},samples:[]};
  const {promise,resolve,reject}=Promise.withResolvers();
  const hidden=new Set();
  const retained=new Set();
  const allRetained=Promise.withResolvers();
  let index=0,ready=false,session,browser,timer,deadline,idleEnd;
  const abort=()=>reject(signal.reason);
  const profile=await temporaryProfile();
  const home=join(profile,'user');
  const arc=kind==='arc-core';
  const stop=new AbortController();
  const sleep=ms=>pause(ms,undefined,{signal:stop.signal});
  function sample(mark) {
    const stats=browser.sample();
    if(mark) {
      assert.ok(stats.count>=3 && stats.renderer.count>=1,'Incomplete process tree');
      if(trace) console.error(name,mark,Math.round(stats.ms)+'ms',stats.count+' processes',
        Math.round(stats.bytes/1048576)+'MiB',Math.round(stats.cpuMs)+'ms CPU');
      result.marks[mark]=stats;
    }
    result.samples.push(stats);
  }
  async function measureIdle() {
    await sleep(1500);
    assert.deepEqual(hidden,new Set(tasks.slice(0,-1).map(task=>task.app)),'Wrong background tabs');
    sample('idle');
    await sleep(idle);
    sample('end');
    idleEnd=Date.now();
  }
  async function onEvent(event) {
    const {app}=event;
    if(event.event==='error') throw Error(app+': '+event.message);
    if(event.event==='visibility') {
      assert.ok(event.hidden && !hidden.has(app) && result.steps.some(step=>step.app===app),
        'Unexpected change in visibility for '+app);
      hidden.add(app);
      return;
    }
    if(event.event==='retained') {
      if(recordRetention(retained,event,idleEnd)) allRetained.resolve();
      if(app===continuedEditor.app) {
        await Promise.race([allRetained.promise,promise]);
        sample('resumed');
      }
      return;
    }
    if(index===tasks.length) {
      assert.ok(result.marks.resumed && app===continuedEditor.app && event.event==='done',
        'Editor resumed before all pages checked in');
      const hash=validateStep(continuedEditor,event,kind);
      sample('finished');
      clearInterval(timer);
      result.resume={hash,count:continuedEditor.steps,lag:event.lag,elapsed:event.elapsed};
      if(kind==='browsy') {
        await browser.verifySidebar();
        result.sidebarVerified=true;
      }
      resolve(result);
      return;
    }
    const task=tasks[index];
    assert.equal(task?.app,app,'Missing, extra or out-of-order tab');
    const hash=validateStep(task,event,kind);
    if(!ready) {
      assert.equal(event.event,'ready');
      ready=true;
      result.steps.push({app,paint:event.paint,firstViewport:event.firstViewport,viewport:event.viewport,
        readyMs:performance.now()-browser.start});
      if(index===0) {
        result.renderer=event.renderer;
        sample('first');
        await sleep(settle);
        sample(app);
      }
      return;
    }
    assert.equal(event.event,'done');
    Object.assign(result.steps[index],{hash,count:task.steps,lag:event.lag,elapsed:event.elapsed});
    ready=false;
    const next=tasks[++index];
    sample(next?.app??'worked');
    if(!next) void measureIdle().catch(reject);
    else if(arc) browser.advance();
    // A single delayed check per tab avoids polling or keeping a request
    // open while idle. Reject a run if any check starts before the end mark.
    const remaining=tasks.slice(index).reduce((ms,t)=>ms+t.steps*t.period,0);
    return JSON.stringify({next:!arc && next?session.urls[index]:null,after:remaining+idle+5500});
  }

  function launch(first,restore=false) {
    browser=startBrowser({name,kind,binary,meter,signal,profile,first,restore,more:session.urls.slice(1)},reject);
  }

  try {
    await mkdir(home,{mode:0o700});
    session=await fixture(files,onEvent,reject);
    signal.addEventListener('abort',abort,{once:true});
    if(warm) {
      // Let each vendor initialize a new profile, then stop the whole app.
      // Restore Browsy's previous tab instead of adding a duplicate.
      launch(session.setup);
      deadline=setTimeout(()=>reject(Error('Profile did not initialize')),preparationMs+25000);
      await Promise.race([session.primed,promise]);
      // startBrowser checks pressure every second until the first sample.
      // A single timer keeps that sampler's own cost out of the fixed delay.
      const started=performance.now();
      await Promise.race([sleep(preparationMs),promise]);
      const elapsedMs=performance.now()-started;
      result.preparation={...browser.sample(),elapsedMs};
      checkPreparation(result.preparation,preparationMs);
      clearTimeout(deadline);
      await browser.close();
      browser=null;
      assert.equal(session.visits,1,'Setup opened more than one tab');
    }
    launch(warm?session.setup:session.urls[0],warm && kind==='browsy');
    deadline=setTimeout(()=>reject(Error(name+' timed out at '+(tasks[index]?.app??'idle')+
      '. Completed '+result.steps.length+' paints. '+browser.diagnostics)),settle+idle+60000);
    timer=setInterval(()=>{try{sample();}catch(e){reject(e);}},400);
    await promise;
    assert.equal(session.visits,warm?2:0,'Unexpected setup or restored tabs');
    return result;
  } finally {
    stop.abort();
    clearTimeout(deadline);
    clearInterval(timer);
    signal.removeEventListener('abort',abort);
    session?.close();
    await browser?.close();
    await rm(profile,{recursive:true,force:true,maxRetries:3});
  }
}
