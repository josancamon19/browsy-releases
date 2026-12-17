// Recheck the six desktop artifacts offline. Visibility, clock agreement
// and individual compiler outputs were checked in the live browser run.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {desktopRelease,rounds} from './desktop-benchmark.mjs';
import {checkResources,maxReadingMs} from './desktop-resources.mjs';

const workerSha256=createHash('sha256').update(readFileSync(new URL('../tests/compare/worker.js',import.meta.url))).digest('hex');
// Published timings keep the exact image hash even as the benchmark advances.
const images=new Map([
  ['0.1.2','6d052cee714b54a1ba52dc64bd5fd9555db0a1549bf7c6878e20dba1e2f7a43e'],
  ['0.1.4','9cfa974c30c338385c8ce93c03dfc7fd6b411c35efa7d754cd02205af4fa0664'],
  ['0.1.5','5fa71419ea37bba811fa54299bbd42386290c3d17c70a9985f8d3f69d27cd3ac'],
  ['0.1.6','1945922ac77d9918bca258f362e35b86ec5b6e4aeb3b92320607b027501be527'],
  ['0.1.7','033348f5bd7d3193d06db7c7c18dccd40b99172343146a5835e391e234068653'],
  ['0.1.8','16034ac93fb942f31254dd37e0803f9001c1f551a593fe4d50dd727365919d66'],
  ['0.1.9','b98ffcc0efbf9c135ed05f3ab88c9df73bb5fdd0f90cc82e160d225d44ea7b43'],
  ['0.1.10','409b7004fa5b9acc038a2695cb75afb562cf93a84745700121d28944dd20e0c4'],
  ['0.1.11','7bcf24b55041f4965e0c8abe5f8a7095845e2363a1f89f57c3bc8cf4e0226b5f'],
  [desktopRelease.version,desktopRelease.sha256],
]);
const blockSha256='ec519504319ed4218b852740cb8bcf7eddfd6f98ab7ac4f03e6e7724e49189ae';

export function desktopReport(inputs) {
  assert.equal(inputs.length,rounds.length,'Expected six rounds');
  const {macOS,versions:{Browsy,framework,Chrome,Safari}}=inputs[0];
  const archive=Browsy==='0.1.2';
  const browsyDmgSha256=images.get(Browsy);
  assert.ok(browsyDmgSha256,'Unrecognized Browsy release');
  assert.match(macOS,/^15\.\d{1,3}(?:\.\d{1,3})?$/);
  for(const v of [framework,Chrome,Safari]) assert.match(v,/^\d{1,8}(?:\.\d{1,8}){1,5}$/);
  const versions={Browsy,framework,Chrome,Safari,TypeScript:'5.9.3'};
  const common={macOS,arch:'arm64',versions,browsyDmgSha256,workerSha256,windowSettleMs:3000,settleMs:20000,warmups:4};
  if(!archive) {
    const {cores,memoryBytes}=inputs[0].machine;
    assert.ok(Number.isSafeInteger(cores) && cores>0 && cores<=16 && Number.isSafeInteger(memoryBytes) &&
      memoryBytes>=2**30 && memoryBytes<=2**40,'Invalid runner CPU or memory');
    Object.assign(common,{freshDesktop:true,machine:{cores,memoryBytes}});
  }
  const verified=rounds.map((names,i)=>{
    const trials=names.map((name,j)=>{
      const {elapsedMs,medianTranspileMs,frameIntervals}=inputs[i].trials[j];
      // At least half the sequential transpiles took at least the median.
      assert.ok(Number.isFinite(elapsedMs) && elapsedMs>0 && elapsedMs<=90000 &&
        Number.isFinite(medianTranspileMs) && medianTranspileMs>0 &&
        medianTranspileMs*90<=elapsedMs+1,'Invalid desktop timing');
      assert.ok(Number.isSafeInteger(frameIntervals) && frameIntervals>20 && frameIntervals<32768,
        'Invalid animation count');
      const trial={name,elapsedMs,medianTranspileMs,transpiles:180,updates:30,frameIntervals,blocks:5,blockSha256};
      if(!archive) {
        const {viewport,resources}=inputs[i].trials[j];
        assert.ok(Array.isArray(viewport) && viewport.length===3 &&
          viewport.slice(0,2).every(n=>Number.isSafeInteger(n) && n>=160 && n<=16384) &&
          Number.isFinite(viewport[2]) && viewport[2]>=1 && viewport[2]<=4,'Invalid viewport');
        trial.viewport=viewport;
        trial.resources=checkResources(resources,elapsedMs);
        // Each timestamp is the midpoint of a reading. The two ends can
        // contribute up to half a reading each beyond the reported duration.
        const sampledMs=resources.samples.at(-1)[0];
        assert.ok(resources.cpuMs<=common.machine.cores*(sampledMs+maxReadingMs),
          'CPU time exceeds the available cores');
      }
      return trial;
    });
    assert.deepEqual(inputs[i],{...common,round:i+1,trials},'Unexpected metadata, order or evidence in round '+(i+1));
    return trials;
  });
  return {...common,rounds:verified};
}

if(fileURLToPath(import.meta.url)===resolve(process.argv[1]??'')) {
  const [dir,...extra]=process.argv.slice(2);
  assert.ok(dir && !extra.length,'Usage: node scripts/desktop-report.mjs DIRECTORY');
  const files=rounds.map((_,i)=>'round-'+(i+1)+'.json');
  const entries=readdirSync(dir,{withFileTypes:true}).filter(f=>/^round-.*\.json$/.test(f.name));
  assert.deepEqual(entries.map(f=>f.isFile() && f.name).sort(),files,'Expected round-1.json through round-6.json');
  const report=desktopReport(files.map(file=>JSON.parse(readFileSync(join(dir,file),'utf8'))));
  console.log(JSON.stringify(report,null,2));
}
