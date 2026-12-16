// The browser and its out-of-process services, including Safari WebKit
// helpers, must account for the entire macOS resource coalition.
import assert from 'node:assert/strict';
import {median} from '../tests/compare/results.mjs';

export const intervalMs=400;
export const maxReadingMs=120;
const columns=['ms','cpuMs','bytes','renderers','helpers','tasksStarted','tasksExited'];
const rounded=n=>Math.round(n*1000)/1000;

function summarize(samples,elapsedMs) {
  assert.ok(Number.isFinite(elapsedMs) && elapsedMs>0 && samples.length>=4 &&
    samples.length<=256,'Incomplete desktop resource samples');
  for(const [index,row] of samples.entries()) {
    assert.ok(Array.isArray(row) && row.length===columns.length && row.every(Number.isFinite),
      'Invalid sample format');
    const [ms,cpuMs,bytes,renderers,helpers,started,exited]=row;
    assert.ok(row.slice(2).every(Number.isSafeInteger) && bytes>=1048576 && bytes<=2**40 &&
      renderers>=1 && helpers>=1 && exited>=0 && started-exited===1+renderers+helpers &&
      started>=0 && started<=1000000,'Incomplete browser resource coalition');
    if(index===0) {
      assert.ok(ms===0 && cpuMs===0,'Expected offsets from the first reading');
      continue;
    }
    const prior=samples[index-1];
    const delta=ms-prior[0];
    assert.ok(delta>0 && delta<intervalMs*1.8 &&
      (index===samples.length-1 || delta>intervalMs/2),'Missed resource sample');
    assert.ok(started>=prior[5] && exited>=prior[6] &&
      cpuMs>=prior[1] && cpuMs-prior[1]<=delta*16+10,'Invalid application counter');
  }
  const [ms,cpuMs]=samples.at(-1);
  assert.ok(ms>=elapsedMs-10 && ms<=elapsedMs+180 && cpuMs>0,
    'Resource coverage differs from the visible work');
  const bytes=samples.map(row=>row[2]);
  return {source:'coalition',intervalMs,cpuMs,medianBytes:median(bytes),
    peakBytes:Math.max(...bytes),columns,samples};
}

export function resources(raw,elapsedMs) {
  const rows=raw.map(s=>{
    assert.ok(s.source==='coalition' && s.pressure===1 &&
      s.count===1+s.renderers+s.helpers && s.cpuMs>0 && s.ms>=0,
      'Require complete application counters with normal pressure');
    return [rounded(s.ms-raw[0].ms),rounded(s.cpuMs-raw[0].cpuMs),
      s.bytes,s.renderers,s.helpers,s.tasksStarted,s.tasksExited];
  });
  return summarize(rows,elapsedMs);
}

export function checkResources(result,elapsedMs) {
  const expected=summarize(result.samples,elapsedMs);
  assert.deepEqual(result,expected,'Unexpected resource fields or aggregates');
  return expected;
}
