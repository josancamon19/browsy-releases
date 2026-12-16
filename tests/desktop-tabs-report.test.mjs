import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {desktopRelease} from '../scripts/desktop-benchmark.mjs';
import {resources} from '../scripts/desktop-resources.mjs';
import {desktopTabsReport} from '../scripts/desktop-tabs-report.mjs';
import {desktopTabsCopy} from '../scripts/performance-site.mjs';
import {tasks} from './compare/fixture.mjs';

const common={
  macOS:'15.8.3',arch:'arm64',freshDesktop:true,machine:{cores:5,memoryBytes:14*2**30},
  versions:{Browsy:desktopRelease.version,framework:'159.1.101.63',Chrome:'159.0.8154.108',Safari:'27.2'},
  browsyDmgSha256:desktopRelease.sha256,windowSettleMs:3000,settleMs:20000,idleMs:30000,
};
const names={B:'Browsy',C:'Chrome',S:'Safari'};
const initialStep=({app,hash,steps,period})=>({
  app,hash,count:steps,viewport:[680,500,1],windowViewport:[960,600,1],elapsedMs:steps*period,p95Ms:22,
});

function phase(elapsedMs,cpu=1.1,exited=3) {
  const offsets=[];
  for(let ms=0;ms<elapsedMs;ms+=400) offsets.push(ms);
  offsets.push(elapsedMs);
  return {elapsedMs,resources:resources(offsets.map(ms=>({
    source:'coalition',pressure:1,ms,cpuMs:1234+ms*cpu,bytes:405*2**20,
    count:11,renderers:4,helpers:6,tasksStarted:11+exited,tasksExited:exited,
  })),elapsedMs)};
}

function fixture() {
  const steps=tasks.map(initialStep);
  const resume={...structuredClone(steps.at(-1)),hash:'29c6b802efdcc944c97a8e09a76649caaeff109f2c9ea00212949f6be48678d8'};
  const trial={steps,resume,retained:4,active:phase(15500),idle:phase(30000,.012,3),resumed:phase(6100,1.4,3)};
  return ['BCS','CSB','SBC','SCB','BSC','CBS'].map((order,i)=>({
    ...structuredClone(common),round:i+1,trials:[...order].map(id=>({name:names[id],...structuredClone(trial)})),
  }));
}

test('all six orders retain the same four tasks, three phases and resumed editor',()=>{
  const input=fixture();
  const trial=input[0].trials[0];
  trial.steps[1].windowViewport=[680,500,1];
  trial.idle=phase(29999,.005,3);
  trial.resumed=phase(trial.resume.elapsedMs+9999,1.2,3);
  assert.deepEqual(desktopTabsReport(input),{...common,rounds:input.map(r=>r.trials)});
});

test('four-tab summaries use the paused memory, share of one core and complete CPU cost',()=>{
  const rows=fixture();
  for(const row of rows) for(const trial of row.trials) {
    const scale={Browsy:1,Chrome:1.25,Safari:.8}[trial.name];
    const bytes=400*scale*2**20;
    for(const {resources} of [trial.active,trial.idle,trial.resumed]) {
      for(const sample of resources.samples) {
        sample[1]*=scale;
        sample[2]=bytes;
      }
      resources.medianBytes=resources.peakBytes=bytes;
      resources.cpuMs=resources.samples.at(-1)[1];
    }
  }
  const report=desktopTabsReport(rows);
  const copy=desktopTabsCopy(report);
  assert.equal(copy.TABS_MAC,'15.8.3');
  assert.equal(copy.TABS_BROWSY,desktopRelease.version);
  assert.equal(copy.TABS_CHROME,'159.0.8154.108');
  assert.equal(copy.TABS_SAFARI,'27.2');
  assert.equal(copy.TABS_MEMORY_DELTA,'20% less memory');
  assert.equal(copy.TABS_CPU_DELTA,'20% less CPU time');
  assert.equal(copy.TABS_CPU_ROUNDS,'6 of 6 rounds');
  assert.equal(copy.TABS_ROWS.match(/<tr>/g).length,3);
  assert.match(copy.TABS_ROWS,/Browsy<\/th><td>400\.0 MiB<\/td><td>1\.20%<\/td><td>25\.95 s<\/td>/);
  assert.match(copy.TABS_ROWS,/Chrome 159<\/th><td>500\.0 MiB/);
  assert.match(copy.TABS_ROWS,/Safari 27\.2<\/th><td>320\.0 MiB/);
  assert.equal(copy.TABS_IDLE_LEADER,'Safari had the lowest median CPU use during the pause.');
  assert.equal(copy.TABS_END_DELTA,'20% less memory than Chrome');
  assert.equal(copy.TABS_TRIALS.match(/<tr>/g).length,18);
  assert.match(copy.TABS_TRIALS,/1 · Browsy<\/th><td>17\.05<\/td><td>0\.36<\/td><td>8\.54/);
  assert.doesNotMatch(JSON.stringify(copy),/@@|style=|<script/);
  assert.throws(()=>desktopTabsCopy({...report,rounds:report.rounds.slice(1)}));
  const regression=structuredClone(report);
  for(const trial of regression.rounds.flat().filter(t=>t.name==='Chrome')) {
    for(const {resources} of [trial.active,trial.idle,trial.resumed]) {
      for(const point of resources.samples) point[2]=200*2**20;
      resources.medianBytes=resources.peakBytes=200*2**20;
    }
  }
  assert.equal(desktopTabsCopy(regression).TABS_MEMORY_DELTA,'100% more memory');
});

test('opening time distinguishes equal and slower Chrome sessions',()=>{
  const same=desktopTabsCopy(desktopTabsReport(fixture()));
  assert.equal(same.TABS_ACTIVE_TIME,'finished in about the same time');
  const rows=fixture();
  for(const row of rows)row.trials.find(t=>t.name==='Chrome').active=phase(16000);
  const faster=desktopTabsCopy(desktopTabsReport(rows));
  assert.equal(faster.TABS_ACTIVE_TIME,'finished 3% sooner');
  assert.equal(faster.TABS_OPENING,'Median opening time was 15.50 s for Browsy, 16.00 s for Chrome and 15.50 s for Safari.');
});

test('pause rankings respect visible precision and the final reading can reverse',()=>{
  const rounds=fixture();
  const same=desktopTabsCopy(desktopTabsReport(rounds));
  assert.equal(same.TABS_IDLE_LEADER,'All three browsers tied for idle CPU at the precision shown.');
  assert.equal(same.TABS_END_DELTA,'about as much memory as Chrome');
  assert.equal(same.TABS_CPU_ROUNDS,'0 of 6 rounds');
  for(const {trials} of rounds) for(const trial of trials) {
    if(trial.name==='Chrome') {
      // Chrome uses more memory for most of the pause, then drops below Browsy.
      for(const phase of [trial.active,trial.idle,trial.resumed]) {
        const bytes=(phase===trial.resumed?324:450)*2**20;
        for(const sample of phase.resources.samples)sample[2]=bytes;
        phase.resources.peakBytes=phase.resources.medianBytes=bytes;
      }
      trial.idle.resources.samples.at(-1)[2]=324*2**20;
    } else trial.idle=phase(30000,trial.name==='Safari' ? .011 : .01104);
  }
  const copy=desktopTabsCopy(desktopTabsReport(rounds));
  assert.equal(copy.TABS_MEMORY_DELTA,'10% less memory');
  assert.equal(copy.TABS_END_DELTA,'25% more memory than Chrome');
  assert.equal(copy.TABS_IDLE_LEADER,'Browsy and Safari tied for the lowest idle CPU at the precision shown.');
});

test('reject incomplete, reordered, mixed or unrecognized desktop evidence',()=>{
  for(const change of [
    rows=>rows.pop(),rows=>rows.push(rows[0]),rows=>rows.reverse(),rows=>rows[2].round--,
    rows=>rows[0].trials.pop(),rows=>rows[4].trials.reverse(),
    rows=>rows[3].versions.Safari='27.3',rows=>rows[1].macOS='15.7.3',rows=>rows[4].machine.cores++,
    rows=>rows[5].machine.memoryBytes++,rows=>rows[1].freshDesktop=false,
    rows=>rows[1].path='/private',rows=>rows[0].versions.private=true,
    rows=>rows.forEach(row=>row.versions.Browsy='0.0.0'),
    rows=>rows.forEach(row=>row.browsyDmgSha256='0'.repeat(64)),
    rows=>rows.forEach(row=>row.versions.Chrome='private'),
    rows=>rows.forEach(row=>row.machine.cores=0),
    rows=>rows.forEach(row=>row.machine.memoryBytes=-1),
    rows=>rows.forEach(row=>row.arch='x86_64'),
    rows=>rows.forEach(row=>row.settleMs--),
  ]) {
    const rows=fixture();
    change(rows);
    assert.throws(()=>desktopTabsReport(rows),undefined,String(change));
  }
});

test('the same 680 × 500 frame fits every tab and the editor window stays the same size',()=>{
  for(const change of [
    t=>delete t.steps[0].viewport,t=>delete t.resume.viewport,
    t=>t.steps[0].viewport=[679,500,1],t=>t.steps[1].viewport=[680,501,1],
    t=>t.steps[2].viewport=[680,500,2],t=>t.steps[2].viewport.push('private'),
    t=>t.resume.viewport=[700,500,1],
    t=>delete t.steps[0].windowViewport,t=>delete t.resume.windowViewport,
    t=>t.steps[0].windowViewport=[679,500,1],t=>t.steps[1].windowViewport=[680,499,1],
    t=>t.steps[2].windowViewport=[800,600,2],t=>t.steps[2].windowViewport.push('private'),
    t=>t.steps[0].windowViewport=[1024.5,700,1],t=>t.steps[1].windowViewport=[700,20000,1],
    t=>t.resume.windowViewport=[959,600,1],t=>t.resume.windowViewport=[960,599,1],
  ]) {
    const rows=fixture();
    change(rows[0].trials[0]);
    assert.throws(()=>desktopTabsReport(rows),undefined,String(change));
  }
});

test('hashes, retained tabs, clock agreement and counters must survive every phase',()=>{
  for(const change of [
    t=>t.steps.reverse(),t=>t.steps.pop(),t=>t.steps[0].count--,t=>t.steps[0].hash='0'.repeat(64),
    t=>t.steps[1].app='chat',
    t=>t.steps[1].elapsedMs=100,t=>t.steps[2].p95Ms=Infinity,t=>t.steps[2].p95Ms=-1,
    t=>t.steps[0].p95Ms=t.steps[0].elapsedMs+10,t=>t.resume.count--,t=>t.resume.elapsedMs=1,
    t=>t.resume.hash=t.steps[3].hash,t=>t.retained--,t=>t.steps[3].url='private',
    t=>t.resume.path='private',t=>t.idle.cookies=[],t=>t.resumed.resources.private=true,
    t=>t.active=phase(13500),t=>t.active=phase(26000),t=>t.resumed=phase(5000,1.4,3),
    t=>t.resumed=phase(16000,1.4,3),t=>t.idle=phase(29950,.012,3),t=>t.idle=phase(31001,.012,3),
    t=>delete t.idle,t=>t.active.resources.samples.pop(),t=>t.idle.resources.cpuMs++,
    t=>t.resumed.resources.samples[0][2]--,t=>t.resumed=phase(6100,1.4,4),
    t=>t.resumed.resources.peakBytes++,t=>t.active=phase(15500,6),
    t=>t.idle=phase(30000,.012,1),t=>t.resumed=phase(6100,1.4,2),
    t=>{
      // A six-core burst on a five-core host, even though the total would fit.
      const {samples}=t.active.resources;
      for(const row of samples) row[1]=Math.min(row[0]*6,t.active.resources.cpuMs);
    },
  ]) {
    const rows=fixture();
    change(rows[0].trials[0]);
    assert.throws(()=>desktopTabsReport(rows),undefined,String(change));
  }
});

test('the command accepts six regular files and keeps rejected evidence out of CI logs',t=>{
  const dir=mkdtempSync(join(tmpdir(),'browsy-tabs-report.'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const rows=fixture();
  for(const row of rows) writeFileSync(join(dir,'round-'+row.round+'.json'),JSON.stringify(row));
  const run=()=>execFileSync(process.execPath,['scripts/desktop-tabs-report.mjs',dir],{
    encoding:'utf8',stdio:'pipe',timeout:10000,maxBuffer:2**21,
  });
  assert.deepEqual(JSON.parse(run()),desktopTabsReport(rows));
  const corrupt=join(dir,'round-1.json');
  rows[0].trials[1].idle.resources.url='private-host.invalid';
  for(const data of [JSON.stringify(rows[0]),'private-host.invalid']) {
    writeFileSync(corrupt,data);
    assert.throws(run,error=>error.status===1 && error.stdout==='' && !error.stderr.includes('private-host.invalid'));
  }
  writeFileSync(join(dir,'round-7.json'),'{}');
  assert.throws(run,/Expected round-1/);
});
