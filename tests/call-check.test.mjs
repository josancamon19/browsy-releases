import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {createHash} from 'node:crypto';
import {callCheck} from '../scripts/call-check.mjs';

const get=(url,method='GET',headers={})=>new Promise((ok,fail)=>{
  request(url,{method,agent:false,headers:{'Sec-Fetch-Dest':'document',...headers}},res=>{
    let body='';
    res.setEncoding('utf8');
    res.on('data',chunk=>{body+=chunk;});
    res.on('end',()=>ok({status:res.statusCode,headers:res.headers,body}));
    res.on('error',fail);
  }).on('error',fail).end();
});

test('the Mac check serves one local top-level page and cannot receive results',async t=>{
  const {url,close}=await callCheck();
  t.after(close);
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{40}$/);
  for(const response of [
    await get(url,'GET',{Host:'example.invalid'}),
    await get(url+'?preview=1'),await get(new URL('/',url)),
    await get(url,'POST'),await get(url,'GET',{'Sec-Fetch-Dest':'iframe'}),
  ]) {
    assert.equal(response.status,404);
    assert.equal(response.body,'');
  }
  const {status,headers,body}=await get(url);
  assert.equal(status,200);
  assert.equal(headers['cache-control'],'no-store');
  assert.equal(headers['referrer-policy'],'no-referrer');
  assert.equal(headers['permissions-policy'],'camera=(self), microphone=(self), display-capture=(self), geolocation=()');
  const csp=headers['content-security-policy'];
  assert.match(csp,/default-src 'none'.*form-action 'none'.*frame-ancestors 'none'.*connect-src 'none'/);
  assert.doesNotMatch(csp,/unsafe|https?:/);
  for(const tag of ['style','script']) {
    const [content,extra]=body.split('<'+tag+'>').slice(1);
    assert.equal(extra,undefined);
    const digest=createHash('sha256').update(content.split('</'+tag+'>')[0]).digest('base64');
    assert.ok(csp.includes(tag+"-src 'sha256-"+digest+"'"));
  }
  await assert.rejects(get(url),error=>['ECONNREFUSED','ECONNRESET'].includes(error.code));
});

test('the one-use page offers separate checks for a tab and a window',async t=>{
  const {url,close}=await callCheck();
  t.after(close);
  const {status,body}=await get(url);
  assert.equal(status,200);
  const buttons=[...body.matchAll(/<button id="([^"]+)"[^>]*>([^<]+)<\/button>/g)];
  assert.deepEqual(buttons.map(([,id,label])=>[id,label]),[
    ['stop','Stop'],['camera','Check'],['microphone','Check'],
    ['share','Share a tab'],['share-window','Share a window'],
  ]);
  for(const [tag,id] of buttons.slice(1)) {
    assert.ok(tag.includes('aria-describedby="'+id+'-status"'));
    assert.ok(body.includes('<output id="'+id+'-status" for="'+id+'" data-state="idle">'));
  }
  assert.match(body,/window with no private content/i);
});
