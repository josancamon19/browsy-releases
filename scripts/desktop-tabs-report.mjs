// Reassemble only the verified four-tab evidence from the hosted Mac jobs.
// Visibility, focus and the individual action outputs are checked live.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {continuedEditor,desktopViewport,tasks} from '../tests/compare/fixture.mjs';
import {desktopRelease,rounds} from './desktop-benchmark.mjs';
import {checkResources,maxReadingMs} from './desktop-resources.mjs';

// A result remains bound to the disk that produced it when the download changes.
const images=new Map([
  ['0.1.5','5fa71419ea37bba811fa54299bbd42386290c3d17c70a9985f8d3f69d27cd3ac'],
  ['0.1.6','1945922ac77d9918bca258f362e35b86ec5b6e4aeb3b92320607b027501be527'],
  ['0.1.7','033348f5bd7d3193d06db7c7c18dccd40b99172343146a5835e391e234068653'],
  ['0.1.8','16034ac93fb942f31254dd37e0803f9001c1f551a593fe4d50dd727365919d66'],
  ['0.1.9','b98ffcc0efbf9c135ed05f3ab88c9df73bb5fdd0f90cc82e160d225d44ea7b43'],
  ['0.1.10','409b7004fa5b9acc038a2695cb75afb562cf93a84745700121d28944dd20e0c4'],
  ['0.1.11','7bcf24b55041f4965e0c8abe5f8a7095845e2363a1f89f57c3bc8cf4e0226b5f'],
  [desktopRelease.version,desktopRelease.sha256],
]);
const idleMs=30000;

function step({app,hash,steps:count,period},{viewport,windowViewport,elapsedMs,p95Ms}) {
  assert.ok(isDeepStrictEqual(viewport,desktopViewport),'Incorrect work area for '+app);
  assert.ok(Array.isArray(windowViewport) && windowViewport.length===3 && windowViewport[2]===viewport[2] &&
    [0,1].every(i=>Number.isSafeInteger(windowViewport[i]) &&
      windowViewport[i]>=viewport[i] && windowViewport[i]<=16384),'Clipped or invalid window for '+app);
  assert.ok(Number.isFinite(elapsedMs) && elapsedMs>=(count-1)*period-5 &&
    Number.isFinite(p95Ms) && p95Ms>=0 && p95Ms<=elapsedMs,'Invalid action timing for '+app);
  return {app,hash,count,viewport,windowViewport,elapsedMs,p95Ms};
}

function phase({elapsedMs,resources},cores,expectedMs,overheadMs,previous) {
  assert.ok(Number.isFinite(elapsedMs) && elapsedMs>=expectedMs-10 &&
    elapsedMs<=expectedMs+overheadMs,'Unexpected measurement duration');
  const checked=checkResources(resources,elapsedMs);
  const first=checked.samples[0];
  // A single sample joins the two measurements. Only time and CPU reset.
  if(previous) {
    const last=previous.resources.samples.at(-1);
    assert.ok(isDeepStrictEqual(first.slice(2),last.slice(2)),'Different samples at a phase boundary');
  }
  // Compare each CPU reading with every earlier one. The midpoint clock can
  // add half a reading at either end. Allow that slack just once per span.
  let lowest=0;
  for(const [ms,cpuMs] of checked.samples) {
    const offset=cpuMs-cores*ms;
    assert.ok(offset-lowest<=cores*maxReadingMs,'CPU time exceeds the available cores');
    lowest=Math.min(lowest,offset);
  }
  return {elapsedMs,resources:checked};
}

function verifyTrial(name,trial,cores) {
  const steps=tasks.map((task,i)=>step(task,trial.steps[i]));
  const resume=step(continuedEditor,trial.resume);
  assert.deepEqual(resume.windowViewport,steps.at(-1).windowViewport,'Editor window changed after idle');
  // The active clock also covers opening the next three tabs. The resumed
  // clock includes the four retention checks before the next editor action.
  const workMs=steps.reduce((sum,s)=>sum+s.elapsedMs,0);
  const active=phase(trial.active,cores,workMs,10000);
  const idle=phase(trial.idle,cores,idleMs,1000,active);
  const resumed=phase(trial.resumed,cores,resume.elapsedMs,10000,idle);
  return {name,steps,resume,retained:tasks.length,active,idle,resumed};
}

export function desktopTabsReport(inputs) {
  assert.ok(Array.isArray(inputs) && inputs.length===rounds.length,'Expected six desktop rounds');
  const {macOS,machine:{cores,memoryBytes},versions:{Browsy,framework,Chrome,Safari}}=inputs[0];
  const browsyDmgSha256=images.get(Browsy);
  assert.ok(browsyDmgSha256,'Unrecognized Browsy release');
  assert.match(macOS,/^15\.\d{1,3}(?:\.\d{1,3})?$/);
  for(const version of [framework,Chrome,Safari]) assert.match(version,/^\d{1,8}(?:\.\d{1,8}){1,5}$/);
  assert.ok(Number.isSafeInteger(cores) && cores>0 && cores<=16 && Number.isSafeInteger(memoryBytes) &&
    memoryBytes>=2**30 && memoryBytes<=2**40,'Invalid runner CPU or memory');
  const common={macOS,arch:'arm64',machine:{cores,memoryBytes},freshDesktop:true,
    versions:{Browsy,framework,Chrome,Safari},browsyDmgSha256,
    windowSettleMs:3000,settleMs:20000,idleMs};
  const verified=rounds.map((names,i)=>{
    const trials=names.map((name,j)=>verifyTrial(name,inputs[i].trials[j],cores));
    // Exact equality rejects extra fields, mixed releases and partial work.
    assert.ok(isDeepStrictEqual(inputs[i],{...common,round:i+1,trials}),
      'Unexpected metadata, order or evidence in desktop round '+(i+1));
    return trials;
  });
  return {...common,rounds:verified};
}

function main() {
  const [dir,...extra]=process.argv.slice(2);
  assert.ok(dir && !extra.length,'Usage: node scripts/desktop-tabs-report.mjs DIRECTORY');
  const files=rounds.map((_,i)=>'round-'+(i+1)+'.json');
  const entries=readdirSync(dir,{withFileTypes:true}).filter(f=>/^round-.*\.json$/.test(f.name));
  assert.ok(isDeepStrictEqual(entries.map(f=>f.isFile() && f.name).sort(),files),
    'Expected round-1.json through round-6.json');
  const report=desktopTabsReport(files.map(file=>JSON.parse(readFileSync(join(dir,file),'utf8'))));
  console.log(JSON.stringify(report,null,2));
}

if(fileURLToPath(import.meta.url)===resolve(process.argv[1]??'')) {
  try { main(); }
  catch(error) {
    // JSON parse errors and assertion diffs may echo unpublished data.
    const known=error instanceof assert.AssertionError && !error.generatedMessage;
    console.error(known?error.message.split('\n')[0]:'Invalid desktop comparison input');
    process.exitCode=1;
  }
}
