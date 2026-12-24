// Test the exact staged site and actual download, always in a disposable agent.
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {DevTools,until} from '../scripts/cdp.mjs';
import {downloadDigest} from '../scripts/check-release.mjs';
import {measuredRelease,prepare} from '../scripts/comparison-view.mjs';
import {fixture,withProfile,visit,focus,click} from './e2e/session.mjs';

const publicSite=process.argv.includes('--public');
const config=JSON.parse(await readFile('firebase.json','utf8')).hosting;
const trials=prepare(JSON.parse(await readFile('docs/comparison-trials.json','utf8')));
assert.equal(trials.revision,measuredRelease.revision);
assert.deepEqual(trials.engines[0],{name:'Browsy '+measuredRelease.version,version:'Engine '+measuredRelease.engine});
const staged=config.public;
const filename='Browsy-arm64.dmg';
const address='https://browsy.web.app';
const repository='https://github.com/josancamon19/browsy-releases';
async function publicProof() {
  const response=await fetch(address+'/'+filename+'.sha256',{redirect:'error',signal:AbortSignal.timeout(30000)});
  assert.equal(response.status,200,'Could not fetch the website checksum');
  return response.text();
}
const proof=publicSite?await publicProof():await readFile(join(staged,filename+'.sha256'),'utf8');
const checksum=downloadDigest(proof,publicSite?process.env.BROWSY_DIGEST:undefined);
const size=publicSite?null:(await stat(join(staged,filename))).size;
const preview=process.env.BROWSY_UI_IMAGES;
const screens=[[1280,820,'light'],[1440,900,'dark'],[390,844,'light'],[320,570,'dark']];
const types=new Map([['index.html','text/html'],['credits.html','text/html'],['browsy.png','image/png'],
  ['migrate/index.html','text/html'],['migrate/guide.css','text/css'],
  ['migrate/welcome.png','image/png'],['migrate/success.png','image/png'],
  ['migrate/backup-review.png','image/png'],['migrate/protected-arc.png','image/png'],
  ['performance.html','text/html'],['performance.css','text/css'],['benchmark/index.html','text/html'],['benchmark/benchmark.css','text/css'],
  ['benchmark/benchmark.js','text/javascript'],['benchmark/worker.js','text/javascript'],
  ['benchmark/typescript.js','text/javascript'],['benchmark/LICENSE.txt','text/plain'],
  ['benchmark/ThirdPartyNoticeText.txt','text/plain'],['licenses.txt','text/plain'],
  ['trials/engines/index.html','text/html'],['trials/sites/index.html','text/html'],
  ['trials/index.html','text/html'],['trials/coding/index.html','text/html'],
  ['trials/comparison.js','text/javascript'],['trials/comparison.css','text/css'],
  ['style.css','text/css'],[filename,'application/x-apple-diskimage'],[filename+'.sha256','text/plain']]);
const server=createServer(async(req,res)=>{
  const pathName=req.url.split('?')[0];
  const key=pathName.slice(1)+(pathName.endsWith('/')?'index.html':'');
  if(!types.has(key))return res.writeHead(404).end();
  const path=join(staged,key);
  for(const rule of config.headers) if(['**',req.url].includes(rule.source))
    for(const {key,value} of rule.headers)res.setHeader(key,value);
  if(key===filename)res.setHeader('Content-Disposition','attachment; filename="Browsy-arm64.dmg"');
  res.setHeader('Content-Type',types.get(key)+(types.get(key).startsWith('text/')?';charset=utf-8':''));
  res.setHeader('Content-Length',(await stat(path)).size);
  createReadStream(path).on('error',()=>res.destroy()).pipe(res);
});

// Keep the live source link a link check only. Allow the real public download
// only after returning to the landing page and rechecking its destination.
async function sameOriginOnly(page,base) {
  const previous=page.onEvent,unexpected=[];
  page.onEvent=packet=>{
    previous(packet);
    if(packet.method!=='Fetch.requestPaused')return;
    const {requestId,request}=packet.params;
    const allowed=request.method==='GET' && new URL(request.url).origin===base;
    if(!allowed)unexpected.push(request.method+' '+request.url);
    const response=allowed?page.send('Fetch.continueRequest',{requestId}):
      page.send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
    response.catch(error=>unexpected.push(error.message));
  };
  await page.send('Fetch.enable',{patterns:[{urlPattern:'https://*'},{urlPattern:'http://*'}]});
  return async()=>{
    await page.send('Fetch.disable');
    page.onEvent=previous;
    assert.deepEqual(unexpected,[]);
  };
}

async function resize(page,width,height,scheme) {
  await page.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:scheme}]});
  await page.evaluate('scrollTo(0,0);document.fonts.ready.then(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok(true)))))');
}

async function screenshot(page,name,selector) {
  if(!preview)return;
  const clip=await page.evaluate(`(()=>{
    const rect=document.querySelector(${JSON.stringify(selector??'html')}).getBoundingClientRect();
    return {x:0,y:Math.max(0,Math.floor(rect.top+scrollY)),width:innerWidth,
      height:Math.ceil(rect.height),scale:1};
  })()`);
  const {data}=await page.send('Page.captureScreenshot',{format:'png',clip,captureBeyondViewport:true});
  await writeFile(join(preview,name+'.png'),Buffer.from(data,'base64'));
}

async function follow(page,selector,url) {
  assert.equal(await page.evaluate('document.querySelector('+JSON.stringify(selector)+').href'),url);
  await click(page,selector);
  await until(()=>page.evaluate('location.href==='+JSON.stringify(url)+' && document.readyState==="complete"'),'opening '+url,30000);
  await focus(page);
}

async function layouts(page,name,control) {
  for(const [width,height] of screens)for(const scheme of ['light','dark']) {
    await resize(page,width,height,scheme);
    const layout=await page.evaluate('('+((selector)=>{
      const rect=document.querySelector(selector).getBoundingClientRect();
      const root=document.documentElement;
      return {width:innerWidth,overflow:root.scrollWidth-root.clientWidth,dark:matchMedia('(prefers-color-scheme: dark)').matches,
        control:rect.width>0 && rect.height>0 && rect.left>=0 && rect.right<=root.clientWidth,
        images:[...document.images].every(img=>img.naturalWidth>0),
        external:performance.getEntriesByType('resource').some(r=>new URL(r.name).origin!==location.origin)};
    }).toString()+')('+JSON.stringify(control)+')');
    assert.deepEqual(layout,{width,overflow:0,dark:scheme==='dark',control:true,images:true,external:false},name+' '+width+' '+scheme);
    await screenshot(page,name+'-'+width+'-'+scheme);
  }
}

async function migrationGuide(page,base) {
  await click(page,'#migration summary');
  await follow(page,'#migration a',base+'/migrate/');
  assert.deepEqual(await page.evaluate('('+(()=>{
    const steps=[...document.querySelectorAll('main img')];
    return [document.scripts.length,!!document.querySelector('input,form,iframe'),
      steps.map(img=>img.getAttribute('src')),steps.every(img=>img.alt && img.naturalWidth===480)];
  }).toString()+')()'),[0,false,['welcome.png','backup-review.png','success.png','protected-arc.png'],true]);
  await follow(page,'header a[href="#passwords"]',base+'/migrate/#passwords');
  assert.equal(await page.evaluate('document.activeElement.id'),'passwords');
  await click(page,'#exports summary');
  assert.equal(await page.evaluate('document.querySelector("#exports").open'),true);
  await layouts(page,'migration','#exports summary');
  await click(page,'#exports summary');
  assert.equal(await page.evaluate('document.querySelector("#exports").open'),false);
  await follow(page,'header .home',base+'/');
  console.log('✓ Opened the four setup screenshots, optional imports and encrypted profile instructions in both color schemes');
}

async function benchmark(page) {
  const state=()=>page.evaluate('('+(()=>{
    const button=document.querySelector('#run');
    return {button:button.textContent,enabled:!button.disabled,result:document.querySelector('#result').textContent,
      status:document.querySelector('#status').textContent,progress:document.querySelector('#progress').value,
      running:!document.querySelector('#activity').hidden};
  }).toString()+')()');
  const initial=await state();
  assert.equal(initial.button,'Run test');
  assert.ok(initial.enabled && !initial.running && !initial.result && initial.progress===0);
  await click(page,'#run');
  // Wait for real edits so the first click on Stop exercises a busy worker.
  const started=await until(async()=>{
    const s=await state();
    return (s.progress>0 || s.button!=='Stop test') && s;
  },'the first TypeScript edits',90000);
  assert.equal(started.button,'Stop test',started.status);
  assert.ok(started.enabled && started.running && !started.result && started.progress%6===0 && started.progress<180);
  await click(page,'#run');
  const stopped=await state();
  assert.equal(stopped.button,'Try again');
  assert.equal(stopped.status,'Test stopped.');
  assert.ok(stopped.enabled && !stopped.running && !stopped.result);
  await click(page,'#run');
  assert.equal((await state()).button,'Stop test');
  const finished=await until(async()=>{
    const s=await state();
    return s.button!=='Stop test' && s;
  },'verified TypeScript edits',125000);
  assert.equal(finished.button,'Run again',finished.status);
  assert.ok(finished.enabled && !finished.running);
  assert.equal(finished.progress,180);
  assert.match(finished.status,/180 edits verified/);
  assert.match(finished.result,/^\d+\.\d{2} s$/);
  assert.ok(parseFloat(finished.result)>0);
  assert.ok(await page.evaluate('document.documentElement.scrollWidth===document.documentElement.clientWidth'));
  await screenshot(page,'benchmark-result');
  console.log('✓ Stopped a running worker, restarted and verified 180 edits with a positive elapsed time.');
}

async function earlierTests(page,open=true) {
  const expanded=()=>page.evaluate('document.getElementById("earlier").open');
  if(await expanded()!==open)await click(page,'#earlier > summary');
  assert.equal(await expanded(),open);
}

async function checkMetrics(page) {
  const selected=async name=>{
    const current=await page.evaluate('('+(()=>{
      const charts=[...document.querySelectorAll('.metrics figure')].filter(node=>node.offsetWidth);
      const radio=document.querySelector('.lead .metrics :checked');
      const {scrollWidth,clientWidth}=document.documentElement;
      // A vertical scrollbar occupies part of innerWidth on some desktops.
      const overflows=scrollWidth===clientWidth?[]:[...document.querySelectorAll('body *')]
        .filter(item=>item.getBoundingClientRect().right>clientWidth+.5)
        .slice(0,8).map(item=>[item.tagName,item.className?.toString(),Math.ceil(item.getBoundingClientRect().right)]);
      return [radio?.id,charts.length,charts[0]?.classList.contains(radio.id),
        charts[0]?.querySelectorAll('li').length,scrollWidth-clientWidth,overflows];
    }).toString()+')()');
    if(current[4]) await screenshot(page,'overflow-'+name);
    assert.deepEqual(current,[name,1,true,3,0,[]]);
  };
  await resize(page,320,568,'light');
  await selected('memory');
  await click(page,'label[for="cpu"]');
  await selected('cpu');
  await page.evaluate('document.querySelector(".lead .metrics input:checked").focus()');
  for(const key of ['elapsed','memory']) {
    for(const type of ['rawKeyDown','keyUp']) {
      await page.send('Input.dispatchKeyEvent',{type,key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
    }
    await selected(key);
    if(key==='elapsed')await screenshot(page,'performance-elapsed-320','.lead');
    assert.equal(await page.evaluate('document.activeElement.id'),key);
  }
  await click(page,'.runs summary');
  assert.equal(await page.evaluate('document.querySelectorAll(".runs[open] tbody tr").length'),18);
  await selected('memory');
  await screenshot(page,'performance-open-320');
  await click(page,'.runs summary');
  await click(page,'.phases summary');
  assert.deepEqual(await page.evaluate(`(()=>{
    const section=document.querySelector('#four-tabs');
    const first=section.querySelector('table');
    const rows=[...first.tBodies[0].rows];
    return [rows.length,rows.every(row=>row.cells.length===4 &&
      row.cells[1].innerText.endsWith(' MiB') && row.cells[2].innerText.endsWith('%') && row.cells[3].innerText.endsWith(' s')),
      section.querySelectorAll('details[open] .footprints tbody tr').length,
      section.querySelectorAll('details[open] .times tbody tr').length,
      section.querySelector('details[open] a')?.href];
  })()`),[3,true,3,18,repository+'/blob/main/docs/comparison-tabs.json']);
  await selected('memory');
  await screenshot(page,'performance-phases-320');
  await click(page,'.phases summary');
  for(const width of [320,800]) {
    await resize(page,width,780,'light');
    await selected('memory');
    await screenshot(page,'performance-tabs-'+width,'#four-tabs');
  }
  // Chromium can lay out the contents of a closed details element.
  // Check the height actually occupied by the disclosure on the page.
  const archiveHeight=()=>page.evaluate(`(()=>{
    const archive=document.getElementById('earlier');
    return [archive.open,archive.offsetHeight-archive.querySelector('summary').offsetHeight>100];
  })()`);
  assert.deepEqual(await archiveHeight(),[false,false]);
  await earlierTests(page);
  assert.deepEqual(await archiveHeight(),[true,true]);
  await click(page,'.pages summary');
  const coding=await page.evaluate(`(()=>{
    const coding=document.querySelector('#coding');
    const rows=selector=>[...coding.querySelector(selector).rows].map(r=>[...r.cells].map(c=>c.textContent.trim()));
    return {caption:coding.querySelector('caption').textContent,method:document.querySelector('.method').textContent,
      project:rows('table tbody')};
  })()`);
  for(const text of [coding.caption,coding.method])
    assert.equal(text.match(/Browsy \d+\.\d+\.\d+\b/)?.[0],trials.engines[0].name);
  // Compare the rendered cells to the individual trials, independently of the page generator.
  const project=trials.jobs.find(job=>job.mode==='project' && job.name==='Open project');
  const sites=trials.jobs.filter(job=>job.mode==='sites');
  const chrome=trials.comparator+1,arc=trials.engines.findIndex(e=>e.name==='ArcCore (engine only)');
  assert.ok(project && sites.length===5 && arc>0,'Missing project, site or ArcCore trials');
  const indices=[0,chrome,arc],names=['Browsy',trials.engines[chrome].name,'ArcCore'];
  const reading=(job,key,index)=>{
    const value=job.metrics.find(m=>m.key===key)?.series[index]?.median;
    assert.ok(value>0,job.name+' '+key+' for '+trials.engines[index]?.name);
    return value;
  };
  assert.deepEqual(coding.project,indices.map((index,i)=>[names[i],
    reading(project,'idleMiB',index).toFixed(1)+' MiB',reading(project,'editMiB',index).toFixed(1)+' MiB',
    (reading(project,'wholeCpuMs',index)/1000).toFixed(2)+' s']));
  const measures={
    memory:['medianMiB',n=>n.toFixed(1),'Memory','Median memory in MiB'],
    cpu:['cpuMs',n=>(n/1000).toFixed(2),'CPU time','Median CPU time in seconds'],
    paint:['paintMs',Math.round,'FCP','Median time to first contentful paint in milliseconds'],
  };
  const checkSites=async key=>{
    const [metric,format,label,caption]=measures[key];
    const shown=await page.evaluate(`(()=>{
      const group=document.querySelector('.pages[open] .metrics');
      const tables=[...group.querySelectorAll('table')].filter(node=>node.offsetWidth>0);
      const {scrollWidth,clientWidth}=document.documentElement;
      const rows=[...tables[0].rows].map(r=>[...r.cells].map(c=>c.innerText.trim()));
      const selected=group.querySelector(':checked');
      return [selected.id,selected.labels[0].innerText,tables.length,tables[0].caption.innerText,
        rows,scrollWidth-clientWidth,[...tables[0].querySelectorAll('tbody a')].map(a=>a.hash)];
    })()`);
    const rows=sites.map(job=>[job.name,...indices.map(i=>String(format(reading(job,metric,i))))]);
    assert.deepEqual(shown,['site-'+key,label,1,caption,[['Site',...names],...rows],0,
      sites.map(job=>'#'+encodeURIComponent(job.name)+'/'+metric)]);
    await selected('memory');
  };
  for(const width of [320,800]) {
    await resize(page,width,850,'light');
    await checkSites('memory');
    await screenshot(page,'performance-sites-'+width,'#coding');
    await click(page,'label[for="site-cpu"]');
    await checkSites('cpu');
    await page.evaluate('document.querySelector(".pages input:checked").focus()');
    for(const key of ['paint','memory']) {
      for(const type of ['rawKeyDown','keyUp']) {
        await page.send('Input.dispatchKeyEvent',{type,key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
      }
      await checkSites(key);
      assert.equal(await page.evaluate('document.activeElement.id'),'site-'+key);
      if(key==='paint')await screenshot(page,'performance-paint-'+width,'#coding');
    }
  }
  await click(page,'.pages summary');
  await earlierTests(page,false);
  const engines=prepare(JSON.parse(await readFile('docs/comparison-engines.json','utf8')));
  assert.equal(engines.rounds,8);
  assert.ok(engines.engineSources);
  const work=engines.jobs[0];
  const expected=['Browsy',engines.engines[1].name,'Arc engine','Dia engine'].map((name,i)=>[
    name,reading(work,'medianMiB',i).toFixed(1)+' MiB',
    (reading(work,'cpuMs',i)/1000).toFixed(2)+' s',(reading(work,'ms',i)/1000).toFixed(2)+' s',
  ]);
  await click(page,'#engines summary');
  for(const width of [320,800]) {
    await resize(page,width,820,'light');
    const result=await page.evaluate(`(()=>{
      const root=document.querySelector('#engines details[open]');
      const cells=[...root.querySelectorAll('tbody tr')].map(row=>[...row.cells].map(cell=>cell.textContent.trim()));
      return [cells,root.querySelector('a:last-child').href,document.documentElement.scrollWidth-document.documentElement.clientWidth];
    })()`);
    assert.deepEqual(result,[expected,repository+'/blob/main/docs/comparison-engines.json',0]);
    await screenshot(page,'performance-engines-'+width,'#engines');
  }
  await click(page,'#engines summary');
  console.log('✓ Engine-only comparison matches 32 trials at mobile and desktop widths');
  console.log('✓ Five coding pages and an editor, including all 45 memory, CPU and paint measurements with mouse and keyboard');
  console.log('✓ Memory, CPU time and elapsed charts with a pointer and arrow keys, plus both 18-row tables at 320px');
}

// Native select boxes can clip a label even when the document fits.
async function trialControls(page) {
  const clipped=[];
  for(const width of [320,501,540,541,720,721,800,801,1280]) {
    await resize(page,width,900,width===320?'dark':'light');
    const result=await page.evaluate('('+(()=>{
      const job=document.querySelector('#job');
      const metric=document.querySelector('#metric');
      const context=document.createElement('canvas').getContext('2d');
      const missing=[];
      function check(element) {
        const css=getComputedStyle(element);
        context.font=css.fontWeight+' '+css.fontSize+' '+css.fontFamily;
        const room=element.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight)-18;
        for(const {text} of element.options) {
          const needed=Math.ceil(context.measureText(text).width);
          if(needed>room)missing.push([innerWidth,element.id,text,room,needed]);
        }
      }
      check(job);
      check(document.querySelector('#compare'));
      for(const option of job.options) {
        job.selectedIndex=option.index;
        job.dispatchEvent(new Event('change'));
        check(metric);
      }
      job.selectedIndex=Array.from(job.options).findIndex(o=>o.text.includes('Restart'));
      job.dispatchEvent(new Event('change'));
      metric.value='finishedCpuMs';
      metric.dispatchEvent(new Event('change'));
      return {missing,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
        title:document.querySelector('#title').textContent,
        bars:Array.from(document.querySelectorAll('.fill'),bar=>bar.getBoundingClientRect().width)};
    }).toString()+')()');
    assert.equal(result.overflow,0);
    assert.equal(result.title,'CPU through resumed edits');
    assert.equal(result.bars.length,trials.engines.length);
    assert.ok(result.bars.every(width=>width>0));
    clipped.push(...result.missing);
    if([320,541,721,801].includes(width))await screenshot(page,'trials-'+width,'main');
  }
  assert.deepEqual(clipped,[]);
}

async function checkCoding(page,base) {
  const report=JSON.parse(await readFile('docs/comparison-coding.json','utf8'));
  const study=prepare(report,{requireOrder:true});
  assert.ok(study.coding && !study.siteVisit);
  const project=study.jobs[0],pages=study.jobs.slice(1,-1),speed=study.jobs.at(-1);
  const series=(job,key)=>job.metrics.find(m=>m.key===key).series;
  const rows=[0,2,1,3].map((id,i)=>[
    ['Browsy','Chrome 159','Chrome 158','Arc engine'][i],
    ...['idleMiB','editMiB'].map(key=>series(project,key)[id].median.toFixed(1)+' MiB'),
    (series(project,'wholeCpuMs')[id].median/1000).toFixed(2)+' s',
  ]);
  const scores=[0,2,1,3].map((id,i)=>[
    rows[i][0],series(speed,'score')[id].median.toFixed(2),
    series(speed,'medianMiB')[id].median.toFixed(1)+' MiB',
    (series(speed,'cpuMs')[id].median/1000).toFixed(2)+' s',
  ]);
  const links=pages.flatMap(job=>['medianMiB','cpuMs','paintMs'].map(key=>{
    const values=series(job,key);
    const delta=(values[0].median-values[2].median)/values[2].median*100;
    const rounded=Math.round(Math.abs(delta));
    const sign=!rounded?'':delta>0?'+':'−';
    return [sign+rounded+'%',base+'/trials/coding/#'+encodeURIComponent(job.name)+'/'+key];
  }));
  await click(page,'#references summary');
  await click(page,'#references .interactions summary');
  for(const [width,scheme] of [[1280,'light'],[320,'dark']]) {
    await resize(page,width,900,scheme);
    const rendered=await page.evaluate(`(()=>{
      const section=document.querySelector('#references');
      const targets=[...section.querySelectorAll('details[open] td a')];
      return [[...section.querySelectorAll(':scope > table tbody tr')].map(row=>[...row.cells].map(c=>c.innerText.trim())),
        targets.map(a=>[a.innerText,a.href]),
        targets.every(a=>{
          const box=a.getBoundingClientRect();
          return box.width>=44 && box.height>=44 && box.left>=0 && box.right<=document.documentElement.clientWidth;
        }),
        [...section.querySelectorAll('.interactions[open] tbody tr')].map(row=>[...row.cells].map(c=>c.innerText.trim())),
        document.documentElement.scrollWidth-document.documentElement.clientWidth];
    })()`);
    assert.deepEqual(rendered,[rows,links,true,scores,0]);
    await screenshot(page,'performance-coding-'+width,'#references');
  }
  const state=()=>page.evaluate(`['#job','#metric','#compare'].map(id=>document.querySelector(id).value)`);
  await follow(page,'#references .deltas tbody tr:last-child td:last-child a',links.at(-1)[1]);
  assert.deepEqual(JSON.parse(await page.evaluate('document.querySelector("#report").textContent')),study);
  assert.deepEqual(await state(),['MDN Array.map','paintMs','Chrome 159']);
  assert.equal(await page.evaluate('document.querySelector("#first-visitor").innerText'),study.engines[0].name+' visited first.');
  assert.equal(await page.evaluate('document.querySelector("#visit-link")'),null);
  await follow(page,'a.back',base+'/performance.html');
  await follow(page,'#references a.coding-memory',base+'/trials/coding/#Open%20project/editMiB');
  assert.deepEqual(await state(),['Open project','editMiB','Chrome 159']);
  await follow(page,'a.back',base+'/performance.html');
  await follow(page,'#references a.coding-cpu',base+'/trials/coding/#Open%20project/wholeCpuMs');
  assert.deepEqual(await state(),['Open project','wholeCpuMs','Chrome 159']);
  await click(page,'#toggle');
  await layouts(page,'coding-trials','#metric');
  await follow(page,'a.back',base+'/performance.html');
  await click(page,'#references .interactions summary');
  await follow(page,'#references .speed-data',base+'/trials/coding/#Speedometer%203.1/score');
  assert.deepEqual(await state(),['Speedometer 3.1','score','Chrome 159']);
  assert.match(await page.evaluate('document.getElementById("context").innerText'),/Higher scores/);
  await follow(page,'a.back',base+'/performance.html');
  console.log('✓ Checked 16 live project trials, 16 Speedometer trials and 15 links into the 80 separate page loads');
}

async function checkSiteRepeat(page,base) {
  const data=prepare(JSON.parse(await readFile('docs/comparison-repeat.json','utf8')));
  assert.equal(data.siteVisit,'repeat');
  await earlierTests(page);
  await click(page,'.pages summary');
  await follow(page,'a.repeat-data',base+'/trials/sites/');
  assert.deepEqual(JSON.parse(await page.evaluate('document.querySelector("#report").textContent')),data);
  assert.equal(await page.evaluate('document.title'),'Coding sites · Repeat · Browsy');
  assert.equal(await page.evaluate('document.querySelector("#metric").value'),'medianMiB');
  await screenshot(page,'trials-repeat-320','main');
  await click(page,'#toggle');
  const format=new Intl.NumberFormat('en-US',{maximumFractionDigits:4});
  for(const [width,scheme] of [[320,'dark'],[1280,'light']]) {
    await resize(page,width,820,scheme);
    for(const job of data.jobs) {
      const shown=await page.evaluate(`(()=>{
        const el=document.querySelector('#job');
        el.value=${JSON.stringify(job.name)};
        el.dispatchEvent(new Event('change'));
        const first=document.querySelector('#first-visitor');
        const cells=[...document.querySelectorAll('#chart ol li')];
        return [first.getClientRects().length>0 && first.innerText,
          document.querySelector('#visit-link').href,
          cells.filter(c=>c.getClientRects().length).map(c=>c.lastChild.data),
          document.documentElement.scrollWidth-document.documentElement.clientWidth];
      })()`);
      const memory=job.metrics.find(m=>m.key==='medianMiB').series;
      assert.deepEqual(shown,[job.firstVisitor+' visited first.',
        base+'/trials/#'+encodeURIComponent(job.name)+'/medianMiB/Chrome%20159',
        memory.flatMap(s=>s.values.map(n=>format.format(n)+' MiB')),0]);
    }
  }
  await follow(page,'a.back',base+'/performance.html');
  console.log('✓ All 80 repeat visits match the recorded memory readings and first visitors at two widths');
}

async function checkTrialLinks(page,base) {
  const state=()=>page.evaluate(`['#job','#metric','#compare'].map(id=>document.querySelector(id).value)`);
  const performance=base+'/performance.html';
  await resize(page,320,720,'light');
  await earlierTests(page);
  await click(page,'.pages summary');
  await click(page,'label[for="site-paint"]');
  await follow(page,'.site-data.paint tbody tr:nth-child(3) a',base+'/trials/#GitHub%20source/paintMs');
  assert.deepEqual(await state(),['GitHub source','paintMs','Chrome 159']);
  await screenshot(page,'trials-github-320','main');

  // The selected chart is shareable without adding an entry for every change.
  const previous=await page.evaluate('history.length');
  await page.evaluate(`(()=>{
    for(const [id,value] of [['#metric','cpuMs'],['#compare','ArcCore (engine only)']]) {
      const control=document.querySelector(id);
      control.value=value;
      control.dispatchEvent(new Event('change'));
    }
  })()`);
  const saved='#GitHub%20source/cpuMs/ArcCore%20(engine%20only)';
  await until(()=>page.evaluate('location.hash==='+JSON.stringify(saved)),'updating the selected chart');
  assert.equal(await page.evaluate('history.length'),previous);
  await page.evaluate('location.hash="missing/%zz"');
  await until(()=>page.evaluate('document.querySelector("#job").selectedIndex===0'),'ignoring an unknown chart');
  assert.deepEqual(await state(),[trials.jobs[0].name,trials.jobs[0].preferred,'Chrome 159']);
  await page.evaluate('location.hash='+JSON.stringify(saved));
  await until(async()=>JSON.stringify(await state())===JSON.stringify(['GitHub source','cpuMs','ArcCore (engine only)']),
    'restoring the workload, metric and comparison from a link');
  const verifyPage=async(first,patch)=>{
    assert.deepEqual(await state(),['GitHub source','cpuMs','ArcCore (engine only)']);
    assert.equal(await page.evaluate('document.querySelector("#first-visitor").innerText'),first+' visited first.');
    assert.equal(await page.evaluate('document.querySelector("#chart>li:nth-child(3) small").innerText'),patch);
  };
  await verifyPage(trials.engines[0].name,'159.0.8154.59');
  await follow(page,'#visit-link',base+'/trials/sites/'+saved);
  await verifyPage('Chrome 159','159.0.8154.108');
  await screenshot(page,'trials-repeat-github-320','main');
  await follow(page,'#visit-link',base+'/trials/'+saved);
  await verifyPage(trials.engines[0].name,'159.0.8154.59');
  await follow(page,'a.back',performance);
  const task='Four tabs · Restart · 120s idle';
  const memory=trials.jobs.find(j=>j.name===task).metrics.find(m=>m.key==='idleMiB');
  await earlierTests(page);
  const note=await page.evaluate('document.querySelector(".restart-data").parentElement.innerText');
  for(const index of [0,trials.comparator+1]) assert.ok(note.includes(memory.series[index].median.toFixed(1)+' MiB'));
  await follow(page,'a.restart-data',base+'/trials/#'+encodeURIComponent(task)+'/idleMiB');
  assert.deepEqual(await state(),[task,'idleMiB','Chrome 159']);
  assert.ok(await page.evaluate('document.querySelector("#visit").hidden && !document.querySelector("#visit-link").hasAttribute("href")'));
  await screenshot(page,'trials-pause-320','main');
  await follow(page,'a.back',performance);
  console.log('✓ Opened the coding site and restart charts and restored a shared CPU comparison');
}

async function comparisons(page,base,version) {
  const expected=base+'/browsy.png?v='+version;
  const checkIcon=async()=>assert.equal(await page.evaluate('document.querySelector("link[rel=icon]")?.href'),expected);
  const performance=base+'/performance.html';
  await follow(page,'.comparison',performance);
  await checkIcon();
  const text=await page.evaluate('document.body.textContent');
  for(const name of ['Browsy','Chrome','Arc','Safari','Dia','TypeScript'])assert.ok(text.includes(name),name);
  assert.ok(await page.evaluate('!document.scripts.length && !!document.querySelector(".bars") && document.querySelectorAll("table tr").length>1'));
  await checkMetrics(page);
  await layouts(page,'performance','.run-test');
  await checkCoding(page,base);
  await checkTrialLinks(page,base);
  await checkSiteRepeat(page,base);
  await click(page,'#engines summary');
  await follow(page,'a.engine-data',base+'/trials/engines/');
  await checkIcon();
  const expectedEngines=prepare(JSON.parse(await readFile('docs/comparison-engines.json','utf8')));
  assert.deepEqual(JSON.parse(await page.evaluate('document.querySelector("#report").textContent')),expectedEngines);
  assert.deepEqual(await page.evaluate(`[
    document.querySelector('#job').getClientRects().length,document.querySelector('#metric').value,
    document.querySelector('#compare').value,document.querySelectorAll('#chart>li').length,
  ]`),[0,'medianMiB','Arc (engine only)',4]);
  for(const value of [expectedEngines.engineSources.arc,expectedEngines.engineSources.dia])
    assert.ok((await page.evaluate('document.querySelector("#method").innerText')).includes(value));
  const labels=async(key,format)=>{
    const shown=await page.evaluate(`[...document.querySelectorAll('#chart .result')].map(node=>[
      node.querySelector('b').textContent,node.querySelector('small').textContent,node.title
    ])`);
    const metric=expectedEngines.jobs[0].metrics.find(m=>m.key===key);
    const formatter=new Intl.NumberFormat('en-US',{maximumFractionDigits:4});
    for(const [i,series] of metric.series.entries()){
      const [median,range,exact]=shown[i];
      assert.equal(median,format(series.median));
      assert.equal(range,format(series.min).split(' ')[0]+' – '+format(series.max));
      assert.ok(exact.includes(formatter.format(series.median)+' '+metric.unit));
    }
  };
  await labels('medianMiB',n=>n.toFixed(1)+' MiB');
  await layouts(page,'engine-view','#metric');
  await click(page,'#toggle');
  for(const width of [320,540,541,801,1280]) {
    await resize(page,width,880,width===320?'dark':'light');
    const output=await page.evaluate(`(()=>{
      const select=(id,value)=>{
        const el=document.querySelector(id);
        el.value=value;
        el.dispatchEvent(new Event('change'));
      };
      select('#compare','Dia (engine only)');
      select('#metric','cpuMs');
      const root=document.documentElement;
      return [document.querySelector('#title').innerText,document.querySelector('#difference').innerText,
        [...document.querySelectorAll('#chart ol>li')].filter(el=>el.getClientRects().length>0).length,
        root.scrollWidth-root.clientWidth];
    })()`);
    assert.equal(output[0],'CPU time');
    assert.match(output[1],/Dia \(engine only\)/);
    assert.deepEqual(output.slice(2),[32,0]);
    if(width===320)await labels('cpuMs',n=>(n/1000).toFixed(2)+' s');
    if(width===320||width===1280)await screenshot(page,'engine-expanded-'+width,'main');
  }
  await follow(page,'a.back',performance);
  console.log('✓ Engine viewer opened with Arc, switched to Dia, expanded 32 measurements and returned to the performance page');
  await earlierTests(page);
  await follow(page,'a.performance-data',base+'/trials/');
  await checkIcon();
  assert.deepEqual(JSON.parse(await page.evaluate('document.querySelector("#report").textContent')),trials);
  assert.deepEqual(await page.evaluate('Array.from(document.querySelectorAll("#chart > li > div:first-child b"),b=>b.textContent)'),
    trials.engines.map(e=>e.name));
  const jobs=await page.evaluate('Array.from(document.querySelector("#job").options,o=>o.text)');
  assert.deepEqual(jobs,trials.jobs.map(job=>job.name));
  for(const name of ['TypeScript','Speedometer','Open project','Rust Vec','React Learn','GitHub source',
    'Rust Playground','MDN Array.map','Four tabs · Fresh','Four tabs · Restart'])
    assert.ok(jobs.some(job=>job.includes(name)),'Missing benchmark '+name);
  await trialControls(page);
  assert.equal(await page.evaluate('document.querySelector("#toggle").getAttribute("aria-expanded")'),'false');
  await click(page,'#toggle');
  assert.equal(await page.evaluate('document.querySelector("#toggle").getAttribute("aria-expanded")'),'true');
  assert.match(await page.evaluate('document.querySelector("#chart").innerText'),/Round 1/i);
  await follow(page,'a.back',performance);
  await follow(page,'a.run-test',base+'/benchmark/');
  await checkIcon();
  await layouts(page,'benchmark','#run');
  console.log('✓ Comparison, individual rounds and speed test. Light and dark layouts at four widths.');
  await benchmark(page);
  await follow(page,'a.back',performance);
}

if(preview)await mkdir(preview,{recursive:true});
await fixture(server,local=>withProfile(async({directory,start})=>{
  const base=publicSite?address:local;
  const session=await start();
  const page=await session.page();
  await focus(page);
  const client=await DevTools.connect(session.debug.webSocketDebuggerUrl);
  try {
    const allowDownload=await sameOriginOnly(page,base);
    await visit(page,base+'/','document.readyState==="complete" && document.images[0]?.naturalWidth>0');
    const logo=await page.evaluate(`(() => {
      const img=document.querySelector('img.icon');
      return [img.currentSrc,document.querySelector('link[rel=icon]').href,img.naturalWidth];
    })()`);
    let releaseVersion;
    for(const [width,height,scheme] of screens) {
      await resize(page,width,height,scheme);
      const result=await page.evaluate('('+(()=>{
        const rect=document.querySelector('.download').getBoundingClientRect();
        // The layout viewport excludes a persistent vertical scrollbar.
        const root=document.documentElement;
        return {width:innerWidth,overflow:root.scrollWidth-root.clientWidth,
          visible:rect.bottom<=innerHeight&&rect.top>=0&&rect.left>=0&&rect.right<=root.clientWidth,
          requests:performance.getEntriesByType('resource').filter(r=>new URL(r.name).origin!==location.origin).length,
          source:document.querySelector('a.source').href,comparison:document.querySelector('.comparison').href,
          download:document.querySelector('.download').href,version:document.querySelector('footer').innerText.split(' ')[1]};
      }).toString()+')()');
      const {version}=result;
      assert.match(version,/^\d+\.\d+\.\d+$/);
      releaseVersion??=version;
      assert.equal(version,releaseVersion);
      const mark=new URL('/browsy.png?v='+version,base).href;
      assert.deepEqual(logo,[mark,mark,256]);
      if(process.env.BROWSY_VERSION)assert.equal(version,process.env.BROWSY_VERSION);
      const download=repository+'/releases/download/v'+version+'/'+filename;
      assert.deepEqual(result,{width,overflow:0,visible:true,requests:0,source:repository,comparison:base+'/performance.html',download,version});
      if(preview) {
        const {data}=await page.send('Page.captureScreenshot',{format:'png'});
        await writeFile(join(preview,'site-'+width+'.png'),Buffer.from(data,'base64'));
      }
      if(!publicSite || !/^0\.1\.(?:[0-9]|1[01])$/.test(version)) {
        await click(page,'#migration summary');
        const migration=await page.evaluate(`(() => {
          const help=document.querySelector('#migration[open] .help');
          const root=document.documentElement;
          return [help?.innerText.includes('Browsy → Import Browser Data…'),
            help?.getBoundingClientRect().height>0,root.scrollWidth-root.clientWidth];
        })()`);
        assert.deepEqual(migration,[true,true,0]);
        if(!publicSite || !/^0\.1\.(?:[0-9]|1[012])$/.test(version)) {
          assert.ok(await page.evaluate(`(() => {
            const link=document.querySelector('#migration a'),rect=link.getBoundingClientRect();
            return link.getClientRects().length===1 && rect.height>=44 && rect.left>=0 &&
              rect.right<=document.documentElement.clientWidth;
          })()`));
        }
        await click(page,'#migration summary');
        assert.equal(await page.evaluate('document.getElementById("migration").open'),false);
      }
      // Older public downloads have just one collapsed installation guide.
      const legacy=publicSite && /^0\.1\.(?:[0-9]|1[0-3])$/.test(version) &&
        !await page.evaluate('!!document.getElementById("install")');
      const guides=legacy ? ['details'] : ['#setup'];
      if(!legacy) {
        const steps=await page.evaluate(`(() => {
          const install=document.getElementById('install');
          const local=document.getElementById('signing').innerText.includes('not notarized');
          return [install.querySelectorAll('ol li').length,install.checkVisibility(),
            install.querySelector('img').naturalWidth,install.closest('details')===null,
            !!document.getElementById('opening')===local,local];
        })()`);
        assert.deepEqual(steps.slice(0,5),[3,true,256,true,true]);
        if(steps[5])guides.push('#opening');
      }
      for(const selector of guides) {
        await click(page,selector+' summary');
        const help=await page.evaluate(`(() => {
          const guide=document.querySelector('${selector}');
          const content=guide.querySelector('.help');
          return [guide.open,content.checkVisibility(),
            document.documentElement.scrollWidth-document.documentElement.clientWidth,
            guide.querySelector('summary').getBoundingClientRect().height];
        })()`);
        assert.deepEqual(help.slice(0,3),[true,true,0]);
        if(!legacy)assert.ok(help[3]>=44);
        if(preview && !legacy)await screenshot(page,'site-'+selector.slice(1)+'-'+width,selector);
        await click(page,selector+' summary');
        assert.equal(await page.evaluate(`document.querySelector('${selector}').open`),false);
      }
      await click(page,'#keychain summary');
      const keychain=await page.evaluate(`(() => {
        const guide=document.getElementById('keychain');
        return [guide.open,guide.innerText.includes('JBrowse Encryption'),
          guide.querySelectorAll('input,form,iframe').length,
          document.documentElement.scrollWidth-document.documentElement.clientWidth];
      })()`);
      assert.deepEqual(keychain,[true,true,0,0]);
      if(preview)await screenshot(page,'site-keychain-'+width,'#keychain');
      await click(page,'#keychain summary');
      assert.equal(await page.evaluate('document.getElementById("keychain").open'),false);
    }
    console.log('✓ Download above the fold in both color schemes and at four sizes. No external assets.');
    if(!publicSite || !/^0\.1\.(?:[0-9]|1[012])$/.test(releaseVersion))await migrationGuide(page,base);
    await comparisons(page,base,releaseVersion);
    await page.send('Emulation.clearDeviceMetricsOverride');
    await visit(page,base+'/credits.html');
    assert.ok(await page.evaluate('!document.scripts.length && Array.from(document.links,a=>a.href).includes('+JSON.stringify(repository)+')'));
    await visit(page,base+'/');
    assert.equal(await page.evaluate('document.querySelector(".download").href'),
      repository+'/releases/download/v'+releaseVersion+'/'+filename);
    await allowDownload();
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
