// Foreground launches belong only on the disposable GitHub-hosted Mac.
// The same unmodified app and session survive every normal quit in this job.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

const env=process.env;
// Historical releases can also be checked with workflow_dispatch.
const expectsBlocked=!/^0\.1\.[0-3]$/.test(env.BROWSY_VERSION);
assert.ok(process.platform==='darwin' && process.arch==='arm64' && env.GITHUB_ACTIONS==='true' &&
  env.RUNNER_ENVIRONMENT==='github-hosted' && env.RUNNER_OS==='macOS' && env.RUNNER_ARCH==='ARM64' &&
  env.RUNNER_TEMP?.startsWith('/') && ['links','check'].includes(env.GITHUB_JOB),
  'Requires the disposable GitHub-hosted Apple silicon launch-services job');
const run=(cmd,args)=>execFileSync(cmd,args,{encoding:'utf8',timeout:60000}).trim();
assert.match(run('sw_vers',['-productVersion']),/^15\./);
const app=realpathSync(process.argv[2]);
assert.ok(app.startsWith(realpathSync(env.RUNNER_TEMP)+'/') && app.endsWith('/Applications/Browsy.app'));

// No browser scripting or simulated input. Only terminate a previously
// verified PID whose bundle path still matches the temporary copy.
const lookup="$.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.browsy.desktop')";
function running(quit) {
  const script=[
    "ObjC.import('AppKit')",
    "function run(args) {",
    "  const list="+lookup+";",
    "  const found=[];",
    "  for (let i=0;i<list.count;i++) {",
    "    const app=list.objectAtIndex(i);",
    "    if (app.isTerminated) continue;",
    "    const pid=app.processIdentifier,path=ObjC.unwrap(app.bundleURL.path);",
    "    found.push({pid,path,active:app.isActive});",
    "    if (pid===Number(args[0]) && path===args[1]) app.terminate;",
    "  }",
    "  return JSON.stringify(found);",
    "}",
  ].join('\n');
  const list=JSON.parse(run('osascript',['-l','JavaScript','-e',script,String(quit?.pid??0),quit?.path??'']));
  assert.ok(list.length<=1,'Multiple Browsy apps running');
  const found=list[0];
  if(found) assert.ok(Number.isSafeInteger(found.pid) && found.pid>1 &&
    realpathSync(found.path)===realpathSync(app),'Unexpected Browsy process');
  return found;
}

async function waitFor(condition,timeout) {
  const end=performance.now()+timeout;
  while(!condition()) {
    if(performance.now()>=end) return false;
    await sleep(200);
  }
  return true;
}

async function quit() {
  const copy=running();
  if(!copy) return;
  running(copy);
  // AppKit may clear bundleURL before removing the exiting application.
  // Keep the PID and path checks above, then wait for the list to empty.
  // No path lookup or further termination request belongs in this poll.
  const empty=()=>run('osascript',['-l','JavaScript','-e',"ObjC.import('AppKit'); "+lookup+".count"])==='0';
  assert.ok(await waitFor(empty,15000),'Browsy did not quit normally');
  await sleep(2000);
}

// Hold each ready request until the server asks for a sample. A hidden
// document may suspend requestAnimationFrame and throttle its own timers.
function fixture(id) {
  return '<!doctype html><meta charset="utf-8"><title>Local link</title><link rel="icon" href="data:">'+
    '<p style="width:128px;height:32px;font:16px/32px monospace">0 / 180</p><script>'+
    'const blocked=Notification.permission==="denied";'+
    'const post=state=>fetch("'+id+'?"+state,{method:"POST"});'+
    'post("ready").then(response=>{if(!response.ok)return;'+
    'const box=document.querySelector("p").getBoundingClientRect();'+
    'post([+document.hidden,+document.hasFocus(),innerWidth,innerHeight,box.left,box.top,box.width,box.height,+blocked].join(","));'+
    '});</script>';
}

const links=['first','second','document','third'],prefix='/'+randomUUID()+'/',pages=new Map();
const documentPath=join(env.RUNNER_TEMP,'Local page – '+randomUUID()+'.html');
// Set this generated cookie only once. A restored background tab must never
// recreate it if the ordinary desktop store loses it across a quit.
const marker='browsy_local='+randomUUID();
let origin,issued=false;
const server=createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if('http://'+req.headers.host!==origin || !req.url.startsWith(prefix)) return res.writeHead(404).end();
  const [key,state]=req.url.slice(prefix.length).split('?');
  if(req.method==='GET' && (links.includes(key) || key==='running') && state===undefined) {
    const id=randomUUID();
    const returned=req.headers.cookie?.split(/;\s*/).includes(marker)===true;
    pages.set(id,{name:key,returned});
    if(key==='first' && !issued) {
      issued=true;
      res.setHeader('Set-Cookie',marker+'; Path='+prefix+'; Max-Age=600; HttpOnly; SameSite=Lax');
    }
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; "+
      "style-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'none'");
    return res.writeHead(200,{'Content-Type':'text/html'}).end(fixture(id));
  }
  const page=pages.get(key);
  if(!page || req.method!=='POST' || req.headers.origin!==origin) return res.writeHead(403).end();
  if(state==='ready' && !page.ready) {
    page.ready=res;
    return;
  }
  const values=state?.split(',').map(Number);
  if(!page.ready?.writableEnded || page.sample || values?.length!==9 ||
    !values.every(Number.isFinite)) return res.writeHead(400).end();
  const [hidden,focused,w,h,x,y,width,height,blocked]=values;
  const fits=width===128 && height===32 && x>=0 && y>=0 && x+width<=w && y+height<=h;
  page.sample={hidden:!!hidden,focused:!!focused,viewport:[w,h],box:[x,y,width,height],fits,blocked:blocked===1};
  res.writeHead(204).end();
});

const failures=[];
// Opening explicitly via -a proves delivery but does not establish whether
// Launch Services offers this particular copy as a browser. Read the choices
// after launch without changing defaults or logging unrelated applications.
function verifyHandlers() {
  const script=`ObjC.import('AppKit');
function run(args) {
  const ns=$.NSWorkspace.sharedWorkspace;
  const canOpen=url=>{
    const list=ns.URLsForApplicationsToOpenURL(url);
    for(let i=0;i<list.count;i++) {
      const path=ObjC.unwrap(list.objectAtIndex(i).URLByResolvingSymlinksInPath.path);
      if(path===args[0]) return true;
    }
    return false;
  };
  return JSON.stringify({
    http:canOpen($.NSURL.URLWithString('http://example.invalid/')),
    https:canOpen($.NSURL.URLWithString('https://example.invalid/')),
    html:canOpen($.NSURL.fileURLWithPath(args[1])),
  });
}`;
  const eligible=JSON.parse(run('osascript',['-l','JavaScript','-e',script,app,documentPath]));
  assert.deepEqual(eligible,{http:true,https:true,html:true},
    'Installed copy missing from Launch Services for links or HTML files');
  console.log('✓ macOS offers this copy for HTTP, HTTPS and local HTML files.');
}

async function launch(link) {
  const expected=link??links.at(-1),label=link??'restore without URL';
  pages.clear();
  assert.ok(!running(),'Expected a clean launch');
  try {
    const address=link==='document'?documentPath:origin+prefix+link;
    run('open',['-a',app,...(link?[address]:[])]);
    await sample(expected,label);
    if (!link) {
      pages.clear();
      run('open',['-a',app,origin+prefix+'running']);
      await sample('running','already running');
    }
  } finally {
    await quit();
  }
}

async function sample(expected,label) {
  const ready=await waitFor(()=>[...pages.values()].some(p=>p.name===expected && p.ready),35000);
  if(ready) await sleep(5000);
  const documents=[...pages.values()];
  for(const page of documents) page.ready?.end();
  await waitFor(()=>documents.every(p=>!p.ready || p.sample),5000);
  const active=running()?.active===true;
  console.log(label,JSON.stringify({active,pages:documents.map(p=>({name:p.name,ready:!!p.ready,...p.sample}))}));
  const targets=documents.filter(p=>p.name===expected);
  const sample=targets[0]?.sample;
  if(expected!=='first' && !targets[0]?.returned) failures.push(label+' (missing test cookie)');
  if(!ready || !active || targets.length!==1 || !sample || sample.hidden || !sample.focused || !sample.fits ||
    (expectsBlocked && !sample.blocked) ||
    documents.some(p=>p.name!==expected && p.sample?.focused)) failures.push(label);
}

try {
  run('codesign',['--verify','--strict','--deep','--architecture','arm64','-R=identifier "com.browsy.desktop"',app]);
  assert.equal(run('plutil',['-extract','BrowsyReleaseVersion','raw',join(app,'Contents/Info.plist')]),env.BROWSY_VERSION);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  // A document opened from Finder is a file event, not an HTTP URL event.
  // Only a rendered copy can navigate to this random loopback fixture.
  writeFileSync(documentPath,'<!doctype html><meta charset="utf-8"><script>location.replace('+
    JSON.stringify(origin+prefix+'document')+')</script>',{mode:0o600,flag:'wx'});
  try {
    for(const link of links) await launch(link);
    verifyHandlers();
  } finally {
    unlinkSync(documentPath);
  }
  // Background restore can defer old pages. A plain launch must reload the
  // last selected page without a second external URL to select it for us.
  await launch();
  assert.equal(failures.length,0,'Check external-link evidence for '+failures.join(', '));
  console.log('✓ The desktop profile returned the generated HTTP-only cookie after normal quits and restarts.');
} finally {
  server.close();
  server.closeAllConnections();
}
