// Exercise Chromium's native importer in a temporary Mac home. Only proceed
// if the selected source has the random profile name created in this run.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {until} from '../../scripts/cdp.mjs';
import {click,clickElement,fixture,focus,home,log,withProfile,visit} from './session.mjs';

async function createSource(url,root,{name,bookmark}) {
  const source=join(root,'Library/Application Support/Google/Chrome');
  const profile=join(source,'Default');
  await mkdir(profile,{recursive:true,mode:0o700});
  const item={name,avatar_icon:'chrome://theme/IDR_PROFILE_AVATAR_26'};
  const json=(file,value)=>writeFile(file,JSON.stringify(value),{flag:'wx',mode:0o600});
  await json(join(source,'Local State'),{profile:{info_cache:{Default:item},last_used:'Default'}});
  await json(join(profile,'Preferences'),{profile:item});
  await json(join(profile,'Bookmarks'),{version:1,roots:{
    bookmark_bar:{type:'folder',id:'1',name:'Bookmarks bar',children:[
      {name:'Fixture bookmark',url:bookmark,type:'url',id:'7'}]}
  }});
  // Create the database with the same Chromium engine the test imports into.
  await withProfile(async({start,stop,directory})=>{
    const app=await start();
    const tab=await app.page();
    await visit(tab,url,'document.title==="Local history example"');
    tab.close();
    await stop();
    await copyFile(join(directory,'Default/History'),join(profile,'History'));
  });
}

function findDialog(root=document) {
  const wrap=root.querySelector('settings-import-data-dialog');
  if(wrap) return wrap.shadowRoot;
  for(const node of root.querySelectorAll('*')) {
    if(!node.shadowRoot) continue;
    const result=findDialog(node.shadowRoot);
    if(result) return result;
  }
}

async function openFromGuide({start}) {
  const app=await start();
  const guide=await app.page();
  await visit(guide,home+'import.html','!!document.getElementById("passwords")?.onclick');
  await focus(guide);
  assert.equal(await guide.evaluate('document.getElementById("history")?.checkVisibility()'),false);
  await click(guide,'#sources input[value="chrome"]');
  await click(guide,'#history');
  guide.close();
  return app;
}

async function existing(file) {
  try { return await readFile(file,'utf8'); }
  catch(error) {
    if(error.code!=='ENOENT') throw error;
    return null;
  }
}

async function checkHistory(url,profile,openImporter,{name,bookmark}) {
  const {start,stop,directory}=profile;
  const app=await openImporter(profile,bookmark);
  const sidebar=join(directory,'Sidebar.json');
  const previous=await existing(sidebar);
  const tab=await app.page(t=>t.url.endsWith('://settings/importData'));
  await focus(tab);
  const dialog='('+findDialog.toString()+')()';
  const control=id=>dialog+'?.getElementById("'+id+'")';
  const selected=control('browserSelect')+'?.selectedOptions[0]?.textContent';
  const matching=()=>tab.evaluate(selected+'?.includes('+JSON.stringify(name)+')');
  await until(matching,'selected generated Chrome profile');
  for(const [id,state] of [['importDialogHistory',true],['importDialogBookmarks',false]]) {
    const box=control(id);
    await until(()=>tab.evaluate(box+'?.checkVisibility()'),id);
    if(await tab.evaluate(box+'.checked')!==state) await clickElement(tab,box,id);
    await until(()=>tab.evaluate(box+'.checked==='+state),id);
  }
  assert.ok(await matching());
  assert.deepEqual(await tab.evaluate(`Array.from(${dialog}.querySelectorAll("settings-checkbox"))
    .filter(c=>c.checkVisibility()&&c.checked).map(c=>c.id)`),['importDialogHistory']);
  await clickElement(tab,control('import'),'Import generated history');
  await until(()=>tab.evaluate(control('done')+'?.checkVisibility()'),'completed history import');
  tab.close();
  await stop();
  // A single history result can hide duplicate visits. Count only the
  // fixture's random loopback address after Chromium closes this profile.
  const key=Buffer.from(url).toString('hex');
  const count=execFileSync('/usr/bin/sqlite3',['-readonly','-init','/dev/null',join(directory,'Default/History'),
    "SELECT count(*) FROM visits JOIN urls ON visits.url=urls.id WHERE urls.url=CAST(x'"+key+"' AS TEXT)"],
    {encoding:'utf8'}).trim();
  assert.equal(count,'1','Expected exactly one imported visit');
  assert.equal(await existing(sidebar),previous,'History changed saved pages');
  const bookmarks=await existing(join(directory,'Default/Bookmarks'));
  assert.ok(!bookmarks?.includes(bookmark));
  const restart=await start();
  const list=await restart.page();
  await visit(list,'chrome://history/','!!document.querySelector("history-app")');
  const anchor='('+function find(root,url) {
    for(const element of root.querySelectorAll('*')) {
      if(element.href===url && element.checkVisibility()) return true;
      if(element.shadowRoot && find(element.shadowRoot,url)) return true;
    }
    return false;
  }.toString()+')(document,'+JSON.stringify(url)+')';
  await until(()=>list.evaluate(anchor),'imported visit after restart');
  list.close();
}

export async function verifyHistory(openImporter=openFromGuide) {
  const name='Fixture '+randomUUID();
  const path='/'+randomUUID();
  const bookmark='https://bookmark.invalid/'+randomUUID();
  let visits=0;
  const local=createServer((req,res)=>{
    if(req.url!==path) return res.writeHead(404).end();
    visits++;
    res.writeHead(200,{'Content-Type':'text/html'}).end('<title>Local history example</title>');
  });
  await fixture(local,origin=>withProfile(async profile=>{
    const url=origin+path;
    await createSource(url,profile.directory,{name,bookmark});
    await checkHistory(url,profile,openImporter,{name,bookmark});
    assert.equal(visits,1);
    log('One Chrome visit survived restart without reopening it or adding a Chromium bookmark.');
  }));
}

if(fileURLToPath(import.meta.url)===resolve(process.argv[1]??'')) await verifyHistory();
