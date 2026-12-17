// Foreground automation is confined to the temporary GitHub-hosted Mac.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createReadStream} from 'node:fs';
import {mkdir,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {assets} from '../tests/compare/assets.mjs';
import {checkCompilation,compilerFiles} from '../tests/compare/compiler.mjs';
import {order} from '../tests/compare/results.mjs';
import {intervalMs,maxReadingMs,resources} from './desktop-resources.mjs';

export const desktopRelease={
  version:'0.1.13',
  sha256:'2e82b132ab957e0ef239b852d1b352719daf417d65b63f8e4689cec2cafec715',
};
const settleMs=20000;
const windowSettleMs=3000;
const bundles={Browsy:'com.browsy.desktop',Chrome:'com.google.Chrome',Safari:'com.apple.Safari'};
export const rounds=Array.from({length:6},(_,i)=>order(Object.keys(bundles),i));

export function jobRound(value) {
  assert.ok(typeof value==='string' && /^[1-6]$/.test(value),'Expected a single round from 1 to 6');
  const round=Number(value);
  return {round,names:rounds[round-1]};
}

export function requireHosted(env,platform,arch) {
  assert.ok(platform==='darwin' && arch==='arm64' && env.GITHUB_ACTIONS==='true' &&
    env.RUNNER_ENVIRONMENT==='github-hosted' && env.RUNNER_OS==='macOS' && env.RUNNER_ARCH==='ARM64' &&
    env.GITHUB_JOB==='desktop' && env.GITHUB_WORKFLOW_REF?.includes('/.github/workflows/desktop-benchmark.yml@') &&
    env.RUNNER_TEMP?.startsWith('/'),'Requires the disposable GitHub-hosted macOS arm64 benchmark job');
}

function run(command,args,timeout=30000) {
  try { return execFileSync(command,args,{encoding:'utf8',timeout,stdio:['ignore','pipe','pipe']}).trim(); }
  catch { throw Error(command+' failed during desktop comparison'); }
}
const sha256=data=>createHash('sha256').update(data).digest('hex');
async function install(work,name,url,requirement) {
  const image=join(work,name+'.dmg'),mount=join(work,'mount'),target=join(work,name+'.app');
  run('curl',['-fsSL','--proto','=https','--proto-redir','=https','--retry','2','--max-time','300',
    '--max-filesize','2000000000','-o',image,url],360000);
  if(name==='Browsy') {
    const hash=createHash('sha256');
    for await(const bytes of createReadStream(image)) hash.update(bytes);
    assert.equal(hash.digest('hex'),desktopRelease.sha256,'Unexpected Browsy disk image');
  }
  run('hdiutil',['attach','-readonly','-nobrowse','-noautoopen','-mountpoint',mount,image],90000);
  try { run('ditto',[join(mount,name+'.app'),target],90000); }
  finally { run('hdiutil',['detach',mount]); }
  run('codesign',['--verify','--deep','--architecture','arm64','-R='+requirement,target],90000);
  return target;
}
function version(app,key='CFBundleShortVersionString') {
  const value=run('plutil',['-extract',key,'raw',join(app,'Contents/Info.plist')]);
  assert.match(value,/^\d+(?:\.\d+){1,5}$/,'Unexpected application version');
  return value;
}

// AppKit queries only the three known bundle IDs. No System Events, simulated
// input, browser scripting, inspection of tabs or remote debugging services.
function running(quitPid=0,checkExecutable=false) {
  const script=[
    "ObjC.import('AppKit')",
    "function run(args) {",
    "  const found=[];",
    "  const quit=Number(args.shift());",
    "  for (const id of args) {",
    "    const list=$.NSRunningApplication.runningApplicationsWithBundleIdentifier(id);",
    "    for (let i=0;i<list.count;i++) {",
    "      const app=list.objectAtIndex(i);",
    "      if (app.isTerminated) continue;",
    "      const pid=app.processIdentifier;",
    "      const item={id,pid,active:app.isActive,path:ObjC.unwrap(app.bundleURL.path)};",
    checkExecutable?"      item.executable=ObjC.unwrap(app.executableURL.path);":"",
    "      found.push(item);",
    "      if (pid===quit) app.terminate;",
    "    }",
    "  }",
    "  return JSON.stringify(found);",
    "}",
  ].join('\n');
  return JSON.parse(run('osascript',['-l','JavaScript','-e',script,String(quitPid),...Object.values(bundles)]));
}
export async function verifyForeground(name,path,list,canonical=realpath) {
  assert.ok(list.length===1 && list[0].id===bundles[name] && list[0].active===true,
    'Expected only '+name+' running and active');
  const {pid,path:actual,executable}=list[0];
  const matches=async(observed,expected)=>{
    if(typeof observed!=='string' || !observed.startsWith('/')) return false;
    // Filesystem errors may contain private paths. Report only which check failed.
    try { return await canonical(observed)===await canonical(expected); }
    catch { return false; }
  };
  assert.ok(Number.isSafeInteger(pid) && pid>1 && await matches(actual,path),
    'Different desktop app launched');
  const binary=name==='Chrome'?'Google Chrome':name;
  assert.ok(await matches(executable,join(path,'Contents','MacOS',binary)),
    'Desktop executable did not match the installed app');
  return pid;
}
function foreground(name,path) {
  // Check the executable before loading the workload and again at its boundaries.
  return verifyForeground(name,path,running(0,true));
}
async function openWindow(name,path) {
  // When an app restores a session, a URL delivered at launch can wind up
  // behind a restored tab. Let each app finish opening its initial window
  // before asking Launch Services to open the test URL.
  const args=['-a',path];
  if(name==='Chrome') args.push('--args','--no-first-run','--no-default-browser-check');
  run('open',args);
  const deadline=performance.now()+30000;
  while(!running().some(a=>a.id===bundles[name] && a.active)) {
    assert.ok(performance.now()<deadline,name+' did not activate on launch');
    await sleep(500);
  }
  await sleep(windowSettleMs);
  return foreground(name,path);
}
async function quit(name) {
  const app=running().find(a=>a.id===bundles[name]);
  if(!app) return;
  running(app.pid);
  const deadline=performance.now()+15000;
  while(running().some(a=>a.pid===app.pid)) {
    if(performance.now()>deadline) throw Error(name+' did not quit cleanly');
    await sleep(300);
  }
  await sleep(2000);
}

export function evidence(event,wallMs) {
  const {visible,elapsedMs,outputs,progress,frames}=event;
  assert.equal(visible,true,'Progress display hidden during compilation');
  assert.ok(Number.isFinite(elapsedMs) && elapsedMs>0 && Number.isFinite(wallMs) &&
    wallMs>=elapsedMs-10 && wallMs<=elapsedMs+2000,'Browser and controller clocks disagree');
  assert.ok(outputs.every(o=>typeof o.hash==='string' && /^[a-f0-9]{64}$/.test(o.hash)),
    'Invalid output fingerprint');
  const {compileMs}=checkCompilation(event);
  // checkCompilation independently verified every 36-output block against
  // the same reference. Only aggregate values leave the runner.
  return {elapsedMs,medianTranspileMs:compileMs,transpiles:outputs.length,updates:progress.length,
    frameIntervals:frames.length,blocks:outputs.length/36,
    blockSha256:sha256(outputs.slice(0,36).map(o=>o.hash).join(''))};
}

const page='<!doctype html><meta charset="utf-8"><title>TypeScript comparison</title>'+
  '<link rel="icon" href="data:"><p style="width:128px;height:32px;font:16px/32px monospace">0 / 180</p>'+
  '<script src="page.js"></script>';

// The sampler is in a different coalition. Take a boundary reading immediately
// before letting the page start and another on receipt of the completed work.
function meter(name,pid,reject) {
  const command=join(process.env.RUNNER_TEMP,'desktop-meter');
  const readings=[];
  function sample() {
    let data;
    const begin=performance.now();
    try {
      data=JSON.parse(execFileSync(command,[String(pid),name],
        {encoding:'utf8',timeout:3000,stdio:['ignore','pipe','pipe']}));
    } catch(error) {
      const message=error.stderr?.trim();
      throw Error(name+' sample '+(readings.length+1)+' '+(/^desktop-meter: [a-zA-Z0-9 .-]+$/.test(message??'')?message:'resource meter failed'));
    }
    const end=performance.now();
    assert.ok(end-begin<maxReadingMs,'Slow application measurement');
    readings.push({...data,ms:(begin+end)/2});
  }
  sample();
  const tick=()=>{
    try { sample(); }
    catch(error) { clearInterval(timer); reject(error); }
  };
  let timer=setInterval(tick,intervalMs);
  return {
    stop:()=>clearInterval(timer),
    finish(elapsedMs,again=false) {
      clearInterval(timer);
      sample();
      const result=resources(readings,elapsedMs);
      if(again) {
        readings.splice(0,readings.length-1);
        timer=setInterval(tick,intervalMs);
      }
      return result;
    },
  };
}

async function measure(name,path,files) {
  const prefix='/'+randomUUID()+'/';
  const {promise,resolve,reject}=Promise.withResolvers();
  let origin,phase='ready',started,pid,monitor,viewport;
  const server=createServer((req,res)=>void handle(req,res).catch(error=>{
    res.writeHead(400).end();
    reject(error);
  }));
  async function handle(req,res) {
    res.setHeader('Cache-Control','no-store');
    if('http://'+req.headers.host!==origin || !req.url.startsWith(prefix)) return res.writeHead(404).end();
    const key=req.url.slice(prefix.length);
    if(req.method==='GET') {
      if(!key) {
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; worker-src 'self'; "+
          "connect-src 'self'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'");
        return res.writeHead(200,{'Content-Type':'text/html'}).end(page);
      }
      const body=files.get('/'+key);
      if(!body) return res.writeHead(404).end();
      return res.writeHead(200,{'Content-Type':'application/javascript'}).end(body);
    }
    if(req.method!=='POST' || req.headers.origin!==origin || req.headers['content-type']!=='application/json')
      return res.writeHead(403).end();
    assert.ok(key===phase && ['ready','begin','done'].includes(key),'Unexpected message during '+phase);
    phase='busy';
    let body='';
    for await(const chunk of req) {
      body+=chunk;
      assert.ok(body.length<=65536,'Oversized compiler response');
    }
    const event=JSON.parse(body);
    if(key==='ready') {
      assert.equal(event.version,'5.9.3','Unexpected TypeScript version');
      await sleep(settleMs,undefined,{ref:false});
      phase='begin';
    } else if(key==='begin') {
      assert.equal(event.hidden,false,name+' document was hidden before timing');
      assert.equal(event.visible,true,name+' progress view did not fit before timing');
      assert.equal(event.warmups,4,'Incorrect warmup count');
      assert.equal(await foreground(name,path),pid,'Browser changed before timing');
      viewport=event.viewport;
      monitor=meter(name,pid,reject);
      phase='done';
      started=performance.now();
    } else {
      const wallMs=performance.now()-started;
      const measurements=monitor.finish(event.elapsedMs);
      assert.deepEqual(event.viewport,viewport,'Viewport changed during the timed edits');
      const result=evidence(event,wallMs);
      assert.equal(await foreground(name,path),pid,'Browser changed during the trial');
      phase='complete';
      resolve({...result,viewport,resources:measurements});
    }
    res.end();
  }

  assert.equal(running().length,0,'Another benchmark browser is still open');
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  const deadline=setTimeout(()=>reject(Error(name+' timed out during '+phase)),90000);
  try {
    pid=await openWindow(name,path);
    run('open',['-a',path,origin+prefix]);
    const result=await promise;
    await sleep(500); // Let the finished page navigate away before saving any session.
    return {name,...result};
  } finally {
    clearTimeout(deadline);
    monitor?.stop();
    server.close();
    server.closeAllConnections();
    await quit(name);
  }
}

// Each phase ends on exactly the same coalition reading that starts the
// following phase. Do not count the initial window or the first page's wait.
export async function timeTabSession(work,startMeter,now=()=>performance.now()) {
  const controller=new AbortController();
  const {signal}=controller;
  const phases={};
  let monitor,started,current='preparing';
  function begin() {
    assert.equal(current,'preparing','Repeated start');
    monitor=startMeter(error=>controller.abort(error));
    started=now();
    current='active';
  }
  function end(phase,next) {
    signal.throwIfAborted();
    assert.equal(current,phase,'Unexpected phase transition');
    const elapsedMs=now()-started;
    const resources=monitor.finish(elapsedMs,next!=='complete');
    phases[phase]={elapsedMs,resources};
    current=next;
    started=now();
  }
  try {
    const result=await work({signal,begin,activeEnd:()=>end('active','idle'),
      idleEnd:()=>end('idle','resumed'),finish:()=>end('resumed','complete')});
    signal.throwIfAborted();
    assert.equal(current,'complete','Missing desktop comparison phase');
    return {...result,...phases};
  } finally {
    monitor?.stop();
    controller.abort();
  }
}

async function measureTabs(name,path,files) {
  const {desktopWork}=await import('../tests/compare/desktop-work.mjs');
  assert.equal(running().length,0,'Another benchmark browser is still open');
  try {
    const pid=await openWindow(name,path);
    const active=async()=>assert.equal(await foreground(name,path),pid,'Unexpected active browser');
    const result=await timeTabSession(({begin,...callbacks})=>desktopWork({
      ...callbacks,files,
      async begin() {
        await active();
        begin();
      },
      async open(url) {
        const address=new URL(url);
        assert.ok(address.protocol==='http:' && address.hostname==='127.0.0.1' && address.port &&
          !address.username && !address.password,'Expected a loopback fixture');
        run('open',['-a',path,address.href]);
      },
    }),reject=>meter(name,pid,reject));
    await active();
    return {name,...result};
  } finally {
    await quit(name);
  }
}

export function jobWorkload(value='typescript') {
  assert.ok(value==='typescript' || value==='tabs','Unknown desktop workload');
  return value;
}

async function main() {
  requireHosted(process.env,process.platform,process.arch);
  const {round,names}=jobRound(process.env.BROWSY_DESKTOP_ROUND);
  const tabs=jobWorkload(process.env.BROWSY_DESKTOP_WORKLOAD)==='tabs';
  const machine={cores:Number(run('sysctl',['-n','hw.ncpu'])),memoryBytes:Number(run('sysctl',['-n','hw.memsize']))};
  const macOS=run('sw_vers',['-productVersion']);
  assert.match(macOS,/^15\.\d+(?:\.\d+)?$/,'Requires macOS 15');
  const work=await mkdtemp(join(process.env.RUNNER_TEMP,'desktop.'));
  const output=join(process.env.RUNNER_TEMP,'desktop-results');
  try {
    await mkdir(output);
    await mkdir(join(work,'mount'));
    const apps={
      Browsy:await install(work,'Browsy',
        'https://github.com/josancamon19/browsy-releases/releases/download/v'+desktopRelease.version+'/Browsy-arm64.dmg',
        'identifier "com.browsy.desktop"'),
      Chrome:await install(work,'Google Chrome',
        'https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg',
        'anchor apple generic and certificate leaf[subject.OU] = "EQHXZ8M8AV" and identifier "com.google.Chrome"'),
      Safari:'/Applications/Safari.app',
    };
    const versions={Browsy:version(apps.Browsy,'BrowsyReleaseVersion'),framework:version(apps.Browsy),
      Chrome:version(apps.Chrome),Safari:version(apps.Safari)};
    assert.equal(versions.Browsy,desktopRelease.version);
    if(process.env.GITHUB_REF==='refs/heads/verify/desktop-paint-013' &&
        process.env.GITHUB_REPOSITORY==='josancamon19/browsy-releases') {
      assert.equal(versions.framework,'159.1.101.66');
      assert.equal(versions.Chrome,'159.0.8154.108');
      const {config,measureNavigation}=await import('../tests/compare/desktop-navigation.mjs');
      const trials=[];
      for(const name of names.filter(name=>name!=='Safari')) {
        assert.equal(running().length,0);
        const path=apps[name];
        try {
          const pid=await openWindow(name,path);
          const result=await measureNavigation({
            open(url) {
              const address=new URL(url);
              assert.ok(address.protocol==='http:' && address.hostname==='127.0.0.1' &&
                address.port && !address.username && !address.password);
              run('open',['-a',path,address.href]);
            },
            foreground:async()=>assert.equal(await foreground(name,path),pid),
            meter:reject=>meter(name,pid,reject),
          });
          trials.push({name,...result});
          console.log(name,result.viewport,'requests',result.visits.map(v=>v.nav.requestStart.toFixed(1)),
            'first content',result.visits.map(v=>v.fcpMs.toFixed(1)));
        } finally {
          await quit(name);
        }
      }
      const metadata={revision:run('git',['rev-parse','HEAD']),chip:run('sysctl',['-n','machdep.cpu.brand_string']),
        macOS,arch:process.arch,machine,freshDesktop:true,versions,browsyDmgSha256:desktopRelease.sha256,
        windowSettleMs,settleMs,...config};
      await writeFile(join(output,'round-'+round+'.json'),
        JSON.stringify({metadata,round,trials},null,2)+'\n',{flag:'wx'});
      return;
    }
    const files=tabs?await assets():await compilerFiles();
    const settings={macOS,arch:process.arch,machine,freshDesktop:true,versions,
      browsyDmgSha256:desktopRelease.sha256,windowSettleMs,settleMs};
    if(tabs) settings.idleMs=30000;
    else {
      versions.TypeScript='5.9.3';
      files.set('/page.js',await readFile(new URL('../tests/compare/desktop.js',import.meta.url)));
      Object.assign(settings,{workerSha256:sha256(files.get('/worker.js')),warmups:4});
    }
    console.log(versions,machine);
    const trials=[];
    for(const name of names) {
      const result=await (tabs?measureTabs:measure)(name,apps[name],files);
      trials.push(result);
      for(const phase of tabs?['active','idle','resumed']:['compiler']) {
        const {elapsedMs,resources:{cpuMs,medianBytes,peakBytes,samples}}=tabs?result[phase]:result;
        console.log('Round '+round+' '+name+' '+phase+' '+elapsedMs.toFixed(1)+' ms, '+cpuMs.toFixed(1)+
          ' ms CPU, '+(medianBytes/1048576).toFixed(1)+' MiB median, '+(peakBytes/1048576).toFixed(1)+
          ' MiB peak, '+samples.length+' samples');
      }
    }
    await writeFile(join(output,'round-'+round+'.json'),
      JSON.stringify({...settings,round,trials},null,2)+'\n',{flag:'wx'});
  } finally {
    await rm(work,{recursive:true,force:true});
  }
}

if(fileURLToPath(import.meta.url)===resolve(process.argv[1]??'')) {
  main().catch(error=>{
    console.error(error.message.split('\n')[0]);
    process.exitCode=1;
  });
}
