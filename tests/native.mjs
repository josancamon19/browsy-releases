import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {mkdir,readFile,rm,symlink,writeFile} from 'node:fs/promises';
import {launch,temporaryProfile} from '../scripts/agent.mjs';
import {until} from '../scripts/cdp.mjs';
import assert from 'node:assert/strict';

const binary=process.argv[2],directory=await temporaryProfile();
const localIcon=await readFile(new URL('../Resources/sites/claude.ico',import.meta.url));
let journalRequests=0,chromeRequests=0,arcRequests=0;
const fixture=createServer((req,res)=>{
  if (req.url==='/test-icon.ico') {
    res.writeHead(200,{'Content-Type':'image/x-icon'}).end(localIcon);
    return;
  }
  const journal=req.url==='/journal';
  if (journal) journalRequests++;
  if (req.url.startsWith('/chrome-')) chromeRequests++;
  if (req.url.startsWith('/arc-')) arcRequests++;
  if (req.url==='/watch/title' || req.url==='/watch/route') {
    // Don't let the browser coalesce the two changes into one refresh.
    const path=join(directory,req.url.endsWith('/title')?'watch-title':'watch-route');
    until(()=>readFile(path,'utf8'),'native row before '+req.url,6000)
      .then(()=>res.writeHead(204,{'Cache-Control':'no-store'}).end(),()=>res.writeHead(408).end());
    return;
  }
  if (req.url==='/watch') {
    // A background site can change its title and route long after the
    // browser has finished loading it. No window or tab swap is involved.
    res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
    res.end(`<!doctype html><title>Pending build</title><script>
      addEventListener('load',async()=>{
        if(!(await fetch('/watch/title')).ok)return;
        document.title='Finished build';
        if((await fetch('/watch/route')).ok)history.pushState(null,'','/builds/123');
      },{once:true});
    </script>`);
    return;
  }
  res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'})
    .end(req.url==='/'?'<title>Local QA</title><link rel="icon" href="/test-icon.ico">Local QA':
      journal?'<title>Opened after restart</title>Journal':
      req.url==='/research'?'<title>Research fixture</title>Research':
      req.url==='/reopen'?'<title>Reopen fixture</title>Reopen':'<title>Local QA</title>Local QA');
});
fixture.listen(0,'127.0.0.1');
await once(fixture,'listening');
let session;
try {
  const origin='http://127.0.0.1:'+fixture.address().port+'/';
  const exported=join(directory,'Arc Data Export.md');
  const bookmarks=join(directory,'Chrome Bookmarks.html');
  const chromeRoot=join(directory,'Chrome');
  const link=(name,url)=>({type:'url',name,url});
  const folder=(name,children)=>({type:'folder',name,children});
  for (const profile of ['Default','Profile 2','Profile 10','Profile 2 Backup','Guest Profile']) {
    const path=join(chromeRoot,profile);
    await mkdir(path,{recursive:true,mode:0o700});
    const entries=profile==='Profile 2' ? [
      link('Project readme',origin+'chrome-readme'),link('Team',origin+'chrome-team'),
      link('Repeated',origin+'chrome-readme'),link('Not a page','data:text/plain,invalid')
    ]:[link('Wrong profile',origin+'chrome-wrong')];
    await writeFile(join(path,'Bookmarks'),JSON.stringify({roots:{
      other:folder('Other bookmarks',[folder('Projects',entries)])
    }}),{flag:'wx',mode:0o600});
  }
  await symlink(join(chromeRoot,'Default'),join(chromeRoot,'Profile 3'));
  await mkdir(join(chromeRoot,'Profile 5'));
  await symlink(join(chromeRoot,'Default','Bookmarks'),join(chromeRoot,'Profile 5','Bookmarks'));
  const sidebar=join(directory,'StorableSidebar.json');
  const arcProfiles=join(directory,'User Data');
  for (const [profile,name] of [['Default','Reading'],['Profile 2','Lab']]) {
    const path=join(arcProfiles,profile);
    await mkdir(path,{recursive:true,mode:0o700});
    await writeFile(join(path,'Bookmarks'),JSON.stringify({roots:{
      bookmark_bar:folder('Arc '+name,[link(name+' list',origin+'arc-'+name.toLowerCase()),
        ...(profile==='Default'?[link('View past pages','chrome://history/'),link('Open fresh','chrome://newtab/')]:[])])
    }}),{flag:'wx',mode:0o600});
  }
  await symlink(join(chromeRoot,'Default'),join(arcProfiles,'Profile 3'));
  const arcTab=(id,savedTitle,savedURL)=>[id,{id,data:{tab:{savedTitle,savedURL}}}];
  // Selecting this backup must ignore the sibling User Data directory.
  const backup=join(directory,'StorableSidebar.2026-01-02-03-04-05-006.JSON');
  const snapshot=JSON.stringify({sidebar:{containers:[{global:{}},{
    spaces:['archive',{id:'archive',title:'Recovery',newContainerIDs:[{unpinned:{}},'tabs']}],
    items:[
      'tabs',{id:'tabs',data:{itemContainer:{}},childrenIds:['note']},
      ...arcTab('note','Recovered note',origin+'arc-backup')
    ]
  }]}});
  await writeFile(backup,snapshot,{flag:'wx',mode:0o600});
  await writeFile(sidebar,JSON.stringify({
    sidebar:{containers:[{global:{}},{
      spaces:['work',{id:'work',title:'Development',newContainerIDs:[{pinned:{}},'pin-root']}],
      items:[
        'pin-root',{id:'pin-root',data:{itemContainer:{}},childrenIds:['list']},
        'list',{id:'list',data:{list:{}},title:'API reference',childrenIds:['one','two','three','four']},
        ...arcTab('one','API overview',origin+'arc-overview'),
        ...arcTab('two','API examples',origin+'arc-examples'),
        ...arcTab('three','Duplicate Arc tab',origin+'arc-overview'),
        ...arcTab('four','Private page','arc://settings')
      ]
    }]},
    sidebarSyncState:{items:arcTab('old','Unreferenced',origin+'arc-gone')}
  }),{flag:'wx',mode:0o600});
  await writeFile(join(directory,'test-url'),origin);
  await writeFile(exported,[
    '# Arc Data Export','## Work',
    '- [Local test]('+origin+')','- [Repeated link]('+origin+')','- [Ignored](file:///invalid)',
    '## Personal','- 📁 Notes:', '  - [Journal]('+origin+'journal)',''
  ].join('\r\n'),{flag:'wx',mode:0o600});
  await writeFile(bookmarks,[
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE><H1>Bookmarks</H1>',
    '<DL><p>',
    '    <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>',
    '    <DL><p>',
    '        <DT><H3>Code &amp; Design</H3>',
    '        <DL><p>',
    '            <DT><A HREF="'+origin+'chrome-docs?a=1&amp;b=2" ADD_DATE="123">Docs &lt;API&gt;</A>',
    '            <DT><A HREF="'+origin+'chrome-docs?a=1&amp;b=2">Duplicate bookmark</A>',
    '            <DT><A HREF="chrome://settings/">Unsupported bookmark</A>',
    '        </DL><p>',
    '    </DL><p>',
    '    <DT><A HREF="'+origin+'chrome-project">Project tracker</A>',
    '</DL><p>'
  ].join('\r\n'),{flag:'wx',mode:0o600});
  for (const phase of [0,1,2]) {
    const result=join(directory,'test-result');
    if (phase) {
      await rm(phase===1?exported:bookmarks);
      if (phase===2) {
        assert.equal(await readFile(backup,'utf8'),snapshot);
        await rm(backup);
        await rm(sidebar);
        await rm(arcProfiles,{recursive:true});
        await rm(chromeRoot,{recursive:true});
      }
      await rm(result);
      await writeFile(join(directory,'test-restart'),String(phase));
    }
    session=await launch({binary,directory});
    if (!phase) {
      // Headless Chromium ignores setFrame: on its virtual NSWindow. Resize
      // through the browser, then let AppKit verify the sidebar's real frame.
      // Report native assertions before the resize step instead of timing
      // out waiting for a page the app never reached.
      const opened=await until(async()=>{
        const report=await readFile(result,'utf8').catch(()=>null);
        if (report) return {report};
        return (await session.pages()).find(t=>t.url.endsWith('/import.html') && t.url.startsWith('chrome-extension://'));
      },'the native import button');
      if (opened.report) throw Error(opened.report);
      const tab=await session.page(t=>t.id===opened.id);
      try {
        await until(()=>tab.evaluate('document.readyState==="complete" && document.title==="Import into Browsy"'),'import page');
        const ready=await until(()=>readFile(result+'.beforeResize','utf8').catch(()=>readFile(result,'utf8')),
          'native selection before resize');
        if (ready!=='ready') throw Error(ready);
        const {windowId,bounds}=await tab.send('Browser.getWindowForTarget');
        assert.deepEqual([bounds.width,bounds.height],[1440,900]);
        // First shorten the window, then move it relative to the fixed
        // headless cursor while AppKit holds the sidebar divider.
        // Release at maximum width, then shrink only the outer width.
        // Collapse, expand in the larger window and double-click to reset.
        const moves=[[300,245,640,460],[300,245],[540,115],[5,497],
                     [5,41,600],[300,497],[200,221]];
        for (const [i,[left,edge,width=920,height=680]] of moves.entries()) {
          await tab.send('Browser.setWindowBounds',{windowId,bounds:{width,height,left}});
          const report=await until(()=>readFile(result+'.size'+i,'utf8').catch(()=>readFile(result,'utf8')),
            'native sidebar resize '+i);
          if (!Number.isFinite(Number(report))) throw Error(report);
          assert.equal(Number(report),edge,'page edge at resize '+i);
          await until(()=>tab.evaluate(`outerWidth===${width} && outerHeight===${height} &&
            innerWidth===${width-edge} && innerHeight>0 && innerHeight<outerHeight`),'resized page '+i);
        }
      } finally {tab.close();}
    }
    const report=await until(()=>readFile(result,'utf8'),'native UI tests',18000);
    console.log(report);
    assert.match(report,/PASS$/);
    if (phase<2) assert.equal(journalRequests,phase);
    assert.equal(await session.stop(),0);
    session=null;
  }
  const shelf=JSON.parse(await readFile(join(directory,'Sidebar.json'),'utf8'));
  assert.ok(shelf.entries.some(item=>item.name==='From Arc'));
  assert.ok(shelf.entries.some(item=>item.name==='Local test'));
  const named=name=>shelf.entries.find(item=>item.name===name);
  assert.equal(named('Local test').parent,named('Code').id);
  assert.equal(named('Journal').parent,named('Notes').id);
  assert.equal(named('Notes').parent,named('Personal').id);
  assert.equal(named('Personal').parent,named('From Arc').id);
  assert.equal(shelf.entries.filter(item=>item.url===origin).length,1);
  assert.ok(!named('Ignored') && !named('Repeated link'));
  assert.equal(arcRequests,0,'import opened an Arc tab');
  assert.equal(named('Recovery').parent,named('From Arc').id);
  assert.equal(named('Recovery').collapsed,true);
  assert.equal(named('Open tabs').parent,named('Recovery').id);
  assert.equal(named('Recovered note').parent,named('Open tabs').id);
  assert.equal(named('Recovered note').url,origin+'arc-backup');
  assert.equal(named('Development').parent,named('From Arc').id);
  assert.equal(named('Pinned').parent,named('Development').id);
  assert.equal(named('API reference').parent,named('Pinned').id);
  assert.equal(named('API reference').collapsed,true);
  assert.equal(named('View past pages').url,'chrome://history/');
  assert.equal(named('Open fresh').url,'chrome://newtab/');
  for (const [category,name] of [['Bookmarks','Reading'],['Bookmarks · Profile 2','Lab']]) {
    assert.equal(named(category).parent,named('From Arc').id);
    assert.equal(named('Arc '+name).parent,named(category).id);
    assert.equal(named(name+' list').parent,named('Arc '+name).id);
    assert.equal(named(name+' list').url,origin+'arc-'+name.toLowerCase());
  }
  for (const page of ['overview','examples']) {
    const item=named('API '+page);
    assert.equal(item.parent,named('API reference').id);
    assert.equal(item.url,origin+'arc-'+page);
  }
  assert.ok(!named('Duplicate Arc tab') && !named('Private page') && !named('Unreferenced'));
  assert.equal(chromeRequests,0,'Chrome bookmarks opened before a click');
  assert.equal(named('From Chrome').collapsed,true);
  assert.equal(named('Bookmarks bar').parent,named('From Chrome').id);
  assert.equal(named('Code & Design').parent,named('Bookmarks bar').id);
  assert.equal(named('Docs <API>').parent,named('Code & Design').id);
  assert.equal(named('Docs <API>').url,origin+'chrome-docs?a=1&b=2');
  assert.equal(named('Project tracker').parent,named('From Chrome').id);
  assert.ok(!named('Duplicate bookmark') && !named('Unsupported bookmark'));
  assert.ok(!named('Wrong profile') && !named('Repeated') && !named('Not a page'));
  assert.equal(named('From Chrome · Profile 2').collapsed,true);
  assert.equal(named('Other bookmarks').parent,named('From Chrome · Profile 2').id);
  assert.equal(named('Projects').parent,named('Other bookmarks').id);
  assert.equal(named('Projects').collapsed,true);
  assert.equal(named('Project readme').parent,named('Projects').id);
  assert.equal(named('Project readme').url,origin+'chrome-readme');
  assert.equal(named('Team').parent,named('Projects').id);
  assert.equal(named('Team').url,origin+'chrome-team');
} finally {
  if (session) {
    const code=await session.stop();
    if (code) console.error(session.diagnostics());
    if (code) process.exitCode=1;
  }
  fixture.close();
  fixture.closeAllConnections();
  await rm(directory,{recursive:true,force:true});
}
