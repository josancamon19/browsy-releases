import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {until} from '../../scripts/cdp.mjs';
import {click,fixture,focus,home,log,visit,withProfile} from './session.mjs';

// The download suite can also target releases from before these controls.
const legacyMedia=process.env.BROWSY_E2E_APP && /^0\.1\.(?:[4-9]|10)$/.test(process.env.BROWSY_VERSION);
const legacyGuide=process.env.BROWSY_E2E_APP && /^0\.1\.(?:[4-9]|1[01])$/.test(process.env.BROWSY_VERSION);
const legacyFileMenu=process.env.BROWSY_E2E_APP && /^0\.1\.(?:[4-9]|1[0-2])$/.test(process.env.BROWSY_VERSION);
const legacyArcExport=process.env.BROWSY_E2E_APP && /^0\.1\.(?:[4-9]|1[0-3])$/.test(process.env.BROWSY_VERSION);

async function checkSource(tab,browser) {
  const [choice,visible,version]=await tab.evaluate(`[
    document.querySelector('[role="radiogroup"][aria-label="Import from"] input:checked').value,
    document.body.innerText,
    chrome.runtime.getManifest().version
  ]`);
  let text=visible;
  assert.equal(choice,browser);
  if(process.env.BROWSY_E2E_APP && process.env.BROWSY_VERSION)
    assert.equal(version,process.env.BROWSY_VERSION,'The import guide must match the downloaded release');
  if (!legacyGuide) {
    const [first,linked,hidden]=await tab.evaluate(`[document.querySelector("section").id,
      ["#arc","#chrome"].includes(location.hash),!document.querySelector("#sidebar details").open]`);
    assert.equal(first,linked?'credentials':'sidebar');
    assert.equal(hidden,true);
    assert.ok(visible.includes('Review… → Import') && visible.includes(browser==='arc'?'From Arc':'From Chrome'));
    text=await tab.evaluate(`(()=>{
      const extra=document.querySelector('#sidebar details');
      extra.querySelector('summary').click();
      const text=document.body.innerText;
      extra.querySelector('summary').click();
      return text;
    })()`);
    assert.ok(text.includes('Browsy → Import Browser Data…'));
    assert.ok(text.includes(browser==='arc'?'Arc tabs and folders':'Chrome bookmarks and folders'));
    assert.equal(text.includes('⇧⌘D'),browser==='chrome');
  }
  assert.ok(text.includes('CSV from Apple Passwords') && text.includes('don’t sync with iCloud'));
  for (const [source,menu] of [['arc','Import Arc Tabs and Folders…'],['chrome','Import Chrome Bookmarks…']]) {
    assert.equal(text.includes(source+'://password-manager/settings'),source===browser && (source==='chrome'||!!legacyArcExport));
    assert.equal(text.includes(menu),source===browser);
  }
  if (!legacyArcExport) {
    assert.equal(text.includes('before Arc shut down'),browser==='arc');
    assert.equal(text.includes('signed-out screen'),browser==='arc');
    assert.ok(!text.includes('Settings → Advanced → Export Data'));
  }
  assert.ok(text.includes('Choose File…'));
  if (legacyFileMenu) {
    assert.ok(text.includes('This Mac'));
  } else {
    assert.ok(!text.includes('This Mac'));
    assert.ok(visible.includes('⌃⌘I') && visible.includes('Show in Sidebar'));
    assert.equal(visible.includes('numbered profile folder'),browser==='chrome');
    assert.equal(text.includes('Use HTML…'),browser==='chrome');
    for (const hint of ['Current sidebar','From Arc › Bookmarks','skips all separate bookmark files'])
      assert.equal(text.includes(hint),browser==='arc');
  }
  for (const hint of ['Include bookmarks','Markdown export'])
    assert.equal(text.includes(hint),browser==='arc');
  // The published download suite also checks 0.1.4–0.1.6, before Arc backups.
  const backups=!/^0\.1\.[4-6]$/.test(version);
  for (const hint of ['StorableSidebar','JSON backup'])
    assert.equal(text.includes(hint),browser==='arc' && backups,hint+' in the '+version+' '+browser+' guide');
  assert.equal(text.includes('Open history importer'),browser==='chrome');
  if (browser==='chrome') assert.ok(text.includes('Export bookmarks') && text.includes('HTML file'));
}

async function checkGuideLink(tab) {
  await visit(tab,home+'import.html#chrome','!!document.querySelector("#choose")?.onclick');
  await checkSource(tab,'chrome');
  // Exercise both copy outcomes without reading or replacing the Mac clipboard.
  await tab.evaluate(`Object.defineProperty(navigator,'clipboard',{value:{
    writeText:async text=>{window.copiedAddress=text;}
  }});void 0`);
  const feedback='document.querySelector("#copy-status").textContent';
  const copy=async browser=>{
    await click(tab,'#copy-address');
    assert.deepEqual(await tab.evaluate('[window.copiedAddress,'+feedback+']'),
      [browser+'://password-manager/settings','Copied.']);
  };
  await copy('chrome');
  const length=await tab.evaluate('history.length');
  await click(tab,'#sources input[value="arc"]');
  await checkSource(tab,'arc');
  assert.deepEqual(await tab.evaluate('[location.hash,history.length,'+feedback+']'),['#arc',length,'']);
  if (legacyArcExport) await copy('arc');
  else {
    assert.equal(await tab.evaluate('document.querySelector("#copy-address").checkVisibility()'),false);
    await click(tab,'#sources input[value="chrome"]');
    await checkSource(tab,'chrome');
  }
  await tab.evaluate('navigator.clipboard.writeText=async()=>{throw Error("Denied")};void 0');
  await click(tab,'#copy-address');
  assert.deepEqual(await tab.evaluate('[getSelection().toString(),'+feedback+']'),
    [(legacyArcExport?'arc':'chrome')+'://password-manager/settings','Press ⌘C to copy.']);
  log('Verified source-specific password guidance and manual copy on clipboard denial');
}

async function switchSource(tab) {
  await checkSource(tab,'arc');
  if (!legacyGuide) {
    for(const [navigate,hash,browser] of [
      ['location.hash="chrome"','#chrome','chrome'],
      ['location.hash="arc"','#arc','arc'],
      ['history.back()','#chrome','chrome'],
      ['history.forward()','#arc','arc'],
      ['location.hash="chrome"','#chrome','chrome'],
      ['location.hash="chrome-extra"','#chrome-extra','arc'],
      ['location.hash=""','','arc']
    ]) {
      const result=await tab.evaluate(`new Promise(done=>{
        window.addEventListener('hashchange',()=>done(location.hash),{once:true});
        ${navigate};
      })`);
      assert.equal(result,hash);
      await checkSource(tab,browser);
    }
  }
  await click(tab,'#sources input[value="chrome"]');
  await checkSource(tab,'chrome');
  await tab.evaluate('document.querySelector("#sources input:checked").focus()');
  for(const [key,code,browser] of [['ArrowLeft',37,'arc'],['ArrowRight',39,'chrome']]) {
    for(const type of ['rawKeyDown','keyUp']) {
      await tab.send('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:code});
    }
    await checkSource(tab,browser);
    assert.equal(await tab.evaluate('document.activeElement.value'),browser);
  }
  assert.ok(await tab.evaluate('document.querySelector("#sites input").checked'));
  assert.equal(await tab.evaluate('document.querySelector("#count").textContent'),'1 of 110 cookies');
  assert.ok(await tab.evaluate('chrome.permissions.getAll().then(p=>!p.permissions.includes("cookies")&&!p.origins.length)'));
}

async function searchField(tab,resize,address) {
  const focused=()=>tab.evaluate('document.activeElement===document.forms[0].elements.query');
  const mouse=(type,x,y)=>tab.send('Input.dispatchMouseEvent',{
    type,x,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1,
  });
  await resize(1024,750);
  await click(tab,'form > svg');
  assert.ok(await focused(),'Clicking the magnifier should focus the search field');
  await tab.send('Input.insertText',{text:'replace me'});
  const [left,right,y]=await tab.evaluate(`(()=>{
    const r=document.forms[0].elements.query.getBoundingClientRect();
    return [r.left+1,r.right-1,r.top+r.height/2];
  })()`);
  // Clicking the surrounding form must not override a native text selection.
  await mouse('mousePressed',left,y);
  await mouse('mouseMoved',right,y);
  await mouse('mouseReleased',right,y);
  assert.deepEqual(await tab.evaluate(`(()=>{
    const q=document.forms[0].elements.query;
    return [q.selectionStart,q.selectionEnd];
  })()`),[0,'replace me'.length]);
  await resize(99,406);
  await tab.send('Input.insertText',{text:address});
  assert.equal(await tab.evaluate('document.forms[0].elements.query.value'),address);
  await resize(1024,750);
  assert.match(await tab.evaluate('document.forms[0].elements.query.placeholder'),/enter address/);
  await resize(99,406);
  await click(tab,'img.mark');
  assert.ok(!await focused());
  const [x,top,padding]=await tab.evaluate(`(()=>{
    const form=document.forms[0],r=form.getBoundingClientRect();
    const x=r.left+r.width/2,y=r.top+3;
    return [x,y,document.elementFromPoint(x,y)===form];
  })()`);
  assert.ok(padding,'The test point must hit the form padding');
  await mouse('mousePressed',x,top);
  await mouse('mouseReleased',x,top);
  assert.ok(await focused(),'Clicking the padding should focus the narrow search field');
  await click(tab,'form button');
  await until(()=>tab.evaluate('location.href==='+JSON.stringify(address)),'Go after resizing');
}

// Use resolved colors from Chromium, including the background of nested
// controls and the search field placeholder, in each system appearance.
function audit() {
  const color=text=>text.match(/[\d.]+/g).map(Number);
  function luminance(rgb) {
    const [r,g,b]=rgb.map(channel=>channel/255).map(n=>n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4);
    return .2126*r+.7152*g+.0722*b;
  }
  const text=[],unlabeled=[];
  for(const element of document.body.querySelectorAll('*')) {
    if(!element.checkVisibility() || element.matches(':disabled')) continue;
    const placeholder=element.matches('input[placeholder]');
    const rendered=[...element.childNodes].some(child=>child.nodeType===Node.TEXT_NODE && child.textContent.trim());
    if(element.matches('input,button,a,summary') && !element.innerText?.trim() && !element.labels?.length
         && !element.getAttribute('aria-label')) unlabeled.push(element.localName);
    if(!rendered && !placeholder) continue;
    const fg=color(getComputedStyle(element,placeholder?'::placeholder':null).color);
    let node=element,bg;
    while (node) {
      bg=color(getComputedStyle(node).backgroundColor);
      if (bg[3]!==0) break;
      node=node.parentElement;
    }
    if(!node || bg.length!==3 || fg.length!==3) throw Error('Expected an opaque text color and background');
    const l1=luminance(fg),l2=luminance(bg);
    text.push({name:element.localName,ratio:(Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05)});
  }
  const clippedHint=[...document.querySelectorAll('input:placeholder-shown')].some(input=>{
    if(!input.checkVisibility()) return false;
    const ctx=document.createElement('canvas').getContext('2d');
    ctx.font=getComputedStyle(input,'::placeholder').font;
    // Chromium already excludes the padding from these text controls.
    return ctx.measureText(input.placeholder).width>input.clientWidth;
  });
  return {
    text,unlabeled,clippedHint,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,
    background:luminance(color(getComputedStyle(document.documentElement).backgroundColor)),
    external:performance.getEntriesByType('resource').filter(r=>/^https?:/.test(r.name)).length,
    ai:/\b(assistant|copilot|leo|AI chat)\b/i.test(document.body.innerText)
  };
}

await withProfile(async({start})=>{
  const session=await start();
  const tab=await session.page();
  await focus(tab);
  if (!legacyGuide) await checkGuideLink(tab);
  // CDP acknowledges the override before the renderer applies the new size.
  // A click spanning that resize can press and release on different controls.
  const afterLayout=()=>tab.evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
  const resize=async(width,height)=>{
    await tab.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await until(()=>tab.evaluate('innerWidth==='+width+' && innerHeight==='+height),'viewport '+width+'×'+height);
    await afterLayout();
  };
  const pages=[
    ['newtab.html','document.querySelectorAll("form[role=search]").length===1'],
    ['import.html','!!document.querySelector("#choose")?.onclick'],
    ['settings.html#shortcuts','document.querySelector("#trackers")?.disabled===false && document.querySelector("#shortcuts").open']
  ];
  for(const appearance of ['light','dark']) {
    await tab.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:appearance}]});
    let minimum=Infinity;
    for(const [path,ready] of pages) {
      await visit(tab,home+path,'document.readyState==="complete" && '+ready);
      const logo=await tab.evaluate(`(async()=>{
        const image=document.querySelector('img.mark');
        await image.decode();
        return [image.getAttribute('src'),getComputedStyle(image).filter];
      })()`);
      assert.deepEqual(logo,['mark.svg','none'],path+' uses the full-color logo in '+appearance);
      if (path==='settings.html#shortcuts' && !legacyMedia) {
        if (!legacyFileMenu) assert.ok(await tab.evaluate(
          'Array.from(document.querySelectorAll("#shortcuts dl div")).some(row=>row.querySelector("dt").textContent==="Import browser data" && row.querySelector("dd").textContent==="⌃ ⌘ I")'));
        assert.equal(await tab.evaluate('document.querySelector("#media").open'),false);
        assert.deepEqual(await tab.evaluate('Array.from(document.querySelectorAll("#media button"),b=>[b.id,typeof b.onclick])'),
          [['camera','function'],['microphone','function']]);
        await click(tab,'#media summary');
        assert.ok(await tab.evaluate('document.querySelector("#media").open && document.querySelector("#shortcuts").open'));
        const help=await tab.evaluate('document.querySelector("#media").innerText');
        assert.match(help,/Browsy → Camera, Mic & Screen Sharing…/);
        if (!legacyFileMenu) assert.ok(help.includes('Mac picker') && help.includes('Start sharing from the site'));
      }
      if (path==='import.html') {
        await tab.evaluate(`(() => {
          const transfer=new DataTransfer();
          const sites=Array.from({length:110},(_,i)=>({
            name:'sample',value:'preview',domain:'test-'+i+'.'+('a'.repeat(50))+'.invalid'
          }));
          transfer.items.add(new File([JSON.stringify(sites)],'generated.json'));
          const input=document.querySelector('#file');
          input.files=transfer.files;
          input.dispatchEvent(new Event('change'));
        })()`);
        await until(()=>tab.evaluate('document.querySelector("#filter").checkVisibility()'),'large export controls');
      }
      // A small coding window leaves 288 px with the default sidebar.
      // The console can leave 150 px, and a fully widened panel 99 px.
      for(const [width,height] of [[1024,750],[340,480],[288,358],[224,420],[150,439],[99,406]]) {
        await resize(width,height);
        const result=await tab.evaluate('('+audit.toString()+')()');
        assert.equal(result.background>.5,appearance==='light');
        assert.equal(result.overflow,false,path+' overflow at '+width);
        assert.equal(result.clippedHint,false,path+' clipped input hint at '+width);
        assert.equal(result.external,0);
        assert.equal(result.ai,false);
        assert.deepEqual(result.unlabeled,[]);
        if(path==='import.html' && width===1024) {
          await click(tab,'#sites input');
          // Exercise narrow layouts for both sets of instructions.
          if(appearance==='dark') await switchSource(tab);
        }
        assert.ok(result.text.length>=3);
        for (const {name,ratio} of result.text) {
          assert.ok(ratio>=4.5,path+' '+name+' contrast '+ratio);
          minimum=Math.min(minimum,ratio);
        }
      }
      if(path==='import.html') {
        await click(tab,'#next');
        assert.equal(await tab.evaluate('document.querySelector("#range").textContent'),'51–100 of 110 sites');
        await click(tab,'#previous');
        assert.equal(await tab.evaluate('document.querySelector("#sites input").checked'),true);
        assert.equal(await tab.evaluate('document.querySelector("#count").textContent'),'1 of 110 cookies');
        await click(tab,'#filter');
        await tab.send('Input.insertText',{text:'test-100.'});
        await resize(340,480);
        assert.equal(await tab.evaluate('document.querySelectorAll("#sites input").length'),1);
        assert.equal(await tab.evaluate('document.querySelector("#outside").textContent'),'1 selected site outside this filter');
        await resize(99,406);
        await click(tab,'#cancel');
        assert.ok(await tab.evaluate('document.querySelector("#review").hidden'));
        if(appearance==='dark') {
          const before=await tab.evaluate('performance.timeOrigin');
          await tab.send('Page.reload');
          await until(()=>tab.evaluate('performance.timeOrigin!=='+before+' && document.readyState==="complete" && '+ready),
            'reloaded import controls');
          await checkSource(tab,'arc');
          log('Mouse and arrow keys switched import guides without losing the cookie selection or gaining access. Reload restored Arc.');
        }
      } else if(path==='newtab.html') {
        await fixture(createServer((req,res)=>res.end('local page')),async origin=>{
          await searchField(tab,resize,origin+'/narrow');
        });
      }
    }
    log(appearance+' appearance at six widths from 99 to 1024 px, readable controls, no overflow or external resources, minimum text contrast '+minimum.toFixed(2)+'∶1');
  }
  await tab.send('Emulation.clearDeviceMetricsOverride');
  await afterLayout();
  assert.equal(await tab.evaluate('document.querySelectorAll("input").length'),1);
  assert.ok(await tab.evaluate('document.querySelector("#trackers").checked'));
  await click(tab,'#shortcuts summary');
  assert.equal(await tab.evaluate('document.querySelector("#shortcuts").open'),false);
  await until(()=>tab.evaluate('location.hash===""'),'a closed Help section to release its anchor',2000);
  await tab.evaluate('location.hash="shortcuts"');
  await until(()=>tab.evaluate('document.querySelector("#shortcuts").open'),'Help on the same Settings tab',2000);
  await tab.evaluate('location.hash=""');
  await until(()=>tab.evaluate('!document.querySelector("#shortcuts").open'),'return to Settings',2000);
  log('The shortcuts section follows Help and Settings navigation without a reload');
  await click(tab,'#shortcuts summary');
  assert.ok(await tab.evaluate('document.querySelector("#shortcuts").open'));
  const saved=async enabled=>{
    await until(()=>tab.evaluate('!document.querySelector("#trackers").disabled && document.querySelector("#trackers").checked==='+enabled),'saved tracker switch');
    assert.equal(await tab.evaluate('chrome.declarativeNetRequest.getDynamicRules().then(rules=>rules.length===0)'),enabled);
  };
  const space=async()=>{
    for(const type of ['rawKeyDown','keyUp']) {
      await tab.send('Input.dispatchKeyEvent',{type,key:' ',code:'Space',windowsVirtualKeyCode:32});
    }
  };
  await click(tab,'#trackers');
  await saved(false);
  await tab.evaluate('document.querySelector("#trackers").focus()');
  for(const enabled of [true,false]) {
    await space();
    await saved(enabled);
    assert.equal(await tab.evaluate('document.activeElement.id'),'trackers','Space should keep focus after saving');
  }
  // Move to the next control while the save is pending, before any asynchronous
  // response can arrive. Finishing the save must not pull focus back.
  await tab.evaluate(`document.querySelector('#trackers').addEventListener('change',event=>{
    window.wasBusy=event.target.disabled;
    document.querySelector('a[href="import.html"]').focus();
  },{once:true})`);
  await space();
  await saved(true);
  assert.ok(await tab.evaluate(`window.wasBusy && document.activeElement.matches('a[href="import.html"]')`));
  log('Tracker blocking responded to mouse and repeated Space presses and left focus where the user moved it');
  const controls=[
    ['passwords','password-manager','password-manager-app'],
    ['notifications','settings','settings-ui','/content/notifications'],
    ['extensions','extensions','extensions-manager'],
    ['advanced','settings','settings-ui']
  ];
  // Only media.mjs opens the device selectors, after checking that this
  // specific browser process is restricted to synthetic inputs.
  for(const [id,host,selector,path] of controls) {
    await click(tab,'#'+id);
    const manager=await session.page(t=>{
      const url=new URL(t.url);
      return url.hostname===host && (!path || url.pathname===path);
    });
    await until(()=>manager.evaluate('!!document.querySelector("'+selector+'")'),'open '+id);
    if(path)assert.equal(await manager.evaluate('location.pathname'),path);
    await manager.send('Page.close');
    manager.close();
    await focus(tab);
  }
  assert.equal(await tab.evaluate('document.querySelector(\'a[href="import.html"]\').innerText'),'Import browser data');
  await click(tab,'a[href="import.html"]');
  await until(()=>tab.evaluate('!!document.querySelector("#choose")?.onclick'),'Import');
  await click(tab,'header a');
  await until(()=>tab.evaluate('!!document.forms[0]?.elements.query'),'back to new tab');
  assert.equal((await session.pages()).length,1);
  log('Settings opened each built-in manager and navigated through Import back to the start page');
  tab.close();
});
