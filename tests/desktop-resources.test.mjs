import assert from 'node:assert/strict';
import {test} from 'node:test';
import {resources,checkResources} from '../scripts/desktop-resources.mjs';

function raw() {
  return Array.from({length:12},(_,i)=>({
    ms:1170+i*400+(i===11?-185:0),pressure:1,source:'coalition',
    count:7,helpers:3,renderers:3,bytes:264241152+i*16384,
    tasksStarted:10+Number(i>4),tasksExited:3+Number(i>4),cpuMs:7800+i*395,
  }));
}

test('desktop readings include departed work and trim startup time and CPU',()=>{
  const result=resources(raw(),4200);
  assert.equal(result.source,'coalition');
  assert.equal(result.intervalMs,400);
  assert.equal(result.cpuMs,4345);
  assert.equal(result.peakBytes,264241152+11*16384);
  assert.equal(result.medianBytes,264241152+5.5*16384);
  assert.deepEqual(result.samples[0],[0,0,264241152,3,3,10,3]);
  assert.deepEqual(result.samples.at(-1),[4215,4345,result.peakBytes,3,3,11,4]);
  assert.deepEqual(checkResources(JSON.parse(JSON.stringify(result)),4200),result);
});

test('reject incomplete, mixed or non-monotonic application measurements',()=>{
  for(const mutate of [
    s=>s[0].pressure=2,s=>s[3].cpuMs=1,s=>s[2].ms=s[1].ms,
    s=>s[1].renderers=0,s=>s[1].helpers=0,s=>s[1].tasksStarted--,s=>s[1].tasksExited++,
    s=>s[1].count++,s=>s[1].bytes=-1,s=>s[1].source='processes',s=>s.splice(4,2),
    s=>s.pop(),s=>s[5].cpuMs=NaN,s=>s[5].tasksStarted=s[5].tasksExited=1,
    s=>s[0].cpuMs=0,s=>s[0].bytes=1,s=>s[0].pressure=undefined,
  ]) {
    const data=raw();
    mutate(data);
    assert.throws(()=>resources(data,4200),undefined,String(mutate));
  }
});

test('verify aggregates against the samples and reject private fields in public evidence',()=>{
  for(const mutate of [
    r=>r.medianBytes++,r=>r.peakBytes++,r=>r.cpuMs++,r=>r.samples[0][0]=1,
    r=>r.samples[0][1]=1,r=>r.samples[0].push('private'),r=>r.private='hidden',
    r=>r.source='processes',r=>r.intervalMs=420,r=>r.samples[5][3]=0,
  ]) {
    const result=resources(raw(),4200);
    mutate(result);
    assert.throws(()=>checkResources(result,4200),undefined,String(mutate));
  }
});
