import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {desktop,executable} from '../../scripts/agent.mjs';
import {DevTools,until} from '../../scripts/cdp.mjs';
import {picker} from './picker.mjs';
import {binary,click,clickElement,fixture,focus,home,log,visit,withProfile} from './session.mjs';

assert.match(binary,/\/\.build\/migration\.[A-Za-z0-9]+\/Browsy Migration Tests\.app\/Contents\/MacOS\/Browsy$/);
// Only this temporary server and Chromium's temporary password store receive
// this generated value. Never print it or inspect passwords via DevTools.
const interactive=process.argv.includes('--interactive');
const checkSelection=process.argv.includes('--check-selection');
if(checkSelection) {
  const {GITHUB_ACTIONS,RUNNER_ENVIRONMENT,RUNNER_OS,RUNNER_ARCH}=process.env;
  assert.deepEqual([GITHUB_ACTIONS,RUNNER_ENVIRONMENT,RUNNER_OS,RUNNER_ARCH,interactive],
    ['true','github-hosted','macOS','ARM64',false],'Requires an isolated, disposable GitHub runner');
  assert.equal(process.env.BROWSY_CHOOSER_BINARY,join(binary,'../../../../Browsy Account Test.app/Contents/MacOS/Browsy'));
}
const generated=randomUUID();
let signedIn=false,submissions=0;
const local=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.url==='/login' && req.method==='GET') {
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(`<!doctype html>
      <title>Temporary form</title><h1>Local test</h1>
      <p>Choose the saved test-user account and click Continue. Never type any personal information.</p>
      <form method="post" action="/session">
        <label>User <input name="user" autocomplete="username" required></label>
        <label>Password <input type="password" name="password" autocomplete="current-password" required></label>
        <button>Continue</button>
      </form>`);
  } else if(req.url==='/session' && req.method==='POST') {
    submissions++;
    let body='';
    for await (const chunk of req) {
      if(body.length+chunk.length>512) return res.writeHead(413).end();
      body+=chunk;
    }
    const form=new URLSearchParams(body);
    signedIn=form.get('user')==='test-user' && form.get('password')===generated;
    res.writeHead(signedIn?200:403,{'Content-Type':'text/html'}).end(signedIn?'<title>Success</title>':'Failed');
  } else res.writeHead(404).end();
});

async function openManager(start,stop) {
  const session=await start({binary:executable});
  const tab=await session.page();
  await until(()=>tab.evaluate('location.href==="'+home+'newtab.html"'),'start page');
  await focus(tab);
  await click(tab,'a[href="import.html"]');
  await until(()=>tab.evaluate('!!document.querySelector("#passwords")?.onclick'),'import handlers');
  await click(tab,'#passwords');
  const handoff=await session.page(t=>t.url.endsWith('://password-manager/settings'));
  await until(()=>handoff.evaluate('!!document.querySelector("password-manager-app")'),'native password settings');
  handoff.close();
  tab.close();
  await stop();
  log('Opened the native password manager from Import');
}

async function checkImport(origin,source,{start,directory,stop}) {
  signedIn=false;
  submissions=0;
  const csv=join(directory,'example.csv');
  // Apple's final column is empty for a login without a verification code.
  const apple=source==='Apple Passwords';
  const header=apple?'Title,URL,Username,Password,Notes,OTPAuth':'name,url,username,password,note';
  const row='Example,'+origin+'/login,test-user,'+generated+',"sample, test"'+(apple?',':'');
  await writeFile(csv,header+'\r\n'+row+'\r\n',{mode:0o600,flag:'wx'});
  // Both formats use the same entry point. Check the handoff only once.
  if(!apple) await openManager(start,stop);
  const find='('+function find(root,selector){
    if (root.querySelector(selector)) return root.querySelector(selector);
    for (const el of root.querySelectorAll('*')) {
      if (!el.shadowRoot) continue;
      const node=find(el.shadowRoot,selector);
      if(node) return node;
    }
  }.toString()+')';
  const importer=find+'(document,"passwords-importer")';
  const button=importer+'?.shadowRoot.querySelector("[id^=selectFileButton]")';
  // Only check the synthetic site's label. Never request password values.
  const saved='('+function hasSite(root){
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot && hasSite(el.shadowRoot)) return true;
      if (el.childElementCount===0 && el.textContent.includes('127.0.0.1') && el.checkVisibility()) return true;
    }
    return false;
  }.toString()+')(document)';
  await picker(start,'chrome://password-manager/settings',async manager=>{
    await until(()=>manager.evaluate(button+'?.disabled===false'),'CSV importer');
    await clickElement(manager,button,'the password manager Select file button');
    await until(()=>manager.evaluate(importer+'?.shadowRoot.querySelector("#dialog[open] #successIcon")?.checkVisibility()'),'successful CSV import');
    const summary=await manager.evaluate(importer+'.shadowRoot.querySelector("#description").textContent');
    assert.match(summary,/^1 password imported/);
    log(source+' CSV imported one generated login through Chromium');
    await clickElement(manager,importer+'.shadowRoot.querySelector("#viewPasswordsButton")','View passwords');
    await until(()=>manager.evaluate(saved),'fixture domain in the native manager');
  });
  await stop();
  await rm(csv);
  // Relaunch without a file picker. The hosted test has its own isolated
  // AppKit event queue. Local automation always uses the background helper.
  const release=await start({binary:checkSelection?process.env.BROWSY_CHOOSER_BINARY:interactive?desktop:executable});
  const list=await release.page();
  await visit(list,'chrome://password-manager/passwords');
  if (checkSelection) {
    await list.send('Page.bringToFront');
    await until(()=>list.evaluate('!document.hidden && document.hasFocus()'),'native window focus');
  } else await focus(list);
  await until(()=>list.evaluate(saved),'reloaded synthetic password entry');
  log(source+' login persisted after deleting the CSV and restarting without a picker fixture');
  if (interactive) {
    await list.send('Page.bringToFront');
    await visit(list,origin+'/login');
    console.log('Choose the generated test-user suggestion in the local form and click Continue. Never enter your own details.');
    await until(()=>list.evaluate('document.title==="Success"'),'local sign-in using the account suggestion',120000);
    assert.ok(signedIn);
    log('The temporary local server accepted the saved test login after restart');
  } else {
    // Observe the engine's own match decision. Only booleans leave this
    // disposable page. The upstream engine requires manual account selection.
    const control=await DevTools.connect(release.debug.webSocketDebuggerUrl);
    const {targetId}=await control.send('Target.createTarget',{url:'chrome://password-manager-internals/',background:true});
    const detail=await release.page(t=>t.id===targetId);
    const formReady='document.readyState==="complete" && document.querySelectorAll("form input[required]").length===2';
    try {
      // The blank document can reach readyState=complete before the WebUI
      // subscribes to password events. Wait for the browser's reply and
      // the recording control before navigating either local login form.
      await until(()=>detail.evaluate(`
        location.hostname==="password-manager-internals" &&
        document.readyState==="complete" && document.body?.dataset.incognito==="false" &&
        document.getElementById("CurrentlyRecording")?.checked===true &&
        !!document.getElementById("log-entries")
      `),'password diagnostics subscribed and recording');
      await visit(list,origin.replace('127.0.0.1','localhost')+'/login',formReady);
      await until(()=>detail.evaluate('document.getElementById("log-entries").innerText.includes("Number of unique matched credentials: 0")'),'no match for another host');
      assert.equal(await detail.evaluate('document.getElementById("log-entries").innerText.includes("Number of unique matched credentials: 1")'),false);
      assert.equal(await list.evaluate('document.querySelectorAll("input:valid").length'),0);
      assert.equal(submissions,0);
      await visit(list,origin+'/login',formReady);
      if (checkSelection) {
        await until(()=>list.evaluate('!document.hidden && document.hasFocus()'),'native form focus');
      } else {
        await focus(list);
        await click(list,'input[name=user]');
      }
      await until(()=>detail.evaluate(`[
        'Number of unique matched credentials: 1','PasswordManager::Autofill',
        'wait_for_username: true','PasswordAutofillAgent::OnFillPasswordForm'
      ].every(marker=>document.getElementById("log-entries").innerText.includes(marker))`),'matching login awaiting selection');
      assert.equal(await list.evaluate('document.querySelectorAll("input:valid").length'),0);
      assert.equal(submissions,0);
      log(source+' login matched only the original host and waited for account selection');
      if(checkSelection) {
        assert.equal(new URL(origin).hostname,'127.0.0.1');
        assert.equal(await list.evaluate('location.href'),origin+'/login');
        // The only input to this form is account selection. Never inspect
        // field contents. Only the local fixture can verify the submitted login.
        const state=join(directory,'test-chooser-state');
        for(const selector of ['input[name=user]','input[type=password]','input[name=user]']) {
          await rm(state,{force:true});
          await click(list,selector);
          await until(()=>list.evaluate('document.activeElement.matches('+JSON.stringify(selector)+')'),'the requested input');
          await delay(600);
          await writeFile(join(directory,'choose-generated-account'),'',{flag:'wx'});
          const result=await until(()=>readFile(state,'utf8'),'native account choice');
          log(source+' chooser '+selector+' '+result);
          if (result==='no suggestions') continue;
          assert.equal(result,'selected');
          await delay(450);
          if(signedIn || await list.evaluate('document.querySelectorAll("input:valid").length===2')) break;
        }
        if(!signedIn) {
          assert.equal(await list.evaluate('document.querySelectorAll("input:valid").length'),2,'Both fields should be filled by the chosen login');
          await click(list,'button');
        }
        await until(()=>list.evaluate('document.title==="Success"'),'local sign-in with the saved account');
        assert.ok(signedIn && submissions===1);
        log(source+' saved login filled both fields and the local server accepted it');
      }
    } finally {
      detail.close();
      control.close();
    }
  }
  list.close();
}

await fixture(local,async origin=>{
  // A fresh profile per format prevents an earlier import from satisfying
  // the restart and host-matching checks. The attended test remains one login.
  await withProfile(profile=>checkImport(origin,'Chrome',profile));
  if(!interactive) await withProfile(profile=>checkImport(origin,'Apple Passwords',profile));
});
