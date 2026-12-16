import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {performanceCopy,foregroundCopy,pairedMetrics,desktopTabsCopy,desktopTabsMetrics} from '../scripts/performance-site.mjs';

import {desktopReport} from '../scripts/desktop-report.mjs';
import {comparisonRelease,measuredRelease} from '../scripts/comparison-view.mjs';

const release=JSON.parse(await readFile('docs/history/0.1.2/comparison-trials.json','utf8'));
const archive=comparisonRelease('312d6bdde0637852b6c837cbe751366e4bcc611e','159.1.101.63');
const archivedCopy=report=>performanceCopy(report,archive);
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

test('the archived 0.1.6 TypeScript comparison retains the published medians',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-016.json','utf8'));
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

test('the headline matches the 0.1.9 TypeScript download and six complete rounds',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-release.json','utf8'));
  assert.equal(report.versions.Browsy,'0.1.9');
  assert.equal(report.browsyDmgSha256,'b98ffcc0efbf9c135ed05f3ab88c9df73bb5fdd0f90cc82e160d225d44ea7b43');
  assert.equal(report.rounds.length,6);
  const {medians,chrome,safari}=pairedMetrics(report);
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),(r.cpu/1000).toFixed(2),(r.elapsed/1000).toFixed(2)]),[
    ['Browsy','398.9','9.44','6.23'],
    ['Chrome 159','507.4','10.61','7.01'],
    ['Safari 27.2','315.7','11.43','7.98'],
  ]);
  assert.deepEqual(chrome.memory,{wins:6,percent:19});
  assert.deepEqual(chrome.cpu,{wins:4,percent:9});
  assert.deepEqual(chrome.elapsed,{wins:4,percent:4});
  assert.deepEqual(safari.memory,{wins:0,percent:-29});
  assert.deepEqual(safari.cpu,{wins:6,percent:9});
  assert.deepEqual(safari.elapsed,{wins:6,percent:18});
  const copy=foregroundCopy(report);
  assert.equal(copy.RELEASE_DECK,'Browsy 0.1.9 used less memory than Chrome in all six rounds.');
  assert.equal(copy.RELEASE_BASELINE,'Before the first timed edit, median memory was 262.8 MiB for Browsy, 392.0 MiB for Chrome and 293.3 MiB for Safari.');
  assert.equal(copy.RELEASE_CHROME_TIME,'finished 4% sooner');
  assert.equal(copy.RELEASE_CHROME_CPU,'9% less CPU time');
  assert.equal(copy.RELEASE_SAFARI_TIME,'finished 18% sooner');
  assert.equal(copy.RELEASE_SAFARI_CPU,'9% less CPU time');
  assert.equal(copy.RELEASE_SAFARI_MEMORY,'29% more memory');
  assert.equal(copy.RELEASE_LIGHTEST,'Safari used the least memory. ');
  assert.equal(copy.RELEASE_CPU_ROUNDS,'4 of 6 rounds');
  assert.equal(copy.RELEASE_TIME_ROUNDS,'4 of 6 rounds');
});

test('the archived 0.1.8 TypeScript comparison retains the published medians',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-018.json','utf8'));
  assert.equal(report.versions.Browsy,'0.1.8');
  assert.equal(report.browsyDmgSha256,'16034ac93fb942f31254dd37e0803f9001c1f551a593fe4d50dd727365919d66');
  assert.equal(report.rounds.length,6);
  const {medians,chrome,safari}=pairedMetrics(report);
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),(r.cpu/1000).toFixed(2),(r.elapsed/1000).toFixed(2)]),[
    ['Browsy','404.1','9.42','6.37'],
    ['Chrome 159','509.7','10.14','6.76'],
    ['Safari 27.2','308.7','9.53','7.00'],
  ]);
  assert.deepEqual(chrome.memory,{wins:6,percent:20});
  assert.deepEqual(chrome.cpu,{wins:3,percent:0});
  assert.deepEqual(chrome.elapsed,{wins:2,percent:-3});
  assert.deepEqual(safari.memory,{wins:0,percent:-30});
  assert.deepEqual(safari.cpu,{wins:3,percent:2});
  assert.deepEqual(safari.elapsed,{wins:5,percent:9});
  const copy=foregroundCopy(report);
  assert.equal(copy.RELEASE_DECK,'Browsy 0.1.8 used less memory than Chrome in all six rounds.');
  assert.equal(copy.RELEASE_BASELINE,'Before the first timed edit, median memory was 267.4 MiB for Browsy, 386.2 MiB for Chrome and 302.2 MiB for Safari.');
  assert.equal(copy.RELEASE_CHROME_TIME,'finished 3% later');
  assert.equal(copy.RELEASE_CHROME_CPU,'about the same CPU time');
  assert.equal(copy.RELEASE_SAFARI_TIME,'finished 9% sooner');
  assert.equal(copy.RELEASE_SAFARI_CPU,'2% less CPU time');
  assert.equal(copy.RELEASE_SAFARI_MEMORY,'30% more memory');
  assert.equal(copy.RELEASE_LIGHTEST,'Safari used the least memory. ');
});

test('the archived 0.1.7 TypeScript comparison retains the published medians',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-017.json','utf8'));
  const {medians,chrome,safari}=pairedMetrics(report);
  assert.equal(report.versions.Browsy,'0.1.7');
  assert.equal(report.browsyDmgSha256,'033348f5bd7d3193d06db7c7c18dccd40b99172343146a5835e391e234068653');
  assert.equal(report.rounds.length,6);
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),(r.cpu/1000).toFixed(2),(r.elapsed/1000).toFixed(2)]),[
    ['Browsy','403.3','11.22','7.47'],['Chrome 159','499.4','11.66','7.88'],['Safari 27.2','304.9','12.96','9.53'],
  ]);
  assert.deepEqual(chrome,{memory:{wins:6,percent:19},cpu:{wins:6,percent:5},elapsed:{wins:5,percent:4}});
  assert.deepEqual(safari,{memory:{wins:0,percent:-34},cpu:{wins:5,percent:19},elapsed:{wins:6,percent:27}});
  const copy=foregroundCopy(report);
  assert.equal(copy.RELEASE_DECK,'Browsy 0.1.7 used less memory than Chrome in all six rounds.');
  assert.equal(copy.RELEASE_CHROME_TIME,'finished 4% sooner');
  assert.equal(copy.RELEASE_CHROME_CPU,'5% less CPU time');
  assert.equal(copy.RELEASE_SAFARI_TIME,'finished 27% sooner');
  assert.equal(copy.RELEASE_SAFARI_MEMORY,'34% more memory');
  assert.equal(copy.RELEASE_SAFARI_CPU,'19% less CPU time');
  assert.equal(copy.RELEASE_BASELINE,
    'Before the first timed edit, median memory was 267.9 MiB for Browsy, 390.3 MiB for Chrome and 298.4 MiB for Safari.');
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

test('the archived 0.1.6 four-tab results retain phase boundaries and paired totals',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-016-tabs.json','utf8'));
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

test('the 0.1.9 four-tab results preserve the phase boundaries and paired totals',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-tabs.json','utf8'));
  assert.equal(report.versions.Browsy,'0.1.9');
  assert.equal(report.browsyDmgSha256,'b98ffcc0efbf9c135ed05f3ab88c9df73bb5fdd0f90cc82e160d225d44ea7b43');
  assert.equal(report.rounds.length,6);
  const {medians,chrome,safari}=desktopTabsMetrics(report);
  assert.deepEqual(medians.map(r=>[r.name,r.activeMemory.toFixed(1),r.memory.toFixed(1),r.idleCore.toFixed(2),
    r.endMemory.toFixed(1),r.resumedMemory.toFixed(1),(r.cpu/1000).toFixed(2)]),[
    ['Browsy','392.8','347.3','2.95','346.7','384.2','10.16'],
    ['Chrome 159','480.7','510.2','6.33','367.2','414.1','12.12'],
    ['Safari 27.2','296.1','368.8','0.67','363.9','389.8','14.88'],
  ]);
  assert.deepEqual(chrome.memory,{wins:6,percent:32});
  assert.deepEqual(chrome.endMemory,{wins:5,percent:5});
  assert.deepEqual(chrome.activeCPU,{wins:2,percent:-4});
  assert.deepEqual(chrome.idleCPU,{wins:6,percent:56});
  assert.deepEqual(chrome.resumedCPU,{wins:5,percent:32});
  assert.deepEqual(chrome.cpu,{wins:5,percent:16});
  assert.deepEqual(safari.memory,{wins:6,percent:5});
  assert.deepEqual(safari.endMemory,{wins:6,percent:5});
  assert.deepEqual(safari.activeCPU,{wins:6,percent:43});
  assert.deepEqual(safari.idleCPU,{wins:0,percent:-379});
  assert.deepEqual(safari.resumedCPU,{wins:5,percent:20});
  assert.deepEqual(safari.cpu,{wins:5,percent:33});
  const copy=desktopTabsCopy(report);
  assert.equal(copy.TABS_END_DELTA,'5% less memory than Chrome');
  assert.equal(copy.TABS_MEMORY_DELTA,'32% less memory');
  assert.equal(copy.TABS_CPU_DELTA,'16% less CPU time');
  assert.equal(copy.TABS_SAFARI_MEMORY,'5% less memory');
  assert.equal(copy.TABS_SAFARI_CPU,'33% less CPU time');
  assert.equal(copy.TABS_ACTIVE_CPU,'4% more CPU time');
  assert.equal(copy.TABS_IDLE_LEADER,'Safari had the lowest median CPU use during the pause.');
});

test('the archived 0.1.8 four-tab results retain phase boundaries and paired totals',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-018-tabs.json','utf8'));
  assert.equal(report.versions.Browsy,'0.1.8');
  assert.equal(report.browsyDmgSha256,'16034ac93fb942f31254dd37e0803f9001c1f551a593fe4d50dd727365919d66');
  assert.equal(report.rounds.length,6);
  const {medians,chrome,safari}=desktopTabsMetrics(report);
  assert.deepEqual(medians.map(r=>[r.name,r.activeMemory.toFixed(1),r.memory.toFixed(1),r.idleCore.toFixed(2),
    r.endMemory.toFixed(1),r.resumedMemory.toFixed(1),(r.cpu/1000).toFixed(2)]),[
    ['Browsy','392.9','347.2','3.19','345.8','381.7','10.55'],
    ['Chrome 159','484.2','507.3','6.17','361.7','403.4','11.86'],
    ['Safari 27.2','290.8','365.0','0.81','357.9','380.4','13.12'],
  ]);
  assert.deepEqual(chrome.memory,{wins:6,percent:31});
  assert.deepEqual(chrome.endMemory,{wins:4,percent:4});
  assert.deepEqual(chrome.activeCPU,{wins:3,percent:3});
  assert.deepEqual(chrome.idleCPU,{wins:6,percent:45});
  assert.deepEqual(chrome.resumedCPU,{wins:5,percent:17});
  assert.deepEqual(chrome.cpu,{wins:5,percent:12});
  assert.deepEqual(safari.memory,{wins:4,percent:4});
  assert.deepEqual(safari.endMemory,{wins:4,percent:3});
  assert.deepEqual(safari.activeCPU,{wins:6,percent:24});
  assert.deepEqual(safari.idleCPU,{wins:0,percent:-272});
  assert.deepEqual(safari.resumedCPU,{wins:5,percent:11});
  assert.deepEqual(safari.cpu,{wins:6,percent:14});
  const copy=desktopTabsCopy(report);
  assert.equal(copy.TABS_END_DELTA,'4% less memory than Chrome');
  assert.equal(copy.TABS_MEMORY_DELTA,'31% less memory');
  assert.equal(copy.TABS_CPU_DELTA,'12% less CPU time');
  assert.equal(copy.TABS_SAFARI_MEMORY,'4% less memory');
  assert.equal(copy.TABS_SAFARI_CPU,'14% less CPU time');
  assert.equal(copy.TABS_ACTIVE_CPU,'3% less CPU time');
  assert.equal(copy.TABS_IDLE_LEADER,'Safari had the lowest median CPU use during the pause.');
});

test('the archived 0.1.7 four-tab results retain phase boundaries and paired totals',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-017-tabs.json','utf8'));
  const {medians,chrome,safari}=desktopTabsMetrics(report);
  assert.equal(report.versions.Browsy,'0.1.7');
  assert.equal(report.browsyDmgSha256,'033348f5bd7d3193d06db7c7c18dccd40b99172343146a5835e391e234068653');
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),r.idleCore.toFixed(2),(r.cpu/1000).toFixed(2)]),[
    ['Browsy','348.5','3.37','12.43'],['Chrome 159','509.3','6.38','12.74'],['Safari 27.2','365.2','0.66','15.85'],
  ]);
  assert.deepEqual(medians.map(r=>r.endMemory.toFixed(1)),['347.0','351.4','365.9']);
  assert.deepEqual(chrome.memory,{wins:6,percent:31});
  assert.deepEqual(chrome.endMemory,{wins:5,percent:2});
  assert.deepEqual(chrome.cpu,{wins:5,percent:9});
  assert.deepEqual(chrome.activeCPU,{wins:3,percent:-2});
  assert.deepEqual(chrome.idleCPU,{wins:6,percent:51});
  assert.deepEqual(chrome.resumedCPU,{wins:5,percent:18});
  assert.deepEqual(safari.memory,{wins:4,percent:5});
  assert.deepEqual(safari.cpu,{wins:6,percent:24});
  assert.equal(safari.idleCore.wins,0);
  const copy=desktopTabsCopy(report);
  assert.equal(copy.TABS_MEMORY_DELTA,'31% less memory');
  assert.equal(copy.TABS_END_DELTA,'2% less memory than Chrome');
  assert.equal(copy.TABS_CPU_DELTA,'9% less CPU time');
  assert.equal(copy.TABS_SAFARI_MEMORY,'5% less memory');
  assert.equal(copy.TABS_SAFARI_CPU,'24% less CPU time');
  assert.equal(copy.TABS_ACTIVE_CPU,'2% more CPU time');
  assert.match(copy.TABS_FOOTPRINTS,/Chrome 159<\/th><td>477\.9<\/td><td>351\.4<\/td><td>414\.8<\/td>/);
  assert.equal(copy.TABS_TRIALS.split('\n').length,18);
  assert.equal(copy.TABS_ROWS.split('\n').length,3);
  assert.throws(()=>desktopTabsCopy({...report,rounds:report.rounds.slice(0,5)}));
});

const current=JSON.parse(await readFile('docs/comparison-trials.json','utf8'));
test('the M1 Max page and the public trial viewer use the same release',()=>{
  assert.equal(current.revision,measuredRelease.revision);
  const copy=performanceCopy(current);
  assert.equal(copy.MEASURED,measuredRelease.version);
  assert.equal(copy.MEASURED_ENGINE,measuredRelease.engine);
  for(const rows of [copy.SITE_ROWS,copy.SITE_CPU_ROWS,copy.SITE_PAINT_ROWS])
    assert.equal(rows.split('\n').length,5);
  assert.equal(copy.PROJECT_ROWS.split('\n').length,3);
  assert.ok(!('HIGHLIGHT' in copy));
  if(measuredRelease!==archive) {
    assert.throws(()=>performanceCopy(release));
    assert.throws(()=>archivedCopy(current));
  }
});

test('current TypeScript and Speedometer rows and leaders agree with the exported trials',()=>{
  const copy=performanceCopy(current);
  // Read the four observations directly, independently of the trial viewer and its median helper.
  function expected(mode,job,browsers) {
    const {columns,measurements}=current.tests.find(t=>t.mode===mode);
    return browsers.map(name=>{
      const rows=measurements[job].filter(row=>row[0]===name);
      assert.equal(rows.length,4);
      const middle=key=>{
        const column=columns.indexOf(key);
        assert.ok(column>=2,key);
        const values=rows.map(row=>row[column]).sort((a,b)=>a-b);
        return (values[1]+values[2])/2;
      };
      const {version}=current.browsers.find(b=>b.name===name);
      const label=name.startsWith('Chrome')?'Chrome '+version.split('.')[0]:name.split(' ')[0];
      const seconds=key=>(middle(key)/1000).toFixed(2)+' s';
      return [label,middle('medianMiB').toFixed(1)+' MiB',seconds('cpuMs'),
        mode==='compiler'?seconds('ms'):middle('score').toFixed(2)];
    });
  }
  const cells=html=>html.split('\n').map(row=>Array.from(row.matchAll(/<t[hd]\b[^>]*>([^<]+)</g),m=>m[1]));
  const browsers=['Browsy','ArcCore (engine only)','Chrome additional'];
  assert.deepEqual(cells(copy.WORK),expected('compiler','TypeScript',browsers));
  const scores=expected('speedometer','Speedometer 3.1',[...browsers,'Chrome']);
  assert.deepEqual(cells(copy.SPEED),scores);

  const best=Math.max(...scores.map(row=>Number(row[3])));
  const leaders=scores.filter(row=>Number(row[3])===best).map(row=>row[0]);
  if(leaders.length===scores.length)assert.match(copy.SPEED_LEAD,/All four median scores tied/);
  else {
    assert.match(copy.SPEED_LEAD,leaders.length===1?/had the highest median score/:/tied for the highest median score/);
    for(const [label] of scores)assert.equal(copy.SPEED_LEAD.includes(label),leaders.includes(label),label);
  }
});

test('the archived M1 Max measurements still describe the 0.1.2 build',()=>{
  const copy=archivedCopy(release);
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
  const copy=archivedCopy(release);
  assert.equal(copy.PROJECT_ROWS.split('\n').length,3);
  for(const rows of [copy.SITE_ROWS,copy.SITE_CPU_ROWS,copy.SITE_PAINT_ROWS])
    assert.equal(rows.split('\n').length,5);
  for(const site of ['Rust Vec','React Learn','GitHub source','Rust Playground','MDN Array.map'])
    assert.match(copy.SITE_ROWS,new RegExp(site));
  assert.match(copy.SITE_CPU_ROWS,/Rust Vec<\/th><td>0\.94<\/td><td>0\.88<\/td><td>0\.72/);
  assert.match(copy.SITE_PAINT_ROWS,/GitHub source<\/th><td>689<\/td><td>652<\/td><td>753/);
  assert.match(copy.SITE_ROWS,/299\.4<\/td><td>369\.0<\/td><td>327\.2/);
  assert.match(copy.SITE_ROWS,/249\.8<\/td><td>309\.4<\/td><td>279\.2/);
  assert.equal(copy.SITE_COMPARE,'Browsy used less memory than Chrome 159 on all five pages.');
  assert.equal(copy.FIRST_PAINT,'Chrome 159 reached first contentful paint sooner than Browsy on four of five pages.');
  const project=release.tests.find(j=>j.mode==='project');
  const projectRows=project.measurements['Open project'];
  for(const [i,app] of ['Browsy','Chrome additional','ArcCore (engine only)'].entries()) {
    const row=copy.PROJECT_ROWS.split('\n')[i];
    for(const key of ['idleMiB','editMiB','wholeCpuMs']) {
      const values=projectRows.filter(r=>r[0]===app).map(r=>r[project.columns.indexOf(key)]).sort((a,b)=>a-b);
      const value=(values[1]+values[2])/2;
      assert.ok(row.includes(key==='wholeCpuMs'?(value/1000).toFixed(2)+' s':value.toFixed(1)+' MiB'));
    }
  }
  for(const drop of ['sites','project']) {
    const partial={...release,tests:release.tests.filter(t=>t.mode!==drop)};
    assert.throws(()=>archivedCopy(partial));
  }
  const altered=structuredClone(release);
  const pages=altered.tests.find(job=>job.mode==='sites');
  for(const row of pages.measurements['React Learn'])
    if(row[0]==='Browsy')row[pages.columns.indexOf('medianMiB')]=800;
  assert.equal(archivedCopy(altered).SITE_COMPARE,'Browsy used less memory than Chrome 159 on four of five pages.');
  // ArcCore paints first in every trial. The text compares only Browsy and Chrome 159.
  readings(altered,'sites','paintMs',name=>name.startsWith('ArcCore')?50:name==='Browsy'?100:200);
  assert.equal(archivedCopy(altered).FIRST_PAINT,'Browsy reached first contentful paint sooner than Chrome 159 on all five pages.');
  for(const rows of Object.values(pages.measurements))
    for(const row of rows)row[pages.columns.indexOf('paintMs')]=row[0]==='Browsy'?199.9:200.2;
  assert.equal(archivedCopy(altered).FIRST_PAINT,
    'Browsy and Chrome 159 had the same median first contentful paint time on all five pages at the precision shown.');
  delete pages.measurements['MDN Array.map'];
  assert.throws(()=>archivedCopy(altered));
});

test('publication requires all six workloads and all 160 trials in the measured order',()=>{
  for(const [i,workload] of release.tests.entries()) {
    const missing=structuredClone(release);
    missing.tests.splice(i,1);
    assert.throws(()=>archivedCopy(missing),undefined,'Missing '+workload.mode);
    for(const name of Object.keys(workload.measurements)) {
      const partial=structuredClone(release);
      partial.tests[i].measurements[name].pop();
      assert.throws(()=>archivedCopy(partial),undefined,'Missing trial in '+name);
    }
  }
  const restart=data=>data.tests.find(t=>t.mode==='tabs' && t.warm);
  for(const change of [
    data=>{data.tests.push({...restart(data),warm:false,idleSeconds:30});},
    data=>{restart(data).idleSeconds=15;},
    data=>{restart(data).preparationSeconds=20;},
    data=>{restart(data).settleSeconds=15;},
    data=>{delete restart(data).initialViewportMismatches;},
    data=>{restart(data).measurements['Four tabs'].reverse();},
    data=>{
      const t=restart(data);
      t.columns.pop();
      for(const r of t.measurements['Four tabs'])r.pop();
    },
    data=>{data.tests.find(t=>t.mode==='compiler').measurements.TypeScript[0][4]=0;},
    data=>{
      const removed=data.browsers.pop();
      for(const t of data.tests)for(const [name,rows] of Object.entries(t.measurements))
        t.measurements[name]=rows.filter(r=>r[0]!==removed.name);
    },
    data=>{data.chip='Apple M2 Max';},
    data=>{data.macOS='15.7.4';},
  ]) {
    const altered=structuredClone(release);
    change(altered);
    assert.throws(()=>archivedCopy(altered),undefined,String(change));
  }
});

test('an unrelated or inconsistent comparison cannot supply comparison figures',()=>{
  for(const change of [
    data=>{data.revision='1'.repeat(40);},
    data=>{data.rounds=1;},
    data=>{data.browsers[2].version='126.0.0.0';},
    data=>{data.tests.find(t=>t.mode==='compiler').measurements.TypeScript.pop();},
  ]) {
    const altered=structuredClone(release);
    change(altered);
    assert.throws(()=>archivedCopy(altered));
  }
});

const template=await readFile('web/performance.html','utf8');
function m1Page(data) {
  const copy=archivedCopy(data);
  const start=template.indexOf('<section id="typescript">');
  assert.ok(start>0);
  return template.slice(start,template.indexOf('</main>')).replace(/@@(\w+)@@/g,(_,key)=>{
    assert.ok(Object.hasOwn(copy,key),'Missing performance text '+key);
    return copy[key];
  });
}

function readings(data,mode,metric,change) {
  const test=data.tests.find(t=>t.mode===mode);
  const col=test.columns.indexOf(metric);
  assert.ok(col>=2);
  for(const rows of Object.values(test.measurements))
    for(const r of rows)r[col]=change(r[0],r[1],r[col]);
}

test('the M1 Max page names the measured sources and describes the actual medians',()=>{
  const page=m1Page(release);
  assert.match(page,/Browsy 0\.1\.2 used 8% less memory than ArcCore and 14% less than Chrome 159/);
  assert.match(page,/less memory than both in all four rounds/);
  assert.match(page,/Chrome 159 had the highest median score/);
  assert.match(page,/Chrome 144<\/th><td>728\.1 MiB<\/td><td>25\.94 s<\/td><td>38\.59<\/td>/);
  assert.match(page,/Browsy 0\.1\.2 used 7% more memory than Chrome 159/);
  assert.match(page,/December 16, 2026/);
  assert.match(page,/hardware acceleration enabled/);
  assert.match(page,/set the offscreen viewport to 1,195 × 859/);
  assert.match(page,/ArcCore excludes Arc’s desktop interface, account and sync/);
  for(const {version} of release.browsers)assert.ok(page.includes(version));
});

test('the coding table excludes startup and the site selector names first contentful paint',()=>{
  const coding=m1Page(release).match(/<section id="coding">([\s\S]*?)<\/section>/)[1];
  assert.match(coding,/Editing<\/th><th scope="col">CPU time<\/th>/);
  assert.match(coding,/CPU time from opening the first site through the final edit, excluding browser startup/);
  assert.match(coding,/id="site-paint" aria-label="FCP \(first contentful paint\)"/);
  assert.match(coding,/<label for="site-paint"[^>]*>FCP<\/label>/);
});

test('an even split of page wins with a tie names both browsers',()=>{
  const data=structuredClone(release);
  const sites=data.tests.find(t=>t.mode==='sites');
  for(const [i,rows] of Object.values(sites.measurements).entries())for(const row of rows) {
    const delta=row[0]==='Browsy'?i-2:0;
    row[sites.columns.indexOf('medianMiB')]=400+delta;
    row[sites.columns.indexOf('paintMs')]=100+delta;
  }
  const page=m1Page(data);
  assert.match(page,/Browsy and Chrome 159 each used less memory on two of five pages/);
  assert.match(page,/Browsy and Chrome 159 each reached first contentful paint sooner on two of five pages/);
});

test('the page accepts a slower compiler and distinguishes medians from round wins',()=>{
  const data=structuredClone(release);
  readings(data,'compiler','ms',name=>name==='Browsy'?6000:4000);
  readings(data,'compiler','medianMiB',(name,n)=>name==='Browsy'?[500,320,345,355][n-1]:400);
  const mixed=m1Page(data);
  assert.match(mixed,/6\.00 s/);
  assert.match(mixed,/13% less memory than ArcCore/);
  assert.match(mixed,/3 of 4 rounds against ArcCore/);
  assert.doesNotMatch(mixed,/all four rounds/);
  readings(data,'compiler','medianMiB',name=>name==='Browsy'?500:400);
  const heavier=m1Page(data);
  assert.match(heavier,/25% more memory than ArcCore/);
  assert.match(heavier,/more memory than both in all four rounds/);
  assert.doesNotMatch(heavier,/-25%/);
});

test('a rounded TypeScript tie with one browser rules out a sweep in either direction',()=>{
  const data=structuredClone(release);
  for(const gap of [0.003,1]) {
    readings(data,'compiler','medianMiB',name=>name==='Browsy'?400.001:name==='Chrome additional'?400.001+gap:450);
    assert.equal(archivedCopy(data).TYPE_MEMORY,
      'Browsy 0.1.2 used 11% less memory than ArcCore and about as much memory as Chrome 159.');
    readings(data,'compiler','medianMiB',name=>name==='Browsy'?400.004:name.startsWith('ArcCore')?400.004-gap:350);
    assert.equal(archivedCopy(data).TYPE_MEMORY,
      'Browsy 0.1.2 used about as much memory as ArcCore and 14% more than Chrome 159.');
  }
});

test('a single round tied at the displayed memory precision precludes a TypeScript sweep',()=>{
  const data=structuredClone(release);
  for(const sign of [1,-1]) {
    readings(data,'compiler','medianMiB',(name,round)=>{
      if(name==='Browsy')return 400;
      return 400+sign*(name==='Chrome additional' && round===2?0.003:50);
    });
    const {TYPE_MEMORY}=archivedCopy(data);
    assert.match(TYPE_MEMORY,sign===1?/11% less memory than ArcCore/:/14% more memory than ArcCore/);
    assert.doesNotMatch(TYPE_MEMORY,/all four rounds|4 of 4/);
  }
});

test('Speedometer checks all four scores independently of memory and names any leader',()=>{
  for(const [name,label] of [['Chrome','Chrome 144'],['ArcCore (engine only)','ArcCore'],['Browsy','Browsy']]) {
    const data=structuredClone(release);
    readings(data,'speedometer','score',(browser,n,old)=>browser===name?60:old);
    readings(data,'speedometer','medianMiB',browser=>browser==='Browsy'?700:800);
    const page=m1Page(data);
    assert.ok(page.includes(label+' had the highest median score.'));
    assert.match(page,/Browsy 0\.1\.2 used 13% less memory than Chrome 159/);
    assert.doesNotMatch(page,/Where Chrome was faster|Chrome 159 had the highest/);
  }
});

test('ties and differences below display precision make no false winner claims',()=>{
  const data=structuredClone(release);
  for(const mode of ['compiler','speedometer','sites'])readings(data,mode,'medianMiB',()=>400);
  readings(data,'sites','paintMs',()=>100);
  readings(data,'speedometer','score',name=>name==='Chrome additional'?45.001:45);
  const page=m1Page(data);
  assert.match(page,/about as much memory as ArcCore/);
  assert.match(page,/same median memory use on all five pages/);
  assert.match(page,/same median first contentful paint time on all five pages/);
  assert.match(page,/All four median scores tied/);
  assert.doesNotMatch(page,/0%|less memory|more memory|had the highest|sooner on/);
  readings(data,'compiler','medianMiB',name=>name==='Browsy'?401:400);
  readings(data,'speedometer','score',name=>name.startsWith('Chrome')?50:45);
  readings(data,'sites','medianMiB',name=>name==='Browsy'?500:400);
  const changed=m1Page(data);
  assert.match(changed,/Chrome 144 and Chrome 159 tied/);
  assert.match(changed,/Chrome 159 used less memory than Browsy on all five pages/);
  assert.doesNotMatch(changed,/0% (more|less)/);
});
