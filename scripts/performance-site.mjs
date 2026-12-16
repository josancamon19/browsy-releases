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

export function performanceCopy(report) {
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
  const gap=Math.abs(value(typescript,'ms',0)-value(typescript,'ms',2));
  const arc=100*(1-memory(0)/memory(3));
  assert.ok(gap<50 && arc>0);
  const score=i=>value(speedometer,'score',i);
  assert.ok(score(2)>Math.max(score(0),score(3)));
  assert.ok(value(speedometer,'medianMiB',2)<value(speedometer,'medianMiB',0));
  return {
    MEASURED:measured,LOCAL_DELTA:Math.round(saved),ARC_SAVING:Math.round(arc),
    WORK:rows(typescript,'ms'),SPEED:rows(speedometer,'score'),
  };
}

// Each machine ran all three browsers. Pair differences on that machine
// before taking a median so faster hosts do not get more weight.
export function pairedMetrics({rounds,...common}) {
  const checked=desktopReport(rounds.map((trials,i)=>({...common,round:i+1,trials})));
  assert.equal(checked.freshDesktop,true,'Requires six complete, independent desktop runs');
  const {Chrome,Safari}=checked.versions;
  const names={Browsy:'Browsy',Chrome:'Chrome '+parseInt(Chrome,10),Safari:'Safari '+Safari};
  const read=({name,resources,elapsedMs})=>({name:names[name],memory:resources.medianBytes/1048576,
    cpu:resources.cpuMs,elapsed:elapsedMs});
  const data=checked.rounds.map(trials=>Object.fromEntries(trials.map(t=>[t.name,read(t)])));
  const metrics=['memory','cpu','elapsed'];
  const medians=Object.entries(names).map(([key,name])=>Object.fromEntries([
    ['name',name],...metrics.map(metric=>[metric,median(data.map(row=>row[key][metric]))]),
  ]));
  const compare=browser=>Object.fromEntries(metrics.map(metric=>{
    const differences=data.map(row=>{
      const baseline=row[browser][metric];
      return (baseline-row.Browsy[metric])*100/baseline;
    });
    return [metric,{wins:differences.filter(p=>p>0).length,percent:Math.round(median(differences))}];
  }));
  return {medians,chrome:compare('Chrome'),safari:compare('Safari'),data};
}

export function foregroundCopy(report) {
  const {medians,data,chrome,safari}=pairedMetrics(report);
  const {versions,macOS}=report;
  const draw=(metric,format)=>bars(medians.map(row=>({name:row.name,value:row[metric]})),format);
  const opponent=medians[1].name;
  const savings=chrome.memory.percent;
  const positive=savings>0 && chrome.memory.wins>data.length/2;
  const title=positive?savings+'% less memory than '+opponent:'Memory and speed on Mac';
  const highlight=positive?'Browsy '+versions.Browsy+' used <strong>'+savings+'% less memory</strong> than '+
    opponent+' in our TypeScript test':'Compare memory and speed with Chrome and Safari';
  const times=n=>n===data.length?'all six rounds':n+' of six rounds';
  const relative=(comparison,metric)=>{
    if(!comparison.percent) return 'about the same '+metric;
    return Math.abs(comparison.percent)+'% '+(comparison.percent>0?'less ':'more ')+metric;
  };
  const finish=({percent})=>percent?
    'finished '+Math.abs(percent)+'% '+(percent>0?'sooner':'later'):'finished in about the same time';
  const rows=data.flatMap((round,i)=>Object.entries(round).map(([name,test])=>
    '<tr><th scope="row">'+(i+1)+' · '+name+'</th><td>'+test.memory.toFixed(1)+
    '</td><td>'+(test.cpu/1000).toFixed(2)+'</td><td>'+(test.elapsed/1000).toFixed(2)+'</td></tr>'));
  return {
    HIGHLIGHT:highlight,RELEASE_TITLE:title,RELEASE_VERSION:versions.Browsy,
    RELEASE_WINS:times(chrome.memory.wins),
    RELEASE_MEMORY:draw('memory',mib),RELEASE_CPU:draw('cpu',sec),RELEASE_TIME:draw('elapsed',sec),
    RELEASE_ROWS:rows.join('\n'),RELEASE_MAC:macOS,RELEASE_CHROME:versions.Chrome,RELEASE_SAFARI:versions.Safari,
    RELEASE_CHROME_CPU:relative(chrome.cpu,'CPU time'),RELEASE_CHROME_TIME:finish(chrome.elapsed),
    RELEASE_SAFARI_CPU:relative(safari.cpu,'CPU time'),RELEASE_SAFARI_TIME:finish(safari.elapsed),
    RELEASE_SAFARI_MEMORY:relative(safari.memory,'memory'),
  };
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const input=JSON.parse(await readFile('docs/comparison-trials.json','utf8'));
  const desktop=JSON.parse(await readFile('docs/comparison-release.json','utf8'));
  console.log(JSON.stringify({...performanceCopy(input),...foregroundCopy(desktop)}));
}
