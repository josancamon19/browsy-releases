// A second, ephemeral Mac checks the exact public app without a build or
// local profile. Never run Launch Services on a developer's machine here.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createReadStream} from 'node:fs';
import {mkdir,mkdtemp,readFile,realpath,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {temporaryProfile} from '../scripts/agent.mjs';
import {DevTools,until} from '../scripts/cdp.mjs';
import {renderCheck} from './e2e/render-check.mjs';

const {GITHUB_ACTIONS,RUNNER_ENVIRONMENT,RUNNER_OS,RUNNER_ARCH,RUNNER_TEMP,BROWSY_DIGEST}=process.env;
assert.deepEqual([GITHUB_ACTIONS,RUNNER_ENVIRONMENT,RUNNER_OS,RUNNER_ARCH],
  ['true','github-hosted','macOS','ARM64'],'Requires a disposable GitHub-hosted Apple silicon runner');
assert.match(BROWSY_DIGEST,/^[0-9a-f]{64}$/);
const image=join(RUNNER_TEMP,'Browsy-arm64.dmg');
const hash=createHash('sha256');
for await(const bytes of createReadStream(image))hash.update(bytes);
assert.equal(hash.digest('hex'),BROWSY_DIGEST);

const work=await mkdtemp(join(RUNNER_TEMP,'install.'));
const target=join(work,'Applications','Browsy.app');
const mount=join(work,'image');
const dir=await temporaryProfile();
const testPath='/'+randomUUID(),report='/'+randomUUID();
let fetched=false,rendered=false;
const server=createServer((req,res)=>{
  if(req.method==='GET' && req.url===testPath) {
    fetched=true;
    res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'}).end(renderCheck(report));
  } else if(fetched && req.method==='POST' && req.url===report) {
    rendered=true;
    res.writeHead(200,{'Content-Type':'text/plain'}).end('Downloaded Browsy');
  } else res.writeHead(404).end();
});
const run=(cmd,args)=>execFileSync(cmd,args,{encoding:'utf8',timeout:60000});
let session,pid,mounted=false;
try {
  await mkdir(mount);
  await mkdir(join(work,'Applications'));
  run('hdiutil',['attach','-readonly','-nobrowse','-noautoopen','-mountpoint',mount,image]);
  mounted=true;
  run('ditto',[join(mount,'Browsy.app'),target]);
  run('hdiutil',['detach',mount]);
  mounted=false;
  run('codesign',['--verify','--strict','--deep','-R=identifier "com.browsy.desktop"',target]);
  console.log('✓ Copied the public app, ejected the image and verified the installed signature');
  // Use the real Launch Services URL path before starting the independent
  // debug profile. Both checks run on this disposable hosted desktop only.
  execFileSync(process.execPath,['tests/launch-services.mjs',target],{stdio:'inherit',timeout:300000});
  // The current fixtures expect the settings and upgrade behavior in 0.1.4.
  // The earlier published downloads still get both Launch Services checks.
  if(!/^0\.1\.[0-3]$/.test(process.env.BROWSY_VERSION)) {
    const tests=['browser','e2e/interface','e2e/upgrade','e2e/discard','e2e/resume',
      'e2e/editor','e2e/privacy','e2e/notifications','e2e/passkeys','e2e/cookies','e2e/chrome-history','e2e/resize'];
    const failures=[];
    for(const test of tests) {
      console.log('Testing the installed copy with '+test);
      try {
        execFileSync(process.execPath,['tests/'+test+'.mjs'],{
          stdio:'inherit',timeout:120000,env:{...process.env,BROWSY_E2E_APP:target}
        });
      } catch(error) {
        // Each suite owns a separate temporary profile. An ordinary test
        // failure should not hide later results. Abort on a timeout or crash.
        if(!error.status) throw error;
        failures.push(test);
      }
    }
    run('codesign',['--verify','--strict','--deep','-R=identifier "com.browsy.desktop"',target]);
    assert.deepEqual(failures,[],'Installed app checks failed for '+failures.join(', '));
  }
  if(process.env.BROWSY_CHECK_LIVE_SITE==='true') {
    // Only a post-deployment job should check the live site. Use the copied
    // app to follow the real button in a fresh profile. The inherited digest
    // comes from the release API, independently of Firebase.
    assert.equal(process.env.GITHUB_JOB,'check');
    console.log('Checking the live website and its download in the installed release');
    execFileSync(process.execPath,['tests/site.mjs','--public'],{
      stdio:'inherit',timeout:420000,env:{...process.env,BROWSY_E2E_APP:target}
    });
    run('codesign',['--verify','--strict','--deep','-R=identifier "com.browsy.desktop"',target]);
  }
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+testPath;
  run('open',['-g','-j','-n',target,'--args','--agent',dir,url]);
  session=await until(async()=>{
    const [port,path]=(await readFile(join(dir,'DevToolsActivePort'),'utf8')).split('\n');
    if(!/^\d+$/.test(port)||!/^\/devtools\/browser\/[a-f0-9-]+$/.test(path))return false;
    return DevTools.connect('ws://127.0.0.1:'+port+path);
  },'the installed app’s disposable session',45000);
  const {processInfo}=await session.send('SystemInfo.getProcessInfo');
  pid=processInfo.find(p=>p.type==='browser')?.id;
  assert.ok(Number.isSafeInteger(pid)&&pid>1);
  const exe=await realpath(join(target,'Contents/MacOS/Browsy'));
  assert.equal(run('lsof',['-nP','-a','-p',String(pid),'-d','txt','-t','--',exe]).trim(),String(pid));
  await until(()=>rendered,'the loopback rendering report',35000);
  console.log('✓ Launch Services started the downloaded executable. JavaScript, Grid, WebGL 2 and fetch passed.');
} finally {
  if(session) {
    await session.send('Browser.close',{},4000).catch(()=>{});
    session.close();
  }
  server.close();
  server.closeAllConnections();
  if(mounted)run('hdiutil',['detach',mount]);
  if(Number.isSafeInteger(pid)&&pid>1)await until(()=>{
    try { process.kill(pid,0);return false; }
    catch(error) { return error.code==='ESRCH'; }
  },'the downloaded browser to quit');
  await rm(dir,{recursive:true,force:true});
  await rm(work,{recursive:true,force:true});
}
