// The native test constructs an invisible panel in the background helper.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,rm,symlink,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {until} from '../scripts/cdp.mjs';
import {click,focus,home,log,withProfile} from './e2e/session.mjs';
import {verifyHistory} from './e2e/chrome-history.mjs';

const binary=process.argv[2];
assert.equal(process.argv.length,3);
assert.equal(execFileSync('/usr/bin/plutil',['-extract','LSBackgroundOnly','raw','-expect','bool',
  join(dirname(binary),'../Info.plist')],{encoding:'utf8'}).trim(),'true');

const base='https://sample.invalid/';
const link=(name,path)=>({type:'url',name,url:base+path});
const folder=(name,children)=>({type:'folder',name,children});
const ignored=link('Outside the selection','ignored');
async function fixtures(sources) {
  const chrome=join(sources,'Chrome'),arc=join(sources,'Arc');
  async function store(profile,file,name,...entries) {
    await mkdir(profile,{recursive:true});
    await writeFile(join(profile,file),JSON.stringify({roots:{
      bookmark_bar:folder(name,entries),archived:folder('Archive',[ignored])
    }}));
  }
  const selected=join(chrome,'Profile 2');
  await store(selected,'Bookmarks','Projects',link('Build','build'),{...ignored,url:'file:///unsupported'});
  // The native test moves this file into place while the chooser is open.
  await store(selected,'Pending','Projects',link('Repeat','build'),link('Manual','manual'),
    link('Guide','guide'),link('Roadmap','roadmap'));
  await store(join(chrome,'Profile 10'),'AccountBookmarks','Other',ignored);
  await store(join(chrome,'Profile 11'),'Bookmarks','Partial',ignored);
  await writeFile(join(chrome,'Profile 11/EncryptedAccountBookmarks2'),'fixture');
  for(const name of ['Default','Guest Profile','Profile 3 Backup','Profile 4\n','Profile '+'9'.repeat(90)])
    await store(join(chrome,name),'Bookmarks','Other',ignored);
  await symlink(join(chrome,'Default'),join(chrome,'Profile 5'));
  await mkdir(join(chrome,'Profile 6'));
  for(const file of ['Bookmarks','AccountBookmarks'])
    await symlink(join(selected,file),join(chrome,'Profile 6',file));

  await store(join(arc,'User Data/Default'),'Bookmarks','Library',link('Reading','reading'));
  await store(join(arc,'User Data/Profile 2'),'AccountBookmarks','Shared',link('Team notes','notes'));
  await writeFile(join(arc,'StorableSidebar.json'),JSON.stringify({sidebar:{containers:[{global:{}},{
    spaces:['lab',{id:'lab',title:'Lab',newContainerIDs:[{pinned:{}},'pins']}],
    items:['pins',{id:'pins',data:{itemContainer:{}},childrenIds:['brief']},
           'brief',{id:'brief',data:{tab:{savedTitle:'Brief',savedURL:base+'brief'}}},
           'retired',{id:'retired',data:{tab:{savedTitle:ignored.name,savedURL:ignored.url}}}]
  }]}}));
  for (const [date,label] of [['2026-01-01','Older snapshot'],['2026-02-01','Newer snapshot']]) {
    const saved=await readFile(join(arc,'StorableSidebar.json'),'utf8');
    await writeFile(join(arc,'StorableSidebar.'+date+'-03-04-05-006.json'),saved.replace('Brief',label));
  }
}

await withProfile(async({directory,start,stop})=>{
  const sources=join(directory,'Sources'),result=join(directory,'welcome-result');
  const sidebar=join(directory,'Sidebar.json');
  async function check(expected) {
    const app=await start({binary});
    const report=await until(()=>readFile(result,'utf8'),'native welcome workflow',10000);
    assert.equal(report,expected);
    assert.equal((await app.pages()).length,1,'Import opened a browser tab');
    await stop();
  }
  await fixtures(sources);
  await check('PASS');
  const saved=await readFile(sidebar,'utf8');
  const {entries}=JSON.parse(saved);
  function item(name,parent) {
    const matches=entries.filter(entry=>entry.name===name);
    assert.equal(matches.length,1,name);
    const entry=matches[0];
    assert.equal(entry.parent,parent,name);
    return entry;
  }
  item('Added while reviewing',0);
  const arc=item('From Arc',0),chrome=item('From Chrome · Profile 2',0);
  const projects=item('Projects',chrome.id);
  assert.equal(arc.collapsed,true);
  assert.equal(chrome.collapsed,false);
  assert.equal(projects.collapsed,true);
  log('Reopened a collapsed sidebar at the imported Chrome profile without opening any pages.');
  const pages=[
    ['Brief','brief',item('Pinned',item('Lab',arc.id).id)],
    ['Reading','reading',item('Library',item('Bookmarks',arc.id).id)],
    ['Team notes','notes',item('Shared',item('Bookmarks · Profile 2',arc.id).id)],
    ['Build','build',projects],['Manual','manual',projects],
    ['Guide','guide',projects],['Roadmap','roadmap',projects]
  ];
  for(const [name,path,parent] of pages) assert.equal(item(name,parent.id).url,base+path);
  assert.equal(entries.filter(entry=>entry.url?.startsWith(base)).length,pages.length);
  log('Reviewed a dated Arc backup, preserved the selection after refresh and returned to the current sidebar.');
  log('Reviewed Arc and Chrome, declined a stale preview and imported only the selected pages.');

  await rm(sources,{recursive:true});
  await rm(result);
  await writeFile(join(directory,'Arc.md'),'# Arc Data Export\n## Personal\n- [Sketchbook]('+base+'export)\n');
  await writeFile(join(directory,'Empty.html'),'<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL></DL>');
  await writeFile(join(directory,'Bookmarks.html'),'<!DOCTYPE NETSCAPE-Bookmark-file-1>\n'+
    '<DL><p><DT><A HREF="'+base+'export">Travel plans</A></DL><p>');
  await writeFile(join(directory,'welcome-restart'),'1');
  await check('RESTORED');
  assert.equal(await readFile(sidebar,'utf8'),saved);
  log('Kept a numbered Chrome profile through a malformed local store, canceled picker and HTML retry.');
  log('Restarted without source profiles and reviewed Arc Markdown and Chrome HTML, including recovery from an empty file.');
  log('Retried a failed HTML export in the encrypted profile and kept Choose File independent of the previous choice.');
  await rm(result);
  await writeFile(join(directory,'welcome-arc-html'),'1');
  await check('ARC HTML');
  const imported=JSON.parse(await readFile(sidebar,'utf8')).entries;
  const bookmarks=imported.find(entry=>entry.name==='Bookmarks' && entry.parent===arc.id);
  const exported=imported.filter(entry=>entry.url===base+'export');
  assert.equal(exported.length,1);
  assert.equal(exported[0].parent,bookmarks.id);
  assert.equal(bookmarks.collapsed,false);
  assert.equal(imported.find(item=>item.id===arc.id).collapsed,false);
  log('Saved an Arc HTML export in Bookmarks, expanded both levels of the sidebar and kept every page closed.');
});

// Follow a successful import into the same Chromium dialog that the
// extension uses. Both views must use this disposable Mac home's data.
await verifyHistory(async({directory,start},bookmark)=>{
  const marker=join(directory,'welcome-history');
  await writeFile(marker,'1',{flag:'wx'});
  const app=await start({binary});
  const report=await until(()=>readFile(join(directory,'welcome-result'),'utf8'),'welcome history button',10000);
  assert.equal(report,'HISTORY');
  const {entries}=JSON.parse(await readFile(join(directory,'Sidebar.json'),'utf8'));
  const imported=entries.filter(e=>e.url===bookmark);
  assert.equal(imported.length,1);
  assert.equal(imported[0].name,'Fixture bookmark');
  const bar=entries.find(e=>e.id===imported[0].parent);
  assert.equal(bar.name,'Bookmarks bar');
  assert.equal(entries.find(e=>e.id===bar.parent).name,'From Chrome');
  await until(async()=>{
    const pages=await app.pages();
    return pages.length===2 && pages.some(t=>t.url.includes('://newtab')) &&
      pages.some(t=>t.url.endsWith('://settings/importData'));
  },'original tab and newly opened history importer');
  log('Chose Browsing history from the Chrome completion screen and kept the original tab.');
  return app;
});

// First launch also lets someone go straight to passwords without saving
// pages. Check the actual guide contents at both entry points.
for(const source of ['arc','chrome']) {
  for(const save of [false,true]) {
    await withProfile(async({directory,start})=>{
      const sources=join(directory,'Sources');
      await fixtures(sources);
      await rm(join(sources,source==='arc'?'Chrome':'Arc'),{recursive:true});
      await writeFile(join(directory,'welcome-guide'),save?'after':'before',{flag:'wx'});
      const app=await start({binary});
      const report=await until(()=>readFile(join(directory,'welcome-result'),'utf8'),'native guide button',10000);
      assert.equal(report,'GUIDE');
      const guide=await app.page(t=>t.url===home+'import.html#'+source);
      await focus(guide);
      await until(()=>guide.evaluate('!!document.getElementById("passwords")?.onclick'),'import actions');
      assert.deepEqual(await guide.evaluate(`[
        document.querySelector('#sources input:checked')?.value,
        document.querySelector('section')?.id,
        document.getElementById('copy-address').checkVisibility(),
        document.getElementById('credentials').innerText.includes('before Arc shut down'),
        document.getElementById('choose')?.checkVisibility(),
        document.getElementById('history')?.checkVisibility(),
        document.getElementById('file')?.files.length
      ]`),[source,'credentials',source==='chrome',source==='arc',true,source==='chrome',0]);
      const pages=await app.pages();
      assert.equal(pages.length,2);
      assert.ok(pages.some(t=>t.url.includes('://newtab')));
      const sidebar=join(directory,'Sidebar.json');
      if(save) {
        const {entries}=JSON.parse(await readFile(sidebar,'utf8'));
        assert.equal(entries.filter(e=>e.url?.startsWith(base)).length,source==='arc'?3:1);
      } else await assert.rejects(readFile(sidebar),{code:'ENOENT'});
      await click(guide,'#passwords');
      const manager=await app.page(t=>t.url.endsWith('://password-manager/settings'));
      await until(()=>manager.evaluate('!!document.querySelector("password-manager-app")'),'password manager');
      manager.close();
      guide.close();
      log((save?'See How':'Passwords & Cookies')+' opened the '+source+' guide and password settings.');
    });
  }
}


// A migration can include thousands of tabs. Use the same sidebar across
// launches so folder overhead, saved IDs and errors all affect the next read.
await withProfile(async({directory,start,stop})=>{
  const sources=join(directory,'Sources');
  const arc=join(sources,'Arc','StorableSidebar.json');
  const chrome=join(sources,'Chrome','Profile 2');
  const local=join(chrome,'Bookmarks'),account=join(chrome,'AccountBookmarks');
  const sidebar=join(directory,'Sidebar.json'),result=join(directory,'welcome-result');
  const make=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
  const expected=new Map();
  function remember(path,parents) {
    expected.set(base+path,parents);
    return path;
  }
  const spaces=[],items=[];
  for(let i=0;i<45;i++) {
    const id='space-'+i,title='Space '+i,root='pins-'+i;
    spaces.push(id,{id,title,newContainerIDs:[{pinned:{}},root]});
    const childrenIds=make(100,j=>{
      const id=remember('arc/'+i+'/'+j,['From Arc',title,'Pinned']);
      items.push(id,{id,data:{tab:{savedURL:base+id,savedTitle:id}}});
      return id;
    });
    items.push(root,{id:root,childrenIds,data:{itemContainer:{}}});
  }
  await mkdir(dirname(arc),{recursive:true});
  const arcBody=JSON.stringify({sidebar:{containers:[{global:{}},{spaces,items}]}});
  await writeFile(arc,arcBody);
  async function run(mode,status) {
    await writeFile(join(directory,'welcome-capacity'),String(mode));
    const app=await start({binary});
    try {
      assert.equal(await until(()=>readFile(result,'utf8'),'capacity check '+mode,15000),status);
      const pages=await app.pages();
      assert.equal(pages.length,1);
      assert.match(pages[0].url,/newtab/);
    } finally {await stop();}
    await rm(result);
    return readFile(sidebar,'utf8');
  }
  function verify(snapshot) {
    const {entries}=JSON.parse(snapshot);
    const byID=new Map(entries.map(e=>[e.id,e]));
    assert.equal(byID.size,entries.length);
    const seen=new Set();
    for(const item of entries) {
      if(!item.url?.startsWith(base))continue;
      assert.ok(!seen.has(item.url),'Repeated '+item.url);
      seen.add(item.url);
      const parents=expected.get(item.url);
      assert.ok(parents,item.url);
      let parent=item.parent;
      for(let i=parents.length-1;i>=0;i--) {
        const folder=byID.get(parent);
        assert.equal(folder?.name,parents[i],item.url);
        parent=folder.parent;
      }
      assert.equal(parent,0);
    }
    assert.equal(seen.size,expected.size);
    return entries;
  }
  verify(await run('arc','SAVED'));
  assert.equal(await readFile(arc,'utf8'),arcBody);
  const parent=['From Chrome · Profile 2','Projects'];
  // The account file repeats bookmark 49 in each of the 50 folders.
  const part=(from,to)=>make(50,i=>{
    const title='Collection '+i;
    return folder(title,make(to-from,j=>{
      const path=remember('chrome/'+i+'/'+(from+j),[...parent,title]);
      return link(path,path);
    }));
  });
  const store=entries=>JSON.stringify({roots:{bookmark_bar:folder('Projects',entries)}});
  const localBody=store(part(0,50)),accountFolders=part(49,100),accountBody=store(accountFolders);
  await mkdir(chrome,{recursive:true});
  await writeFile(local,localBody);
  await writeFile(account,accountBody);
  const both=await run('chrome','SAVED');
  const imported=verify(both);
  assert.equal(await readFile(local,'utf8'),localBody);
  assert.equal(await readFile(account,'utf8'),accountBody);
  assert.equal(expected.size,9500);
  log('Restored 4,500 Arc tabs and 5,000 Chrome pages in their folders, excluding 50 repeats.');
  const available=10000-imported.length;
  assert.ok(available>0 && available<500);
  const extra=make(available,i=>link('Extra '+i,remember('last/'+i,parent)));
  const over=store([...accountFolders,...extra,link('One too many','extra')]);
  await writeFile(account,over);
  assert.equal(await run('overflow','FULL'),both,'Partial save after overflow');
  assert.equal(await readFile(account,'utf8'),over);
  const fits=store([...accountFolders,...extra]);
  await writeFile(account,fits);
  const full=await run(available,'SAVED');
  assert.equal(verify(full).length,10000);
  assert.equal(await run('repeat','REPEAT'),full,'Duplicate import changed the full sidebar');
  assert.equal(await readFile(account,'utf8'),fits);
  assert.equal(await readFile(local,'utf8'),localBody);
  assert.equal(await readFile(arc,'utf8'),arcBody);
  await rm(sources,{recursive:true});
  assert.equal(await run('restore','RESTORED'),full);
  log('Rejected an import one entry over the limit without partial changes, then filled all 10,000 entries and restarted without the sources.');
});
