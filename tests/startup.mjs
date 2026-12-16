import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {access,readFile,rename,stat,symlink,unlink,writeFile} from 'node:fs/promises';
import {basename,join} from 'node:path';
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {renderCheck} from './e2e/render-check.mjs';

const binary=process.argv[2];
assert.match(basename(process.env.BROWSY_TEST_HOME),/^\.browsy-initial\.[a-zA-Z0-9]+$/);
const profile=join(process.env.BROWSY_TEST_HOME,'Library/Application Support/Browsy');
const file=async name=>JSON.parse(await readFile(join(profile,'Default',name),'utf8'));
const cookie='browsy_restore='+randomBytes(16).toString('hex');
async function useEarlierDefaults(name) {
  await unlink(join(profile,'.browsy-notifications-v1'));
  const installed=join(profile,'Browsy Tools/manifest.json');
  const tools=JSON.parse(await readFile(installed,'utf8'));
  await writeFile(installed,JSON.stringify({...tools,version:'0.1.3'}));
  const path=join(profile,name);
  const preferences=JSON.parse(await readFile(path,'utf8'));
  const settings=preferences.profile.default_content_setting_values;
  assert.equal(settings.notifications,2);
  delete settings.notifications;
  if(!Object.keys(settings).length) delete preferences.profile.default_content_setting_values;
  await writeFile(path,JSON.stringify(preferences));
}

let check;
const fixture=createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if (req.method==='GET' && req.url===check.path) {
    check.cookies.push(req.headers.cookie);
    if(!check.repeat) res.setHeader('Set-Cookie',cookie+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=600');
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(renderCheck(check.reply,{reportPermission:true}));
  } else if (req.method==='GET' && req.url==='/') {
    res.end('<title>Previous tab</title>');
  } else if(req.method==='POST' && req.url===check.reply) {
    check.permission=req.headers['x-notification-permission'];
    check.finished=true;
    res.writeHead(200,{'Content-Type':'text/plain'}).end(check.title);
  } else res.writeHead(404).end();
});
fixture.listen(0,'127.0.0.1');
await once(fixture,'listening');
const url='http://127.0.0.1:'+fixture.address().port+'/';
try {
  const interrupted=process.argv[3]==='--interrupted-link';
  const initialLink=interrupted || process.argv[3]==='--initial-link';
  for(const layout of initialLink?['initial link']:['first','restored','collapsed','expanded','incoming']) {
    const repeat=layout!=='first' && !initialLink;
    const incoming=layout==='incoming' || initialLink;
    const address=incoming?url+'open?project=Rust%20code#build':url;
    const target=new URL(address);
    check={repeat,title:'Browsy '+randomBytes(12).toString('hex'),reply:'/'+randomBytes(16).toString('hex'),
      path:target.pathname+target.search,cookies:[],finished:false};
    const env={...process.env,BROWSY_TEST_PAGE:address,BROWSY_TEST_TITLE:check.title};
    delete env.BROWSY_TEST_PREPARE_ONLY;
    if (incoming && repeat) env.BROWSY_TEST_PREVIOUS=url;
    else delete env.BROWSY_TEST_PREVIOUS;
    if (incoming) env.BROWSY_TEST_DIRECT='1';
    else delete env.BROWSY_TEST_DIRECT;
    delete env.BROWSY_TEST_COLLAPSED;
    delete env.BROWSY_TEST_WIDTH;
    if (layout==='collapsed' || layout==='expanded') {
      // Seed the stored layout only while the disposable app is closed.
      const settings=await file('Preferences');
      settings.brave.tabs.vertical_tabs_collapsed=layout==='collapsed';
      if (layout==='expanded') {
        settings.brave.tabs.vertical_tabs_expanded_width=540;
        env.BROWSY_TEST_WIDTH=String(settings.brave.tabs.vertical_tabs_expanded_width);
      }
      await writeFile(join(profile,'Default','Preferences'),JSON.stringify(settings));
      if(layout==='collapsed') env.BROWSY_TEST_COLLAPSED='1';
    }
    if(repeat) env.BROWSY_TEST_REPEAT='1';
    else delete env.BROWSY_TEST_REPEAT;
    // Give the closed, disposable first launch the previous product's
    // directory layout. Keep real Chromium preferences and session files.
    const previous=join(profile,'../JBrowse');
    let inode;
    if(layout==='restored') {
      // A pre-upgrade profile has never recorded the new default.
      await useEarlierDefaults('Default/Preferences');
      inode=(await stat(profile)).ino;
      await rename(join(profile,'Browsy Tools'),join(profile,'JBrowse Tools'));
      await rename(profile,previous);
      const lock=join(previous,'SingletonLock');
      await symlink('test-host-1234',lock);
      await assert.rejects(promisify(execFile)(binary,[],{env,timeout:8000}),error=>
        error.code===1 && error.stderr.includes('Quit JBrowse before opening Browsy'));
      assert.equal((await stat(previous)).ino,inode);
      await assert.rejects(()=>access(profile),{code:'ENOENT'});
      await unlink(lock);
      console.log('✓ Left a locked previous profile in place and explained how to proceed');
    }
    if(interrupted) {
      // Prepare the isolated desktop files but exit before ChromeMain creates
      // Preferences. Resume from the last release without a notification default.
      await promisify(execFile)(binary,[address],{
        env:{...env,BROWSY_TEST_PREPARE_ONLY:'1'},timeout:8000,
      });
      for(const name of ['First Run','Default/Preferences'])
        await assert.rejects(()=>access(join(profile,name)),{code:'ENOENT'});
      await useEarlierDefaults('Chromium Initial Preferences');
    }
    const {stdout}=await promisify(execFile)(binary,incoming?[address]:[],{env,timeout:18000});
    if(layout==='restored') {
      assert.equal((await stat(profile)).ino,inode);
      await assert.rejects(()=>access(previous),{code:'ENOENT'});
      await assert.rejects(()=>access(join(profile,'JBrowse Tools')),{code:'ENOENT'});
      await access(join(profile,'Browsy Tools/manifest.json'));
      console.log('✓ Moved the closed profile and bundled tools in place on first Browsy launch');
    }
    assert.match(stdout,incoming ? /Opened incoming link/ : repeat ? /Restored local page/ : /First launch used the local new tab/);
    assert.equal(check.finished,true,'The renderer must complete the loopback handshake');
    assert.equal(check.permission,'denied','The first page script must see notifications blocked');
    if(interrupted) console.log('✓ First incoming page saw notifications denied after resuming an interrupted 0.1.3 setup');
    assert.deepEqual(check.cookies,repeat?[cookie]:[undefined]);
    const preferences=await file('Preferences');
    const secure=await file('Secure Preferences');
    const state=JSON.parse(await readFile(join(profile,'Local State'),'utf8'));
    assert.equal(state.brave?.stats?.reporting_enabled,false);
    assert.equal(state.brave?.p3a?.enabled,false);
    assert.equal(preferences.search?.suggest_enabled,false);
    assert.equal(preferences.profile?.default_content_setting_values?.notifications,2);
    const normal=secure.default_search_provider_data?.template_url_data;
    const privateEngine=preferences.brave?.default_private_search_provider_data;
    assert.equal(normal?.short_name,'Google');
    assert.equal(privateEngine?.short_name,'Google');
    assert.equal(normal.synced_guid,preferences.brave.default_private_search_provider_guid);
    assert.equal(secure.session?.restore_on_startup,1);
    assert.equal(preferences.brave.tabs.vertical_tabs_enabled,true);
    assert.equal(preferences.brave.tabs.vertical_tabs_expanded_state_per_window,true);
    await assert.rejects(()=>access(join(profile,'DevToolsActivePort')),{code:'ENOENT'});
    console.log('✓',stdout.trim(),'with protected settings, no CDP port and the expected',layout,'layout');
    console.log('✓ JS, Grid layout and WebGL 2 pixel readback'+(repeat?' with the expected HTTP-only cookie after restart':''));
  }
} finally {
  fixture.close();
  fixture.closeAllConnections();
}
