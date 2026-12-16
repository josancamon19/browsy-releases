// Recompute the stored measurements offline. Never copy paths, URLs, sample
// records, arbitrary metadata or the original SVG into the shared report.
import assert from 'node:assert/strict';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual,parseArgs} from 'node:util';
import {tasks,viewport} from '../tests/compare/fixture.mjs';
import {projectMetrics,checkDocuments} from '../tests/compare/project.mjs';
import {metrics,order,summarize} from '../tests/compare/results.mjs';
import {singleMetrics} from '../tests/compare/single.mjs';
import {minimumRequests,sites} from '../tests/compare/evidence.mjs';
import {timeline} from '../tests/compare/timeline.mjs';
import {checkPreparation,tabTiming} from '../tests/compare/trial.mjs';
import {compilerEngines,compilerMetrics} from './comparison-view.mjs';

const labels=['Browsy','Chrome','Chrome additional','ArcCore (engine only)'];
const jobs={
  tabs:[{name:'Four tabs'}],project:[{name:'Open project',sites}],sites,
  compiler:[{name:'TypeScript'}],speedometer:[{name:'Speedometer 3.1'}],
};
const columns={
  tabs:['firstReadyMs','startupCpuMs','singleMiB','activeMs','activeCpuMs','activeMiB',
    'activePeakMiB','p95LagMs','paintMs','idleMiB','idleCpuMs','idleCorePct','finalMiB',
    'resumeMs','resumeCpuMs','resumeMiB','resumeP95LagMs','finishedCpuMs'],
  project:['loadMs','loadCpuMs','peakMiB','settleCpuMs','idleMiB','idleCpuMs','idleCorePct',
    'editCpuMs','editMs','editMiB','p95LagMs','wholeCpuMs'],
  compiler:compilerMetrics,
  speedometer:['ms','cpuMs','medianMiB','peakMiB','score','editorMs'],
  sites:['ms','cpuMs','medianMiB','peakMiB','paintMs','largestMs','bytes','requests'],
};
const resumeHash='29c6b802efdcc944c97a8e09a76649caaeff109f2c9ea00212949f6be48678d8';
const versionPattern=/^\d{1,8}(?:\.\d{1,8}){1,4}$/;

function configuration({revision,browsers,rounds,chip,macOS,timestamp,mode,warm,idle,jobs:actual,
  preparationMs,settle,engineSources},subset) {
  assert.match(revision,/^[0-9a-f]{40}$/,'Invalid Git revision');
  assert.match(chip,/^Apple [AM]\d{1,2}(?: Pro| Max| Ultra)?$/,'Unexpected chip name');
  assert.match(macOS,versionPattern,'Invalid macOS version');
  assert.equal(new Date(timestamp).toISOString(),timestamp,'Invalid timestamp');
  const verified=compilerEngines(browsers,engineSources);
  if(verified) {
    assert.ok(subset && mode==='compiler','Use --subset with a single compiler run for both engines');
  } else {
    const names=browsers.map(b=>b.name);
    const expected=labels.filter((name,i)=>!subset || i<2 || names.includes(name));
    assert.deepEqual(names,expected,'Unexpected browser list');
  }
  for(const browser of browsers) assert.match(browser.version,versionPattern,'Invalid browser version');
  assert.ok(Number.isSafeInteger(rounds) && rounds>0 && (subset || rounds===4),'Unexpected rounds');
  assert.ok(typeof mode==='string' && Object.hasOwn(jobs,mode),'Unknown workload');
  assert.deepEqual(actual,jobs[mode],'Workload definition changed');
  if(mode==='tabs') {
    assert.equal(typeof warm,'boolean');
    assert.ok(Number.isSafeInteger(idle) && idle>0 && (subset || idle===(warm?120000:15000)),
      'Unexpected four-tab idle duration');
    if(preparationMs===undefined && settle===undefined) {
      assert.ok(!warm || subset,'Use --subset for the older 20-second restart preparation');
    } else assert.deepEqual({preparationMs,settle},tabTiming(warm),'Unexpected four-tab timing');
  } else {
    assert.equal(warm,false);
    assert.equal(idle,mode==='project'?60000:0);
  }
  return {revision,browsers:browsers.map(({name,version})=>({name,version})),rounds,chip,macOS,
    ...(verified?{engineSources:verified}:{})};
}

// Phase boundaries are saved separately. Ensure each one is a real reading
// in the correct sequence, so changing only a mark cannot alter the result.
function checkSamples({samples,marks},mode) {
  assert.ok(samples.length>3,'Missing samples');
  for(const p of samples) {
    assert.ok(p.pressure===1 && Number.isSafeInteger(p.bytes) && p.bytes>0,'Bad footprint or pressure');
    const groups=[p.browser,p.renderer,p.other];
    // Current meters count generic GPU helpers in "other". Earlier pilot
    // files had a separate group which also contributes to the totals.
    if(Object.hasOwn(p,'gpu')) groups.push(p.gpu);
    assert.ok(p.browser.count===1 && (mode==='tabs' || (p.count>=3 && p.renderer.count>=1)),
      'Incomplete browser process tree');
    for(const key of ['count','bytes']) {
      assert.ok(groups.every(g=>Number.isSafeInteger(g[key]) && g[key]>=0) &&
        groups.reduce((sum,g)=>sum+g[key],0)===p[key],'Incomplete process totals');
    }
    // Reaped children add CPU time to the total only. Counters are stored
    // to six decimal places, with independent rounding for each group.
    assert.ok(groups.every(g=>Number.isFinite(g.cpuMs) && g.cpuMs>=0) &&
      groups.reduce((sum,g)=>sum+g.cpuMs,0)<=p.cpuMs+.00001,'Incomplete CPU total');
  }
  const phases=mode==='tabs'?['first',...tasks.map(t=>t.app),'worked','idle','end','resumed','finished']:
    mode==='project'?['start',...sites.map((_,i)=>'site'+i),'loaded','idle','edit','end']:[];
  let i=0;
  for(const phase of phases) {
    const mark=marks[phase];
    while(i<samples.length && samples[i].ms<mark.ms) i++;
    assert.deepEqual(samples[i++],mark,'Invalid phase boundary '+phase);
  }
}

function checkTabs(t,{idle,warm,preparationMs},runs) {
  const legacy=preparationMs===undefined;
  assert.ok(t.idle===idle && t.warm===warm && t.settle===tabTiming(warm).settle && t.preparationMs===preparationMs,
    'Tab setup changed');
  if(!warm) assert.equal(t.preparation,undefined,'Unexpected preparation on a fresh profile');
  else if(legacy) {
    // Older runs kept only the last reading including launch time. Their
    // setup deadline was 20 seconds plus 25 seconds for the first page.
    const p=t.preparation;
    assert.ok(p?.pressure===1 && p.elapsedMs===undefined && Number.isFinite(p.ms) &&
      p.ms>=19990 && p.ms<=45000,'Invalid legacy restart preparation');
  } else checkPreparation(t.preparation,preparationMs);
  const {first,inbox,worked,idle:rest}=t.marks;
  const settled=inbox.ms-first.ms;
  assert.ok(settled>=t.settle-10 && settled<=t.settle+1000 && rest.ms-worked.ms>=1490,'Tabs did not settle');
  assert.equal(t.steps.length,tasks.length);
  if(t.name==='Browsy') assert.equal(t.sidebarVerified,true,'Missing sidebar check');
  if(t.renderer!=='Brave') {
    assert.match(t.renderer,/ANGLE Metal Renderer: Apple/);
    const gpu=runs.find(r=>r.renderer!=='Brave')?.renderer;
    if(gpu) assert.equal(t.renderer,gpu,'GPU changed');
  } else assert.equal(t.name,'Browsy');
  for(const [i,step] of [...t.steps,t.resume].entries()) {
    const resume=i===tasks.length;
    const task=resume?tasks.at(-1):tasks[i];
    assert.equal(step.hash,resume?resumeHash:task.hash,'Tab output changed');
    assert.ok(step.count===task.steps && step.lag.length===step.count && step.lag.every(Number.isFinite) &&
      Number.isFinite(step.elapsed) && step.elapsed>=(step.count-1)*task.period-5,'Incomplete tab actions');
    if(!resume) {
      assert.equal(step.app,task.app);
      assert.ok(Array.isArray(step.firstViewport) && step.firstViewport.length===3 &&
        step.firstViewport.every(n=>Number.isFinite(n) && n>0),'Invalid initial viewport');
      if(legacy) assert.deepEqual(step.firstViewport,viewport,'No settled viewport in legacy trial');
      if(!legacy || step.viewport!==undefined)
        assert.deepEqual(step.viewport,viewport,'Settled tab viewport differed');
      assert.ok(Number.isFinite(step.paint) && step.paint>=0,'Missing first paint');
    }
  }
}

function checkDocument(e,site,first) {
  assert.ok(Number.isSafeInteger(e.bytes) && e.bytes>=site.minBytes &&
    Math.abs(e.bytes-first.bytes)<=first.bytes*.01,'Public document changed');
  assert.ok(Number.isFinite(e.paintMs) && e.paintMs>0 && e.paintMs<=10000 &&
    Number.isFinite(e.largestMs) && e.largestMs>0 && e.largestMs<=10000 &&
    Number.isFinite(e.area) && e.area>0 && Number.isSafeInteger(e.requests) && e.requests>=minimumRequests(site),
    'Invalid public page evidence');
}

function verify(t,config,job,runs) {
  const {mode}=config;
  checkSamples(t,mode);
  if(mode==='tabs') {
    checkTabs(t,config,runs);
    return metrics(t);
  }
  assert.equal(t.site,job.name,'Unexpected trial workload');
  const first=runs[0]?.evidence??t.evidence;
  if(mode==='project') {
    checkDocuments(first,t.evidence);
    sites.forEach((site,i)=>checkDocument(t.evidence[i],site,first[i]));
    return projectMetrics(t);
  }
  // singleMetrics merges evidence into its return value. An input file must
  // never supply its own CPU, elapsed time or memory in that object.
  const keys=columns[mode].slice(4);
  if(mode==='sites') {
    keys.push('area');
    checkDocument(t.evidence,job,first);
  }
  assert.deepEqual(Object.keys(t.evidence).sort(),keys.sort(),'Unexpected evidence fields');
  assert.ok(keys.every(k=>Number.isFinite(t.evidence[k]) && t.evidence[k]>0),'Invalid workload result');
  return singleMetrics(t);
}

// Process one workload folder at a time. The optional subset still requires
// every browser, round and job declared in each supplied configuration.
export async function collect(inputs,{subset=false}={}) {
  const tests=[],seen=new Set();
  let common,memory,trialCount=0,totalSamples=0;
  for await(const {config,trials,medians,svg} of inputs) {
    const meta=configuration(config,subset);
    common??=meta;
    assert.deepEqual(meta,common,'Revision, hardware, browser versions or rounds changed');
    const {mode,warm,idle,timestamp,browsers,rounds,siteOrder}=config;
    // Older site runs started each page with the same browser.
    const rotating=Object.hasOwn(config,'siteOrder');
    if(rotating) assert.ok(mode==='sites' && siteOrder==='rotating','Unexpected site order');
    const tabs=mode==='tabs',kind=tabs && warm?'restart':mode;
    assert.ok(!seen.has(kind),'Duplicate workload '+kind);
    seen.add(kind);
    assert.equal(trials.length,jobs[mode].length*browsers.length*rounds,'Incomplete trial count');
    const keys=columns[mode],measurements={},summaries={};
    let i=0;
    for(const [index,job] of jobs[mode].entries()) {
      const runs=[],values=[],rows=[];
      for(let n=0;n<rounds;n++) for(const browser of order(browsers,n,rotating?index:0)) {
        const t=trials[i++];
        assert.ok(t.round===n+1 && t.version===browser.version && t.name===browser.name,
          'Unexpected browser, version or round in trial '+i);
        const result=verify(t,config,job,runs);
        assert.ok(keys.every(key=>Number.isFinite(result[key]) && result[key]>=0),'Invalid measurement');
        rows.push([browser.name,t.round,...keys.map(key=>Number(result[key].toFixed(3)))]);
        values.push({name:t.name,result});
        runs.push(t);
        totalSamples+=t.samples.length;
        trialCount++;
      }
      // Use full precision until after the original medians are verified.
      summaries[job.name]=summarize(values,t=>t.result);
      measurements[job.name]=rows;
      if(tabs) {
        const regenerated=timeline(runs);
        assert.ok(regenerated===svg,'Memory graph does not match samples');
        if(warm && idle>=120000) memory=regenerated;
      }
    }
    assert.deepEqual(tabs?summaries['Four tabs']:summaries,medians,'Medians do not match samples');
    const tabInfo=tabs?{idleSeconds:idle/1000,warm,settleSeconds:trials[0].settle/1000,
      preparationSeconds:(config.preparationMs??(warm?20000:0))/1000,
      initialViewportMismatches:trials.flatMap(t=>t.steps).filter(s=>!isDeepStrictEqual(s.firstViewport,viewport)).length,
    }:{};
    tests.push({mode,timestamp,...tabInfo,...(rotating?{siteOrder}:{}),
      columns:['browser','round',...keys],measurements});
  }
  assert.ok(tests.length && (subset || seen.size===6),'Expected six workloads, or use --subset');
  return {data:{...common,tests},memory,trialCount,totalSamples};
}

export async function* readRuns(paths) {
  for(const path of paths) {
    const read=file=>readFile(join(path,file),'utf8');
    const json=async file=>JSON.parse(await read(file));
    const config=await json('configuration.json');
    const files=(await readdir(path)).filter(f=>/^trial-.*\.json$/.test(f));
    const trials=[];
    // Generate the expected sequence, including runs with 100+ trials.
    for(let i=1;i<=files.length;i++) trials.push(await json('trial-'+String(i).padStart(2,'0')+'.json'));
    yield {config,trials,medians:await json('medians.json'),
      svg:config.mode==='tabs'?await read('memory.svg'):undefined};
  }
}

export function formatTrials(data) {
  // Keep each browser's numeric row on one line in the reviewable JSON.
  const text=JSON.stringify(data,null,2).replace(/\[\s*"[^"\n]+",\s*\d+,[\d.,\s-]+\]/g,
    row=>JSON.stringify(JSON.parse(row)));
  assert.deepEqual(JSON.parse(text),data);
  return text+'\n';
}

const usage='node scripts/comparison-report.mjs --output DIR [--subset] RUN_DIR...';
async function main() {
  const {values,positionals}=parseArgs({allowPositionals:true,options:{
    output:{type:'string'},subset:{type:'boolean'},help:{type:'boolean'},
  }});
  if(values.help) return console.log(usage);
  if(!values.output || !positionals.length) throw Error(usage);
  const {data,memory,trialCount,totalSamples}=await collect(readRuns(positionals),values);
  const text=formatTrials(data);
  await mkdir(values.output,{recursive:true});
  const existing=await readdir(values.output);
  const json='comparison-trials.json',svg='comparison-memory.svg';
  if(existing.includes(json) || existing.includes(svg)) throw Error('Choose a directory without a previous report.');
  const write=(file,body)=>writeFile(join(values.output,file),body,{flag:'wx'});
  await write(json,text);
  if(memory) await write(svg,memory);
  for(const t of data.tests) if(t.mode==='tabs') {
    const pages=data.rounds*data.browsers.length*tasks.length;
    console.log((t.warm?'Restarted':'Fresh')+' tabs, '+t.preparationSeconds+' s preparation. '+
      t.initialViewportMismatches+' of '+pages+' initial viewports differed from the target.');
  }
  console.log('Verified '+trialCount+' trials and '+totalSamples+' samples. Wrote '+json+(memory?' and '+svg:'')+'.');
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
