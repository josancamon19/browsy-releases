import assert from 'node:assert/strict';
import {test} from 'node:test';
import {desktopReport} from '../scripts/desktop-report.mjs';
import {foregroundCopy,pairedMetrics} from '../scripts/performance-site.mjs';
import {desktopRelease} from '../scripts/desktop-benchmark.mjs';
import {resources} from '../scripts/desktop-resources.mjs';

const common={
  macOS:'15.7.3',arch:'arm64',
  versions:{Browsy:'0.1.2',framework:'159.1.101.63',Chrome:'159.0.8154.108',Safari:'27.2',TypeScript:'5.9.3'},
  browsyDmgSha256:'6d052cee714b54a1ba52dc64bd5fd9555db0a1549bf7c6878e20dba1e2f7a43e',
  workerSha256:'1b18a6f6e3e9ff05b239948aee499e1b685e5be35081d6b893ea6dfdeafe6b4e',
  windowSettleMs:3000,settleMs:20000,warmups:4,
};
function mock() {
  const names={B:'Browsy',C:'Chrome',S:'Safari'};
  return ['BCS','CSB','SBC','SCB','BSC','CBS'].map((order,i)=>({
    ...structuredClone(common),round:i+1,trials:[...order].map((id,j)=>({
      name:names[id],elapsedMs:4200+i*100+j,medianTranspileMs:22.4,transpiles:180,updates:30,frameIntervals:206,
      blocks:5,blockSha256:'ec519504319ed4218b852740cb8bcf7eddfd6f98ab7ac4f03e6e7724e49189ae',
    })),
  }));
}

test('the desktop report shares only the verified settings and ordered trial arrays',()=>{
  const inputs=mock();
  const report=desktopReport(inputs);
  assert.deepEqual(report,{...common,rounds:inputs.map(row=>row.trials)});
  assert.deepEqual(JSON.parse(JSON.stringify(report)),report);
});

function measured() {
  const inputs=mock();
  for(const row of inputs) {
    row.versions.Browsy=desktopRelease.version;
    row.browsyDmgSha256=desktopRelease.sha256;
    row.machine={cores:3,memoryBytes:7*1024**3};
    row.freshDesktop=true;
    for(const trial of row.trials) {
      trial.viewport=[1080,685,2];
      const offsets=[0];
      while(offsets.at(-1)+400<trial.elapsedMs) offsets.push(offsets.at(-1)+400);
      offsets.push(trial.elapsedMs+10);
      trial.resources=resources(offsets.map(ms=>({source:'coalition',pressure:1,
        ms,bytes:334012416,cpuMs:2000+1.2*ms,count:10,renderers:3,helpers:6,
        tasksStarted:16,tasksExited:6})),trial.elapsedMs);
    }
  }
  return inputs;
}

test('the released app requires matched fresh machines and complete visible resource samples',()=>{
  const inputs=measured();
  const report=desktopReport(inputs);
  assert.equal(report.rounds[1][2].resources.medianBytes,334012416);
  assert.deepEqual(report.machine,inputs[0].machine);
  for(const change of [
    data=>delete data[1].trials[0].resources,
    data=>data[1].trials[0].resources.cpuMs++,
    data=>{
      // All readings agree on four fully occupied cores on a three-core runner.
      const result=data[1].trials[0].resources;
      for(const row of result.samples) row[1]=4*row[0];
      result.cpuMs=result.samples.at(-1)[1];
    },
    data=>data[1].trials[0].resources.samples.pop(),
    data=>data[1].trials[1].viewport=[0,500,2],
    data=>data[1].trials[1].viewport=[700,620,2,'private'],
    data=>data[1].trials[1].viewport=[1300,700,0],
    data=>data[2].machine.cores++,
    data=>data[3].freshDesktop=false,
    data=>data.forEach(row=>row.browsyDmgSha256='f'.repeat(64)),
    data=>data.forEach(row=>row.machine.memoryBytes=-1),
    data=>data.forEach(row=>row.machine.path='private'),
  ]) {
    const data=structuredClone(inputs);
    change(data);
    assert.throws(()=>desktopReport(data),undefined,String(change));
  }
});

test('reject missing or extra rounds, mismatched setups, private fields and unequal work',()=>{
  for(const change of [
    r=>r.pop(),r=>r.push(r[0]),r=>r.reverse(),r=>r[2].round++,r=>r[2].trials.reverse(),
    r=>r[3].trials.pop(),r=>r[0].trials.push(r[0].trials[0]),
    r=>r[2].versions.Safari='27.3',r=>r[0].device='private',r=>r[2].versions.path='/private',
    r=>r[0].windowSettleMs++,r=>r[0].settleMs++,r=>r[4].warmups--,
    r=>r.forEach(row=>row.versions.Chrome='secret'),r=>r.forEach(row=>row.macOS='15.1/private'),
    r=>r.forEach(row=>row.versions.Browsy='0.1.3'),r=>r.forEach(row=>row.versions.TypeScript='4.9.5'),
    r=>r.forEach(row=>row.browsyDmgSha256='1'.repeat(64)),r=>r.forEach(row=>row.workerSha256='0'.repeat(64)),
    r=>r.forEach(row=>row.arch='x64'),
  ]) {
    const runs=mock();
    change(runs);
    assert.throws(()=>desktopReport(runs),undefined,String(change));
  }
  for(const changed of [
    {elapsedMs:0},{elapsedMs:Infinity},{elapsedMs:100000},{medianTranspileMs:95},{medianTranspileMs:'22.4'},
    {frameIntervals:20},{frameIntervals:35.5},{transpiles:179},{updates:31},{blocks:4},
    {blockSha256:'a'.repeat(64)},{url:'private'},{name:'Safari'},
  ]) {
    const runs=mock();
    Object.assign(runs[2].trials[1],changed);
    assert.throws(()=>desktopReport(runs),undefined,JSON.stringify(changed));
  }
});

test('the website compares like runs on each machine before taking the median',()=>{
  const inputs=measured();
  for(const [i,row] of inputs.entries()) {
    const base=[440,190,450,600,550,300][i];
    for(const trial of row.trials) {
      const mib=trial.name==='Chrome'?base:trial.name==='Safari'?200:[220,190,225,450,550,270][i];
      const snapshot=trial.resources;
      for(const sample of snapshot.samples) sample[2]=mib*2**20;
      snapshot.peakBytes=snapshot.medianBytes=mib*2**20;
    }
  }
  const verified=desktopReport(inputs);
  const result=pairedMetrics(verified);
  // The six paired changes are 50%, 0%, 50%, 25%, 0%, 10%.
  assert.equal(result.chrome.memory.wins,4);
  assert.equal(result.chrome.memory.percent,18);
  assert.equal(result.safari.memory.wins,1);
  assert.equal(result.chrome.elapsed.wins,3);
  const copy=foregroundCopy(verified);
  assert.equal(copy.RELEASE_TIME_ROUNDS,'3 of 6 rounds');
  assert.equal(copy.RELEASE_CPU_ROUNDS,result.chrome.cpu.wins+' of 6 rounds');
  assert.deepEqual(result.medians.map(row=>row.name),['Browsy','Chrome 159','Safari 27.2']);
  assert.equal(result.medians[0].memory,247.5);
  assert.equal(result.medians[1].memory,445);
  assert.equal(result.medians[2].memory,200);
  assert.throws(()=>pairedMetrics(desktopReport(mock())));
  assert.throws(()=>pairedMetrics({...verified,rounds:verified.rounds.slice(1)}));
  verified.rounds[1][2].resources.medianBytes++;
  assert.throws(()=>pairedMetrics(verified));
});

test('the foreground charts share the same 18 trials and label their exact release',()=>{
  const inputs=measured();
  for(const row of inputs) for(const trial of row.trials) {
    const memory={Browsy:400,Chrome:500,Safari:350}[trial.name]*2**20;
    trial.resources.medianBytes=trial.resources.peakBytes=memory;
    for(const point of trial.resources.samples) point[2]=memory;
  }
  const report=desktopReport(inputs);
  const copy=foregroundCopy(report);
  assert.equal(copy.HIGHLIGHT,'Browsy '+desktopRelease.version+' used <strong>20% less memory</strong> than Chrome\u00a0159 in our desktop TypeScript test');
  assert.equal(copy.RELEASE_TITLE,'20% less memory than Chrome 159');
  assert.equal(copy.RELEASE_DECK,'Browsy '+desktopRelease.version+' used less memory than Chrome in all six rounds.');
  assert.equal(copy.RELEASE_CHROME_MEMORY,'');
  assert.equal(copy.RELEASE_LIGHTEST,'Safari used the least memory. ');
  assert.equal(copy.RELEASE_ROWS.match(/<tr>/g).length,18);
  assert.match(copy.RELEASE_MEMORY,/400\.0 MiB/);
  assert.match(copy.RELEASE_MEMORY,/500\.0 MiB/);
  assert.match(copy.RELEASE_MEMORY,/350\.0 MiB/);
  assert.match(copy.RELEASE_CPU,/5\.\d{2} s/);
  assert.match(copy.RELEASE_TIME,/4\.\d{2} s/);
  assert.equal(copy.RELEASE_CHROME_TIME,'finished in about the same time');
  assert.equal(copy.RELEASE_SAFARI_MEMORY,'14% more memory');
  assert.equal(copy.RELEASE_SAFARI_CPU,'about the same CPU time');
  assert.doesNotMatch(JSON.stringify(copy),/@@|style=|<script/);
  assert.throws(()=>foregroundCopy({...report,rounds:report.rounds.slice(1)}));
  const regression=structuredClone(report);
  for(const row of regression.rounds) {
    const {resources}=row.find(t=>t.name==='Browsy');
    resources.medianBytes=resources.peakBytes=600*2**20;
    for(const point of resources.samples) point[2]=resources.medianBytes;
  }
  assert.doesNotMatch(foregroundCopy(regression).HIGHLIGHT,/less memory/);
  assert.doesNotMatch(foregroundCopy(regression).RELEASE_DECK,/less memory/);
  assert.equal(foregroundCopy(regression).RELEASE_CHROME_MEMORY,'Across the paired rounds, Browsy used 20% more memory than Chrome. ');
  for(const row of regression.rounds) {
    const {resources}=row.find(t=>t.name==='Safari');
    resources.medianBytes=resources.peakBytes=500*2**20;
    for(const point of resources.samples) point[2]=resources.medianBytes;
  }
  assert.equal(foregroundCopy(regression).RELEASE_LIGHTEST,'');
  assert.equal(foregroundCopy(regression).RELEASE_SAFARI_MEMORY,'20% more memory');
});

function memoryReport(browsy,chrome,safari) {
  const inputs=measured();
  for(const [i,{trials}] of inputs.entries()) for(const {name,resources} of trials) {
    const mib={Browsy:browsy,Chrome:chrome,Safari:safari}[name];
    const bytes=(Array.isArray(mib)?mib[i]:mib)*2**20;
    resources.peakBytes=resources.medianBytes=bytes;
    for(const sample of resources.samples) sample[2]=bytes;
  }
  return desktopReport(inputs);
}

test('the landing page adds CPU time only for a majority and a visible median difference',()=>{
  function headline(browsy,chrome) {
    const report=memoryReport(400,500,350);
    for(const [i,round] of report.rounds.entries()) {
      for(const [name,series] of [['Browsy',browsy],['Chrome',chrome]]) {
        const r=round.find(t=>t.name===name).resources;
        const target=series[i];
        for(const point of r.samples) point[1]=Math.round(target*point[0]/r.samples.at(-1)[0]);
        r.cpuMs=target;
      }
    }
    return foregroundCopy(report).HIGHLIGHT;
  }
  const base=Array(6).fill(5000);
  assert.match(headline(Array(6).fill(4500),base),/20% less memory<\/strong> and <strong>10% less CPU time/);
  // The paired median favors Browsy in each of these cases.
  assert.doesNotMatch(headline([4100,4100,4100,5001,5001,5001],base),/CPU/);
  assert.doesNotMatch(headline([3000,3000,6000,6000,6000,6000],
    [4000,4000,6900,6900,3100,3100]),/CPU/);
  assert.doesNotMatch(headline(Array(6).fill(4999),base),/CPU/);
});

test('rounds a half-percent change equally in both directions',()=>{
  assert.equal(pairedMetrics(memoryReport(199,200,300)).chrome.memory.percent,1);
  assert.equal(pairedMetrics(memoryReport(201,200,300)).chrome.memory.percent,-1);
  assert.equal(pairedMetrics(memoryReport(200.5,200,300)).chrome.memory.percent,0);
  for(const value of [199.5,200,200.5]) {
    const copy=foregroundCopy(memoryReport(value,200,300));
    assert.equal(copy.RELEASE_CHROME_MEMORY,'Across the paired rounds, Browsy used about as much memory as Chrome. ');
  }
});

test('memory headlines require agreement with the displayed bars',()=>{
  // Browsy wins four paired rounds, but has a higher median than either peer.
  const report=memoryReport([200,200,500,500,500,500],[240,240,530,530,210,210],[220,220,510,510,200,200]);
  const {chrome,safari,medians}=pairedMetrics(report);
  assert.equal(chrome.memory.wins,4);
  assert.equal(safari.memory.wins,4);
  assert.deepEqual(medians.map(m=>m.memory),[500,240,220]);
  const copy=foregroundCopy(report);
  assert.doesNotMatch(copy.HIGHLIGHT,/less memory/);
  assert.equal(copy.RELEASE_CHROME_MEMORY,'Across the paired rounds, Browsy used 6% less memory than Chrome. ');
  assert.equal(copy.RELEASE_LIGHTEST,'');
  // At displayed precision Chrome and Safari tie. Neither gets a superlative.
  assert.equal(foregroundCopy(memoryReport(500,400.03125,400)).RELEASE_LIGHTEST,'');
  assert.equal(foregroundCopy(memoryReport(400.25,500,400)).RELEASE_LIGHTEST,'');
});
