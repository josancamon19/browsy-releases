import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {performanceCopy,foregroundCopy,pairedMetrics,desktopTabsCopy,desktopTabsMetrics} from '../scripts/performance-site.mjs';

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

test('the archived 0.1.4 measurements still reproduce the original six-round results',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-014.json','utf8'));
  const {medians,chrome,safari}=pairedMetrics(report);
  assert.equal(report.versions.Browsy,'0.1.4');
  assert.equal(report.browsyDmgSha256,'9cfa974c30c338385c8ce93c03dfc7fd6b411c35efa7d754cd02205af4fa0664');
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),(r.cpu/1000).toFixed(2),(r.elapsed/1000).toFixed(2)]),[
    ['Browsy','401.5','6.62','4.21'],['Chrome 159','507.9','7.24','4.44'],['Safari 27.2','361.6','7.52','4.94'],
  ]);
  assert.deepEqual(chrome,{memory:{wins:6,percent:21},cpu:{wins:5,percent:10},elapsed:{wins:5,percent:5}});
  assert.deepEqual(safari,{memory:{wins:0,percent:-11},cpu:{wins:6,percent:11},elapsed:{wins:6,percent:14}});
  const copy=foregroundCopy(report);
  assert.equal(copy.RELEASE_DECK,'Browsy 0.1.4 used less memory than Chrome in all six rounds.');
  assert.equal(copy.RELEASE_CHROME_TIME,'finished 5% sooner');
  assert.equal(copy.RELEASE_SAFARI_TIME,'finished 14% sooner');
  assert.equal(copy.RELEASE_SAFARI_MEMORY,'11% more memory');
  assert.equal(copy.RELEASE_SAFARI_CPU,'11% less CPU time');
});

test('the archived TypeScript comparison verifies the 0.1.5 download in each order',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-015.json','utf8'));
  const {medians,chrome,safari}=pairedMetrics(report);
  assert.equal(report.versions.Browsy,'0.1.5');
  assert.equal(report.browsyDmgSha256,'5fa71419ea37bba811fa54299bbd42386290c3d17c70a9985f8d3f69d27cd3ac');
  assert.equal(report.rounds.length,6);
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),(r.cpu/1000).toFixed(2),(r.elapsed/1000).toFixed(2)]),[
    ['Browsy','406.4','6.50','4.31'],['Chrome 159','512.6','6.72','4.31'],['Safari 27.2','354.9','8.17','5.17'],
  ]);
  assert.deepEqual(chrome,{memory:{wins:6,percent:21},cpu:{wins:4,percent:1},elapsed:{wins:3,percent:0}});
  assert.deepEqual(safari,{memory:{wins:0,percent:-15},cpu:{wins:6,percent:17},elapsed:{wins:6,percent:17}});
  const copy=foregroundCopy(report);
  assert.equal(copy.RELEASE_DECK,'Browsy 0.1.5 used less memory than Chrome in all six rounds.');
  assert.equal(copy.RELEASE_CHROME_TIME,'finished in about the same time');
  assert.equal(copy.RELEASE_CHROME_CPU,'1% less CPU time');
  assert.equal(copy.RELEASE_SAFARI_TIME,'finished 17% sooner');
  assert.equal(copy.RELEASE_SAFARI_MEMORY,'15% more memory');
  assert.equal(copy.RELEASE_SAFARI_CPU,'17% less CPU time');
  assert.equal(copy.RELEASE_BASELINE,
    'Before the first timed edit, median memory was 280.8 MiB for Browsy, 394.0 MiB for Chrome and 347.4 MiB for Safari.');
});

test('the homepage reports the signed-out TypeScript comparison of the 0.1.6 download',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-release.json','utf8'));
  const {medians,chrome,safari}=pairedMetrics(report);
  assert.equal(report.versions.Browsy,'0.1.6');
  assert.equal(report.browsyDmgSha256,'1945922ac77d9918bca258f362e35b86ec5b6e4aeb3b92320607b027501be527');
  assert.equal(report.rounds.length,6);
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),(r.cpu/1000).toFixed(2),(r.elapsed/1000).toFixed(2)]),[
    ['Browsy','400.9','7.03','4.48'],['Chrome 159','513.3','6.74','4.27'],['Safari 27.2','355.8','7.81','5.05'],
  ]);
  assert.deepEqual(chrome,{memory:{wins:6,percent:23},cpu:{wins:3,percent:-4},elapsed:{wins:3,percent:-3}});
  assert.deepEqual(safari,{memory:{wins:0,percent:-11},cpu:{wins:6,percent:12},elapsed:{wins:5,percent:13}});
  const copy=foregroundCopy(report);
  assert.equal(copy.RELEASE_DECK,'Browsy 0.1.6 used less memory than Chrome in all six rounds.');
  assert.equal(copy.RELEASE_CHROME_TIME,'finished 3% later');
  assert.equal(copy.RELEASE_CHROME_CPU,'4% more CPU time');
  assert.equal(copy.RELEASE_SAFARI_TIME,'finished 13% sooner');
  assert.equal(copy.RELEASE_SAFARI_MEMORY,'11% more memory');
  assert.equal(copy.RELEASE_SAFARI_CPU,'12% less CPU time');
  assert.equal(copy.RELEASE_BASELINE,
    'Before the first timed edit, median memory was 269.5 MiB for Browsy, 403.1 MiB for Chrome and 350.8 MiB for Safari.');
});

test('the archived 0.1.5 four-tab comparison distinguishes the pause from the complete task',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-015-tabs.json','utf8'));
  const {medians,chrome,safari}=desktopTabsMetrics(report);
  assert.equal(report.versions.Browsy,'0.1.5');
  assert.equal(report.browsyDmgSha256,'5fa71419ea37bba811fa54299bbd42386290c3d17c70a9985f8d3f69d27cd3ac');
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),r.idleCore.toFixed(2),(r.cpu/1000).toFixed(2)]),[
    ['Browsy','353.4','2.40','8.11'],['Chrome 159','508.4','4.88','9.10'],['Safari 27.2','509.1','0.48','12.12'],
  ]);
  assert.deepEqual(medians.map(r=>r.endMemory.toFixed(1)),['351.4','375.0','508.6']);
  assert.deepEqual(chrome.memory,{wins:6,percent:30});
  assert.deepEqual(chrome.cpu,{wins:5,percent:10});
  assert.deepEqual(chrome.activeCPU,{wins:2,percent:-7});
  assert.deepEqual(safari.memory,{wins:6,percent:31});
  assert.deepEqual(safari.cpu,{wins:6,percent:29});
  assert.equal(safari.idleCore.wins,0);
  const copy=desktopTabsCopy(report);
  assert.equal(copy.TABS_MEMORY_DELTA,'30% less memory');
  assert.equal(copy.TABS_CPU_DELTA,'10% less CPU time');
  assert.equal(copy.TABS_SAFARI_MEMORY,'31% less memory');
  assert.equal(copy.TABS_SAFARI_CPU,'29% less CPU time');
  assert.equal(copy.TABS_ACTIVE_CPU,'7% more CPU time');
  assert.match(copy.TABS_END,/351\.4 MiB for Browsy, 375\.0 MiB for Chrome and 508\.6 MiB for Safari/);
  assert.match(copy.TABS_FOOTPRINTS,/Chrome 159<\/th><td>480\.0<\/td><td>375\.0<\/td><td>415\.0<\/td>/);
  assert.equal(copy.TABS_TRIALS.split('\n').length,18);
  assert.equal(copy.TABS_ROWS.split('\n').length,3);
  assert.throws(()=>desktopTabsCopy({...report,rounds:report.rounds.slice(0,5)}));
});

test('the 0.1.6 four-tab comparison retains phase boundaries and paired totals',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-tabs.json','utf8'));
  const {medians,chrome,safari}=desktopTabsMetrics(report);
  assert.equal(report.versions.Browsy,'0.1.6');
  assert.equal(report.browsyDmgSha256,'1945922ac77d9918bca258f362e35b86ec5b6e4aeb3b92320607b027501be527');
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),r.idleCore.toFixed(2),(r.cpu/1000).toFixed(2)]),[
    ['Browsy','350.6','2.27','8.01'],['Chrome 159','505.9','4.72','9.54'],['Safari 27.2','508.4','0.45','11.87'],
  ]);
  assert.deepEqual(medians.map(r=>r.endMemory.toFixed(1)),['348.8','374.2','504.9']);
  assert.deepEqual(chrome.memory,{wins:6,percent:31});
  assert.deepEqual(chrome.endMemory,{wins:6,percent:7});
  assert.deepEqual(chrome.cpu,{wins:6,percent:20});
  assert.deepEqual(chrome.activeCPU,{wins:4,percent:10});
  assert.deepEqual(chrome.idleCPU,{wins:6,percent:53});
  assert.deepEqual(safari.memory,{wins:6,percent:31});
  assert.deepEqual(safari.cpu,{wins:6,percent:28});
  assert.equal(safari.idleCore.wins,0);
  const copy=desktopTabsCopy(report);
  assert.equal(copy.TABS_MEMORY_DELTA,'31% less memory');
  assert.equal(copy.TABS_CPU_DELTA,'20% less CPU time');
  assert.equal(copy.TABS_SAFARI_MEMORY,'31% less memory');
  assert.equal(copy.TABS_SAFARI_CPU,'28% less CPU time');
  assert.equal(copy.TABS_ACTIVE_CPU,'10% less CPU time');
  assert.match(copy.TABS_END,/348\.8 MiB for Browsy, 374\.2 MiB for Chrome and 504\.9 MiB for Safari/);
  assert.match(copy.TABS_FOOTPRINTS,/Chrome 159<\/th><td>478\.0<\/td><td>374\.2<\/td><td>413\.0<\/td>/);
  assert.equal(copy.TABS_TRIALS.split('\n').length,18);
  assert.equal(copy.TABS_ROWS.split('\n').length,3);
  assert.throws(()=>desktopTabsCopy({...report,rounds:report.rounds.slice(0,5)}));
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

test('each public coding page and the editor with reference tabs open have independent medians',()=>{
  const copy=performanceCopy(release);
  assert.equal(copy.PROJECT_ROWS.split('\n').length,3);
  assert.equal(copy.SITE_ROWS.split('\n').length,5);
  for(const site of ['Rust Vec','React Learn','GitHub source','Rust Playground','MDN Array.map'])
    assert.match(copy.SITE_ROWS,new RegExp(site));
  assert.match(copy.SITE_ROWS,/299\.4<\/td><td>369\.0<\/td><td>327\.2/);
  assert.match(copy.SITE_ROWS,/249\.8<\/td><td>309\.4<\/td><td>279\.2/);
  assert.equal(copy.SITE_COMPARE,'Browsy used less memory than Chrome 159 on all five pages.');
  assert.equal(copy.FIRST_PAINT,'Chrome 159 reached first contentful paint sooner on four of five pages.');
  const project=release.tests.find(j=>j.mode==='project');
  const readings=project.measurements['Open project'];
  for(const [i,app] of ['Browsy','Chrome additional','ArcCore (engine only)'].entries()) {
    const row=copy.PROJECT_ROWS.split('\n')[i];
    for(const key of ['idleMiB','editMiB','wholeCpuMs']) {
      const values=readings.filter(r=>r[0]===app).map(r=>r[project.columns.indexOf(key)]).sort((a,b)=>a-b);
      const value=(values[1]+values[2])/2;
      assert.ok(row.includes(key==='wholeCpuMs'?(value/1000).toFixed(2)+' s':value.toFixed(1)+' MiB'));
    }
  }
  for(const drop of ['sites','project']) {
    const partial={...release,tests:release.tests.filter(t=>t.mode!==drop)};
    assert.throws(()=>performanceCopy(partial));
  }
  const altered=structuredClone(release);
  const pages=altered.tests.find(job=>job.mode==='sites');
  for(const row of pages.measurements['React Learn'])
    if(row[0]==='Browsy')row[pages.columns.indexOf('medianMiB')]=800;
  assert.equal(performanceCopy(altered).SITE_COMPARE,'Browsy used less memory than Chrome 159 on four of five pages.');
  for(const rows of Object.values(pages.measurements))
    for(const row of rows)row[pages.columns.indexOf('paintMs')]=row[0]==='Browsy'?100:200;
  assert.equal(performanceCopy(altered).FIRST_PAINT,'Browsy reached first contentful paint sooner on all five pages.');
  delete pages.measurements['MDN Array.map'];
  assert.throws(()=>performanceCopy(altered));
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
