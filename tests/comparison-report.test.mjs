import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collect,formatTrials} from '../scripts/comparison-report.mjs';
import {prepare} from '../scripts/comparison-view.mjs';
import {engineSources} from './compare/browsers.mjs';
import {tasks,viewport} from './compare/fixture.mjs';
import {projectMetrics} from './compare/project.mjs';
import {metrics,order,summarize} from './compare/results.mjs';
import {singleMetrics,sites} from './compare/single.mjs';
import {timeline} from './compare/timeline.mjs';
import {tabTiming} from './compare/trial.mjs';

const labels=['Browsy','Chrome','Chrome additional','ArcCore (engine only)'];
const subset={subset:true};
const privateField='/private/not-for-publication';
const evidence=({minBytes})=>({bytes:minBytes,paintMs:12,largestMs:15,area:200,requests:4});
const step=t=>({app:t.app,hash:t.hash,count:t.steps,elapsed:t.period*t.steps,paint:10,
  firstViewport:viewport,viewport,lag:Array(t.steps).fill(5)});

function samples(times) {
  const marks={},samples=[];
  function add(ms) {
    const cpuMs=ms/4,bytes=100*1048576;
    const p={ms,bytes,cpuMs,pressure:1,count:8,browser:{count:1,bytes:bytes/4,cpuMs:cpuMs/4},
      renderer:{count:6,bytes:bytes/2,cpuMs:cpuMs/2},other:{count:1,bytes:bytes/4,cpuMs:cpuMs/4}};
    samples.push(p);
    return p;
  }
  for(const [name,ms] of Object.entries(times)) {
    while(samples.length && samples.at(-1).ms+1000<ms) add(samples.at(-1).ms+1000);
    marks[name]=add(ms);
  }
  return {marks,samples};
}

function trial(mode,job,idle,warm) {
  if(mode==='tabs') {
    const end=36900+idle;
    return {...samples({first:1000,inbox:21000,calendar:23400,chat:25800,editor:29640,worked:35400,
      idle:36900,end,resumed:end+3000,finished:end+8760}),idle,warm,settle:20000,sidebarVerified:true,
      preparationMs:warm?150000:0,preparation:warm?{pressure:1,ms:150500,elapsedMs:150000}:undefined,
      renderer:'ANGLE Metal Renderer: Apple M1 Max',steps:tasks.map(step),
      resume:{...step(tasks.at(-1)),hash:'29c6b802efdcc944c97a8e09a76649caaeff109f2c9ea00212949f6be48678d8'}};
  }
  if(mode==='project') return {
    ...samples({start:20000,site0:20100,site1:30100,site2:40100,site3:50100,site4:60100,
      loaded:70200,idle:90200,edit:150200,end:155960}),
    site:job.name,edit:step(tasks.at(-1)),evidence:sites.map(s=>({name:s.name,...evidence(s)})),
  };
  return {samples:samples({start:20000,end:30000}).samples,site:job.name,
    evidence:mode==='sites'?evidence(job):mode==='compiler'?{compileMs:1.234567,p95FrameMs:10}:{score:42,editorMs:18}};
}

// Everything stays in memory. No browser, credentials or recorded runs.
function folder(mode,{warm=false,small=false,dual=false,rotating=false,rounds=small?1:4}={}) {
  const names=dual?['Browsy','Chrome','ArcCore (engine only)','Dia (engine only)']:labels.slice(0,small?2:4);
  const browsers=names.map((name,i)=>({name,version:dual && i>1?'159.0.8154.59':'159.0.1.2',binary:privateField}));
  const idle=mode==='project'?60000:mode==='tabs'?(warm?120000:15000):0;
  const jobs={sites,project:[{name:'Open project',sites}],tabs:[{name:'Four tabs'}],
    compiler:[{name:'TypeScript'}],speedometer:[{name:'Speedometer 3.1'}]}[mode];
  const config={mode,rounds,warm,idle,browsers,jobs,revision:'a'.repeat(40),timestamp:new Date(0).toISOString(),
    ...(dual?{engineSources:{...engineSources}}:{}),
    ...(rotating?{siteOrder:'rotating'}:{}),
    ...(mode==='tabs'?{preparationMs:warm?150000:0,settle:20000}:{}),
    chip:'Apple M1 Max',macOS:'15.7.3',profile:privateField};
  const trials=[],medians={};
  for(const [index,job] of jobs.entries()) {
    const base=trial(mode,job,idle,warm);
    const runs=[];
    const first=rotating?index%browsers.length:0;
    const sequence=browsers.slice(first).concat(browsers.slice(0,first));
    for(let i=0;i<rounds;i++) for(const b of order(sequence,i)) runs.push({...base,...b,round:i+1});
    trials.push(...runs);
    medians[job.name]=summarize(runs,mode==='tabs'?metrics:mode==='project'?projectMetrics:singleMetrics);
  }
  return mode==='tabs'?{config,trials,medians:medians['Four tabs'],svg:timeline(trials)}:{config,trials,medians};
}

test('the hosted Mac keeps its exact virtual chip label in the report and viewer',async()=>{
  const run=folder('compiler',{small:true});
  run.config.chip='Apple M1 (Virtual)';
  const {data}=await collect([run],subset);
  assert.equal(data.chip,run.config.chip);
  assert.equal(prepare(data).chip,run.config.chip);
  for(const invalid of ['Apple M1 (Virtual) extra','Apple M1 (guest)','Apple M1 (Virtual)'+privateField]) {
    run.config.chip=invalid;
    await assert.rejects(collect([run],subset),/Unexpected chip name/);
    assert.throws(()=>prepare({...data,chip:invalid}),/Unexpected chip name/);
  }
});

test('full report checks six workloads and publishes only the long restarted graph',async()=>{
  const warm=folder('tabs',{warm:true});
  const runs=[folder('tabs'),warm,folder('project'),folder('compiler'),folder('speedometer'),folder('sites')];
  const {data,memory,trialCount}=await collect(runs);
  assert.equal(trialCount,160);
  assert.ok(!Object.hasOwn(data,'engineSources'));
  assert.equal(memory,warm.svg);
  const exported=formatTrials(data);
  assert.doesNotMatch(exported+memory,/not-for-publication|https:\/\/|ANGLE Metal/);
  assert.deepEqual(JSON.parse(exported),data);
  assert.equal(exported.split('\n').filter(line=>line.includes('["Browsy",')).length,40);
  const project=data.tests[2];
  assert.equal(project.measurements['Open project'][0][project.columns.indexOf('settleCpuMs')],5000);
  assert.equal(data.tests[5].measurements['Rust Vec'].length,16);
  assert.ok(data.tests.every(t=>!Object.hasOwn(t,'siteOrder')));
  assert.deepEqual(Object.values(data.tests[5].measurements).map(rows=>rows[0][0]),Array(5).fill('Browsy'));
  assert.deepEqual(data.tests.slice(0,2).map(t=>[t.warm,t.idleSeconds]),[[false,15],[true,120]]);
  assert.deepEqual(data.tests.slice(0,2).map(t=>[t.preparationSeconds,t.settleSeconds,t.initialViewportMismatches]),
    [[0,20,0],[150,20,0]]);
  await assert.rejects(collect(runs.slice(0,5)),/six workloads/);
  runs[0].config.browsers[3].name='Dia (engine only)';
  await assert.rejects(collect(runs),/Unexpected browser list/);
});

test('new site comparisons rotate first visits and export the order only on the sites workload',async()=>{
  const runs=[folder('tabs'),folder('tabs',{warm:true}),folder('project'),folder('compiler'),
    folder('speedometer'),folder('sites',{rotating:true})];
  const {data,trialCount}=await collect(runs);
  assert.equal(trialCount,160);
  const report=JSON.parse(formatTrials(data));
  assert.ok(!Object.hasOwn(report,'siteOrder'));
  assert.deepEqual(report.tests.filter(t=>Object.hasOwn(t,'siteOrder')).map(t=>t.mode),['sites']);
  const pages=report.tests.at(-1);
  assert.equal(pages.siteOrder,'rotating');
  assert.deepEqual(Object.values(pages.measurements).map(rows=>rows[0][0]),[...labels,'Browsy']);
});

test('the site order must match every trial and cannot be attached to another workload',async()=>{
  const legacy=folder('sites');
  legacy.config.siteOrder='rotating';
  await assert.rejects(collect([legacy],subset),/Unexpected browser, version or round/);
  const run=folder('sites',{rotating:true});
  delete run.config.siteOrder;
  await assert.rejects(collect([run],subset),/Unexpected browser, version or round/);
  run.config.siteOrder='rotating';
  const [a,b]=run.trials.splice(-2);
  run.trials.push(b,a);
  await assert.rejects(collect([run],subset),/Unexpected browser, version or round/);
  for(const value of ['fixed','',false,null,undefined]) {
    const bad=folder('sites',{small:true});
    bad.config.siteOrder=value;
    await assert.rejects(collect([bad],subset),/Unexpected site order/);
  }
  for(const mode of ['compiler','speedometer','project','tabs']) {
    const bad=folder(mode,{small:true});
    bad.config.siteOrder='rotating';
    await assert.rejects(collect([bad],subset),/Unexpected site order/);
  }
});

test('a separate TypeScript subset preserves both verified framework identities and every round',async()=>{
  for(const rounds of [1,8]) {
    const run=folder('compiler',{dual:true,rounds});
    const {data,memory,trialCount}=await collect([run],subset);
    assert.equal(trialCount,4*rounds);
    assert.equal(memory,undefined);
    const exported=formatTrials(data);
    assert.doesNotMatch(exported,/not-for-publication/);
    const report=JSON.parse(exported);
    assert.deepEqual(report.engineSources,{
      arc:'1.177.0',dia:'1.62.0',
      arcCDHash:'b11ca9a7f98bdd808bda867d50eb6992543c94c317ae6bb4d583070f36d123f4',
      diaCDHash:'6ce64ac568fdb17af4c6dade5b3891a4058470732e8e8d341e746afa5fd4176c',
    });
    assert.deepEqual(report.tests[0].measurements.TypeScript.map(r=>r.slice(0,2)),
      run.trials.map(t=>[t.name,t.round]));
    assert.deepEqual(prepare(report).engines.map(e=>e.name),
      ['Browsy','Chrome 159','Arc (engine only)','Dia (engine only)']);
  }
});

test('framework results cannot enter a standard run or mix builds, jobs or rounds',async()=>{
  const run=folder('compiler',{dual:true});
  await assert.rejects(collect([run]),/subset/);
  await assert.rejects(collect([folder('speedometer',{dual:true})],subset));
  await assert.rejects(collect([run,folder('speedometer')],subset));
  const standard=folder('compiler');
  standard.config.engineSources=engineSources;
  await assert.rejects(collect([standard],subset));
  for(const change of [
    r=>delete r.config.engineSources,r=>r.config.engineSources=null,
    r=>r.config.engineSources.arc='1.177.1',r=>r.config.engineSources.dia=1.62,
    r=>r.config.engineSources.arcCDHash=engineSources.diaCDHash,r=>delete r.config.engineSources.diaCDHash,
    r=>r.config.engineSources.path=privateField,r=>r.config.jobs.push({name:'TypeScript'}),
    r=>r.config.browsers[2].version='159.0.8154.60',r=>r.config.browsers[3].version='159.0.8154.60',
    r=>r.config.browsers[2].name='Arc (engine only)',r=>r.config.browsers[3].name='Dia',
    r=>r.trials[2].name='ArcCore (engine only)',r=>r.trials[3].version='159.0.8154.61',
    r=>r.trials[4].round=1,r=>r.trials.splice(4,4,...r.trials.slice(0,4)),
    r=>r.trials[4].name='Chrome additional',r=>r.trials.pop(),
  ]) {
    const copy=structuredClone(run);
    change(copy);
    await assert.rejects(collect([copy],subset),undefined,String(change));
  }
});

test('only restarted profiles prepare for 150 seconds before the measured launch',async()=>{
  assert.deepEqual(tabTiming(false),{preparationMs:0,settle:20000});
  assert.deepEqual(tabTiming(true),{preparationMs:150000,settle:20000});
  for(const change of [
    r=>r.config.preparationMs=20000,r=>r.config.settle=150000,r=>r.trials[0].preparationMs=0,
    r=>r.trials[0].settle=150000,
    r=>r.trials[0].preparation.ms=20500,r=>r.trials[0].preparation.elapsedMs=20000,
    r=>r.trials[0].preparation.pressure=2,r=>delete r.trials[0].preparation,
  ]) {
    const run=folder('tabs',{small:true,warm:true});
    change(run);
    await assert.rejects(collect([run],subset),undefined,String(change));
  }
  const delayed=folder('tabs',{small:true});
  const t=delayed.trials[0];
  t.marks.inbox=t.samples.find(s=>s.ms===23000);
  await assert.rejects(collect([delayed],subset),/Tabs did not settle/);
  const fresh=folder('tabs',{small:true});
  fresh.trials[0].preparation={pressure:1,ms:20500};
  await assert.rejects(collect([fresh],subset),/Unexpected preparation/);
});

test('count transient initial layout changes and require evidence of the settled viewport',async()=>{
  const run=folder('tabs',{warm:true,small:true});
  const t=run.trials[0];
  t.steps=structuredClone(t.steps);
  t.steps[0].firstViewport=[1190,854,1];
  const {data}=await collect([run],subset);
  assert.equal(data.tests[0].initialViewportMismatches,1);
  t.steps[0].viewport=[1190,854,1];
  await assert.rejects(collect([run],subset),/Settled tab viewport differed/);
  delete t.steps[0].viewport;
  await assert.rejects(collect([run],subset),/Settled tab viewport differed/);
});

test('older trials require exact initial sizes and disclose the shorter restart preparation',async()=>{
  const runs=[folder('tabs'),folder('tabs',{warm:true})];
  for(const {config,trials} of runs) {
    delete config.preparationMs;
    delete config.settle;
    for(const t of trials) {
      delete t.preparationMs;
      if(t.warm) t.preparation={pressure:1,ms:20500};
      for(const s of t.steps) delete s.viewport;
    }
  }
  await assert.rejects(collect(runs),/older 20-second/);
  const {data}=await collect(runs,subset);
  assert.deepEqual(data.tests.map(t=>t.preparationSeconds),[0,20]);
  runs[1].trials[0].steps[0].firstViewport=[1190,854,1];
  await assert.rejects(collect(runs,subset),/No settled viewport/);
});

test('subset permits one round using installed Chrome, preserving rounded values and browser order',async()=>{
  const run=folder('compiler',{small:true});
  const {data,memory}=await collect([run],subset);
  assert.equal(memory,undefined);
  assert.deepEqual(data.tests[0].measurements.TypeScript,[
    ['Browsy',1,10000,2500,100,100,1.235,10],['Chrome',1,10000,2500,100,100,1.235,10]
  ]);
  // A pilot that counted the same helper separately has identical totals.
  const sample=run.trials[0].samples[1];
  sample.gpu=sample.other;
  sample.other={count:0,bytes:0,cpuMs:0};
  assert.deepEqual((await collect([run],subset)).data,data);
  await assert.rejects(collect([run]));
  await assert.rejects(collect([run,run],subset),/Duplicate/);
  const next=folder('speedometer',{small:true});
  next.config.revision='b'.repeat(40);
  await assert.rejects(collect([run,next],subset),/Revision/);
});

test('offline reports require enough requests for the Playground document and two scripts',async()=>{
  for(const mode of ['sites','project']) {
    const input=structuredClone(folder(mode,{small:true}));
    const evidence=mode==='project'?input.trials[0].evidence.find(t=>t.name==='Rust Playground'):
      input.trials.find(t=>t.site==='Rust Playground').evidence;
    evidence.requests=2;
    // Keep the stored medians consistent so the document check stands alone.
    if(mode==='sites')input.medians['Rust Playground']=summarize(
      input.trials.filter(t=>t.site==='Rust Playground'),singleMetrics);
    await assert.rejects(collect([input],subset),/Invalid public page evidence/);
  }
});

test('reject missing or altered trials, unsafe metadata, fabricated measurements and unequal work',async()=>{
  for(const [mode,change] of [
    ['compiler',r=>r.trials.pop()],['compiler',r=>r.trials.reverse()],
    ['compiler',r=>r.trials[1].round++],['compiler',r=>r.trials[0].version='158.0'],
    ['compiler',r=>r.config.chip=privateField],['compiler',r=>r.config.browsers[0].version=privateField],
    ['compiler',r=>r.medians.TypeScript.Chrome.compileMs+=.000001],
    ['compiler',r=>r.trials[0].samples[2].pressure=2],['compiler',r=>r.trials[0].samples[1].bytes++],
    ['compiler',r=>r.trials[0].evidence.cpuMs=1],['speedometer',r=>r.trials[0].evidence.score=0],
    ['tabs',r=>r.svg+='altered'],['tabs',r=>r.trials[0].resume.hash='wrong'],
    ['tabs',r=>r.trials[0].marks.idle={...r.trials[0].marks.idle,ms:1}],
    ['tabs',r=>r.trials[0].sidebarVerified=false],['sites',r=>r.trials[1].evidence.bytes*=2],
    ['project',r=>r.trials[0].evidence.reverse()],['project',r=>r.trials[0].edit.count--],
  ]) {
    const input=structuredClone(folder(mode,{small:true}));
    change(input);
    await assert.rejects(collect([input],subset),undefined,String(change));
  }
});
