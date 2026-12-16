import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {assets} from './assets.mjs';
import {trial,tabTiming} from './trial.mjs';
import {project,projectMetrics,checkDocuments} from './project.mjs';
import {single,singleMetrics,sites} from './single.mjs';
import {compilerFiles} from './compiler.mjs';
import {speedometerFiles} from './speedometer.mjs';
import {timeline} from './timeline.mjs';
import {metrics,order,summarize} from './results.mjs';

const [,,work,mode='tabs']=process.argv;
if(!work) throw Error('Use make compare to build and check the test apps.');
const command=(name,...args)=>execFileSync(name,args,{encoding:'utf8'}).trim();
const version=app=>command('plutil','-extract','CFBundleShortVersionString','raw',join(app,'Contents/Info.plist'));
const browsers=[];
function add(name,kind,app,file) {
  browsers.push({name,kind,binary:join(app,'Contents/MacOS',file),version:version(app)});
}
add('Browsy','browsy',join(work,'Browsy Comparison.app'),'Browsy');
add('Chrome','chrome','/Applications/Google Chrome.app','Google Chrome');
if(process.env.BROWSY_COMPARE_CHROME)
  add('Chrome additional','chrome',process.env.BROWSY_COMPARE_CHROME,'Google Chrome');
if(process.env.BROWSY_COMPARE_ARC==='1')
  add('ArcCore (engine only)','arc-core',join(work,'ArcKit.app'),'ArcKit');
const rounds=Number(process.env.BROWSY_COMPARE_ROUNDS??(browsers.length===3?6:4));
if(!Number.isSafeInteger(rounds) || rounds<1) throw Error('Expected a positive integer for BROWSY_COMPARE_ROUNDS.');
const tabs=mode==='tabs';
const workspace=mode==='project';
const compile=mode==='compiler';
const speedometer=mode==='speedometer';
const warm=tabs && process.env.BROWSY_COMPARE_WARM==='1';
const idle=workspace?60000:tabs?Number(process.env.BROWSY_COMPARE_IDLE_SECONDS??15)*1000:0;
if(tabs && (!Number.isSafeInteger(idle) || idle<=0 || idle+80000>2147483647))
  throw Error('Expected a positive idle duration in seconds for BROWSY_COMPARE_IDLE_SECONDS.');
const files=(tabs||workspace)?await assets():compile?await compilerFiles():speedometer?await speedometerFiles(work):
  new Map([['/page.js',await readFile(new URL('page.js',import.meta.url))]]);
const jobs=tabs?[{name:'Four tabs'}]:workspace?[{name:'Open project',sites}]:compile?[{name:'TypeScript'}]:
  speedometer?[{name:'Speedometer 3.1'}]:sites;
const measure=tabs?metrics:workspace?projectMetrics:singleMetrics;
await mkdir('.build/comparisons',{recursive:true});
const folder=await mkdtemp('.build/comparisons/run.');
const metadata={
  timestamp:new Date().toISOString(), revision:command('git','rev-parse','HEAD'),
  chip:command('sysctl','-n','machdep.cpu.brand_string'),macOS:command('sw_vers','-productVersion'),
  browsers:browsers.map(({name,version})=>({name,version})),rounds,warm,mode,jobs,idle,
  ...(tabs?tabTiming(warm):{}),
};
console.log('Output in '+folder);
console.table(metadata.browsers);
const save=(path,result)=>writeFile(join(folder,path+'.json'),JSON.stringify(result,null,2)+'\n');
await save('configuration',metadata);
const controller=new AbortController();
for(const s of ['SIGINT','SIGTERM']) process.on(s,()=>controller.abort(Error('Stopped by '+s)));
let count=0;
const results={};
for(const job of jobs) {
  const runs=[];
  for(let n=0;n<rounds;n++) {
    for(const browser of order(browsers,n)) {
      controller.signal.throwIfAborted();
      if(command('sysctl','-n','kern.memorystatus_vm_pressure_level')!=='1')
        throw Error('Memory pressure on the Mac, stopping before launch.');
      console.log(job.name+' — round '+(n+1)+'/'+rounds+' — '+browser.name);
      const options={...browser,files,meter:join(work,'meter'),signal:controller.signal};
      const run=tabs?await trial({...options,warm,idle}):workspace?await project(options):
        await single({...options,site:job});
      run.round=n+1;
      run.version=browser.version;
      if(tabs) {
        const visibleGpu=runs.find(t=>t.renderer!=='Brave')?.renderer;
        if(visibleGpu && run.renderer!=='Brave' && run.renderer!==visibleGpu)
          throw Error('GPU changed during the comparison.');
      } else if(workspace && runs.length) {
        checkDocuments(runs[0].evidence,run.evidence);
      } else if(job.url && runs.length && Math.abs(run.evidence.bytes/runs[0].evidence.bytes-1)>.01) {
        throw Error('Document size changed by more than 1% during the comparison.');
      }
      await save('trial-'+String(++count).padStart(2,'0'),run);
      runs.push(run);
      const s=measure(run);
      if(tabs) {
        console.log('  Work '+(s.activeCpuMs/1000).toFixed(2)+' CPU s in '+(s.activeMs/1000).toFixed(2)+
          ' s, peak '+s.activePeakMiB.toFixed(1)+' MiB, idle '+s.idleMiB.toFixed(1)+
          ' MiB and '+s.idleCorePct.toFixed(2)+'% of one core');
      } else if(workspace) {
        console.log('  Load '+(s.loadCpuMs/1000).toFixed(2)+' CPU s, idle '+s.idleMiB.toFixed(1)+
          ' MiB and '+s.idleCorePct.toFixed(2)+'% of one core, edit '+Math.round(s.editCpuMs)+
          ' CPU ms at '+s.editMiB.toFixed(1)+' MiB');
      } else if(compile || speedometer) {
        console.log('  '+Math.round(s.cpuMs)+' CPU ms in '+Math.round(s.ms)+' ms, '+
          s.medianMiB.toFixed(1)+' MiB, '+(speedometer?'score '+s.score.toFixed(2):
            'median compile '+s.compileMs.toFixed(1)+' ms'));
      } else {
        console.log('  '+Math.round(s.cpuMs)+' CPU ms, '+s.medianMiB.toFixed(1)+' MiB, '+
          Math.round(s.paintMs)+' ms to first paint, '+s.bytes+' bytes of HTML');
      }
    }
  }
  const summary=summarize(runs,measure);
  results[job.name]=summary;
  await save('medians',tabs?summary:results);
  if(tabs) await writeFile(join(folder,'memory.svg'),timeline(runs));
  console.table(Object.fromEntries(Object.entries(summary).map(([name,s])=>[name,tabs?{
    'setup CPU s':(s.startupCpuMs/1000).toFixed(2),'work CPU s':(s.activeCpuMs/1000).toFixed(2),
    'work MiB':s.activeMiB.toFixed(1),'peak MiB':s.activePeakMiB.toFixed(1),
    'idle MiB':s.idleMiB.toFixed(1),'idle core %':s.idleCorePct.toFixed(2),
    'p95 delay ms':s.p95LagMs.toFixed(1),'resume CPU s':(s.resumeCpuMs/1000).toFixed(2),
    'resume MiB':s.resumeMiB.toFixed(1),'resume p95 ms':s.resumeP95LagMs.toFixed(1),
  }:workspace?{
    'load CPU s':(s.loadCpuMs/1000).toFixed(2),'load peak MiB':s.peakMiB.toFixed(1),
    'settle CPU s':(s.settleCpuMs/1000).toFixed(2),
    'idle MiB':s.idleMiB.toFixed(1),'idle core %':s.idleCorePct.toFixed(2),
    'edit CPU ms':Math.round(s.editCpuMs),'edit MiB':s.editMiB.toFixed(1),
    'edit p95 ms':s.p95LagMs.toFixed(1),'total CPU s':(s.wholeCpuMs/1000).toFixed(2),
  }:speedometer?{
    'score':s.score.toFixed(2),'CPU s':(s.cpuMs/1000).toFixed(2),'elapsed s':(s.ms/1000).toFixed(2),
    'work MiB':s.medianMiB.toFixed(1),'peak MiB':s.peakMiB.toFixed(1),'editor ms':s.editorMs.toFixed(1),
  }:compile?{
    'CPU ms':Math.round(s.cpuMs),'elapsed ms':Math.round(s.ms),'work MiB':s.medianMiB.toFixed(1),
    'peak MiB':s.peakMiB.toFixed(1),'compile ms':s.compileMs.toFixed(1),'p95 frame ms':s.p95FrameMs.toFixed(1),
  }:{
    'CPU ms':Math.round(s.cpuMs),'work MiB':s.medianMiB.toFixed(1),'peak MiB':s.peakMiB.toFixed(1),
    'first paint ms':Math.round(s.paintMs),'largest paint ms':Math.round(s.largestMs),
  }])));
}
