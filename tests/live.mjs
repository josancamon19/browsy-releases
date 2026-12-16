// Opt-in, one site at a time, in a fresh profile. No account data, posted
// messages, downloads or extension installations. Never interact with a
// challenge. The optional Google query is deliberately separate from make live.
import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';
import {until} from '../scripts/cdp.mjs';
import {binary,clickElement,enter,focus,home,withProfile} from './e2e/session.mjs';
import {publicTarget} from './e2e/public-host.mjs';

const selector=css=>'[...document.querySelectorAll('+JSON.stringify(css)+')].find(e=>e.checkVisibility() && e.getBoundingClientRect().height>0 && !e.disabled)';
const googleId=selector('#identifierId, input[type=email]');
const email=selector('input[type=email]');
const composer=selector('textarea[name=prompt], #prompt-textarea, [contenteditable=true][role=textbox]');
const googleSearch=selector('textarea[name=q],input[name=q]');
const cargo=selector('a[href^="/rust-lang/rust/blob/"][href$="/Cargo.toml"]');
const calendarLink=selector('a[href^="https://accounts.google.com/ServiceLogin"]');
const addButton='[...document.querySelectorAll("button")].find(b=>b.checkVisibility() && !b.disabled && b.getAttribute("aria-disabled")!=="true" && /add to (brave|chrome|browsy)/i.test(b.innerText))';

class Challenge extends Error {}
const challenge='location.pathname.startsWith("/sorry/") || /just a moment|security verification|unusual traffic|checking your browser|verify you are human/i.test(document.title+" "+document.body?.innerText.slice(0,400))';

// Keep diagnostic output limited to the site and status, never page data.
async function ready(tab,hosts,condition,label) {
  let last;
  const result=await until(async()=>{
    const state=await tab.evaluate('({site:location.hostname, gate:'+challenge+', loaded:document.readyState!=="loading",visible:!document.hidden,control:!!('+condition+')})');
    last=state;
    if(state.gate || (hosts.includes(state.site) && state.loaded && state.visible && state.control)) return state;
  },label,17000).catch(error=>{
    if(last) error.message+=' (expected host '+hosts.includes(last.site)+', loaded '+last.loaded+', visible '+last.visible+', control '+last.control+')';
    throw error;
  });
  if (result.gate) throw new Challenge();
  return result.site;
}
async function focusField(tab,field,label) {
  await clickElement(tab,field,label);
  await until(()=>tab.evaluate('document.activeElement===('+field+') && !document.activeElement.readOnly'),label+' focus');
}
async function draft(tab,field) {
  await focusField(tab,field,'editable field');
  const query='Browsy local typing test';
  const contents='(document.activeElement.value ?? document.activeElement.innerText ?? "").trim()';
  await tab.send('Input.insertText',{text:query});
  await until(()=>tab.evaluate(contents+'==='+JSON.stringify(query)),'draft rendered');
  // Delete only the disposable test draft. Never press Return in a chat box.
  await tab.send('Input.dispatchKeyEvent',{type:'keyDown',key:'a',code:'KeyA',commands:['selectAll']});
  await tab.send('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA'});
  for(const type of ['keyDown','keyUp']) await tab.send('Input.dispatchKeyEvent',{type,key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
  await until(()=>tab.evaluate(contents+'===""'),'draft cleared');
}

await withProfile(async({start})=>{
  const app=await start({binary});
  const tab=await app.page();
  await focus(tab);
  await tab.send('Network.enable');
  const {frameTree}=await tab.send('Page.getFrameTree');
  let status;
  tab.onEvent=({method,params})=>{
    if(method==='Network.responseReceived' && params.type==='Document' && params.frameId===frameTree.frame.id) status=params.response.status;
  };
  const run=async(name,url,hosts,condition,work)=>{
    try {
      await tab.send('Page.navigate',{url:'about:blank'});
      await until(()=>tab.evaluate('location.href==="about:blank"'),'blank page');
      status=undefined;
      if (!await publicTarget(name,url.startsWith(home)?'www.google.com':new URL(url).hostname)) return;
      const time=performance.now();
      const result=await tab.send('Page.navigate',{url},22000);
      if(result.errorText && result.errorText!=='net::ERR_ABORTED') throw Error(result.errorText);
      const host=await ready(tab,hosts,condition,name+' interactive controls');
      const elapsed=Math.round(performance.now()-time);
      const initialStatus=url.startsWith(home)?'local':status;
      if (status===429) throw new Challenge();
      if (initialStatus!=='local') assert.ok(status>=200 && status<400,'HTTP '+status);
      const action=await work(host);
      console.log('✓',name,initialStatus,host,elapsed+' ms to control · '+action);
    } catch(error) {
      if(error instanceof Challenge || status===429 || await tab.evaluate(challenge).catch(()=>false)) {
        console.warn('SKIP',name,'requires a human check. No challenge interaction.');
      } else {
        console.error('✗',name,status,error.message);
        process.exitCode=1;
      }
    }
    await pause(220);
  };
  await run('GitHub','https://github.com/rust-lang/rust',['github.com'],'document.readyState==="complete" && '+cargo,async()=>{
    const before=await tab.send('Page.getNavigationHistory');
    const repo=before.entries[before.currentIndex];
    assert.equal(new URL(repo.url).pathname,'/rust-lang/rust');
    await clickElement(tab,cargo,'Cargo.toml file link');
    await ready(tab,['github.com'],'document.readyState==="complete" && location.pathname.endsWith("/Cargo.toml") && document.body.innerText.includes("[workspace]")','Rust source file contents');
    // Select the original entry from Chromium's own history. A site's
    // router can also add entries while the source viewer is initializing.
    const file=await tab.send('Page.getNavigationHistory');
    assert.ok(file.currentIndex>before.currentIndex);
    assert.ok(new URL(file.entries[file.currentIndex].url).pathname.endsWith('/Cargo.toml'));
    await tab.send('Page.navigateToHistoryEntry',{entryId:repo.id});
    await until(async()=>{
      const history=await tab.send('Page.getNavigationHistory');
      return history.entries[history.currentIndex].id===repo.id;
    },'repository history commit');
    await focus(tab);
    await ready(tab,['github.com'],'location.pathname==="/rust-lang/rust" && '+cargo,'repo history navigation');
    const returned=await tab.send('Page.getNavigationHistory');
    assert.equal(returned.entries[returned.currentIndex].id,repo.id);
    return 'opened Cargo.toml, verified source and returned to the repository';
  });
  const editor='document.querySelector(".ace_editor .ace_text-layer")';
  await run('Rust Playground','https://play.rust-lang.org/',['play.rust-lang.org'],
    editor+'?.innerText.includes("fn main()")',async()=>{
      const before=await tab.evaluate(editor+'.innerText');
      await clickElement(tab,'document.querySelector(".ace_editor")','code editor');
      await until(()=>tab.evaluate('document.activeElement.matches(".ace_text-input")'),'editor focus');
      await tab.send('Input.insertText',{text:'/* Browsy */'});
      await until(()=>tab.evaluate(editor+'.innerText.includes("Browsy")'),'edited line');
      for(const type of ['rawKeyDown','keyUp']) {
        await tab.send('Input.dispatchKeyEvent',{type,key:'z',code:'KeyZ',modifiers:4,windowsVirtualKeyCode:90});
      }
      await until(()=>tab.evaluate(editor+'.innerText==='+JSON.stringify(before)),'undo code edit');
      return 'edited the starter program and undid the change without running or sharing it';
    });
  await run('Gmail','https://mail.google.com/',['accounts.google.com'],googleId,async()=>{
    await ready(tab,['accounts.google.com'],'/Gmail/i.test(document.title+" "+document.body.innerText)','Gmail sign-in');
    await focusField(tab,googleId,'Gmail identifier');
    return 'focused the Gmail sign-in field';
  });
  await run('Calendar','https://calendar.google.com/',['accounts.google.com','workspace.google.com','calendar.google.com'],
    '('+googleId+') || ('+calendarLink+')',async host=>{
      let login=tab;
      try {
        if(host!=='accounts.google.com') {
          const newTab=await tab.evaluate('('+calendarLink+').target==="_blank"');
          await clickElement(tab,calendarLink,'Calendar sign-in link');
          if(newTab) login=await app.page(t=>t.url.startsWith('https://accounts.google.com/'));
          await focus(login);
        }
        await ready(login,['accounts.google.com'],googleId,'Calendar identifier');
        await ready(login,['accounts.google.com'],'/calendar/i.test(document.title+" "+document.body.innerText+" "+location.href)','Calendar destination');
        await focusField(login,googleId,'Calendar identifier');
        return 'reached and focused the Calendar sign-in field';
      } finally {
        if(login!==tab) {
          await login.send('Page.close').catch(()=>{});
          login.close();
          await focus(tab);
        }
      }
    });
  await run('Claude','https://claude.ai/new',['claude.ai','www.claude.ai'],email,async()=>{
    await focusField(tab,email,'Claude email');
    return 'followed the pinned address and focused the account field';
  });
  await run('ChatGPT','https://chatgpt.com/',['chatgpt.com'],composer,async()=>{
    await draft(tab,composer);
    return 'typed and cleared a draft without sending it';
  });
  await run('Google','https://www.google.com/',['www.google.com'],googleSearch,async()=>{
    await draft(tab,googleSearch);
    return 'typed and cleared a search';
  });
  await run('Chrome Web Store','https://chromewebstore.google.com/detail/ublock-origin-lite/ddkjiahejlhfcafbddmgiahcphecmpfh',
    ['chromewebstore.google.com'],'globalThis.chrome?.webstorePrivate && '+addButton,async()=>{
      assert.ok(await tab.evaluate('document.title.includes("uBlock Origin Lite")'));
      return 'verified an enabled extension install button and browser support';
    });
  if(process.argv.includes('--query')) {
    await run('Google results',home+'newtab.html',[new URL(home).hostname],'document.readyState==="complete" && !!document.querySelector("form[role=search]")',async()=>{
      await tab.evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
      await focusField(tab,selector('input[name=query]'),'new tab search');
      await tab.send('Input.insertText',{text:'Rust programming language'});
      await enter(tab);
      await ready(tab,['www.google.com'],'location.pathname==="/search" && !!document.querySelector("#search a h3")','results page');
      return 'loaded search results from a new tab';
    });
  }
  tab.close();
});
