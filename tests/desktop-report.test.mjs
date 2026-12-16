import assert from 'node:assert/strict';
import {test} from 'node:test';
import {desktopReport} from '../scripts/desktop-report.mjs';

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
