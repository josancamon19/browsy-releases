// Read only the portable comparison report, never raw profiles or trace files.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {engineSources,frameworkVersion} from '../tests/compare/browsers.mjs';
import {median,order} from '../tests/compare/results.mjs';

// A comparison identifies the source that ran it. The current website
// can point at a newer release without changing those labels.
const measuredTag=Object.freeze({version:'0.1.10',revision:'e56f316a5ea9bd10b2ed36389aa3da21b7521ae2',engine:'159.1.101.63'});
export const engineStudy=Object.freeze({version:'0.1.13',revision:'5502e04f53cd0a7152c7c2cc1f88fd161a780969',engine:'159.1.101.66'});
export const siteStudy=Object.freeze({version:'0.1.10',revision:'2b50d4cb0935ee95724dc818cfedc85b82b34ca6',engine:'159.1.101.63'});
const releases=[
  {version:'0.1.2',revision:'312d6bdde0637852b6c837cbe751366e4bcc611e',engine:'159.1.101.63'},
  {version:'0.1.6',revision:'36e2043c1afca40717e5bf8ef9a01661f5294eb6',engine:'159.1.101.63'},
  {version:'0.1.7',revision:'2132bb8e3505499689b01d58ee200dfb0fa72601',engine:'159.1.101.63'},
  {version:'0.1.8',revision:'a8f5d3ebcd7957b65b65315d1cff455a43ea2bfe',engine:'159.1.101.63'},
  {version:'0.1.9',revision:'90043522e8af5e38279b21f00fdff5fb73c643c2',engine:'159.1.101.63'},
  measuredTag,
  {version:'0.1.10',revision:'59b6e94e8d4eab31b5e13aa538bd81730f2cda57',engine:'159.1.101.63'},
  {version:'0.1.11',revision:'5ace4224ceeae7deb4c382b5e71e88e09ffb057d',engine:'159.1.101.63'},
  engineStudy,
  siteStudy,
].map(Object.freeze);
// Publishing a newer app does not relabel existing measurements.
export const measuredRelease=measuredTag;

export function comparisonRelease(revision,engine) {
  return releases.find(r=>revision===r.revision && engine===r.engine);
}

const names={
  Browsy:'Browsy',Chrome:'Chrome (installed)','Chrome additional':'Chrome (additional)',
  'ArcCore (engine only)':'ArcCore (engine only)',
};
const frameworkNames={
  Browsy:'Browsy',Chrome:'Chrome',
  'ArcCore (engine only)':'Arc (engine only)','Dia (engine only)':'Dia (engine only)',
};
export const compilerMetrics=Object.freeze(['ms','cpuMs','medianMiB','peakMiB','compileMs','p95FrameMs']);
export const siteNames=Object.freeze(['Rust Vec','React Learn','GitHub source','Rust Playground','MDN Array.map']);
export const siteMetrics=Object.freeze(['ms','cpuMs','medianMiB','peakMiB','paintMs','largestMs','bytes','requests']);

// Three independent hosted runs on the same configuration. The signed
// Chrome download is the reference. Keep the installed version visible too.
// Only the earlier M1 Max studies form a chart pair.
function isCodingStudy({chip,macOS,browsers,rounds,tests},source) {
  return source===engineStudy && chip==='Apple M1 (Virtual)' && macOS==='15.8.3' && rounds===4 &&
    isDeepStrictEqual(browsers.map(b=>b.name),Object.keys(names)) &&
    isDeepStrictEqual(browsers.map(b=>b.version),[source.engine,'158.0.8127.108','159.0.8154.108',frameworkVersion]) &&
    isDeepStrictEqual(tests.map(t=>t.mode),['project','sites','speedometer']) && tests[1].siteOrder==='rotating' &&
    isDeepStrictEqual(Object.keys(tests[0].measurements),['Open project']) &&
    isDeepStrictEqual(Object.keys(tests[1].measurements),siteNames) &&
    isDeepStrictEqual(Object.keys(tests[2].measurements),['Speedometer 3.1']);
}

// Only offer a companion chart when both published studies have the same
// page, metric and browser choices. Other exports still work independently.
function siteVisitFor({chip,macOS,browsers,rounds,tests},source) {
  if(source!==measuredRelease && source!==siteStudy)return;
  if(chip!=='Apple M1 Max' || macOS!=='15.7.3' || rounds!==4)return;
  const repeat=source===siteStudy;
  const sites=tests.filter(t=>t.mode==='sites');
  if(sites.length!==1 || (repeat && tests.length!==1))return;
  const [test]=sites;
  if(test.siteOrder!==(repeat?'rotating':undefined) ||
      !isDeepStrictEqual(Object.keys(test.measurements),siteNames) ||
      !isDeepStrictEqual(test.columns,['browser','round',...siteMetrics]))return;
  const chrome=repeat?'159.0.8154.108':'159.0.8154.59';
  if(!isDeepStrictEqual(browsers.map(b=>b.version),[source.engine,'144.0.7559.97',chrome,frameworkVersion]))return;
  return repeat?'repeat':'original';
}

// Both hosts report the same framework version. Require the complete signed
// build identities in raw and portable reports before using the vendor names.
export function compilerEngines(browsers,sources) {
  if(sources===undefined)return;
  assert.deepEqual(sources,engineSources,'Unexpected framework sources');
  assert.deepEqual(browsers.map(b=>b.name),Object.keys(frameworkNames),'Unexpected framework group');
  assert.ok(browsers.slice(2).every(b=>b.version===frameworkVersion),'Unexpected framework version');
  return engineSources;
}

const labels={
  firstReadyMs:'First page ready',startupCpuMs:'Setup CPU',singleMiB:'One tab memory',
  activeMs:'Work duration',activeCpuMs:'Active CPU',activeMiB:'Active memory',activePeakMiB:'Peak active memory',
  p95LagMs:'Action delay (p95)',paintMs:'First contentful paint',idleMiB:'Idle memory',
  idleCpuMs:'Idle CPU time',idleCorePct:'Idle CPU share',finalMiB:'Memory after idle',
  resumeMs:'Resumed work duration',resumeCpuMs:'Resumed CPU',resumeMiB:'Resumed memory',
  resumeP95LagMs:'Resumed delay (p95)',finishedCpuMs:'CPU through resumed edits',
  loadMs:'Load duration',loadCpuMs:'Load CPU',peakMiB:'Peak memory',settleCpuMs:'Settling CPU',
  editCpuMs:'Editing CPU',editMs:'Editing duration',editMiB:'Editing memory',wholeCpuMs:'CPU after startup',
  ms:'Elapsed time',cpuMs:'CPU time',medianMiB:'Memory',compileMs:'Time per compilation',
  p95FrameMs:'Frame interval (p95)',score:'Speedometer score',editorMs:'CodeMirror time',
  largestMs:'LCP candidate within 10 s',bytes:'HTML size',requests:'Request count',
};
const defaults={tabs:'activeMiB',project:'editMiB',compiler:'cpuMs',speedometer:'score',sites:'medianMiB'};

function unit(key) {
  if(key.endsWith('MiB'))return 'MiB';
  if(key.endsWith('Ms') || key==='ms')return 'ms';
  return {score:'points',idleCorePct:'%',bytes:'bytes',requests:'requests'}[key];
}

// Preserve the hardware label supplied by the hosted Apple silicon runner.
// A virtual machine is a separate configuration from a physical M1 Mac.
export function checkChip(chip) {
  if(chip==='Apple M1 (Virtual)')return;
  assert.match(chip,/^Apple [AM]\d{1,2}(?: Pro| Max| Ultra)?$/,'Unexpected chip name');
}

export function prepare(report,{requireOrder=false}={}) {
  const {revision,chip,macOS,browsers,rounds,tests,engineSources:sources}=report;
  assert.ok(!Object.hasOwn(report,'siteOrder'),'siteOrder belongs on the sites workload');
  const version=/^\d{1,8}(?:\.\d{1,8}){1,4}$/;
  assert.match(revision,/^[a-f0-9]{40}$/);
  checkChip(chip);
  assert.match(macOS,version);
  assert.ok(Number.isSafeInteger(rounds) && rounds>0 && tests.length,'Missing results');
  const ids=browsers.map(b=>b.name);
  const verified=compilerEngines(browsers,sources);
  if(verified) {
    assert.ok(tests.length===1 && tests[0].mode==='compiler','Expected a single compiler workload');
    assert.deepEqual(Object.keys(tests[0].measurements),['TypeScript'],'Unexpected compiler job');
    assert.deepEqual(tests[0].columns,['browser','round',...compilerMetrics],'Unexpected compiler metrics');
  } else {
    assert.deepEqual(ids,Object.keys(names).filter((key,i)=>i<2 || ids.includes(key)),'Unexpected browser list');
  }
  const engines=browsers.map(({name,version:v})=>{
    assert.match(v,version);
    let title=(verified?frameworkNames:names)[name];
    if(verified && name==='Chrome')title+=' '+parseInt(v,10);
    // The harness records CFBundleShortVersionString, not BrowsyReleaseVersion.
    return {name:title,version:name==='Browsy'?'Engine '+v:v};
  });
  const newerChrome=ids[2]==='Chrome additional' &&
    parseInt(engines[2].version,10)>parseInt(engines[1].version,10);
  const source=comparisonRelease(revision,browsers[0].version);
  if(source)engines[0].name+=' '+source.version;
  const siteVisit=siteVisitFor(report,source);
  const coding=isCodingStudy(report,source);
  const chrome=engines.filter(engine=>engine.name.startsWith('Chrome '));
  if(chrome.length===2 && parseInt(chrome[0].version,10)!==parseInt(chrome[1].version,10)) {
    for(const engine of chrome)engine.name='Chrome '+parseInt(engine.version,10);
  }

  const jobs=[];
  for(const test of tests) {
    const {mode,columns,measurements,timestamp,idleSeconds,warm}=test;
    const rotating=Object.hasOwn(test,'siteOrder');
    if(rotating)assert.ok(mode==='sites' && test.siteOrder==='rotating','Invalid siteOrder');
    assert.ok(Object.hasOwn(defaults,mode),'Unknown workload');
    assert.equal(new Date(timestamp).toISOString(),timestamp,'Invalid timestamp');
    assert.deepEqual(columns.slice(0,2),['browser','round']);
    const keys=columns.slice(2);
    assert.ok(keys.length && new Set(keys).size===keys.length &&
      keys.every(k=>typeof k==='string' && Object.hasOwn(labels,k)),'Unexpected metric');
    if(mode==='tabs')assert.ok(typeof warm==='boolean' && Number.isFinite(idleSeconds) && idleSeconds>0);
    for(const [index,title] of Object.keys(measurements).entries()) {
      const rows=measurements[title];
      assert.match(title,/^[\w .-]{1,80}$/);
      const name=mode==='tabs'?title+' · '+(warm?'Restart':'Fresh')+' · '+idleSeconds+'s idle':title;
      assert.ok(!jobs.some(j=>j.name===name),'Duplicate workload');
      assert.ok(Array.isArray(rows) && rows.length===rounds*ids.length,'Missing trials');
      // Check acquisition order before grouping by browser erases it. Unmarked
      // pilot runs can arrive in any order, unlike the published comparison.
      if(requireOrder || coding || rotating || (siteVisit && mode==='sites')) {
        const sequence=Array.from({length:rounds},(_,i)=>
          order(ids,i,rotating?index:0).map(id=>[id,i+1])).flat();
        assert.deepEqual(rows.map(r=>r.slice(0,2)),sequence,'Expected balanced browser order for '+title);
      }
      // Trial order rotates by design. Display every series in round order.
      const groups=ids.map(()=>[]);
      for(const row of rows) {
        assert.ok(Array.isArray(row) && row.length===columns.length,'Incomplete trial');
        const [id,n,...values]=row,group=groups[ids.indexOf(id)];
        assert.ok(group && Number.isSafeInteger(n) && n>0 && n<=rounds && !group[n-1],'Invalid or duplicate round');
        assert.ok(values.every(v=>Number.isFinite(v) && v>=0 && v<=Number.MAX_SAFE_INTEGER),'Invalid measurement');
        group[n-1]=values;
      }
      const metrics=keys.map((key,i)=>({
        key,label:mode==='project' && key==='peakMiB'?'Peak memory on load':labels[key],unit:unit(key),
        series:groups.map(group=>{
          const values=group.map(row=>row[i]);
          return {values,median:median(values),min:Math.min(...values),max:Math.max(...values)};
        }),
      }));
      const job={name,mode,timestamp,metrics,preferred:verified?'medianMiB':defaults[mode]};
      if((siteVisit || coding) && mode==='sites')job.firstVisitor=engines[ids.indexOf(rows[0][0])].name;
      jobs.push(job);
    }
  }
  assert.ok(jobs.length,'No workloads to display');
  return {revision,chip,macOS,engines,rounds,jobs,comparator:(verified||newerChrome||coding)?1:0,
    ...(coding?{coding:true}:{}),
    ...(siteVisit?{siteVisit}:{}),...(verified?{engineSources:verified}:{})};
}

async function comparisonTemplate(data,hosted=false) {
  const html=await readFile(new URL('comparison-view.html',import.meta.url),'utf8');
  const repeat=data.siteVisit==='repeat';
  const link=hosted && data.siteVisit?
    ' <a id="visit-link" hidden>'+(repeat?'View original chart':'View repeat chart')+'</a>':'';
  return html.replaceAll('@@HEADING@@',data.coding?'Coding and web apps':repeat?'Coding sites · Repeat':'Browser comparison')
    .replace('@@VISIT_LINK@@',link);
}

export async function viewer(report) {
  const prepared=prepare(report);
  const data=JSON.stringify(prepared).replaceAll('<','\\u003c');
  const html=await comparisonTemplate(prepared);
  const script=html.match(/<script>([\s\S]+?)<\/script>/)[1];
  const hash=createHash('sha256').update(script).digest('base64');
  // Keep the downloadable report self-contained and usable offline.
  const mark=await readFile(new URL('../Resources/mark16.svg',import.meta.url),'utf8');
  const icon=mark.trim().replace('xmlns="http://www.w3.org/2000/svg"','aria-hidden="true"')
    .replace('width="16" height="16"','width="24" height="24"');
  assert.doesNotMatch(icon,/https?:|href=|<script|<style|\son\w+=/i);
  return html.replace('@@MARK@@',()=>icon).replace('@@HASH@@',hash).replace('@@REPORT@@',()=>data);
}

// Reuse the offline viewer on Firebase without relaxing the site's policy
// against executable inline code, inline styles or third-party requests.
export async function hostedViewer(report) {
  const data=prepare(report);
  const template=await comparisonTemplate(data,true);
  const script=template.match(/<script>([\s\S]+?)<\/script>/)[1];
  const style=template.match(/<style>([\s\S]+?)<\/style>/)[1];
  const html=template.replace(/<meta http-equiv="Content-Security-Policy"[^>]+>/,
      '<link rel="icon" href="/browsy.png" type="image/png">')
    .replace(/<style>[\s\S]+?<\/style>/,'<link rel="stylesheet" href="/trials/comparison.css">')
    .replace(/<script>[\s\S]+?<\/script>/,'<script src="/trials/comparison.js"></script>')
    .replace('<b>@@MARK@@Browsy</b>',
      '<a class="back" href="/performance.html"><b><img src="/browsy.png" width="28" height="28" alt="">Browsy results</b></a>')
    .replace('@@REPORT@@',()=>JSON.stringify(data).replaceAll('<','\\u003c'));
  assert.doesNotMatch(html,/<style>|<script>|unsafe-inline|@@/);
  return {'index.html':html,'comparison.js':script,
    'comparison.css':style+'\n.back{color:inherit;text-decoration:none}.back:hover{text-decoration:underline}\n'};
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [input,output,...extra]=process.argv.slice(2);
  try {
    if(!input || !output || extra.length || !/\.html$/i.test(output))
      throw Error('Usage: node scripts/comparison-view.mjs comparison-trials.json output.html');
    const html=await viewer(JSON.parse(await readFile(input,'utf8')));
    await writeFile(output,html,{flag:'wx'});
  } catch(error) {
    console.error(error.code==='EEXIST'?'Choose a new HTML file.':error.message);
    process.exitCode=1;
  }
}
