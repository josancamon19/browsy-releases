import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm, writeFile, mkdir, readdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';

test('the landing page has a single direct download and shows the actual release channel',async t=>{
  const tmp=await mkdtemp(join(tmpdir(),'browsy-site-'));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const dmg=join(tmp,'Browsy-arm64.dmg');
  const file=Buffer.alloc(3456789,1);
  const digest=createHash('sha256').update(file).digest('hex');
  const checksum=digest+'  Browsy-arm64.dmg\n';
  await writeFile(dmg,file);
  await writeFile(dmg+'.sha256',checksum);
  const render=(version,mode,dir)=>execFileSync('python3',['-I','scripts/render-site.py',dir,dmg,version,mode],
    {stdio:'pipe',timeout:30000});
  for(const channel of ['local','notarized']) {
    const out=join(tmp,channel);await mkdir(out);
    render('1.2.3',channel,out);
    const html=await readFile(join(out,'index.html'),'utf8');
    assert.match(html,/Browsy/);
    assert.match(html,/1\.2\.3/);
    assert.match(html,/3\.5 MB/);
    assert.match(html,/Apple silicon/);
    assert.match(html,/macOS 15/);
    const repository='https://github.com/josancamon19/browsy-releases';
    assert.ok(html.includes('href="'+repository+'">Open source on GitHub</a>'));
    const credits=await readFile(join(out,'credits.html'),'utf8');
    for (const page of [html,credits]) assert.match(page,/rel="icon" href="\/browsy\.png\?v=1\.2\.3"/);
    assert.match(html,/src="\/browsy\.png\?v=1\.2\.3"/);
    assert.ok(credits.includes('href="'+repository+'"'));
    assert.ok(credits.includes('href="'+repository+'/blob/main/LICENSE"'));
    assert.ok(credits.includes('href="'+repository+'/blob/main/NOTICE.md"'));
    const performance=await readFile(join(out,'performance.html'),'utf8');
    assert.equal(performance.split('/browsy.png?v=1.2.3"').length,3);
    assert.match(html,/href="\/performance\.html"/);
    assert.match(html,/Browsy 0\.1\.5 used <strong>21% less memory<\/strong> than Chrome 159 in our TypeScript test/);
    assert.equal((performance.match(/name="metric"/g)??[]).length,3);
    assert.equal((performance.match(/<th scope="row">[1-6] · /g)??[]).length,36);
    assert.match(performance,/Four tabs and a 30-second pause/);
    assert.match(performance,/680 × 500 work area/);
    assert.match(performance,/all 456 actions/);
    assert.match(performance,/30% less memory during the pause and 10% less CPU time across the full task/);
    assert.match(performance,/31% less memory during the pause and 29% less CPU time across the full task/);
    assert.match(performance,/Safari used the least CPU during the pause/);
    assert.match(performance,/7% more CPU time than Chrome/);
    assert.match(performance,/Idle CPU is a share of one core/);
    assert.match(performance,/comparison-tabs\.json/);
    assert.match(performance,/comparison-release\.json/);
    assert.match(performance,/1% less CPU time and finished in about the same time/);
    assert.match(performance,/whole app, including its startup tabs and helpers/);
    assert.match(performance,/Before the first timed edit, median memory was 280\.8 MiB/);
    assert.match(performance,/Safari used the least memory/);
    assert.match(performance,/15% more memory/);
    assert.match(performance,/finished 17% sooner/);
    assert.match(performance,/median of the six percentage differences/);
    assert.match(performance,/href="\/benchmark\/"/);
    assert.match(performance,/href="\/trials\/"/);
    assert.match(performance,/21% less memory than Chrome 159/);
    assert.match(performance,/39\.95/);
    assert.match(performance,/43\.89/);
    for(const page of [html,credits,performance]) {
      assert.match(page,/script-src 'none'; worker-src 'none'/);
      assert.doesNotMatch(page,/<script|@@|style="/i);
    }
    const url='https://github.com/josancamon19/browsy-releases/releases/download/v1.2.3/Browsy-arm64.dmg';
    assert.equal(html.split('href="'+url+'"').length,2);
    assert.match(html,/href="\/Browsy-arm64\.dmg\.sha256"/);
    assert.equal(/not notarized/i.test(html),channel==='local');
    assert.equal(/Privacy &amp; Security/.test(html),channel==='local');
    assert.equal(/damage or malware/.test(html),channel==='local');
    const guide=html.match(/<details>\s*<summary>How to install<\/summary>[\s\S]*?<\/details>/)?.[0];
    assert.match(guide,/Quit JBrowse before opening Browsy/);
    assert.match(guide,/moves your old profile if you don’t already have a Browsy profile/);
    assert.match(guide,/Dock.*default browser/);
    assert.match(guide,/JBrowse Encryption/);
    assert.doesNotMatch(html.replace(guide,''),/JBrowse/);
    assert.match(html,/replace your existing copy/);
    assert.match(html,/Import Browser Data/);
    assert.doesNotMatch(html,/<script|@@|https?:\/\/(?:www\.)?(?:gstatic|googleapis|googletagmanager)\./i);
    assert.equal((await readFile(join(out,'Browsy-arm64.dmg.sha256'),'utf8')),checksum);
    assert.deepEqual(await readFile(join(out,'Browsy-arm64.dmg')),file);
    assert.deepEqual((await readdir(out)).sort(),['Browsy-arm64.dmg','Browsy-arm64.dmg.sha256',
      'credits.html','index.html','licenses.txt','performance.css','performance.html','style.css']);
    const notice=await readFile(join(out,'licenses.txt'),'utf8');
    assert.match(notice,/Mozilla Public License/);
    assert.match(notice,/brave\/brave-core\/tree\/v\d+\./);
    assert.match(notice,/html5gum/);
    for(const name of ['scripts/branding.py','scripts/product-ui.py','scripts/icon.m','extension/mark.svg',
      'Resources/mark16.svg','scripts/build.sh'])assert.ok(notice.includes(await readFile(name,'utf8')),name);
    assert.doesNotMatch(notice,/\/Users\/|\.env\b/);
  }
  const out=join(tmp,'bad');await mkdir(out);
  assert.throws(()=>render('1.0.0<script>','local',out));
  assert.throws(()=>render('1.0.0','test',out));
  await writeFile(dmg,'modified');
  assert.throws(()=>render('1.0.0','local',out));
  assert.deepEqual(await readdir(out),[]);
});

test('Firebase serves only staged files with a revalidating download and strict privacy headers',async()=>{
  const {hosting}=JSON.parse(await readFile('firebase.json','utf8'));
  assert.equal(hosting.public,'.build/hosting');
  const rules=source=>Object.fromEntries(hosting.headers.find(r=>r.source===source).headers.map(h=>[h.key,h.value]));
  assert.match(rules('**')['Content-Security-Policy'],/default-src 'none'/);
  assert.match(rules('**')['Content-Security-Policy'],/script-src 'self'; worker-src 'self'; connect-src 'none'/);
  assert.doesNotMatch(rules('**')['Content-Security-Policy'],/unsafe-|https?:/);
  assert.equal(rules('**')['Referrer-Policy'],'no-referrer');
  assert.match(rules('**')['Cache-Control'],/no-cache/);
  assert.ok(hosting.ignore.includes('**/*.dmg'));
  assert.match(rules('/Browsy-arm64.dmg.sha256')['Content-Disposition'],/^attachment/);
});
