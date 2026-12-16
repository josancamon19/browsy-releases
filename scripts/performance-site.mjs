// Only publish a comparison for the build and hardware that actually ran it.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {measuredRelease,prepare} from './comparison-view.mjs';
import {desktopReport} from './desktop-report.mjs';
import {desktopTabsReport} from './desktop-tabs-report.mjs';
import {median} from '../tests/compare/results.mjs';

const {version:measured,revision:release}=measuredRelease;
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
  assert.deepEqual(engines.map(b=>b.version),['Engine '+measuredRelease.engine,'144.0.7559.97','159.0.8154.59','159.0.8154.59']);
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
  const projects=jobs.filter(j=>j.mode==='project');
  const sites=jobs.filter(j=>j.mode==='sites');
  assert.deepEqual(projects.map(j=>j.name),['Open project']);
  assert.deepEqual(sites.map(j=>j.name),['Rust Vec','React Learn','GitHub source','Rust Playground','MDN Array.map']);
  const project=projects[0];
  const projectRows=[0,2,3].map(i=>{
    const reading=key=>value(project,key,i);
    return '<tr><th scope="row">'+names[i]+'</th><td>'+mib(reading('idleMiB'))+
      '</td><td>'+mib(reading('editMiB'))+'</td><td>'+sec(reading('wholeCpuMs'))+'</td></tr>';
  });
  const pageRows=sites.map(job=>{
    const readings=[0,2,3].map(i=>'<td>'+value(job,'medianMiB',i).toFixed(1)+'</td>');
    return '<tr><th scope="row">'+job.name+'</th>'+readings.join('')+'</tr>';
  });
  const faster=(metric,a,b)=>sites.filter(job=>value(job,metric,a)<value(job,metric,b)).length;
  const coverage=n=>n===sites.length?'all five pages':['none','one','two','three','four'][n]+' of five pages';
  const count=faster('medianMiB',0,2);
  const coding=count?'Browsy used less memory than Chrome 159 on '+coverage(count)+'.':
    'Chrome 159 matched or beat Browsy’s memory use on all five pages.';
  const b=faster('paintMs',0,2),c=faster('paintMs',2,0);
  const paint=b===c?'Browsy and Chrome 159 each reached first contentful paint sooner on the same number of pages.':
    (b>c?'Browsy':'Chrome 159')+' reached first contentful paint sooner on '+coverage(Math.max(b,c))+'.';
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
    PROJECT_ROWS:projectRows.join('\n'),SITE_ROWS:pageRows.join('\n'),SITE_COMPARE:coding,FIRST_PAINT:paint,
  };
}

// Compare the three browsers within each session before taking a median.
function paired({rounds,...common},verify,read) {
  const checked=verify(rounds.map((trials,i)=>({...common,round:i+1,trials})));
  assert.equal(checked.freshDesktop,true,'Requires six complete, independent desktop runs');
  const {Chrome,Safari}=checked.versions;
  const names={Browsy:'Browsy',Chrome:'Chrome '+parseInt(Chrome,10),Safari:'Safari '+Safari};
  const data=checked.rounds.map(trials=>Object.fromEntries(
    trials.map(t=>[t.name,{name:names[t.name],...read(t)}])));
  const metrics=Object.keys(data[0].Browsy).filter(key=>key!=='name');
  const medians=Object.entries(names).map(([key,name])=>Object.fromEntries([
    ['name',name],...metrics.map(metric=>[metric,median(data.map(row=>row[key][metric]))]),
  ]));
  const compare=browser=>Object.fromEntries(metrics.map(metric=>{
    const differences=data.map(row=>{
      const baseline=row[browser][metric];
      return (baseline-row.Browsy[metric])*100/baseline;
    });
    // Present changes under half a percent as ties, including small losses.
    const percent=Math.round(median(differences)) || 0;
    return [metric,{wins:differences.filter(p=>p>0).length,percent}];
  }));
  return {medians,chrome:compare('Chrome'),safari:compare('Safari'),data};
}

export function pairedMetrics(report) {
  return paired(report,desktopReport,({resources,elapsedMs})=>({
    memory:resources.medianBytes/1048576,cpu:resources.cpuMs,elapsed:elapsedMs,
  }));
}

export function tabMeasurements({active,idle,resumed}) {
  const memory=phase=>phase.resources.medianBytes/1048576;
  const [activeCPU,idleCPU,resumedCPU]=[active,idle,resumed].map(p=>p.resources.cpuMs);
  // Add the three phases before finding the median. Only the pause has all
  // four pages loaded for its entire duration without scripted activity.
  return {
    memory:memory(idle),endMemory:idle.resources.samples.at(-1)[2]/1048576,
    activeMemory:memory(active),resumedMemory:memory(resumed),
    activeCPU,idleCPU,resumedCPU,cpu:activeCPU+idleCPU+resumedCPU,idleCore:100*idleCPU/idle.resources.samples.at(-1)[0],
  };
}

export function desktopTabsMetrics(report) {
  return paired(report,desktopTabsReport,tabMeasurements);
}

function relative({percent},metric) {
  if(!percent) return 'about the same '+metric;
  return Math.abs(percent)+'% '+(percent>0?'less ':'more ')+metric;
}

export function desktopTabsCopy(report) {
  const {medians,chrome,safari,data}=desktopTabsMetrics(report);
  const {versions,macOS}=report;
  const rows=medians.map(row=>
    '<tr><th scope="row">'+row.name+'</th><td>'+mib(row.memory)+'</td><td>'+
    row.idleCore.toFixed(2)+'%</td><td>'+sec(row.cpu)+'</td></tr>');
  const footprints=medians.map(row=>
    '<tr><th scope="row">'+row.name+'</th><td>'+row.activeMemory.toFixed(1)+'</td><td>'+
    row.endMemory.toFixed(1)+'</td><td>'+row.resumedMemory.toFixed(1)+'</td></tr>');
  const end=medians.map(row=>mib(row.endMemory));
  const trials=data.flatMap((round,i)=>Object.entries(round).map(([name,row])=>
    '<tr><th scope="row">'+(i+1)+' · '+name+'</th><td>'+(row.activeCPU/1000).toFixed(2)+
    '</td><td>'+(row.idleCPU/1000).toFixed(2)+'</td><td>'+(row.resumedCPU/1000).toFixed(2)+'</td></tr>'));
  return {
    TABS_BROWSY:versions.Browsy,TABS_MAC:macOS,TABS_CHROME:versions.Chrome,TABS_SAFARI:versions.Safari,
    TABS_ROWS:rows.join('\n'),TABS_TRIALS:trials.join('\n'),TABS_FOOTPRINTS:footprints.join('\n'),
    TABS_END:'At 30 seconds, median memory was '+end[0]+' for Browsy, '+end[1]+' for Chrome and '+end[2]+' for Safari.',
    TABS_MEMORY_DELTA:relative(chrome.memory,'memory'),TABS_CPU_DELTA:relative(chrome.cpu,'CPU time'),
    TABS_SAFARI_MEMORY:relative(safari.memory,'memory'),TABS_SAFARI_CPU:relative(safari.cpu,'CPU time'),
    TABS_ACTIVE_CPU:relative(chrome.activeCPU,'CPU time'),
    TABS_IDLE_LEADER:medians.reduce((a,b)=>a.idleCore<b.idleCore?a:b).name.split(' ')[0],
  };
}

export function foregroundCopy(report) {
  const {medians,data,chrome,safari}=pairedMetrics(report);
  const {versions,macOS}=report;
  const draw=(metric,format)=>bars(medians.map(row=>({name:row.name,value:row[metric]})),format);
  const initial=['Browsy','Chrome','Safari'].map(name=>mib(median(report.rounds.map(trials=>
    trials.find(trial=>trial.name===name).resources.samples[0][2]/1048576))));
  const opponent=medians[1].name;
  const savings=chrome.memory.percent;
  const positive=savings>0 && chrome.memory.wins>data.length/2;
  const title=positive?savings+'% less memory than '+opponent:'Memory and speed on Mac';
  const highlight=positive?'Browsy '+versions.Browsy+' used <strong>'+savings+'% less memory</strong> than '+
    opponent+' in our TypeScript test':'Compare memory and speed with Chrome and Safari';
  const times=n=>n===data.length?'all six rounds':n+' of six rounds';
  const finish=({percent})=>percent?
    'finished '+Math.abs(percent)+'% '+(percent>0?'sooner':'later'):'finished in about the same time';
  const rows=data.flatMap((round,i)=>Object.entries(round).map(([name,test])=>
    '<tr><th scope="row">'+(i+1)+' · '+name+'</th><td>'+test.memory.toFixed(1)+
    '</td><td>'+(test.cpu/1000).toFixed(2)+'</td><td>'+(test.elapsed/1000).toFixed(2)+'</td></tr>'));
  return {
    HIGHLIGHT:highlight,RELEASE_TITLE:title,
    RELEASE_BASELINE:'Before the first timed edit, median memory was '+initial[0]+' for Browsy, '+
      initial[1]+' for Chrome and '+initial[2]+' for Safari.',
    RELEASE_DECK:positive?'Browsy '+versions.Browsy+' used less memory than Chrome in '+times(chrome.memory.wins)+'.':
      'We tested Browsy '+versions.Browsy+', Chrome and Safari in six rounds.',
    RELEASE_LIGHTEST:medians[2].memory<Math.min(medians[0].memory,medians[1].memory)?
      'Safari used the least memory. ':'',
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
  const tabs=JSON.parse(await readFile('docs/comparison-tabs.json','utf8'));
  console.log(JSON.stringify({...performanceCopy(input),...foregroundCopy(desktop),...desktopTabsCopy(tabs)}));
}
