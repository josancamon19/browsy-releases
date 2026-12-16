// Only publish a comparison for the build and hardware that actually ran it.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepare} from './comparison-view.mjs';
import {desktopReport} from './desktop-report.mjs';
import {median} from '../tests/compare/results.mjs';

const measured='0.1.2';
const release='312d6bdde0637852b6c837cbe751366e4bcc611e';
const sec=ms=>(ms/1000).toFixed(2)+' s';
const mib=value=>value.toFixed(1)+' MiB';

export function bars(items,format) {
  const maximum=Math.max(...items.map(item=>item.value));
  assert.ok(maximum>0);
  return items.map(({name,value})=>{
    assert.match(name,/^[A-Za-z0-9 .]+$/);
    assert.ok(Number.isFinite(value) && value>0);
    const width=(100*value/maximum).toFixed(2);
    return `<li><span>${name}</span><svg viewBox="0 0 100 1" preserveAspectRatio="none" aria-hidden="true"><rect width="${width}" height="1"/></svg><b>${format(value)}</b></li>`;
  }).join('\n');
}

export function performanceCopy(report,version) {
  const {revision,chip,macOS,engines,rounds,comparator,jobs}=prepare(report);
  assert.equal(revision,release);
  assert.equal(chip,'Apple M1 Max');
  assert.equal(macOS,'15.7.3');
  assert.equal(rounds,4);
  assert.equal(comparator,1);
  assert.deepEqual(engines.map(b=>b.version),['Engine 159.1.101.63','144.0.7559.97','159.0.8154.59','159.0.8154.59']);
  const typescript=jobs.find(j=>j.mode==='compiler' && j.name==='TypeScript');
  const speedometer=jobs.find(j=>j.mode==='speedometer' && j.name==='Speedometer 3.1');
  const value=(job,name,index)=>job.metrics.find(m=>m.key===name).series[index].median;
  const memory=i=>value(typescript,'medianMiB',i);
  const saved=100*(1-memory(0)/memory(2));
  // Revisit the surrounding copy if the numbers change. The smaller memory
  // reading needs to hold up across all four runs, not just the median.
  assert.equal(Math.round(saved),14);
  const runs=typescript.metrics.find(m=>m.key==='medianMiB').series;
  assert.ok(runs[0].max<runs[2].min && runs[0].max<runs[3].min);
  const names=['Browsy','Chrome 144','Chrome 159','ArcCore'];
  const rows=(job,last)=>[0,3,2].map(i=>{
    const read=key=>value(job,key,i);
    const result=last==='score'?read(last).toFixed(2):sec(read(last));
    return `<tr><th scope="row">${names[i]}</th><td>${mib(read('medianMiB'))}</td><td>${sec(read('cpuMs'))}</td><td>${result}</td></tr>`;
  }).join('\n');
  const title=`${Math.round(saved)}% less memory than Chrome 159`;
  const gap=Math.abs(value(typescript,'ms',0)-value(typescript,'ms',2));
  const arc=100*(1-memory(0)/memory(3));
  assert.ok(gap<50 && arc>0 && value(speedometer,'score',0)<value(speedometer,'score',2));
  return {
    MEASURED:measured,TITLE:title,
    HIGHLIGHT:version===measured?`<strong>${Math.round(saved)}% less memory</strong> than Chrome 159 in our TypeScript test`:
      `Browsy ${measured} used <strong>${Math.round(saved)}% less memory</strong> than Chrome 159 in our TypeScript test`,
    GAP:Math.round(gap),ARC_SAVING:Math.round(arc),
    MEMORY_BARS:bars([0,3,2].map(i=>({name:names[i],value:memory(i)})),mib),
    WORK:rows(typescript,'ms'),SPEED:rows(speedometer,'score'),
  };
}

export function desktopCopy({rounds,...shared}) {
  desktopReport(rounds.map((trials,i)=>({...shared,round:i+1,trials})));
  const times=name=>rounds.map(round=>round.find(row=>row.name===name).elapsedMs);
  const browsy=times('Browsy'),chrome=times('Chrome'),safari=times('Safari');
  assert.ok(browsy.every((v,i)=>v<safari[i]));
  assert.equal(chrome.filter((v,i)=>v<browsy[i]).length,4);
  assert.ok(Math.abs(1-median(browsy)/median(chrome))<.01);
  return {
    DESKTOP_MAC:shared.macOS,DESKTOP_CHROME:shared.versions.Chrome,
    SAFARI:shared.versions.Safari,SAFARI_DELTA:Math.round(100*(1-median(browsy)/median(safari))),
    DESKTOP_BARS:bars([
      {name:'Browsy',value:median(browsy)},
      {name:'Chrome '+parseInt(shared.versions.Chrome,10),value:median(chrome)},
      {name:'Safari '+shared.versions.Safari,value:median(safari)},
    ],sec),
  };
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const input=JSON.parse(await readFile('docs/comparison-trials.json','utf8'));
  const desktop=JSON.parse(await readFile('docs/comparison-desktop.json','utf8'));
  console.log(JSON.stringify({...performanceCopy(input,process.argv[2]),...desktopCopy(desktop)}));
}
