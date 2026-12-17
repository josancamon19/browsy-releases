// Only publish a comparison for the build and hardware that actually ran it.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {engineStudy,measuredRelease,prepare,siteMetrics,siteNames} from './comparison-view.mjs';
import {desktopReport} from './desktop-report.mjs';
import {desktopTabsReport} from './desktop-tabs-report.mjs';
import {median} from '../tests/compare/results.mjs';
import {minimumRequests,sites} from '../tests/compare/evidence.mjs';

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

// The viewer accepts subsets and pilot runs. The public comparison requires
// the complete export, including the two tab workloads linked from the page.
const workloads={
  tabs:['Four tabs'],project:['Open project'],compiler:['TypeScript'],speedometer:['Speedometer 3.1'],
  sites:siteNames,
};
const metrics={
  tabs:['firstReadyMs','startupCpuMs','singleMiB','activeMs','activeCpuMs','activeMiB','activePeakMiB',
    'p95LagMs','paintMs','idleMiB','idleCpuMs','idleCorePct','finalMiB','resumeMs','resumeCpuMs',
    'resumeMiB','resumeP95LagMs','finishedCpuMs'],
  project:['loadMs','loadCpuMs','peakMiB','settleCpuMs','idleMiB','idleCpuMs','idleCorePct',
    'editCpuMs','editMs','editMiB','p95LagMs','wholeCpuMs'],
  compiler:['ms','cpuMs','medianMiB','peakMiB','compileMs','p95FrameMs'],
  speedometer:['ms','cpuMs','medianMiB','peakMiB','score','editorMs'],
  sites:siteMetrics,
};

function completeComparison(report,expected) {
  const {revision,chip,macOS,engines,rounds,comparator,jobs}=prepare(report,{requireOrder:true});
  assert.equal(revision,expected.revision);
  assert.equal(engines[0].name,'Browsy '+expected.version);
  assert.equal(chip,'Apple M1 Max');
  assert.equal(macOS,'15.7.3');
  assert.equal(rounds,4);
  assert.equal(comparator,1);
  assert.deepEqual(engines.map(b=>b.version),['Engine '+expected.engine,'144.0.7559.97','159.0.8154.59','159.0.8154.59']);
  assert.deepEqual(report.tests.map(t=>t.mode==='tabs' && t.warm?'restart':t.mode).sort(),
    ['compiler','project','restart','sites','speedometer','tabs']);
  let trials=0;
  for(const t of report.tests) {
    assert.deepEqual(Object.keys(t.measurements),workloads[t.mode]);
    assert.deepEqual(t.columns,['browser','round',...metrics[t.mode]]);
    if(t.mode==='tabs') {
      assert.deepEqual([t.idleSeconds,t.preparationSeconds,t.settleSeconds],t.warm?[120,150,20]:[15,0,20]);
      assert.ok(Number.isSafeInteger(t.initialViewportMismatches) && t.initialViewportMismatches>=0 &&
        t.initialViewportMismatches<=rounds*engines.length*4);
    }
    for(const rows of Object.values(t.measurements))trials+=rows.length;
  }
  assert.equal(trials,160);
  for(const job of jobs) for(const {key,series} of job.metrics) {
    // A completed workload must record CPU work. Its idle periods can legitimately read zero.
    const totalCPU=key==='cpuMs' || key==='wholeCpuMs' || key==='finishedCpuMs';
    if(totalCPU || key.endsWith('MiB') || key==='ms' || key==='score' || (job.mode==='sites' && key==='paintMs'))
      assert.ok(series.every(s=>s.min>0),'Invalid '+key+' for '+job.name);
  }
  return {jobs,names:['Browsy',engines[1].name,engines[2].name,'ArcCore']};
}

// Use the same rounding threshold for faster and slower results.
function roundedPercent(delta) {
  return Math.sign(delta)*Math.round(Math.abs(delta)) || 0;
}

// Offscreen percentages compare the medians, unlike the paired desktop tests.
function saving(series,other) {
  const base=series[other].median;
  return roundedPercent(100*(base-series[0].median)/base);
}

function memoryAgainst(percent,name,short=false) {
  if(!percent)return 'about as much memory as '+name;
  return Math.abs(percent)+'% '+(percent>0?'less':'more')+(short?'':' memory')+' than '+name;
}

function compilerCopy(runs,measured,opponent,chrome,arc) {
  const intro='Browsy '+measured+' used ';
  if(!chrome && !arc)return intro+'about as much memory as ArcCore and '+opponent+'.';
  const compare=memoryAgainst(arc,'ArcCore')+' and '+memoryAgainst(chrome,opponent,true);
  // Keep just the median comparison when a percentage rounds to zero
  // or a round ties at the table's memory precision.
  const hasTie=other=>runs[0].values.some((v,i)=>mib(v)===mib(runs[other].values[i]));
  if(!chrome || !arc || hasTie(2) || hasTie(3))return intro+compare+'.';
  const count=(other,sign)=>runs[0].values.filter((v,i)=>sign*(runs[other].values[i]-v)>0).length;
  const sentence=intro+compare+'. ';
  for(const sign of [1,-1]) {
    if(count(2,sign)===4 && count(3,sign)===4)
      return sentence+'It used '+(sign>0?'less':'more')+' memory than both in all four rounds.';
  }
  return sentence+'Browsy used less memory in '+count(3,1)+' of 4 rounds against ArcCore and '+
    count(2,1)+' of 4 against '+opponent+'.';
}

function pageSummary(pages,chrome,metric,{showPercent=false}={}) {
  const memory=metric==='medianMiB',cpu=metric==='cpuMs';
  const label=memory?'memory use':cpu?'CPU time':'first contentful paint time';
  const reading=s=>memory?Number(s.median.toFixed(1)):cpu?Number((s.median/1000).toFixed(2)):Math.round(s.median);
  // Count wins at the same precision and with the same denominator as the table.
  const lower=(a,b)=>pages.filter(row=>showPercent?
    (a===0?1:-1)*saving(row,2)>0:reading(row[a])<reading(row[b])).length;
  const browsy=lower(0,2),other=lower(2,0);
  const count=Math.max(browsy,other);
  const subject='Browsy and '+chrome;
  if(!count)return subject+' had the same median '+label+
    ' on all five pages at the precision shown.';
  const coverage=count===5?'all five pages':['','one','two','three','four'][count]+' of five pages';
  const [winner,opponent]=browsy>other?['Browsy',chrome]:[chrome,'Browsy'];
  let action=memory?'used less memory':cpu?'used less CPU time':'reached first contentful paint sooner';
  // Percentage cells always use Chrome as the denominator. Quote their
  // range only when every rounded value is a saving against that baseline.
  if(memory && count===pages.length && (!showPercent || browsy>other)) {
    // Each page is its own comparison. A mixed result or a tie in the
    // table should never be promoted as a range of savings.
    const [a,b]=browsy>other?[0,2]:[2,0];
    const gaps=pages.map(row=>showPercent?saving(row,2):roundedPercent(100*(1-row[a].median/row[b].median)));
    const min=Math.min(...gaps),max=Math.max(...gaps);
    if(min>0 && max<100)action='used '+min+'%'+(min===max?'':' to '+max+'%')+' less memory';
  }
  const comparison=browsy===other?subject+' each '+action:winner+' '+action+' than '+opponent;
  return comparison+' on '+coverage+'.';
}

function scoreSummary(names,scores) {
  // A difference invisible in the table should not produce a headline win.
  const shown=scores.map(s=>Number(s.median.toFixed(2)));
  const highest=Math.max(...shown);
  const leaders=names.filter((_,i)=>shown[i]===highest);
  if(leaders.length===1)return leaders[0]+' had the highest median score.';
  if(leaders.length===names.length)return 'All four median scores tied at two decimal places.';
  return new Intl.ListFormat('en').format(leaders)+' tied for the highest median score at two decimal places.';
}

export function performanceCopy(report,expected=measuredRelease) {
  const {jobs,names}=completeComparison(report,expected);
  const measured=expected.version;
  const typescript=jobs.find(j=>j.mode==='compiler');
  const speedometer=jobs.find(j=>j.mode==='speedometer');
  const series=(job,key)=>job.metrics.find(m=>m.key===key).series;
  const value=(job,key,index)=>series(job,key)[index].median;
  const runs=series(typescript,'medianMiB');
  const saved=saving(runs,2),arc=saving(runs,3);
  const sites=jobs.filter(j=>j.mode==='sites');
  const rotating=report.tests.find(t=>t.mode==='sites').siteOrder==='rotating';
  const project=jobs.find(j=>j.mode==='project');
  const restart=jobs.find(j=>j.mode==='tabs' && j.name.includes(' · Restart · '));
  const projectRows=[0,2,3].map(i=>{
    const reading=key=>value(project,key,i);
    return '<tr><th scope="row">'+names[i]+'</th><td>'+mib(reading('idleMiB'))+
      '</td><td>'+mib(reading('editMiB'))+'</td><td>'+sec(reading('wholeCpuMs'))+'</td></tr>';
  });
  const chart=(job,key)=>'/trials/#'+encodeURIComponent(job.name)+'/'+key;
  const pageRows=(key,format)=>sites.map(job=>{
    const readings=[0,2,3].map(i=>'<td>'+format(value(job,key,i))+'</td>');
    const link='<a href="'+chart(job,key)+'">'+job.name+'</a>';
    return '<tr><th scope="row">'+link+'</th>'+readings.join('')+'</tr>';
  }).join('\n');
  const pages=key=>pageSummary(sites.map(job=>series(job,key)),names[2],key);
  const rows=(job,last,indices)=>indices.map(i=>{
    const read=key=>value(job,key,i);
    const result=last==='score'?read(last).toFixed(2):sec(read(last));
    return `<tr><th scope="row">${names[i]}</th><td>${mib(read('medianMiB'))}</td><td>${sec(read('cpuMs'))}</td><td>${result}</td></tr>`;
  }).join('\n');
  const dates=jobs.map(j=>j.timestamp).sort();
  const format=new Intl.DateTimeFormat('en-US',{dateStyle:'long',timeZone:'UTC'});
  const [engine,older,chrome,arcCore]=report.browsers.map(b=>b.version);
  return {
    MEASURED:measured,LOCAL_DELTA:saved,ARC_SAVING:arc,
    MEASURED_DATE:format.formatRange(new Date(dates[0]),new Date(dates.at(-1))),
    MEASURED_ENGINE:engine,MEASURED_CHROME:chrome,MEASURED_ARC:arcCore,OLDER_CHROME:older,
    TYPE_MEMORY:compilerCopy(runs,measured,names[2],saved,arc),
    SPEED_LEAD:scoreSummary(names,series(speedometer,'score')),
    SPEED_MEMORY:memoryAgainst(saving(series(speedometer,'medianMiB'),2),names[2]),
    SPEED_PEAK:mib(value(speedometer,'peakMiB',0)),SPEED_CHROME_PEAK:mib(value(speedometer,'peakMiB',2)),
    WORK:rows(typescript,'ms',[0,3,2]),SPEED:rows(speedometer,'score',[0,3,2,1]),
    PROJECT_ROWS:projectRows.join('\n'),SITE_CHROME:names[2],
    SITE_ORDER:rotating?
      'We rotated which browser visited each site first. Later visits may have benefited from cached network data.':
      'Browsy made the first visit to each site, so other browsers may have benefited from cached network data.',
    RESTART_URL:chart(restart,'idleMiB'),RESTART_BROWSER:mib(value(restart,'idleMiB',0)),
    RESTART_CHROME:mib(value(restart,'idleMiB',2)),
    SITE_ROWS:pageRows('medianMiB',n=>n.toFixed(1)),
    SITE_CPU_ROWS:pageRows('cpuMs',n=>(n/1000).toFixed(2)),
    SITE_PAINT_ROWS:pageRows('paintMs',Math.round),
    SITE_COMPARE:pages('medianMiB'),SITE_CPU_COMPARE:pages('cpuMs'),FIRST_PAINT:pages('paintMs'),
  };
}

// The repeat covers only the five individual page loads. The recorded
// Chrome patch and visit order differ, so keep its medians separate.
export function siteRepeatCopy(report) {
  const {siteVisit,jobs,engines}=prepare(report,{requireOrder:true});
  assert.equal(siteVisit,'repeat','Expected the separate 80-load site repeat');
  validatePages(report.tests[0]);
  const summary=key=>pageSummary(jobs.map(job=>job.metrics.find(m=>m.key===key).series),engines[2].name,key);
  return {REPEAT_BROWSY:engines[0].name,REPEAT_CHROME:engines[2].version,REPEAT_MEMORY:summary('medianMiB'),
    REPEAT_CPU:summary('cpuMs'),REPEAT_PAINT:summary('paintMs')};
}

function validatePages({columns,measurements}) {
  assert.deepEqual(columns,['browser','round',...siteMetrics]);
  assert.deepEqual(Object.keys(measurements),sites.map(site=>site.name));
  for(const site of sites) {
    const rows=measurements[site.name];
    const first=rows[0][columns.indexOf('bytes')];
    for(const [,,elapsed,cpu,memory,peak,paint,largest,bytes,requests] of rows) {
      assert.ok(elapsed>=9990 && elapsed<=11000 && cpu>0 && memory>0 && peak>=memory &&
        paint>0 && paint<=10000 && largest>0 && largest<=10000 &&
        Number.isSafeInteger(bytes) && bytes>=site.minBytes && Math.abs(bytes-first)<=first*.01 &&
        Number.isSafeInteger(requests) && requests>=minimumRequests(site),'Invalid repeated site measurement');
    }
  }
}

// A project trial holds the editor and all five websites together.
// The subsequent table compares one page at a time with independent data.
export function codingCopy(report) {
  const {coding,engines,jobs,chip,macOS}=prepare(report,{requireOrder:true});
  assert.equal(coding,true,'Expected the complete coding and web app trials');
  const [project,pages,speedometer]=report.tests;
  assert.deepEqual(project.columns,['browser','round',...metrics.project]);
  for(const row of project.measurements['Open project']) {
    const [,,load,loading,peak,settle,idleMemory,idle,idleCore,edit,duration,editing,lag,total]=row;
    // The 195 s deadline includes 100 s of fixed waits outside load and
    // edit. Allow 1 s of timer slack. Exported times are in milliseconds.
    assert.ok(load>=49950 && loading>0 && peak>0 && idleMemory>0 && edit>0 && duration>=5715 && editing>0 &&
      load+duration<=96000 && lag<=duration && Math.abs(total-loading-settle-idle-edit)<=.003 &&
      idleCore>=100*idle/61000-.001 && idleCore<=100*idle/59990+.001,'Invalid project measurement');
  }
  validatePages(pages);
  assert.deepEqual(speedometer.columns,['browser','round',...metrics.speedometer]);
  for(const [,,elapsed,cpu,memory,peak,score,editor] of speedometer.measurements['Speedometer 3.1']) {
    assert.ok(elapsed>0 && elapsed<180000 && cpu>0 && memory>0 && peak>=memory &&
      score>0 && editor>0 && editor<=elapsed,'Invalid Speedometer measurement');
  }
  const editor=jobs[0],loads=jobs.slice(1,-1),speed=jobs.at(-1);
  const series=(job,key)=>job.metrics.find(m=>m.key===key).series;
  const names=['Browsy',engines[1].name,engines[2].name,'Arc engine'];
  const indices=[0,2,1,3];
  const rows=indices.map(index=>{
    const name=names[index];
    const read=key=>series(editor,key)[index].median;
    return '<tr><th scope="row">'+name+'</th><td>'+mib(read('idleMiB'))+'</td><td>'+
      mib(read('editMiB'))+'</td><td>'+sec(read('wholeCpuMs'))+'</td></tr>';
  });
  const scores=indices.map(index=>{
    const read=key=>series(speed,key)[index].median;
    return '<tr><th scope="row">'+names[index]+'</th><td>'+read('score').toFixed(2)+'</td><td>'+
      mib(read('medianMiB'))+'</td><td>'+sec(read('cpuMs'))+'</td></tr>';
  });
  const link=(job,key)=>'/trials/coding/#'+encodeURIComponent(job.name)+'/'+key;
  const visits=loads.map(job=>{
    const cells=['medianMiB','cpuMs','paintMs'].map(key=>{
      const delta=-saving(series(job,key),2);
      const sign=delta<0?'−':delta>0?'+':'';
      const label=job.name+' '+job.metrics.find(m=>m.key===key).label;
      const value=sign+Math.abs(delta)+'%';
      return '<td><a href="'+link(job,key)+'" aria-label="'+label+' '+value+'">'+value+'</a></td>';
    });
    return '<tr><th scope="row">'+job.name+'</th>'+cells.join('')+'</tr>';
  });
  const summary=key=>pageSummary(loads.map(job=>series(job,key)),engines[2].name,key,{showPercent:true});
  // The viewer has already checked that each series follows the same round
  // order. Compare unrounded visits separately from the five rounded medians.
  const lowerCount=key=>loads.reduce((count,job)=>{
    const [browsy,,chrome]=series(job,key);
    return count+browsy.values.filter((v,i)=>v<chrome.values[i]).length;
  },0);
  return {
    CODING_APP:engines[0].name,CODING_CHROME:engines[2].version,CODING_ARC:engines[3].version,
    CODING_INSTALLED:engines[1].version,
    CODING_MEMORY:relative({percent:saving(series(editor,'editMiB'),2)},'memory'),
    CODING_CPU:relative({percent:saving(series(editor,'wholeCpuMs'),2)},'CPU time'),
    CODING_CHIP:chip,CODING_MAC:macOS,CODING_ROWS:rows.join('\n'),CODING_VISITS:visits.join('\n'),
    CODING_PAGES:summary('medianMiB')+' '+summary('cpuMs')+' '+summary('paintMs'),
    CODING_PAIRS:'We also compared visits to the same page in the same round. '+
      'Out of '+loads.length*report.rounds+' pairs, Browsy used less memory in '+lowerCount('medianMiB')+
      ', used less CPU time in '+lowerCount('cpuMs')+' and painted first in '+lowerCount('paintMs')+'.',
    CODING_WEB_MEMORY:relative({percent:saving(series(speed,'medianMiB'),2)},'memory'),
    CODING_WEB_CPU:relative({percent:saving(series(speed,'cpuMs'),2)},'CPU time'),
    CODING_SPEED:link(speed,'score'),CODING_SCORES:scores.join('\n'),
    CODING_EDITOR:link(editor,'editMiB'),CODING_URL:link(editor,'wholeCpuMs'),
  };
}

// The two ArcCore hosts have the same ABI and different signed builds.
// These eight rounds never contribute to the separate four-round tables.
export function engineCopy(report) {
  const {revision,engines,chip,macOS,rounds,jobs,engineSources}=prepare(report,{requireOrder:true});
  assert.equal(revision,engineStudy.revision,'Unexpected source for the engine comparison');
  assert.equal(chip,'Apple M1 (Virtual)','Unexpected host for the engine comparison');
  assert.equal(macOS,'15.8.3','Unexpected macOS for the engine comparison');
  assert.ok(engineSources && jobs.length===1 && jobs[0].mode==='compiler');
  assert.equal(rounds,8);
  assert.deepEqual(engines.map(e=>e.version),['Engine '+engineStudy.engine,
    '159.0.8154.108','159.0.8154.59','159.0.8154.59'],'Unexpected Chromium or Chrome build for the engine comparison');
  const rows=report.tests[0].measurements.TypeScript;
  for(const [, ,elapsed,cpu,memory,peak,compile,frame] of rows) {
    assert.ok(elapsed>0 && cpu>0 && memory>0 && peak>=memory && compile>0 && compile<=elapsed &&
      frame>=0,'Invalid engine measurement');
  }
  const series=key=>jobs[0].metrics.find(m=>m.key===key).series;
  const memory=series('medianMiB'),cpu=series('cpuMs'),elapsed=series('ms');
  const arc=saving(memory,2),dia=saving(memory,3);
  const lead='Across eight rounds, Browsy '+engineStudy.version+' used ';
  const summary=!arc && !dia?'about as much memory as both engines':
    memoryAgainst(arc,'Arc’s engine')+' and '+memoryAgainst(dia,'Dia’s engine',true);
  const labels=['Browsy','Chrome 159','Arc engine','Dia engine'];
  return {
    ENGINES_CHIP:chip,ENGINES_MAC:macOS,
    ENGINES_SUMMARY:lead+summary+'.',
    ENGINES_ROWS:labels.map((label,i)=>'<tr><th scope="row">'+label+'</th><td>'+
      mib(memory[i].median)+'</td><td>'+sec(cpu[i].median)+'</td><td>'+
      sec(elapsed[i].median)+'</td></tr>').join('\n'),
    ENGINES_DATE:new Intl.DateTimeFormat('en-US',{dateStyle:'long',timeZone:'UTC'}).format(new Date(jobs[0].timestamp)),
    ARC_APP:engineSources.arc,DIA_APP:engineSources.dia,
    ENGINES_CHROME:engines[1].version,ENGINES_ARCCORE:engines[2].version,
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
    const percent=roundedPercent(median(differences));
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
    activeMemory:memory(active),resumedMemory:memory(resumed),activeElapsed:active.elapsedMs,
    activeCPU,idleCPU,resumedCPU,cpu:activeCPU+idleCPU+resumedCPU,idleCore:100*idleCPU/idle.resources.samples.at(-1)[0],
  };
}

export function desktopTabsMetrics(report) {
  return paired(report,desktopTabsReport,tabMeasurements);
}

function finish({percent}) {
  return percent?'finished '+Math.abs(percent)+'% '+(percent>0?'sooner':'later'):'finished in about the same time';
}

function relative({percent},metric) {
  if(!percent) return 'about the same '+metric;
  return Math.abs(percent)+'% '+(percent>0?'less ':'more ')+metric;
}

function idleLeader(medians) {
  const shares=medians.map(row=>Number(row.idleCore.toFixed(2)));
  const minimum=Math.min(...shares);
  const leaders=medians.filter((_,i)=>shares[i]===minimum).map(row=>row.name.split(' ')[0]);
  if(leaders.length===1)return leaders[0]+' had the lowest median CPU use during the pause.';
  if(leaders.length===medians.length)return 'All three browsers tied for idle CPU at the precision shown.';
  return leaders.join(' and ')+' tied for the lowest idle CPU at the precision shown.';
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
  const opening=medians.map(row=>sec(row.activeElapsed));
  const trials=data.flatMap((round,i)=>Object.entries(round).map(([name,row])=>
    '<tr><th scope="row">'+(i+1)+' · '+name+'</th><td>'+(row.activeCPU/1000).toFixed(2)+
    '</td><td>'+(row.idleCPU/1000).toFixed(2)+'</td><td>'+(row.resumedCPU/1000).toFixed(2)+'</td></tr>'));
  return {
    TABS_BROWSY:versions.Browsy,TABS_MAC:macOS,TABS_CHROME:versions.Chrome,TABS_SAFARI:versions.Safari,
    TABS_ROWS:rows.join('\n'),TABS_TRIALS:trials.join('\n'),TABS_FOOTPRINTS:footprints.join('\n'),
    TABS_END:'At 30 seconds, median memory was '+end[0]+' for Browsy, '+end[1]+' for Chrome and '+end[2]+' for Safari.',
    TABS_END_DELTA:memoryAgainst(chrome.endMemory.percent,'Chrome'),
    TABS_MEMORY_DELTA:relative(chrome.memory,'memory'),TABS_CPU_DELTA:relative(chrome.cpu,'CPU time'),
    TABS_SAFARI_MEMORY:relative(safari.memory,'memory'),TABS_SAFARI_CPU:relative(safari.cpu,'CPU time'),
    TABS_ACTIVE_CPU:relative(chrome.activeCPU,'CPU time'),TABS_ACTIVE_TIME:finish(chrome.activeElapsed),
    TABS_OPENING:'Median opening time was '+opening[0]+' for Browsy, '+opening[1]+' for Chrome and '+opening[2]+' for Safari.',
    TABS_CPU_ROUNDS:chrome.cpu.wins+' of '+data.length+' rounds',
    TABS_IDLE_LEADER:idleLeader(medians),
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
  // The paired median can point in the opposite direction to the bars.
  // Only highlight an advantage when both comparisons support it.
  const [browsyMiB,chromeMiB,safariMiB]=medians.map(row=>Number(row.memory.toFixed(1)));
  const positive=savings>0 && chrome.memory.wins>data.length/2 && browsyMiB<chromeMiB;
  const lightest=safari.memory.percent<0 && safariMiB<Math.min(browsyMiB,chromeMiB);
  const title=positive?savings+'% less memory than '+opponent:'Memory and speed on Mac';
  const showCPU=chrome.cpu.percent>0 && chrome.cpu.wins>data.length/2 &&
    Number((medians[0].cpu/1000).toFixed(2))<Number((medians[1].cpu/1000).toFixed(2));
  const cpu=showCPU?' and <strong>'+chrome.cpu.percent+'% less CPU time</strong>':'';
  const highlight=positive?'Browsy '+versions.Browsy+' used <strong>'+savings+'% less memory</strong>'+cpu+' than '+
    opponent.replace(' ','\u00a0')+' in our desktop TypeScript test':'Compare memory and speed with Chrome and Safari';
  const times=n=>n===data.length?'all six rounds':n+' of six rounds';
  const rows=data.flatMap((round,i)=>Object.entries(round).map(([name,test])=>
    '<tr><th scope="row">'+(i+1)+' · '+name+'</th><td>'+test.memory.toFixed(1)+
    '</td><td>'+(test.cpu/1000).toFixed(2)+'</td><td>'+(test.elapsed/1000).toFixed(2)+'</td></tr>'));
  return {
    HIGHLIGHT:highlight,RELEASE_TITLE:title,
    RELEASE_BASELINE:'Before the first timed edit, median memory was '+initial[0]+' for Browsy, '+
      initial[1]+' for Chrome and '+initial[2]+' for Safari.',
    RELEASE_DECK:positive?'Browsy '+versions.Browsy+' used less memory than Chrome in '+times(chrome.memory.wins)+'.':
      'We tested Browsy '+versions.Browsy+', Chrome and Safari in six rounds.',
    RELEASE_LIGHTEST:lightest?'Safari used the least memory. ':'',
    RELEASE_MEMORY:draw('memory',mib),RELEASE_CPU:draw('cpu',sec),RELEASE_TIME:draw('elapsed',sec),
    RELEASE_CPU_ROUNDS:chrome.cpu.wins+' of '+data.length+' rounds',
    RELEASE_TIME_ROUNDS:chrome.elapsed.wins+' of '+data.length+' rounds',
    RELEASE_ROWS:rows.join('\n'),RELEASE_MAC:macOS,RELEASE_CHROME:versions.Chrome,RELEASE_SAFARI:versions.Safari,
    RELEASE_CHROME_MEMORY:positive?'':'Across the paired rounds, Browsy used '+memoryAgainst(savings,'Chrome')+'. ',
    RELEASE_CHROME_CPU:relative(chrome.cpu,'CPU time'),RELEASE_CHROME_TIME:finish(chrome.elapsed),
    RELEASE_SAFARI_CPU:relative(safari.cpu,'CPU time'),RELEASE_SAFARI_TIME:finish(safari.elapsed),
    RELEASE_SAFARI_MEMORY:relative(safari.memory,'memory'),
  };
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const input=JSON.parse(await readFile('docs/comparison-trials.json','utf8'));
  const desktop=JSON.parse(await readFile('docs/comparison-release.json','utf8'));
  const tabs=JSON.parse(await readFile('docs/comparison-tabs.json','utf8'));
  const engines=JSON.parse(await readFile('docs/comparison-engines.json','utf8'));
  const repeat=JSON.parse(await readFile('docs/comparison-repeat.json','utf8'));
  const coding=JSON.parse(await readFile('docs/comparison-coding.json','utf8'));
  console.log(JSON.stringify({...engineCopy(engines),...performanceCopy(input),...siteRepeatCopy(repeat),
    ...codingCopy(coding),...foregroundCopy(desktop),...desktopTabsCopy(tabs)}));
}
