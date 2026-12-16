// Test the exact staged site and actual download, always in a disposable agent.
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {DevTools,until} from '../scripts/cdp.mjs';
import {fixture,withProfile,visit,focus,click} from './e2e/session.mjs';

const publicSite=process.argv.includes('--public');
const config=JSON.parse(await readFile('firebase.json','utf8')).hosting;
const staged=config.public;
const filename='Browsy-arm64.dmg';
const address='https://getbrowsy.web.app';
const proof=publicSite?await (await fetch(address+'/'+filename+'.sha256',{redirect:'error'})).text():
  await readFile(join(staged,filename+'.sha256'),'utf8');
assert.match(proof,/^[0-9a-f]{64}  Browsy-arm64\.dmg\n$/);
const checksum=proof.split(' ')[0];
const size=publicSite?null:(await stat(join(staged,filename))).size;
const preview=process.env.BROWSY_UI_IMAGES;
const types=new Map([['index.html','text/html'],['credits.html','text/html'],['browsy.png','image/png'],
  ['style.css','text/css'],[filename,'application/x-apple-diskimage'],[filename+'.sha256','text/plain']]);
const server=createServer(async(req,res)=>{
  const key=req.url.slice(1).split('?')[0]||'index.html';
  if(!types.has(key))return res.writeHead(404).end();
  const path=join(staged,key);
  for(const rule of config.headers) if(['**',req.url].includes(rule.source))
    for(const {key,value} of rule.headers)res.setHeader(key,value);
  if(key===filename)res.setHeader('Content-Disposition','attachment; filename="Browsy-arm64.dmg"');
  res.setHeader('Content-Type',types.get(key)+(types.get(key).startsWith('text/')?';charset=utf-8':''));
  res.setHeader('Content-Length',(await stat(path)).size);
  createReadStream(path).on('error',()=>res.destroy()).pipe(res);
});
if(preview)await mkdir(preview,{recursive:true});
await fixture(server,local=>withProfile(async({directory,start})=>{
  const base=publicSite?address:local;
  const session=await start();
  const page=await session.page();
  await focus(page);
  const client=await DevTools.connect(session.debug.webSocketDebuggerUrl);
  try {
    await visit(page,base+'/','document.readyState==="complete" && document.images[0]?.naturalWidth>0');
    const logo=await page.evaluate(`(() => {
      const img=document.querySelector('img.icon');
      return [img.currentSrc,document.querySelector('link[rel=icon]').href,img.naturalWidth];
    })()`);
    let releaseVersion;
    for(const [width,height,scheme] of [[1280,820,'light'],[1440,900,'dark'],[390,844,'light'],[320,570,'dark']]) {
      await page.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:scheme}]});
      await page.evaluate('document.fonts.ready.then(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok(true)))))');
      const result=await page.evaluate('('+(()=>{
        const rect=document.querySelector('.download').getBoundingClientRect();
        return {width:document.documentElement.scrollWidth,visible:rect.bottom<=innerHeight&&rect.top>=0,
          requests:performance.getEntriesByType('resource').filter(r=>new URL(r.name).origin!==location.origin).length,
          download:document.querySelector('.download').href,version:document.querySelector('footer').innerText.split(' ')[1]};
      }).toString()+')()');
      const {version}=result;
      assert.match(version,/^\d+\.\d+\.\d+$/);
      releaseVersion??=version;
      assert.equal(version,releaseVersion);
      const mark=new URL('/browsy.png?v='+version,base).href;
      assert.deepEqual(logo,[mark,mark,256]);
      if(process.env.BROWSY_VERSION)assert.equal(version,process.env.BROWSY_VERSION);
      const download='https://github.com/josancamon19/browsy-releases/releases/download/v'+version+'/'+filename;
      assert.deepEqual(result,{width,visible:true,requests:0,download,version});
      if(preview) {
        const {data}=await page.send('Page.captureScreenshot',{format:'png'});
        await writeFile(join(preview,'site-'+width+'.png'),Buffer.from(data,'base64'));
      }
      await click(page,'summary');
      const help=await page.evaluate('[document.querySelector("details").open,document.documentElement.scrollWidth,document.documentElement.clientWidth]');
      assert.deepEqual(help,[true,help[2],help[2]]);
      await click(page,'summary');
      assert.equal(await page.evaluate('document.querySelector("details").open'),false);
    }
    console.log('✓ Download above the fold in both color schemes and at four sizes. No external assets.');
    await page.send('Emulation.clearDeviceMetricsOverride');
    await client.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory});
    // Before release the URL is checked above, then the same image is served
    // over loopback. The public test follows the untouched link to GitHub.
    if(!publicSite)await page.evaluate('document.querySelector(".download").href="/Browsy-arm64.dmg"');
    await click(page,'.download');
    const path=join(directory,filename);
    await until(async()=>await stat(path).then(s=>s.isFile()&&(size===null?s.size>0:s.size===size),()=>false),'finished download',180000);
    const hash=createHash('sha256');
    for await(const chunk of createReadStream(path))hash.update(chunk);
    assert.equal(hash.digest('hex'),checksum);
    console.log('✓ Click downloaded the entire disk image and SHA-256 matched',checksum);
    if(publicSite) {
      await writeFile(path+'.sha256',proof,{flag:'wx',mode:0o600});
      const local=await page.evaluate('document.querySelector(".status").textContent.includes("not notarized")');
      if(process.env.BROWSY_RELEASE_CHANNEL)assert.equal(local,process.env.BROWSY_RELEASE_CHANNEL==='local');
      execFileSync('./scripts/verify-release.sh',[local?'--local':'--notarized',path],
        {stdio:'inherit',env:{...process.env,BROWSY_VERSION:releaseVersion}});
    }
  } finally {client.close();page.close();}
}));
