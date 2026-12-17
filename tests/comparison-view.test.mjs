// Synthetic records only. No browser, network, output files or recorded runs.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Script} from 'node:vm';
import {comparisonRelease,measuredRelease,siteStudy,prepare,viewer,hostedViewer} from '../scripts/comparison-view.mjs';
import {prepareTrials} from '../scripts/prepare-benchmark.mjs';
import {engineSources} from './compare/browsers.mjs';

function fixture(rounds=4) {
  const browsers=['Browsy','Chrome','Chrome additional','ArcCore (engine only)']
    .map((name,i)=>({name,version:'159.0.'+i,binary:'/private/fixture'}));
  const rows=Array.from({length:rounds},(_,i)=>browsers.map(({name},b)=>
    [name,i+1,[5,8,2,1][i]+b,0,0])).flat().reverse();
  const run={mode:'tabs',warm:false,idleSeconds:15,timestamp:new Date(0).toISOString(),
    columns:['browser','round','activeMiB','idleCorePct','idleCpuMs'],measurements:{'Four tabs':rows}};
  return {revision:'a'.repeat(40),chip:'Apple M1',macOS:'15.7.3',browsers,rounds,
    tests:[run,{...run,warm:true,idleSeconds:120}]};
}

function compilerFixture(rounds=8) {
  const data=fixture(1);
  data.rounds=rounds;
  data.engineSources={...engineSources};
  data.browsers=['Browsy','Chrome','ArcCore (engine only)','Dia (engine only)']
    .map((name,i)=>({name,version:['159.1.101.63','144.0.7559.97','159.0.8154.59','159.0.8154.59'][i]}));
  const rows=Array.from({length:rounds},(_,i)=>data.browsers.map(({name},b)=>
    [name,i+1,200,80,150,210,10+i+b,16])).flat().reverse();
  data.tests=[{mode:'compiler',timestamp:new Date(0).toISOString(),
    columns:['browser','round','ms','cpuMs','medianMiB','peakMiB','compileMs','p95FrameMs'],
    measurements:{TypeScript:rows}}];
  return data;
}

function siteFixture(repeat) {
  const data=fixture();
  data.chip='Apple M1 Max';
  data.revision=(repeat?siteStudy:measuredRelease).revision;
  const versions=['159.1.101.63','144.0.7559.97',repeat?'159.0.8154.108':'159.0.8154.59','159.0.8154.59'];
  data.browsers.forEach((b,i)=>b.version=versions[i]);
  const measurements={};
  for(const title of ['Rust Vec','React Learn','GitHub source','Rust Playground','MDN Array.map']) {
    const offset=repeat?Object.keys(measurements).length:0;
    measurements[title]=[0,1,2,3].flatMap(i=>[0,1,3,2].map(position=>{
      const browser=data.browsers[(position+i+offset)%4];
      return [browser.name,i+1,10000,900,240,300,120,180,41000,12];
    }));
  }
  const sites={mode:'sites',timestamp:new Date(0).toISOString(),measurements,
    columns:['browser','round','ms','cpuMs','medianMiB','peakMiB','paintMs','largestMs','bytes','requests']};
  if(repeat)sites.siteOrder='rotating';
  data.tests=repeat?[sites]:[...data.tests,sites];
  return data;
}

test('the two site studies preserve the recorded first visitors and Chrome patch versions',()=>{
  assert.equal(siteStudy,comparisonRelease('2b50d4cb0935ee95724dc818cfedc85b82b34ca6','159.1.101.63'));
  assert.ok(Object.isFrozen(siteStudy));
  const original=prepare(siteFixture(false)),repeat=prepare(siteFixture(true));
  assert.equal(original.siteVisit,'original');
  assert.equal(repeat.siteVisit,'repeat');
  assert.deepEqual(original.engines[2],{name:'Chrome 159',version:'159.0.8154.59'});
  assert.deepEqual(repeat.engines[2],{name:'Chrome 159',version:'159.0.8154.108'});
  assert.deepEqual(repeat.jobs.map(j=>j.firstVisitor),
    ['Browsy 0.1.10','Chrome 144','Chrome 159','ArcCore (engine only)','Browsy 0.1.10']);
  for(const job of original.jobs)
    assert.equal(job.firstVisitor,job.mode==='sites'?'Browsy 0.1.10':undefined);
});

test('unrelated reports have no paired site charts',()=>{
  for(const change of [
    d=>d.revision='b'.repeat(40),d=>d.browsers[0].version='159.1.101.64',
    d=>d.browsers[2].version='159.0.8154.59',d=>delete d.tests[0].siteOrder,
    d=>delete d.tests[0].measurements['MDN Array.map'],
  ]) {
    const data=siteFixture(true);
    change(data);
    const report=prepare(data);
    assert.ok(!report.siteVisit && report.jobs.every(j=>!j.firstVisitor),String(change));
  }
});

// Exercise the shared script with synthetic controls and no browser or network.
function openChart(html,script,hash,protocol='https:') {
  function element() {
    return {
      style:{},append(){},setAttribute(key,value){this[key]=value;},removeAttribute(key){delete this[key];},
      replaceChildren(...options){this.options=options;this.selectedIndex=0;},
      get value(){return this.options?.[this.selectedIndex]?.value??'';},
      set value(value){this.selectedIndex=this.options.findIndex(o=>o.value===value);},
    };
  }
  const nodes=Object.fromEntries(Array.from(html.matchAll(/ id="([\w-]+)"/g),m=>[m[1],element()]));
  nodes.report.textContent=html.match(/id="report">([\s\S]*?)<\/script>/)[1];
  const location={hash,protocol},frames=[];
  new Script(script).runInNewContext({
    document:{createElement:element,getElementById:id=>nodes[id]},location,addEventListener(){},
    Option:class {constructor(label,value=label){this.value=value;}},
    requestAnimationFrame:fn=>frames.push(fn),
    history:{replaceState(_state,_title,next){location.hash=next;}},
  });
  function select(id,value) {
    const target=nodes[id];
    target.value=value;
    target.onchange({target});
    frames.shift()?.();
  }
  return {nodes,location,select};
}

test('a hosted visit link keeps the chart, metric and comparison in both directions',async()=>{
  const original=await hostedViewer(siteFixture(false)),repeat=await hostedViewer(siteFixture(true));
  for(const filename of ['comparison.css','comparison.js'])assert.equal(original[filename],repeat[filename]);
  const script=original['comparison.js'],html=repeat['index.html'];
  assert.match(html,/<title>Coding sites · Repeat · Browsy<\/title>/);
  assert.match(html,/<h1>Coding sites · Repeat<\/h1>/);
  assert.match(html,/id="visit-link" hidden>View original chart/);
  assert.match(original['index.html'],/id="visit-link" hidden>View repeat chart/);
  assert.doesNotMatch((await hostedViewer(fixture()))['index.html'],/id="visit-link"/);
  const one=openChart(original['index.html'],script,'#GitHub%20source/paintMs');
  assert.equal(one.nodes['first-visitor'].textContent,'Browsy 0.1.10 visited first.');
  assert.equal(one.nodes['visit-link'].href,'/trials/sites/#GitHub%20source/paintMs/Chrome%20159');
  one.select('metric','cpuMs');
  one.select('compare','ArcCore (engine only)');
  const hash='#GitHub%20source/cpuMs/ArcCore%20(engine%20only)';
  assert.equal(one.location.hash,hash);
  assert.equal(one.nodes['visit-link'].href,'/trials/sites/'+hash);
  const two=openChart(html,script,hash);
  assert.equal(two.nodes['visit-link'].href,'/trials/'+hash);
  assert.equal(two.nodes['first-visitor'].textContent,'Chrome 159 visited first.');
  assert.equal(two.nodes.visit.hidden,false);
  two.select('job','Rust Playground');
  assert.equal(two.nodes['first-visitor'].textContent,'ArcCore (engine only) visited first.');
  assert.equal(two.nodes['visit-link'].href,'/trials/#Rust%20Playground/cpuMs/ArcCore%20(engine%20only)');
  assert.match(two.nodes.method.textContent,/ArcCore measures the engine alone/);
  one.select('job','Four tabs · Fresh · 15s idle');
  assert.equal(one.nodes.visit.hidden,true);
  assert.equal(one.nodes['visit-link'].href,undefined);
});

test('downloaded charts identify first visits without linking away or editing local URLs',async()=>{
  for(const repeat of [false,true]) {
    const html=await viewer(siteFixture(repeat));
    assert.doesNotMatch(html,/id="visit-link"|\b(?:src|href)=|@@/);
    const script=html.match(/<script>([\s\S]+?)<\/script>/)[1];
    const hash='#React%20Learn/medianMiB/Chrome%20144';
    const chart=openChart(html,script,hash,'file:');
    assert.equal(chart.nodes['first-visitor'].textContent,(repeat?'Chrome 144':'Browsy 0.1.10')+' visited first.');
    chart.select('metric','paintMs');
    assert.equal(chart.nodes.title.textContent,'First contentful paint');
    assert.equal(chart.location.hash,hash);
  }
});

test('supplemental viewers label the selected Chrome and each engine separately',async()=>{
  const data=compilerFixture();
  const report=prepare(data);
  assert.equal(report.comparator,1);
  assert.equal(report.jobs[0].preferred,'medianMiB');
  assert.deepEqual(report.engines.map(e=>e.name),
    ['Browsy','Chrome 144','Arc (engine only)','Dia (engine only)']);
  const compile=report.jobs[0].metrics.find(m=>m.key==='compileMs');
  assert.deepEqual(compile.series.map(s=>s.values[0]),[10,11,12,13]);
  for(const html of [await viewer(data),(await hostedViewer(data))['index.html']]) {
    const json=html.match(/<script type="application\/json" id="report">([\s\S]+?)<\/script>/)[1];
    assert.deepEqual(JSON.parse(json),report);
    assert.doesNotMatch(json,/Chrome \(installed\)|Chrome additional|ArcCore/);
  }
  assert.equal(prepare(compilerFixture(1)).jobs[0].metrics[0].series.length,4);
});

test('supplemental viewer requires the exact framework group and a single complete TypeScript job',()=>{
  assert.throws(()=>prepare({...fixture(),engineSources}));
  for(const change of [
    d=>delete d.engineSources,d=>d.engineSources.arc='1.176.0',d=>d.engineSources.dia='1.61.0',
    d=>d.engineSources.diaCDHash=engineSources.arcCDHash,d=>delete d.engineSources.arcCDHash,
    d=>d.engineSources.path='/private',d=>d.browsers[2].version='159.0.8154.60',
    d=>d.browsers[3].version='159.0.8154.60',d=>d.browsers[3].name='Dia',
    d=>d.browsers[2].name='Chrome additional',d=>d.tests.push(fixture().tests[0]),
    (d,t)=>t.mode='speedometer',(d,t)=>t.columns[6]='score',
    (d,t,rows)=>t.measurements={Speedometer:rows},(d,t,rows)=>t.measurements.Other=rows,
    (d,t,rows)=>rows[0][0]='Chrome additional',(d,t,rows)=>rows[0][1]=1,
    (d,t,rows)=>rows[0][4]=NaN,(d,t,rows)=>rows.pop(),
  ]) {
    const data=compilerFixture(),test=data.tests[0];
    change(data,test,test.measurements.TypeScript);
    assert.throws(()=>prepare(data),undefined,String(change));
  }
});

test('separates restarts, preserves round order and computes the median from the two middle values',()=>{
  const {engines,jobs}=prepare(fixture());
  assert.deepEqual(engines.map(e=>e.name),['Browsy','Chrome (installed)','Chrome (additional)','ArcCore (engine only)']);
  assert.match(jobs[0].name,/Fresh.*15s/);
  assert.match(jobs[1].name,/Restart.*120s/);
  assert.deepEqual(jobs[0].metrics.map(m=>m.unit),['MiB','%','ms']);
  assert.deepEqual(jobs[0].metrics[0].series[0],{values:[5,8,2,1],median:3.5,min:1,max:8});
  assert.equal(prepare(fixture(3)).jobs[1].metrics[0].series[2].median,7);
});

test('only site workloads can declare a rotating first visitor',()=>{
  const data=fixture(1);
  const {timestamp}=data.tests[0];
  const rows=indices=>indices.map(i=>[data.browsers[i].name,1,100+i]);
  const sites={mode:'sites',timestamp,siteOrder:'rotating',columns:['browser','round','medianMiB'],
    measurements:{'Rust Vec':rows([0,1,3,2]),'React Learn':rows([1,2,0,3])}};
  data.tests=[sites];
  const jobs=prepare(data).jobs;
  assert.deepEqual(jobs[1].metrics[0].series.map(s=>s.median),[100,101,102,103]);
  for(const siteOrder of ['fixed',true,null,undefined])
    assert.throws(()=>prepare({...data,tests:[{...sites,siteOrder}]}),/siteOrder/);
  assert.throws(()=>prepare({...data,siteOrder:'rotating'}),/siteOrder/);
  for(const other of [fixture(),compilerFixture()]) {
    other.tests[0].siteOrder='rotating';
    assert.throws(()=>prepare(other),/siteOrder/);
  }
  sites.measurements['React Learn']=rows([0,1,3,2]);
  assert.throws(()=>prepare(data),/browser order/);
  // Unmarked viewer subsets can still be presented in any acquisition order.
  delete sites.siteOrder;
  sites.measurements['Rust Vec'].reverse();
  assert.doesNotThrow(()=>prepare(data));
  assert.throws(()=>prepare(data,{requireOrder:true}),/browser order/);
});

test('labels reflect the phase measured by each workload',()=>{
  const data=fixture(1);
  const {timestamp,measurements}=data.tests[0];
  const workload=(mode,title,...keys)=>({mode,timestamp,columns:['browser','round',...keys],
    measurements:{[title]:measurements['Four tabs']}});
  data.tests=[
    {...workload('tabs','Four tabs','activePeakMiB','resumeCpuMs','finishedCpuMs'),warm:false,idleSeconds:15},
    workload('project','Open project','peakMiB','loadCpuMs','wholeCpuMs'),
    workload('sites','Rust Vec','peakMiB','cpuMs','paintMs'),
  ];
  assert.deepEqual(prepare(data).jobs.map(job=>job.metrics.map(m=>m.label)),[
    ['Peak active memory','Resumed CPU','CPU through resumed edits'],
    ['Peak memory on load','Load CPU','CPU after startup'],
    ['Peak memory','CPU time','First contentful paint'],
  ]);
});

test('distinguishes engine and app versions and prefers the higher Chrome major',()=>{
  const data=fixture();
  assert.equal(prepare(data).engines[0].version,'Engine 159.0.0');
  assert.equal(prepare(data).comparator,0);
  data.browsers[2].version='160.0';
  assert.equal(prepare(data).comparator,1);
  data.browsers[1].version='161.0';
  assert.equal(prepare(data).comparator,0);
});

test('only the measured source and engine combination carries the release label',async()=>{
  const data=fixture();
  data.revision='312d6bdde0637852b6c837cbe751366e4bcc611e';
  assert.equal(prepare(data).engines[0].name,'Browsy');
  data.browsers[0].version='159.1.101.63';
  data.browsers[1].version='144.0.1';
  const prepared=prepare(data);
  assert.deepEqual(prepared.engines.map(e=>e.name),['Browsy 0.1.2','Chrome 144','Chrome 159','ArcCore (engine only)']);
  const offline=await viewer(data);
  assert.match(offline,/Browsy 0\.1\.2/);
  assert.match(offline,/viewBox="0 0 16 16"/);
  assert.doesNotMatch(offline,/@@|\b(?:src|href)=|https?:\/\//);
  const online=(await hostedViewer(data))['index.html'];
  assert.match(online,/<a class="back" href="\/performance\.html"><b><img src="\/browsy\.png"/);
  assert.match(online,/Browsy 0\.1\.2/);
  data.revision='36e2043c1afca40717e5bf8ef9a01661f5294eb6';
  assert.equal(prepare(data).engines[0].name,'Browsy 0.1.6');
  data.browsers[0].version='159.1.101.64';
  assert.equal(prepare(data).engines[0].name,'Browsy');
  data.browsers[0].version='159.1.101.63';
  data.revision='b'.repeat(40);
  assert.equal(prepare(data).engines[0].name,'Browsy');
});

for(const [version,revision,engine='159.1.101.63'] of [
  ['0.1.7','2132bb8e3505499689b01d58ee200dfb0fa72601'],
  ['0.1.8','a8f5d3ebcd7957b65b65315d1cff455a43ea2bfe'],
  ['0.1.9','90043522e8af5e38279b21f00fdff5fb73c643c2'],
  ['0.1.10','e56f316a5ea9bd10b2ed36389aa3da21b7521ae2'],
  ['0.1.10','59b6e94e8d4eab31b5e13aa538bd81730f2cda57'],
  ['0.1.11','5ace4224ceeae7deb4c382b5e71e88e09ffb057d'],
  ['0.1.13','5502e04f53cd0a7152c7c2cc1f88fd161a780969','159.1.101.66'],
  ['0.1.10','2b50d4cb0935ee95724dc818cfedc85b82b34ca6'],
]){
  test('both viewers require the source and engine for Browsy '+version,async()=>{
    const data=fixture();
    const release=comparisonRelease(revision,engine);
    assert.deepEqual(release,{revision,engine,version});
    assert.ok(Object.isFrozen(release));
    assert.equal(comparisonRelease(revision,'159.1.101.64'),undefined);
    assert.equal(comparisonRelease('a'.repeat(40),engine),undefined);
    assert.equal(comparisonRelease(measuredRelease.revision,measuredRelease.engine),measuredRelease);
    data.revision=revision;
    assert.equal(prepare(data).engines[0].name,'Browsy');
    data.browsers[0].version=engine;
    const expected='Browsy '+version;
    assert.equal(prepare(data).engines[0].name,expected);
    assert.ok((await hostedViewer(data))['index.html'].includes(expected));
    assert.ok((await viewer(data)).includes(expected));
    data.revision='312d6bdde0637852b6c837cbe751366e4bcc611e';
    if(engine!=='159.1.101.63')assert.equal(prepare(data).engines[0].name,'Browsy');
    data.browsers[0].version='159.1.101.63';
    assert.equal(prepare(data).engines[0].name,'Browsy 0.1.2');
  });
}

test('the staged trials use the measured build even when the download changes',async()=>{
  const data=fixture();
  data.revision=measuredRelease.revision;
  data.browsers[0].version=measuredRelease.engine;
  const html=(await prepareTrials(data,'9.8.7'))['index.html'];
  assert.match(html,/href="\/browsy\.png\?v=9\.8\.7"/);
  const report=JSON.parse(html.match(/<script type="application\/json" id="report">([\s\S]+?)<\/script>/)[1]);
  assert.deepEqual(report,prepare(data));
  assert.equal(report.engines[0].name,'Browsy '+measuredRelease.version);
  const other='36e2043c1afca40717e5bf8ef9a01661f5294eb6';
  await assert.rejects(prepareTrials({...data,revision:other},'9.8.7'),/measured revision and engine/);
  data.browsers[0].version='159.1.101.64';
  await assert.rejects(prepareTrials(data,'9.8.7'),/measured revision and engine/);
});

test('supports a one-round subset and keeps site details distinct from Speedometer points',()=>{
  const data=fixture(1);
  data.browsers.length=2;
  const rows=[['Browsy',1,8,2],['Chrome',1,6,4]];
  data.tests=['speedometer','sites'].map(mode=>({
    mode,timestamp:new Date(0).toISOString(),columns:['browser','round',
      ...(mode==='sites'?['bytes','requests']:['score','editorMs'])],
    measurements:mode==='sites'?{'Rust Vec':rows,'MDN Array.map':rows}:{'Speedometer 3.1':rows},
  }));
  const {jobs}=prepare(data);
  assert.equal(jobs.length,3);
  assert.deepEqual(jobs.map(j=>j.metrics[0].unit),['points','bytes','bytes']);
  assert.equal(jobs[0].metrics[0].series[1].median,6);
});

test('embeds only the report fields, allows one hashed script, and needs no external resources',async()=>{
  const html=await viewer(fixture());
  const code=html.match(/<script>([\s\S]+?)<\/script>/)[1];
  assert.doesNotThrow(()=>new Script(code));
  const hash=createHash('sha256').update(code).digest('base64');
  assert.ok(html.includes("default-src 'none'; script-src 'sha256-"+hash+"'"));
  assert.doesNotMatch(html,/\.innerHTML|\/private\/fixture|\b(?:src|href)=|https?:\/\/|@@(?:REPORT|HASH)@@/);
  const json=html.match(/<script type="application\/json" id="report">([\s\S]+?)<\/script>/)[1];
  assert.deepEqual(JSON.parse(json),prepare(fixture()));
});

test('the public viewer uses the same results with external scripts and styles on the same origin',async()=>{
  const data=fixture();
  data.browsers[1].version='144.0.1';
  const files=await hostedViewer(data);
  assert.deepEqual(Object.keys(files).sort(),['comparison.css','comparison.js','index.html']);
  const html=files['index.html'];
  assert.match(html,/href="\/performance\.html"/);
  assert.match(html,/src="\/trials\/comparison\.js"/);
  assert.match(html,/href="\/trials\/comparison\.css"/);
  assert.doesNotMatch(html,/<style>|<script>|unsafe-inline|@@|https?:\/\/|\/private\/fixture/);
  const report=JSON.parse(html.match(/<script type="application\/json" id="report">([\s\S]+?)<\/script>/)[1]);
  assert.deepEqual(report.jobs,prepare(data).jobs);
  assert.equal(report.engines[2].name,'Chrome 159');
  assert.equal(report.engines[1].name,'Chrome 144');
  assert.equal(files['comparison.js'],(await viewer(data)).match(/<script>([\s\S]+?)<\/script>/)[1]);
  assert.match(files['comparison.css'],/prefers-color-scheme:dark/);
  await assert.rejects(hostedViewer({...data,rounds:1}));
});

test('rejects duplicates, incomplete and invalid measurements and unexpected labels',async()=>{
  for(const change of [
    rows=>rows.pop(),rows=>rows[0]=rows[1],rows=>rows[0][1]=0,
    rows=>rows[0][2]=Infinity,rows=>rows[0][2]=-1,rows=>rows[0][2]='4',
  ]) {
    const data=fixture();
    change(data.tests[0].measurements['Four tabs']);
    assert.throws(()=>prepare(data));
  }
  const data=fixture();
  data.tests[0].measurements={'</script><script>alert(1)</script>':data.tests[0].measurements['Four tabs']};
  await assert.rejects(viewer(data));
});
