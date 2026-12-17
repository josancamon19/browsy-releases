import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {codingCopy,engineCopy,performanceCopy,siteRepeatCopy,foregroundCopy,pairedMetrics,desktopTabsCopy,desktopTabsMetrics} from '../scripts/performance-site.mjs';

import {desktopReport} from '../scripts/desktop-report.mjs';
import {prepareCodingPage,prepareEnginePage,prepareSiteRepeatPage} from '../scripts/prepare-benchmark.mjs';
import {comparisonRelease,measuredRelease,prepare,siteStudy} from '../scripts/comparison-view.mjs';

const frameworks=JSON.parse(await readFile('docs/comparison-engines.json','utf8'));

test('the Arc and Dia engine table reproduces all 32 separate TypeScript trials',()=>{
  const [test]=frameworks.tests;
  assert.equal(test.measurements.TypeScript.length,32);
  const copy=engineCopy(frameworks);
  assert.equal(copy.ARC_APP,'1.177.0');
  assert.equal(copy.DIA_APP,'1.62.0');
  assert.equal(copy.ENGINES_CHROME,'159.0.8154.108');
  assert.equal(copy.ENGINES_ARCCORE,'159.0.8154.59');
  assert.equal(copy.ENGINES_CHIP,'Apple M1 (Virtual)');
  assert.equal(copy.ENGINES_MAC,'15.8.3');
  assert.equal(copy.ENGINES_SUMMARY,'Across eight rounds, Browsy 0.1.13 used 7% less memory than Arc’s engine and 7% less than Dia’s engine.');
  const labels=['Browsy','Chrome 159','Arc engine','Dia engine'];
  const medians=frameworks.browsers.map(({name},i)=>{
    const trials=test.measurements.TypeScript.filter(row=>row[0]===name);
    assert.equal(trials.length,8);
    const get=key=>{
      const sorted=trials.map(row=>row[test.columns.indexOf(key)]).sort((a,b)=>a-b);
      return (sorted[3]+sorted[4])/2;
    };
    const cpu=(get('cpuMs')/1000).toFixed(2),elapsed=(get('ms')/1000).toFixed(2);
    return '<tr><th scope="row">'+labels[i]+'</th><td>'+get('medianMiB').toFixed(1)+
      ' MiB</td><td>'+cpu+' s</td><td>'+elapsed+' s</td></tr>';
  });
  assert.deepEqual(copy.ENGINES_ROWS.split('\n'),medians);
});

test('engine results keep their original release and Chrome patch',async()=>{
  const earlier=JSON.parse(await readFile('docs/comparison-0110-engines.json','utf8'));
  const previous=JSON.parse(await readFile('docs/comparison-0111-engines.json','utf8'));
  for(const [report,version,chrome] of [
    [earlier,'0.1.10','159.0.8154.59'],[previous,'0.1.11','159.0.8154.108'],[frameworks,'0.1.13','159.0.8154.108']
  ]){
    const {engines}=prepare(report,{requireOrder:true});
    assert.equal(engines[0].name,'Browsy '+version);
    assert.equal(engines[1].version,chrome);
  }
  for(const report of [earlier,previous])assert.throws(()=>engineCopy(report),/source for the engine comparison/);
  const mixed=structuredClone(frameworks);
  mixed.browsers[1].version=earlier.browsers[1].version;
  assert.throws(()=>engineCopy(mixed),/Chrome build for the engine comparison/);
});

test('the engine comparison rejects incomplete, reordered or substituted builds',()=>{
  const invalid=(change,pattern)=>{
    const d=structuredClone(frameworks);
    change(d,d.tests[0].measurements.TypeScript);
    assert.throws(()=>engineCopy(d),pattern);
  };
  invalid(d=>d.revision='a'.repeat(40),/source for the engine comparison/);
  invalid(d=>d.chip='Apple M1 Max',/host for the engine comparison/);
  invalid(d=>d.macOS='15.7.3',/macOS for the engine comparison/);
  invalid(d=>d.engineSources.diaCDHash=d.engineSources.arcCDHash,/framework sources/);
  invalid((d,rows)=>rows.pop(),/Missing trials/);
  invalid((d,rows)=>[rows[1],rows[2]]=[rows[2],rows[1]],/balanced/);
  invalid((d,rows)=>rows[1][5]=0,/Invalid engine measurement/);
  invalid((d,rows)=>rows[2][3]=0,/Invalid engine measurement/);
});

test('the engine summary follows both signs and gives rounded ties equal weight',()=>{
  const d=structuredClone(frameworks);
  const summary=memory=>{
    for(const row of d.tests[0].measurements.TypeScript) {
      const i=d.browsers.findIndex(b=>b.name===row[0]);
      row[4]=memory[i];
      row[5]=Math.max(row[4],row[5]);
    }
    return engineCopy(d).ENGINES_SUMMARY;
  };
  assert.match(summary([120,99,150,100]),/20% less memory than Arc’s engine and 20% more than Dia’s engine/);
  assert.match(summary([120,99,100,150]),/20% more memory than Arc’s engine and 20% less than Dia’s engine/);
  assert.match(summary([120,99,120.01,119.99]),/about as much memory as both engines/);
});

const coding=JSON.parse(await readFile('docs/comparison-coding.json','utf8'));

test('the coding viewer compares the Chrome download and keeps the three workloads separate',async()=>{
  const {jobs,engines,comparator,siteVisit}=prepare(coding,{requireOrder:true});
  assert.deepEqual(jobs.map(j=>j.name),['Open project','Rust Vec','React Learn','GitHub source','Rust Playground',
    'MDN Array.map','Speedometer 3.1']);
  assert.deepEqual(engines.map(e=>e.name),['Browsy 0.1.13','Chrome 158','Chrome 159','ArcCore (engine only)']);
  assert.equal(comparator,1);
  assert.equal(siteVisit,undefined);
  assert.deepEqual(jobs.map(j=>j.firstVisitor),[undefined,...[0,1,2,3,0].map(i=>engines[i].name),undefined]);
  const copy=codingCopy(coding);
  assert.equal(copy.CODING_ARC,'159.0.8154.59');
  assert.equal(copy.CODING_CHROME,'159.0.8154.108');
  assert.equal(copy.CODING_INSTALLED,'158.0.8127.108');
  assert.equal(copy.CODING_MEMORY,'3% less memory');
  assert.equal(copy.CODING_CPU,'9% less CPU time');
  // Pin the displayed medians from the three verified downloads. The
  // summary puts the newer Chrome before the runner's installed version.
  const table=html=>html.split('\n').map(row=>[...row.matchAll(/<t[dh](?: scope="row")?>([^<]+)<\/t[dh]>/g)].map(m=>m[1]));
  assert.deepEqual(table(copy.CODING_ROWS),[
    ['Browsy','827.0 MiB','893.5 MiB','18.76 s'],
    ['Chrome 159','854.8 MiB','923.2 MiB','20.68 s'],
    ['Chrome 158','872.0 MiB','979.0 MiB','17.73 s'],
    ['Arc engine','741.5 MiB','821.9 MiB','17.48 s'],
  ]);
  assert.deepEqual([...copy.CODING_VISITS.matchAll(/>([^<>]+)<[/]a>/g)].map(m=>m[1]),[
    '−20%','+29%','+24%',
    '−13%','−3%','+21%',
    '−16%','−2%','+34%',
    '−20%','−1%','+19%',
    '−18%','+8%','+15%',
  ]);
  assert.equal(copy.CODING_PAGES,'Browsy used 13% to 20% less memory than Chrome 159 on all five pages. '+
    'Browsy used less CPU time than Chrome 159 on three of five pages. '+
    'Chrome 159 reached first contentful paint sooner than Browsy on all five pages.');
  assert.equal(copy.CODING_PAIRS,'We also compared visits to the same page in the same round. '+
    'Out of 20 pairs, Browsy used less memory in 20, used less CPU time in 6 and painted first in 9.');
  assert.equal(copy.CODING_SPEED,'/trials/coding/#Speedometer%203.1/score');
  assert.deepEqual(table(copy.CODING_SCORES),[
    ['Browsy','20.96','728.2 MiB','42.28 s'],
    ['Chrome 159','21.06','685.2 MiB','45.57 s'],
    ['Chrome 158','20.36','653.8 MiB','46.14 s'],
    ['Arc engine','19.93','689.1 MiB','40.95 s'],
  ]);
  assert.equal(copy.CODING_WEB_MEMORY,'6% more memory');
  assert.equal(copy.CODING_WEB_CPU,'7% less CPU time');
  assert.equal(copy.CODING_EDITOR,'/trials/coding/#Open%20project/editMiB');
  const html=await prepareCodingPage(coding,'1.2.3');
  assert.match(html,/Coding and web apps/);
  assert.match(html,/src="\/trials\/comparison\.js"/);
  assert.equal(html.split('/browsy.png?v=1.2.3"').length,3);
  assert.doesNotMatch(html,/id="visit-link"|<style>|<script>|https?:\/\/|@@/);
  const data=JSON.parse(html.match(/<script type="application\/json" id="report">([\s\S]+?)<\/script>/)[1]);
  assert.deepEqual(data,prepare(coding));
  await assert.rejects(prepareCodingPage(coding,'broken'),/Invalid browser version/);
});

test('coding page rankings agree with the percentages displayed even near a tie',()=>{
  const trial=structuredClone(coding);
  const summary=(a,b)=>{
    readings(trial,'sites','cpuMs',name=>name==='Browsy'?a:b);
    return codingCopy(trial);
  };
  const lower=summary(496,504);
  assert.match(lower.CODING_PAGES,/Browsy used less CPU time than Chrome 159 on all five pages/);
  assert.match(lower.CODING_VISITS,/>−2%<[/]a>/);
  const higher=summary(504,496);
  assert.match(higher.CODING_PAGES,/Chrome 159 used less CPU time than Browsy on all five pages/);
  const tie=summary(1004,1006);
  assert.match(tie.CODING_PAGES,/same median CPU time on all five pages at the precision shown/);
  assert.match(tie.CODING_VISITS,/>0%<[/]a>/);
  assert.match(tie.CODING_PAIRS,/less CPU time in 20 /);
  readings(trial,'sites','cpuMs',()=>1004);
  assert.match(codingCopy(trial).CODING_PAIRS,/less CPU time in 0 /);
  readings(trial,'sites','medianMiB',name=>name==='Browsy'?120:100);
  const reverse=codingCopy(trial);
  assert.match(reverse.CODING_PAGES,/Chrome 159 used less memory than Browsy on all five pages/);
  assert.match(reverse.CODING_VISITS,/>[+]20%<[/]a>/);
  readings(trial,'sites','medianMiB',name=>name==='Browsy'?99.6:100);
  assert.match(codingCopy(trial).CODING_PAGES,/same median memory use on all five pages/);
});

test('the coding comparison rejects mixed builds, bad page loads, missing edits and miscounted CPU',async()=>{
  for(const mutate of [
    d=>d.revision='a'.repeat(40),d=>d.browsers[0].version='159.1.101.63',
    d=>d.browsers[1].version='144.0.0.0',d=>d.browsers[2].version='159.0.8154.59',
    d=>d.browsers[3].version='159.0.8154.108',d=>d.chip='Apple M1 Max',d=>d.macOS='15.7.3',
    d=>d.tests.reverse(),d=>d.tests.pop(),d=>d.tests[1].siteOrder=undefined,
    (d,editor)=>editor.reverse(),(d,editor)=>editor.pop(),(d,editor)=>editor[0][13]++,
    (d,editor)=>editor[0][8]++,(d,editor)=>editor[1][10]=1,(d,editor)=>editor[2][11]=0,
    (d,editor)=>editor[0][2]=96000,(d,editor)=>editor[0][10]=96000,
    (d,editor)=>editor[0][12]=editor[0][10]+1,
    d=>d.tests[2].measurements['Speedometer 3.1'][1][6]=0,
    d=>d.tests[2].measurements['Speedometer 3.1'][0][5]=1,
    d=>d.tests[2].measurements['Speedometer 3.1'][2][7]=180000,
    (d,editor,pages)=>pages['Rust Vec'][0][8]=1,(d,editor,pages)=>pages['Rust Playground'][0][9]=1,
    (d,editor,pages)=>pages['MDN Array.map'].pop(),(d,editor,pages)=>pages['React Learn'].reverse(),
  ]) {
    const changed=structuredClone(coding);
    mutate(changed,changed.tests[0].measurements['Open project'],changed.tests[1].measurements);
    await assert.rejects(prepareCodingPage(changed,'1.2.3'),String(mutate));
  }
  assert.throws(()=>siteRepeatCopy(coding));
  assert.throws(()=>engineCopy(coding));
});

const release=JSON.parse(await readFile('docs/history/0.1.2/comparison-trials.json','utf8'));

test('the second viewer reuses the main charts and requires the verified engine study',async()=>{
  const html=await prepareEnginePage(frameworks,'1.2.3');
  assert.match(html,/href="\/trials\/comparison\.css"/);
  assert.match(html,/src="\/trials\/comparison\.js"/);
  assert.equal(html.split('/browsy.png?v=1.2.3"').length,3);
  assert.doesNotMatch(html,/<style>|<script>|https?:\/\/|@@/);
  const data=JSON.parse(html.match(/<script type="application\/json" id="report">([\s\S]+?)<\/script>/)[1]);
  assert.deepEqual(data,prepare(frameworks));
  assert.equal(data.jobs.length,1);
  assert.equal(data.jobs[0].preferred,'medianMiB');
  assert.equal(data.engines[data.comparator+1].name,'Arc (engine only)');
  assert.equal(data.jobs[0].metrics.find(m=>m.key==='cpuMs').series[3].values.length,8);
  for(const change of [
    d=>d.revision='f'.repeat(40), d=>d.rounds=4, d=>d.tests[0].measurements.TypeScript.pop(),
    d=>d.engineSources.diaCDHash=d.engineSources.arcCDHash, d=>delete d.engineSources
  ]) {
    const other=structuredClone(frameworks);
    change(other);
    await assert.rejects(prepareEnginePage(other,'1.2.3'));
  }
  await assert.rejects(prepareEnginePage(frameworks,'bad-version'),/Invalid browser version/);
  await assert.rejects(prepareEnginePage(release,'1.2.3'));
});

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

test('the desktop TypeScript headline follows the measured 0.1.13 disk image',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-release.json','utf8'));
  assert.equal(report.versions.Browsy,'0.1.13');
  assert.equal(report.versions.framework,'159.1.101.66');
  assert.equal(report.browsyDmgSha256,'2e82b132ab957e0ef239b852d1b352719daf417d65b63f8e4689cec2cafec715');
  assert.equal(report.rounds.length,6);
  const {medians,chrome,safari,data}=pairedMetrics(report);
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),(r.cpu/1000).toFixed(2),(r.elapsed/1000).toFixed(2)]),[
    ['Browsy','408.1','10.92','7.19'],
    ['Chrome 159','511.7','10.49','7.09'],
    ['Safari 27.2','310.9','11.66','8.46'],
  ]);
  assert.deepEqual(chrome.memory,{wins:6,percent:20});
  assert.deepEqual(chrome.cpu,{wins:3,percent:0});
  assert.deepEqual(chrome.elapsed,{wins:3,percent:-1});
  assert.deepEqual(safari.memory,{wins:0,percent:-32});
  assert.deepEqual(safari.cpu,{wins:4,percent:14});
  assert.deepEqual(safari.elapsed,{wins:4,percent:20});
  assert.equal(data.filter(({Browsy,Chrome,Safari})=>
    Safari.memory<Math.min(Browsy.memory,Chrome.memory)).length,6);
  const copy=foregroundCopy(report);
  assert.equal(copy.RELEASE_DECK,'Browsy 0.1.13 used less memory than Chrome in all six rounds.');
  assert.equal(copy.RELEASE_BASELINE,'Before the first timed edit, median memory was 269.2 MiB for Browsy, 388.2 MiB for Chrome and 295.8 MiB for Safari.');
  assert.equal(copy.RELEASE_CHROME_TIME,'finished 1% later');
  assert.equal(copy.RELEASE_CHROME_CPU,'about the same CPU time');
  assert.equal(copy.RELEASE_SAFARI_TIME,'finished 20% sooner');
  assert.equal(copy.RELEASE_SAFARI_CPU,'14% less CPU time');
  assert.equal(copy.RELEASE_SAFARI_MEMORY,'32% more memory');
  assert.equal(copy.RELEASE_LIGHTEST,'Safari used the least memory. ');
  assert.equal(copy.RELEASE_CPU_ROUNDS,'3 of 6 rounds');
  assert.equal(copy.RELEASE_TIME_ROUNDS,'3 of 6 rounds');
  assert.doesNotMatch(copy.HIGHLIGHT,/CPU/);
});

test('the archived 0.1.11 headline matches the TypeScript download and six complete rounds',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-0111.json','utf8'));
  assert.equal(report.versions.Browsy,'0.1.11');
  assert.equal(report.browsyDmgSha256,'7bcf24b55041f4965e0c8abe5f8a7095845e2363a1f89f57c3bc8cf4e0226b5f');
  assert.equal(report.rounds.length,6);
  const {medians,chrome,safari,data}=pairedMetrics(report);
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),(r.cpu/1000).toFixed(2),(r.elapsed/1000).toFixed(2)]),[
    ['Browsy','403.9','10.15','6.79'],
    ['Chrome 159','519.6','9.80','6.60'],
    ['Safari 27.2','304.5','11.50','8.46'],
  ]);
  assert.deepEqual(chrome.memory,{wins:6,percent:22});
  assert.deepEqual(chrome.cpu,{wins:3,percent:-2});
  assert.deepEqual(chrome.elapsed,{wins:2,percent:-8});
  assert.deepEqual(safari.memory,{wins:0,percent:-31});
  assert.deepEqual(safari.cpu,{wins:5,percent:9});
  assert.deepEqual(safari.elapsed,{wins:5,percent:18});
  assert.equal(data.filter(({Browsy,Chrome,Safari})=>
    Safari.memory<Math.min(Browsy.memory,Chrome.memory)).length,6);
  const copy=foregroundCopy(report);
  assert.equal(copy.RELEASE_DECK,'Browsy 0.1.11 used less memory than Chrome in all six rounds.');
  assert.equal(copy.RELEASE_BASELINE,'Before the first timed edit, median memory was 265.7 MiB for Browsy, 400.0 MiB for Chrome and 295.8 MiB for Safari.');
  assert.equal(copy.RELEASE_CHROME_TIME,'finished 8% later');
  assert.equal(copy.RELEASE_CHROME_CPU,'2% more CPU time');
  assert.equal(copy.RELEASE_SAFARI_TIME,'finished 18% sooner');
  assert.equal(copy.RELEASE_SAFARI_CPU,'9% less CPU time');
  assert.equal(copy.RELEASE_SAFARI_MEMORY,'31% more memory');
  assert.equal(copy.RELEASE_LIGHTEST,'Safari used the least memory. ');
  assert.equal(copy.RELEASE_CPU_ROUNDS,'3 of 6 rounds');
  assert.equal(copy.RELEASE_TIME_ROUNDS,'2 of 6 rounds');
});

test('the archived 0.1.10 TypeScript comparison retains the published medians',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-0110.json','utf8'));
  assert.equal(report.versions.Browsy,'0.1.10');
  assert.equal(report.browsyDmgSha256,'409b7004fa5b9acc038a2695cb75afb562cf93a84745700121d28944dd20e0c4');
  assert.equal(report.rounds.length,6);
  const {medians,chrome,safari,data}=pairedMetrics(report);
  assert.deepEqual(medians.map(r=>[r.name,r.memory.toFixed(1),(r.cpu/1000).toFixed(2),(r.elapsed/1000).toFixed(2)]),[
    ['Browsy','403.1','10.62','7.07'],
    ['Chrome 159','507.5','11.55','7.54'],
    ['Safari 27.2','307.0','11.24','7.90'],
  ]);
  assert.deepEqual(chrome.memory,{wins:6,percent:21});
  assert.deepEqual(chrome.cpu,{wins:5,percent:8});
  assert.deepEqual(chrome.elapsed,{wins:5,percent:7});
  assert.deepEqual(safari.memory,{wins:0,percent:-31});
  assert.ok(data.every(({Browsy,Chrome,Safari})=>
    Safari.memory<Math.min(Browsy.memory,Chrome.memory)));
  assert.deepEqual(safari.cpu,{wins:4,percent:7});
  assert.deepEqual(safari.elapsed,{wins:4,percent:12});
  const copy=foregroundCopy(report);
  assert.equal(copy.RELEASE_DECK,'Browsy 0.1.10 used less memory than Chrome in all six rounds.');
  assert.equal(copy.RELEASE_BASELINE,'Before the first timed edit, median memory was 264.1 MiB for Browsy, 393.3 MiB for Chrome and 289.7 MiB for Safari.');
  assert.equal(copy.RELEASE_CHROME_TIME,'finished 7% sooner');
  assert.equal(copy.RELEASE_CHROME_CPU,'8% less CPU time');
  assert.equal(copy.RELEASE_SAFARI_TIME,'finished 12% sooner');
  assert.equal(copy.RELEASE_SAFARI_CPU,'7% less CPU time');
  assert.equal(copy.RELEASE_SAFARI_MEMORY,'31% more memory');
  assert.equal(copy.RELEASE_LIGHTEST,'Safari used the least memory. ');
  assert.equal(copy.RELEASE_CPU_ROUNDS,'5 of 6 rounds');
  assert.equal(copy.RELEASE_TIME_ROUNDS,'5 of 6 rounds');
});

test('the archived 0.1.9 TypeScript comparison retains the published medians',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-019.json','utf8'));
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

test('the desktop four-tab phases and paired totals match the published 0.1.13 app',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-tabs.json','utf8'));
  assert.equal(report.versions.Browsy,'0.1.13');
  assert.equal(report.versions.framework,'159.1.101.66');
  assert.equal(report.browsyDmgSha256,'2e82b132ab957e0ef239b852d1b352719daf417d65b63f8e4689cec2cafec715');
  assert.equal(report.rounds.length,6);
  const {medians,chrome,safari,data}=desktopTabsMetrics(report);
  assert.deepEqual(medians.map(r=>[r.name,r.activeMemory.toFixed(1),r.memory.toFixed(1),r.idleCore.toFixed(2),
    r.endMemory.toFixed(1),r.resumedMemory.toFixed(1),(r.cpu/1000).toFixed(2)]),[
    ['Browsy','396.7','354.8','2.99','352.6','389.0','9.31'],
    ['Chrome 159','479.5','508.4','5.16','348.8','386.6','10.93'],
    ['Safari 27.2','293.5','369.6','0.71','369.9','392.7','11.69'],
  ]);
  assert.deepEqual(chrome.memory,{wins:6,percent:30});
  assert.deepEqual(chrome.endMemory,{wins:3,percent:0});
  assert.deepEqual(chrome.idleCore,{wins:5,percent:40});
  assert.deepEqual(chrome.cpu,{wins:5,percent:11});
  assert.deepEqual(chrome.activeMemory,{wins:6,percent:17});
  assert.deepEqual(chrome.resumedMemory,{wins:4,percent:1});
  assert.deepEqual(chrome.activeElapsed,{wins:2,percent:-2});
  assert.deepEqual(chrome.activeCPU,{wins:3,percent:4});
  assert.deepEqual(chrome.idleCPU,{wins:5,percent:40});
  assert.deepEqual(chrome.resumedCPU,{wins:6,percent:17});
  assert.deepEqual(safari.memory,{wins:6,percent:4});
  assert.deepEqual(safari.endMemory,{wins:5,percent:4});
  assert.deepEqual(safari.idleCore,{wins:0,percent:-478});
  assert.deepEqual(safari.cpu,{wins:6,percent:25});
  assert.deepEqual(safari.activeMemory,{wins:0,percent:-36});
  assert.deepEqual(safari.resumedMemory,{wins:4,percent:1});
  assert.deepEqual(safari.activeElapsed,{wins:6,percent:3});
  assert.deepEqual(safari.activeCPU,{wins:6,percent:36});
  assert.deepEqual(safari.idleCPU,{wins:0,percent:-478});
  assert.deepEqual(safari.resumedCPU,{wins:6,percent:7});
  assert.equal(data.filter(({Browsy,Chrome,Safari})=>
    Safari.idleCore<Math.min(Browsy.idleCore,Chrome.idleCore)).length,6);
  const copy=desktopTabsCopy(report);
  assert.equal(copy.TABS_END_DELTA,'about as much memory as Chrome');
  assert.equal(copy.TABS_MEMORY_DELTA,'30% less memory');
  assert.equal(copy.TABS_CPU_DELTA,'11% less CPU time');
  assert.equal(copy.TABS_SAFARI_MEMORY,'4% less memory');
  assert.equal(copy.TABS_SAFARI_CPU,'25% less CPU time');
  assert.equal(copy.TABS_ACTIVE_CPU,'4% less CPU time');
  assert.equal(copy.TABS_ACTIVE_TIME,'finished 2% later');
  assert.equal(copy.TABS_OPENING,'Median opening time was 15.49 s for Browsy, 15.19 s for Chrome and 16.09 s for Safari.');
  assert.equal(copy.TABS_CPU_ROUNDS,'5 of 6 rounds');
  assert.equal(copy.TABS_IDLE_LEADER,'Safari had the lowest median CPU use during the pause.');
});

test('the archived 0.1.11 four-tab results preserve the phase boundaries and paired totals',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-0111-tabs.json','utf8'));
  assert.equal(report.versions.Browsy,'0.1.11');
  assert.equal(report.browsyDmgSha256,'7bcf24b55041f4965e0c8abe5f8a7095845e2363a1f89f57c3bc8cf4e0226b5f');
  assert.equal(report.rounds.length,6);
  const {medians,chrome,safari,data}=desktopTabsMetrics(report);
  assert.deepEqual(medians.map(r=>[r.name,r.activeMemory.toFixed(1),r.memory.toFixed(1),r.idleCore.toFixed(2),
    r.endMemory.toFixed(1),r.resumedMemory.toFixed(1),(r.cpu/1000).toFixed(2)]),[
    ['Browsy','395.4','349.2','2.65','347.6','384.4','10.58'],
    ['Chrome 159','476.6','507.9','6.09','374.0','412.4','12.09'],
    ['Safari 27.2','298.2','376.6','0.62','362.8','380.4','13.86'],
  ]);
  assert.deepEqual(chrome.memory,{wins:6,percent:31});
  assert.deepEqual(chrome.endMemory,{wins:5,percent:8});
  assert.deepEqual(chrome.activeMemory,{wins:6,percent:17});
  assert.deepEqual(chrome.activeElapsed,{wins:0,percent:-3});
  assert.deepEqual(chrome.activeCPU,{wins:4,percent:7});
  assert.deepEqual(chrome.idleCPU,{wins:6,percent:57});
  assert.deepEqual(chrome.resumedCPU,{wins:4,percent:15});
  assert.deepEqual(chrome.cpu,{wins:6,percent:18});
  assert.deepEqual(chrome.idleCore,{wins:6,percent:57});
  assert.deepEqual(safari.memory,{wins:5,percent:7});
  assert.deepEqual(safari.endMemory,{wins:4,percent:5});
  assert.deepEqual(safari.activeMemory,{wins:0,percent:-30});
  assert.deepEqual(safari.activeElapsed,{wins:6,percent:3});
  assert.deepEqual(safari.activeCPU,{wins:6,percent:31});
  assert.deepEqual(safari.idleCPU,{wins:0,percent:-412});
  assert.deepEqual(safari.resumedCPU,{wins:6,percent:11});
  assert.deepEqual(safari.cpu,{wins:6,percent:23});
  assert.deepEqual(safari.idleCore,{wins:0,percent:-412});
  assert.equal(data.filter(({Browsy,Chrome,Safari})=>
    Safari.idleCore<Math.min(Browsy.idleCore,Chrome.idleCore)).length,6);
  const copy=desktopTabsCopy(report);
  assert.equal(copy.TABS_END_DELTA,'8% less memory than Chrome');
  assert.equal(copy.TABS_MEMORY_DELTA,'31% less memory');
  assert.equal(copy.TABS_CPU_DELTA,'18% less CPU time');
  assert.equal(copy.TABS_SAFARI_MEMORY,'7% less memory');
  assert.equal(copy.TABS_SAFARI_CPU,'23% less CPU time');
  assert.equal(copy.TABS_ACTIVE_CPU,'7% less CPU time');
  assert.equal(copy.TABS_ACTIVE_TIME,'finished 3% later');
  assert.equal(copy.TABS_OPENING,'Median opening time was 15.74 s for Browsy, 15.30 s for Chrome and 16.35 s for Safari.');
  assert.equal(copy.TABS_CPU_ROUNDS,'6 of 6 rounds');
  assert.equal(copy.TABS_IDLE_LEADER,'Safari had the lowest median CPU use during the pause.');
});

test('the archived 0.1.10 four-tab results retain phase boundaries and paired totals',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-0110-tabs.json','utf8'));
  assert.equal(report.versions.Browsy,'0.1.10');
  assert.equal(report.browsyDmgSha256,'409b7004fa5b9acc038a2695cb75afb562cf93a84745700121d28944dd20e0c4');
  assert.equal(report.rounds.length,6);
  const {medians,chrome,safari,data}=desktopTabsMetrics(report);
  assert.deepEqual(medians.map(r=>[r.name,r.activeMemory.toFixed(1),r.memory.toFixed(1),r.idleCore.toFixed(2),
    r.endMemory.toFixed(1),r.resumedMemory.toFixed(1),(r.cpu/1000).toFixed(2)]),[
    ['Browsy','389.5','345.3','3.02','343.8','379.7','10.29'],
    ['Chrome 159','469.3','505.6','6.92','364.5','411.5','10.86'],
    ['Safari 27.2','300.3','366.2','0.72','365.6','385.6','12.71'],
  ]);
  assert.deepEqual(chrome.memory,{wins:6,percent:32});
  assert.deepEqual(chrome.endMemory,{wins:6,percent:5});
  assert.deepEqual(chrome.activeMemory,{wins:6,percent:17});
  assert.deepEqual(chrome.activeElapsed,{wins:0,percent:-5});
  assert.deepEqual(chrome.activeCPU,{wins:0,percent:-16});
  assert.deepEqual(chrome.idleCPU,{wins:6,percent:57});
  assert.deepEqual(chrome.resumedCPU,{wins:5,percent:11});
  assert.deepEqual(chrome.cpu,{wins:3,percent:5});
  assert.deepEqual(safari.memory,{wins:6,percent:6});
  assert.deepEqual(safari.endMemory,{wins:6,percent:6});
  assert.deepEqual(safari.activeMemory,{wins:0,percent:-30});
  assert.deepEqual(safari.activeElapsed,{wins:5,percent:3});
  assert.deepEqual(safari.activeCPU,{wins:6,percent:29});
  assert.ok(data.every(({Browsy,Chrome,Safari})=>
    Safari.idleCore<Math.min(Browsy.idleCore,Chrome.idleCore)));
  assert.deepEqual(safari.idleCPU,{wins:0,percent:-305});
  assert.deepEqual(safari.resumedCPU,{wins:5,percent:21});
  assert.deepEqual(safari.cpu,{wins:6,percent:22});
  const copy=desktopTabsCopy(report);
  assert.equal(copy.TABS_END_DELTA,'5% less memory than Chrome');
  assert.equal(copy.TABS_MEMORY_DELTA,'32% less memory');
  assert.equal(copy.TABS_CPU_DELTA,'5% less CPU time');
  assert.equal(copy.TABS_SAFARI_MEMORY,'6% less memory');
  assert.equal(copy.TABS_SAFARI_CPU,'22% less CPU time');
  assert.equal(copy.TABS_ACTIVE_CPU,'16% more CPU time');
  assert.equal(copy.TABS_IDLE_LEADER,'Safari had the lowest median CPU use during the pause.');
});

test('the archived 0.1.9 four-tab results retain phase boundaries and paired totals',async()=>{
  const report=JSON.parse(await readFile('docs/comparison-019-tabs.json','utf8'));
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

test('every coding page links to its own four rounds with the selected metric',()=>{
  for(const data of [current,release]) {
    const copy=data===current?performanceCopy(data):archivedCopy(data);
    for(const [field,key] of [['SITE_ROWS','medianMiB'],['SITE_CPU_ROWS','cpuMs'],['SITE_PAINT_ROWS','paintMs']]) {
      const matches=Array.from(copy[field].matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g),m=>[m[1],m[2]]);
      const sites=['Rust Vec','React Learn','GitHub source','Rust Playground','MDN Array.map'];
      assert.deepEqual(matches,sites.map(site=>['/trials/#'+encodeURIComponent(site)+'/'+key,site]));
    }
  }
});

test('the long pause links to restarted profiles and reports their idle memory',()=>{
  const data=structuredClone(release);
  for(const t of data.tests.filter(t=>t.mode==='tabs')) {
    for(const row of t.measurements['Four tabs']){
      row[t.columns.indexOf('idleMiB')]=t.warm?
        (row[0]==='Browsy'?340:row[0]==='Chrome additional'?355:400)+row[1]:600;
    }
  }
  data.tests.reverse();
  const copy=archivedCopy(data);
  assert.equal(copy.RESTART_URL,'/trials/#Four%20tabs%20%C2%B7%20Restart%20%C2%B7%20120s%20idle/idleMiB');
  assert.equal(copy.RESTART_BROWSER,'342.5 MiB');
  assert.equal(copy.RESTART_CHROME,'357.5 MiB');
  assert.ok(m1Page(data).includes('href="'+copy.RESTART_URL+'"'));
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
  assert.match(copy.SITE_CPU_ROWS,/Rust Vec<\/a><\/th><td>0\.94<\/td><td>0\.88<\/td><td>0\.72/);
  assert.match(copy.SITE_PAINT_ROWS,/GitHub source<\/a><\/th><td>689<\/td><td>652<\/td><td>753/);
  assert.match(copy.SITE_ROWS,/299\.4<\/td><td>369\.0<\/td><td>327\.2/);
  assert.match(copy.SITE_ROWS,/249\.8<\/td><td>309\.4<\/td><td>279\.2/);
  assert.equal(copy.SITE_COMPARE,'Browsy used 14% to 19% less memory than Chrome 159 on all five pages.');
  assert.equal(copy.SITE_CPU_COMPARE,'Chrome 159 used less CPU time than Browsy on three of five pages.');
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

test('one zero CPU total invalidates a complete workload, while an idle interval can use no CPU',()=>{
  for(const [mode,metric] of [['compiler','cpuMs'],['speedometer','cpuMs'],['sites','cpuMs'],
    ['project','wholeCpuMs'],['tabs','finishedCpuMs']]) {
    const altered=structuredClone(release);
    const t=altered.tests.find(t=>t.mode===mode);
    const row=Object.values(t.measurements).at(-1).at(-1);
    const index=t.columns.indexOf(metric);
    assert.ok(index>1 && row[index]>0);
    row[index]=0;
    assert.throws(()=>archivedCopy(altered),new RegExp('Invalid '+metric+' for '),mode);
  }
  const idle=structuredClone(release);
  for(const mode of ['project','tabs']) {
    readings(idle,mode,'idleCpuMs',()=>0);
    readings(idle,mode,'idleCorePct',()=>0);
  }
  assert.doesNotThrow(()=>archivedCopy(idle));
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
  // Only the 160 original trials belong to this fixture. The rotating
  // repeat has its own measurements and assertions below.
  const first=template.indexOf('<details id="earlier">');
  const last=template.lastIndexOf('</details>');
  assert.ok(first>0 && last>first);
  const original=template.slice(first,last)
    .replace(/<aside class="repeat"[\s\S]*?<\/aside>/,'');
  return original.replace(/@@(\w+)@@/g,(_,key)=>{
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

function rotatedSites() {
  const data=structuredClone(release);
  const sites=data.tests.find(t=>t.mode==='sites');
  sites.siteOrder='rotating';
  const names=data.browsers.map(b=>b.name);
  // Shift the archived browser positions without changing any measurements.
  for(const [offset,title] of Object.keys(sites.measurements).entries()) {
    const rows=sites.measurements[title];
    sites.measurements[title]=rows.map(([browser,round])=>{
      const next=names[(names.indexOf(browser)+offset)%names.length];
      return rows.find(([name,n])=>name===next && n===round);
    });
  }
  return data;
}

// In-memory boundary cases only. Keep invented values out of the public reports.
function syntheticRepeat() {
  const example=rotatedSites();
  example.tests=example.tests.filter(t=>t.mode==='sites');
  example.revision=siteStudy.revision;
  example.browsers[2].version='159.0.8154.108';
  for(const rows of Object.values(example.tests[0].measurements)) {
    for(const row of rows) {
      const first=row[0]==='Browsy';
      row.splice(2,8,10000,first?300:400,first?80:100,140,first?350:280,500,1000000,3);
    }
  }
  return example;
}

test('the separate site repeat keeps all 80 visits out of the original comparison',async()=>{
  const data=syntheticRepeat();
  const copy=siteRepeatCopy(data);
  assert.equal(copy.REPEAT_BROWSY,'Browsy 0.1.10');
  assert.equal(copy.REPEAT_CHROME,'159.0.8154.108');
  assert.equal(copy.REPEAT_MEMORY,'Browsy used 20% less memory than Chrome 159 on all five pages.');
  assert.equal(copy.REPEAT_CPU,'Browsy used less CPU time than Chrome 159 on all five pages.');
  assert.equal(copy.REPEAT_PAINT,'Chrome 159 reached first contentful paint sooner than Browsy on all five pages.');
  assert.throws(()=>performanceCopy(data));
  assert.throws(()=>siteRepeatCopy(current));
  assert.throws(()=>siteRepeatCopy(frameworks));
  const html=await prepareSiteRepeatPage(data,'1.2.3');
  assert.ok(html.includes('href="/trials/comparison.css"') && html.includes('src="/trials/comparison.js"'));
  assert.equal(html.split('/browsy.png?v=1.2.3"').length,3);
  assert.ok(html.includes('159.0.8154.108') && html.includes('"siteVisit":"repeat"'));
  assert.doesNotMatch(html,/<style>|<script>|https?:\/\/|@@/);
  await assert.rejects(prepareSiteRepeatPage(data,'bad-version'),/Invalid browser version/);
});

test('the repeat rejects consistently short documents and missing Playground requests',()=>{
  for(const [name,minimum] of [['Rust Vec',900000],['React Learn',230000],['GitHub source',500000],
    ['Rust Playground',880],['MDN Array.map',160000]]) {
    const d=syntheticRepeat(),[job]=d.tests;
    const rows=job.measurements[name];
    for(const row of rows)row[job.columns.indexOf('bytes')]=minimum;
    assert.doesNotThrow(()=>siteRepeatCopy(d));
    for(const row of rows)row[job.columns.indexOf('bytes')]=minimum-1;
    assert.throws(()=>siteRepeatCopy(d),/Invalid repeated site measurement/,name);
  }
  const data=syntheticRepeat(),[test]=data.tests;
  test.measurements['Rust Playground'][0][test.columns.indexOf('requests')]=2;
  assert.throws(()=>siteRepeatCopy(data),/Invalid repeated site measurement/);
});

test('the repeat rejects substituted versions, different visitors and incomplete samples',async()=>{
  for(const mutate of [
    d=>d.revision=current.revision,d=>d.browsers[2].version='159.0.8154.59',
    d=>d.browsers[3].version='159.0.8154.108',d=>d.chip='Apple M2',
    d=>delete d.tests[0].siteOrder,d=>delete d.tests[0].measurements['React Learn'],
    d=>d.tests[0].measurements['MDN Array.map'].pop(),
    d=>d.tests[0].measurements['GitHub source'].reverse(),
    d=>d.tests[0].columns.reverse(),
  ]) {
    const data=syntheticRepeat();
    mutate(data);
    await assert.rejects(prepareSiteRepeatPage(data,'1.2.3'));
  }
  for(const [key,value] of [['cpuMs',0],['medianMiB',0],['peakMiB',1],['ms',9989],['ms',11001],
    ['paintMs',0],['largestMs',10001],['bytes',1010001],['requests',1.3]]) {
    const data=syntheticRepeat(),[test]=data.tests;
    test.measurements['Rust Playground'][15][test.columns.indexOf(key)]=value;
    assert.throws(()=>siteRepeatCopy(data),/Invalid repeated site measurement/,key);
  }
});

test('rotating the first visitor changes only the published site order disclosure',()=>{
  const original='Browsy made the first visit to each site, so other browsers may have benefited from cached network data.';
  const rotated='We rotated which browser visited each site first. Later visits may have benefited from cached network data.';
  const legacy=m1Page(release);
  assert.ok(legacy.includes('Every browser went first in one round per site. '+original+
    ' Page changes and tracing can also affect the results. Select a site name to see its four rounds.'));
  const data=rotatedSites();
  const sites=data.tests.find(t=>t.mode==='sites');
  assert.deepEqual(Object.values(sites.measurements).map(rows=>rows[0][0]),
    ['Browsy','Chrome','Chrome additional','ArcCore (engine only)','Browsy']);
  assert.equal(m1Page(data),legacy.replace(original,rotated));
});

test('the published site order must match the label and every round of visits',()=>{
  const sites=data=>data.tests.find(t=>t.mode==='sites');
  const mislabeled=structuredClone(release);
  sites(mislabeled).siteOrder='rotating';
  assert.throws(()=>archivedCopy(mislabeled),/browser order/);
  const unmarked=rotatedSites();
  delete sites(unmarked).siteOrder;
  assert.throws(()=>archivedCopy(unmarked),/browser order/);
  const tampered=rotatedSites();
  const rows=sites(tampered).measurements['GitHub source'];
  [rows[14],rows[15]]=[rows[15],rows[14]];
  assert.throws(()=>archivedCopy(tampered),/browser order/);
  const invalid=structuredClone(release);
  sites(invalid).siteOrder='unknown';
  assert.throws(()=>archivedCopy(invalid),/siteOrder/);
  delete sites(invalid).siteOrder;
  invalid.tests.find(t=>t.mode==='project').siteOrder='rotating';
  assert.throws(()=>archivedCopy(invalid),/siteOrder/);
});

test('the memory range uses the losing browser as the baseline and drops misleading percentages',()=>{
  const data=structuredClone(release);
  const sites=data.tests.find(t=>t.mode==='sites');
  for(const [i,rows] of Object.values(sites.measurements).entries())for(const row of rows)
    row[sites.columns.indexOf('medianMiB')]=row[0]==='Chrome additional'?400-10*i:500;
  assert.equal(archivedCopy(data).SITE_COMPARE,'Chrome 159 used 20% to 28% less memory than Browsy on all five pages.');
  readings(data,'sites','medianMiB',name=>name==='Browsy'?400:500);
  assert.equal(archivedCopy(data).SITE_COMPARE,'Browsy used 20% less memory than Chrome 159 on all five pages.');
  readings(data,'sites','medianMiB',name=>name==='Browsy'?499:500);
  assert.equal(archivedCopy(data).SITE_COMPARE,'Browsy used less memory than Chrome 159 on all five pages.');
  readings(data,'sites','cpuMs',name=>name==='Browsy'?1001:1004);
  assert.equal(archivedCopy(data).SITE_CPU_COMPARE,
    'Browsy and Chrome 159 had the same median CPU time on all five pages at the precision shown.');
});

test('an even split of page wins with a tie names both browsers',()=>{
  const data=structuredClone(release);
  const sites=data.tests.find(t=>t.mode==='sites');
  for(const [i,rows] of Object.values(sites.measurements).entries())for(const row of rows) {
    const delta=row[0]==='Browsy'?i-2:0;
    row[sites.columns.indexOf('medianMiB')]=400+delta;
    row[sites.columns.indexOf('paintMs')]=100+delta;
    row[sites.columns.indexOf('cpuMs')]=1000+delta*10;
  }
  const page=m1Page(data);
  assert.match(page,/Browsy and Chrome 159 each used less memory on two of five pages/);
  assert.match(page,/Browsy and Chrome 159 each used less CPU time on two of five pages/);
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

test('Speedometer distinguishes the median of each run from the median of four peaks',()=>{
  const data=structuredClone(release);
  readings(data,'speedometer','medianMiB',browser=>browser==='Browsy'?700:800);
  readings(data,'speedometer','peakMiB',(browser,round)=>{
    if(browser==='Browsy')return [1310,1100,1450,1150][round-1];
    if(browser==='Chrome additional')return [1010,1200,930,970][round-1];
    return 1500;
  });
  const page=m1Page(data);
  assert.match(page,/13% less memory than Chrome 159 over the run/);
  assert.match(page,/Across four runs, the median peak was 1230\.0 MiB for Browsy and 990\.0 MiB for Chrome 159\./);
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
  // Match visible copy. Adjacent URL escapes such as %20%C2 contain "0%".
  assert.doesNotMatch(page.replace(/<[^>]+>/g,''),/0%|less memory|more memory|had the highest|sooner on/);
  readings(data,'compiler','medianMiB',name=>name==='Browsy'?401:400);
  readings(data,'speedometer','score',name=>name.startsWith('Chrome')?50:45);
  readings(data,'sites','medianMiB',name=>name==='Browsy'?500:400);
  const changed=m1Page(data);
  assert.match(changed,/Chrome 144 and Chrome 159 tied/);
  assert.match(changed,/Chrome 159 used 20% less memory than Browsy on all five pages/);
  assert.doesNotMatch(changed,/\b0% (more|less)/);
});
