// Connect an independent third-party client to the CLI just as an agent would.
// All visits, traces, screenshots and network stubs stay in a temporary test.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {until} from '../../scripts/cdp.mjs';
import {fixture,log} from './session.mjs';

const work=process.argv[2];
const {chromium}=createRequire(import.meta.url)(join(work,'package'));
const site=createServer((req,res)=>{
  if (req.url==='/preview') return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(`<!doctype html>
    <title>Preview</title><label>Label <input></label><button>Apply</button><script>
      document.querySelector('button').onclick=()=>{
        window.opener.postMessage(document.querySelector('input').value,location.origin);
        window.close();
      };
    </script>`);
  if (req.url!=='/') return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(`<!doctype html>
    <title>Agent workspace</title><label>Code <textarea></textarea></label>
    <button>Check</button><output></output><button id="preview">Preview</button><script>
      let preview;
      document.querySelector('#preview').onclick=()=>{
        preview=window.open('/preview','preview','popup,width=540,height=380');
      };
      addEventListener('message',event=>{
        if(event.source===preview && event.origin===location.origin)
          document.querySelector('output').textContent=event.data;
      });
      document.querySelector('button').onclick=async()=>{
        const input=document.querySelector('textarea').value;
        const res=await fetch('/check',{method:'POST',body:input});
        document.querySelector('output').textContent=await res.text();
        console.log('check complete');
      };
    </script>`);
});

await fixture(site,async origin=>{
  const cli=spawn('./browsy',['debug',origin,'--devtools'],{stdio:['ignore','pipe','inherit']});
  const done=once(cli,'close');
  const lines=createInterface({input:cli.stdout});
  let browser;
  try {
    const [line]=await once(lines,'line',{signal:AbortSignal.timeout(25000)});
    const {cdpURL}=JSON.parse(line);
    assert.match(cdpURL,/^http:\/\/127\.0\.0\.1:[0-9]+$/);
    browser=await chromium.connectOverCDP(cdpURL,{timeout:12000});
    const context=browser.contexts()[0];
    const page=await until(()=>context.pages().find(p=>p.url()===origin+'/'),'Playwright local page alongside DevTools');
    page.setDefaultTimeout(10000);
    await context.tracing.start({screenshots:true,snapshots:true});
    let request;
    await page.route(origin+'/check',async route=>{
      request=[route.request().method(),route.request().postData()];
      await route.fulfill({status:200,contentType:'text/plain',body:'Passed'});
    });
    await page.getByLabel('Code').fill('const x = 42;');
    await Promise.all([
      page.waitForEvent('console',{predicate:m=>m.text()==='check complete'}),
      page.getByRole('button',{name:'Check'}).click()
    ]);
    await page.getByText('Passed',{exact:true}).waitFor();
    assert.deepEqual(request,['POST','const x = 42;']);
    // A web app may request another window. Both pages must remain usable
    // with the Mac activation guard still enforced by the agent process.
    const [preview]=await Promise.all([
      page.waitForEvent('popup'),
      page.getByRole('button',{name:'Preview'}).click()
    ]);
    preview.setDefaultTimeout(10000);
    await preview.getByLabel('Label').fill('Preview completed');
    await Promise.all([
      preview.waitForEvent('close'),
      preview.getByRole('button',{name:'Apply'}).click()
    ]);
    await page.getByText('Preview completed',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Code').inputValue(),'const x = 42;');
    log('The background agent handled a popup, returned its result and preserved the original editor');
    const shot=await page.screenshot({type:'png'});
    assert.equal(shot.subarray(1,4).toString(),'PNG');
    const archive=join(work,'trace.zip');
    await context.tracing.stop({path:archive});
    const trace=await readFile(archive);
    assert.equal(trace.subarray(0,2).toString(),'PK');
    assert.ok(trace.length>1000);
    log('Playwright attached to ./browsy debug --devtools, edited, clicked, routed a request, read the console and captured a PNG and a trace');
    await browser.close();
    cli.kill('SIGINT');
    assert.deepEqual(await Promise.race([done,delay(16000,null,{ref:false})]),[0,null]);
    await assert.rejects(()=>fetch(cdpURL+'/json/version',{signal:AbortSignal.timeout(1000)}));
    log('Playwright disconnected cleanly and the CLI closed the debug endpoint');
  } finally {
    await browser?.close().catch(()=>{});
    if(cli.exitCode===null && cli.signalCode===null) cli.kill('SIGTERM');
    lines.close();
    await done;
  }
});
