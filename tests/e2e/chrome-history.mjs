// Exercise Chromium's native importer in a temporary Mac home. Only proceed
// if the selected source has the random profile name created in this run.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {copyFile,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {until} from '../../scripts/cdp.mjs';
import {click,clickElement,fixture,focus,home,log,withProfile,visit} from './session.mjs';

const root=await mkdtemp(join(tmpdir(),'browsy-test-home.'));
process.env.HOME=root;
process.env.CFFIXED_USER_HOME=root;
const source=join(root,'Library/Application Support/Google/Chrome');
const profile=join(source,'Default');
const name='Fixture '+randomUUID();
const path='/'+randomUUID();
const bookmark='https://bookmark.invalid/'+randomUUID();
let visits=0;
const local=createServer((req,res)=>{
  if(req.url!==path) return res.writeHead(404).end();
  visits++;
  res.writeHead(200,{'Content-Type':'text/html'}).end('<title>Local history example</title>');
});

async function createSource(url) {
  await mkdir(profile,{recursive:true,mode:0o700});
  const item={name,avatar_icon:'chrome://theme/IDR_PROFILE_AVATAR_26'};
  const json=(file,value)=>writeFile(file,JSON.stringify(value),{flag:'wx',mode:0o600});
  await json(join(source,'Local State'),{profile:{info_cache:{Default:item},last_used:'Default'}});
  await json(join(profile,'Preferences'),{profile:item});
  await json(join(profile,'Bookmarks'),{version:1,roots:{
    bookmark_bar:{type:'folder',id:'1',name:'Bookmarks bar',children:[
      {name:'Ignored example',url:bookmark,type:'url',id:'7'}]}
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

async function checkHistory(url,{start,stop,directory}) {
  const app=await start();
  const guide=await app.page();
  await visit(guide,home+'import.html','!!document.getElementById("passwords")?.onclick');
  await focus(guide);
  assert.equal(await guide.evaluate('document.getElementById("history")?.checkVisibility()'),false);
  await click(guide,'#sources input[value="chrome"]');
  await click(guide,'#history');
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
  guide.close();
  await stop();
  const bookmarks=await readFile(join(directory,'Default/Bookmarks'),'utf8').catch(error=>{
    if(error.code!=='ENOENT') throw error;
    return '';
  });
  assert.ok(!bookmarks.includes(bookmark));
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
  assert.equal(visits,1);
  list.close();
  log('Chrome history appeared after restart without reopening the page or importing a bookmark');
}

try {
  await fixture(local,async origin=>{
    const url=origin+path;
    await createSource(url);
    await withProfile(p=>checkHistory(url,p));
  });
} finally {
  await rm(root,{recursive:true,force:true,maxRetries:3});
}
