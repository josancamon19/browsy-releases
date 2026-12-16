import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {performanceCopy,desktopCopy} from '../scripts/performance-site.mjs';

const release=JSON.parse(await readFile('docs/comparison-trials.json','utf8'));
const desktop=JSON.parse(await readFile('docs/comparison-desktop.json','utf8'));
test('Safari timing uses all 18 real desktop trials on the second machine',()=>{
  const copy=desktopCopy(desktop);
  assert.equal(copy.SAFARI_DELTA,18);
  for(const value of ['4.47 s','4.50 s','5.45 s','Safari 27.2','Chrome 159'])
    assert.ok(copy.DESKTOP_BARS.includes(value),value);
  assert.doesNotMatch(copy.DESKTOP_BARS,/CPU|MiB/);
  assert.throws(()=>desktopCopy({...desktop,rounds:desktop.rounds.slice(1)}));
  assert.throws(()=>desktopCopy({...desktop,versions:{...desktop.versions,Browsy:'0.1.4'}}));
});
test('landing claim uses the four-round medians and the current stable Chrome',()=>{
  const copy=performanceCopy(release,'0.1.2');
  assert.match(copy.HIGHLIGHT,/14% less memory.*Chrome 159.*TypeScript/);
  assert.match(copy.TITLE,/14% less memory than Chrome 159/);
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

test('unmeasured releases attribute the old comparison to the measured version',()=>{
  assert.match(performanceCopy(release,'0.1.3').HIGHLIGHT,/0\.1\.2/);
});

test('an incomplete, unrelated or inconsistent comparison cannot carry the headline',()=>{
  for(const change of [
    data=>{data.revision='1'.repeat(40);},
    data=>{data.rounds=1;},
    data=>{data.browsers[2].version='126.0.0.0';},
    data=>{data.tests.find(t=>t.mode==='compiler').measurements.TypeScript.pop();},
    data=>{const t=data.tests.find(t=>t.mode==='compiler');for(const r of t.measurements.TypeScript)
      if(r[0]==='Browsy')r[t.columns.indexOf('medianMiB')]=1000;},
  ]) {
    const altered=structuredClone(release);
    change(altered);
    assert.throws(()=>performanceCopy(altered,'0.1.2'));
  }
});
