import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {performanceCopy,foregroundCopy,pairedMetrics} from '../scripts/performance-site.mjs';

import {desktopReport} from '../scripts/desktop-report.mjs';
const release=JSON.parse(await readFile('docs/comparison-trials.json','utf8'));
const desktop=JSON.parse(await readFile('docs/comparison-desktop.json','utf8'));
test('the archived foreground timings remain verifiable separately from the new sample',()=>{
  const {rounds,...shared}=desktop;
  const archived=rounds.map((trials,i)=>({...shared,round:i+1,trials}));
  assert.deepEqual(desktopReport(archived),desktop);
  assert.throws(()=>foregroundCopy(desktop));
  assert.throws(()=>desktopReport(archived.slice(1)));
});

test('the published six-round results back each desktop claim',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-release.json','utf8'));
  const {medians,chrome,safari}=pairedMetrics(report);
  assert.equal(report.versions.Browsy,'0.1.4');
  assert.equal(report.browsyDmgSha256,'9cfa974c30c338385c8ce93c03dfc7fd6b411c35efa7d754cd02205af4fa0664');
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),(r.cpu/1000).toFixed(2),(r.elapsed/1000).toFixed(2)]),[
    ['Browsy','401.5','6.62','4.21'],['Chrome 159','507.9','7.24','4.44'],['Safari 27.2','361.6','7.52','4.94'],
  ]);
  assert.deepEqual(chrome,{memory:{wins:6,percent:21},cpu:{wins:5,percent:10},elapsed:{wins:5,percent:5}});
  assert.deepEqual(safari,{memory:{wins:0,percent:-11},cpu:{wins:6,percent:11},elapsed:{wins:6,percent:14}});
  const copy=foregroundCopy(report);
  assert.equal(copy.RELEASE_WINS,'all six rounds');
  assert.equal(copy.RELEASE_CHROME_TIME,'finished 5% sooner');
  assert.equal(copy.RELEASE_SAFARI_TIME,'finished 14% sooner');
  assert.equal(copy.RELEASE_SAFARI_MEMORY,'11% more memory');
  assert.equal(copy.RELEASE_SAFARI_CPU,'11% less CPU time');
});

test('the M1 Max measurements name the older build and stay off the homepage',()=>{
  const copy=performanceCopy(release);
  assert.equal(copy.MEASURED,'0.1.2');
  assert.equal(copy.LOCAL_DELTA,14);
  assert.equal(copy.ARC_SAVING,8);
  assert.ok(!('HIGHLIGHT' in copy));
  assert.match(copy.WORK,/388\.5 MiB/);
  assert.match(copy.WORK,/450\.8 MiB/);
  assert.match(copy.WORK,/421\.0 MiB/);
  assert.match(copy.WORK,/ArcCore/);
  assert.match(copy.SPEED,/39\.95/);
  assert.match(copy.SPEED,/43\.89/);
  assert.match(copy.SPEED,/42\.15/);
  assert.match(copy.WORK,/4\.16 s|4\.17 s/);
  assert.match(copy.WORK,/4\.15 s/);
  assert.doesNotMatch(JSON.stringify(copy),/Chrome additional|\bfastest\b|<script|style="/);
});

test('an incomplete, unrelated or inconsistent comparison cannot supply comparison figures',()=>{
  for(const change of [
    data=>{data.revision='1'.repeat(40);},
    data=>{data.rounds=1;},
    data=>{const t=data.tests.find(t=>t.mode==='speedometer');for(const r of t.measurements['Speedometer 3.1'])
      if(r[0]==='ArcCore (engine only)')r[t.columns.indexOf('score')]=60;},
    data=>{const t=data.tests.find(t=>t.mode==='speedometer');for(const r of t.measurements['Speedometer 3.1'])
      if(r[0]==='Browsy')r[t.columns.indexOf('medianMiB')]=700;},
    data=>{data.browsers[2].version='126.0.0.0';},
    data=>{data.tests.find(t=>t.mode==='compiler').measurements.TypeScript.pop();},
    data=>{const t=data.tests.find(t=>t.mode==='compiler');for(const r of t.measurements.TypeScript)
      if(r[0]==='Browsy')r[t.columns.indexOf('medianMiB')]=1000;},
  ]) {
    const altered=structuredClone(release);
    change(altered);
    assert.throws(()=>performanceCopy(altered));
  }
});
