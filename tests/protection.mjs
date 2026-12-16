import assert from 'node:assert/strict';
import {until} from '../scripts/cdp.mjs';

// Intercept before network dispatch, including the control and any regressions.
// Only the URLs blocked by the browser itself should yield ERR_BLOCKED_BY_CLIENT.
export async function checkProtection(page) {
  const control='https://example.test/control.js';
  const attempts=[
    'https://www.google-analytics.com/analytics.js',
    'https://ad.doubleclick.net/test.js',
    'https://static.hotjar.com/c/hotjar-123.js',
    'https://connect.facebook.net/en_US/fbevents.js',
  ];
  const urls=new Map(),errors=new Map(),intercepted=[];
  const previous=page.onEvent;
  page.onEvent=packet=>{
    previous(packet);
    const {method,params}=packet;
    if (method==='Network.requestWillBeSent') urls.set(params.requestId,params.request.url);
    if (method==='Network.loadingFailed') errors.set(urls.get(params.requestId),params.errorText);
    if (method==='Fetch.requestPaused') {
      intercepted.push(params.request.url);
      page.send('Fetch.failRequest',{requestId:params.requestId,errorReason:'Aborted'}).catch(()=>{});
    }
  };
  await page.send('Fetch.enable',{patterns:[{urlPattern:'https://*',requestStage:'Request'}]});
  try {
    const cases=[...attempts,control];
    await page.evaluate(`Promise.all(${JSON.stringify(cases)}.map(src=>new Promise(resolve=>{
      const s=document.createElement('script');
      s.src=src; s.referrerPolicy='no-referrer'; s.onerror=s.onload=()=>resolve();
      document.head.append(s);
    })))`);
    await until(()=>cases.every(url=>errors.has(url)),'network blocking results');
    assert.deepEqual(intercepted,[control]);
    for (const url of attempts) assert.equal(errors.get(url),'net::ERR_BLOCKED_BY_CLIENT',url);
  } finally {
    await page.send('Fetch.disable');
    page.onEvent=previous;
  }
}

// 127.0.0.1 and localhost are separate sites served by the same loopback
// server. A plain test flag must be visible first-party but absent when the same
// site is embedded by a different one. No cookie values cross the frame boundary.
export function serveCookieFixture(req,res) {
  if(!['/set-flag','/read-flag','/frame'].includes(req.url)) return false;
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if(req.url==='/set-flag') res.setHeader('Set-Cookie','browsy_fixture=1; Path=/; SameSite=None; Secure');
  if(req.url==='/frame') {
    res.end(`<!doctype html><script>
      const child=document.createElement('iframe');
      window.addEventListener('message',event=>{
        if (event.source===child.contentWindow && event.origin==='http://localhost:'+location.port)
          window.flagInFrame=event.data;
      });
      child.src='http://localhost:'+location.port+'/read-flag';
      document.documentElement.append(child);
    </script>`);
  } else {
    res.end(`<!doctype html><script>
      window.flagHere=document.cookie.split('; ').includes('browsy_fixture=1');
      parent.postMessage(window.flagHere,'*');
    </script>`);
  }
  return true;
}

export async function checkThirdParty(page,origin) {
  const local=origin.replace('127.0.0.1','localhost');
  async function flag(url,key) {
    const result=await page.send('Page.navigate',{url});
    assert.equal(result.errorText,undefined);
    await until(()=>page.evaluate('location.href==='+JSON.stringify(url)+' && typeof window.'+key+'==="boolean"'),'cookie visibility on '+url);
    return page.evaluate('window.'+key);
  }
  assert.equal(await flag(local+'/set-flag','flagHere'),true,'First party can set the synthetic cookie');
  assert.equal(await flag(local+'/frame','flagInFrame'),true,'Same-site frames retain the cookie');
  assert.equal(await flag(origin+'/frame','flagInFrame'),false,'An unrelated site must not see the first-party cookie');
  assert.equal(await flag(local+'/read-flag','flagHere'),true,'First-party state is still present');
}
