import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,webcrypto} from 'node:crypto';
import {Script} from 'node:vm';
import {documentHTML,expectedHash,rowCount} from './compare/navigation-page.mjs';

const main=documentHTML.match(/<main>([\s\S]+?)<\/main>/)[1];
const script=new Script(documentHTML.match(/<script>([\s\S]+?)<\/script>/)[1]);
const text=main.replace(/<[^>]+>/g,'');
const source='http://localhost:31741/trial/1/page';
const timings={fetchStart:1,domainLookupStart:2,domainLookupEnd:3,connectStart:3,connectEnd:5,requestStart:6,responseStart:8};
const next='http://127.0.0.1:31741/trial/2/page';

test('every navigation receives a complete, deterministic source listing',()=>{
  assert.equal(rowCount,1100);
  assert.equal(main.match(/<div class="line">/g).length,rowCount);
  assert.equal(createHash('sha256').update(text).digest('hex'),expectedHash);
  assert.ok(Buffer.byteLength(documentHTML)>=130000 && Buffer.byteLength(documentHTML)<=400000);
  assert.ok(!/https?:\/\/|\bsrc=|\burl\(|content-visibility|animation:/i.test(documentHTML.split('<script>')[0]));
});

// Exercise exactly the code in the HTML. No socket or browser is involved.
async function measure(destination,{ok=true,neverPaint=false}={}) {
  let load,frames=0,retries=0;
  const posts=[],replacements=[],reads=[];
  const location=Object.assign(new URL(source),{replace:url=>replacements.push(url)});
  const document={hidden:false,querySelector(){
    reads.push([frames,retries]);
    return {textContent:text,childElementCount:rowCount,scrollHeight:22000};
  }};
  script.runInNewContext({
    URL,document,location,TextEncoder,crypto:webcrypto,innerWidth:1195,innerHeight:859,devicePixelRatio:1,
    addEventListener(name,callback){if(name==='load')load=callback;},
    requestAnimationFrame(callback){frames++;callback();},
    setTimeout(callback){retries++;callback();},
    performance:{
      getEntriesByName(name,type){
        return !neverPaint && retries && name==='first-contentful-paint' && type==='paint'?[{startTime:27}]:[];
      },
      getEntriesByType(name){
        return name==='navigation'?[{loadEventEnd:retries>=2?32:0,...timings,type:'navigate',name:source}]:[];
      },
    },
    async fetch(url,init){
      posts.push({url:url.href,method:init.method,redirect:init.redirect,body:JSON.parse(init.body)});
      return {ok,text:async()=>destination};
    },
  });
  await load();
  return {posts,replacements,reads,failed:!!document.title};
}

test('the page measures after paint and load, then posts timings without a URL',async()=>{
  const result=await measure(next);
  assert.deepEqual(result.reads,[[2,2]]);
  assert.deepEqual(result.replacements,[next]);
  assert.deepEqual(result.posts,[{url:'http://localhost:31741/trial/1/report',method:'POST',redirect:'error',body:{
    viewport:[1195,859,1],hidden:false,rows:rowCount,contentHeight:22000,
    nav:{...timings,loadEventEnd:32,type:'navigate'},fcpMs:27,paintCount:1,hash:expectedHash,
  }}]);
});

test('an empty reply ends the run and failures or off-fixture redirects stop navigation',async()=>{
  const done=await measure('');
  assert.equal(done.failed,false);
  assert.deepEqual(done.replacements,[]);
  for(const url of ['https://localhost:31741/', 'http://localhost:31742/', 'http://localhost.invalid:31741/',
    'http://user@localhost:31741/', 'invalid']) {
    const result=await measure(url);
    assert.ok(result.failed);
    assert.deepEqual(result.replacements,[]);
  }
  assert.deepEqual((await measure(next,{ok:false})).replacements,[]);
  const missing=await measure(next,{neverPaint:true});
  assert.ok(missing.failed);
  assert.deepEqual(missing.posts,[]);
  assert.deepEqual(missing.reads,[]);
});

import {validate} from './compare/desktop-navigation.mjs';

test('reject incomplete responses, missing content and impossible timings',()=>{
  const bytes=Buffer.byteLength(documentHTML);
  const valid={hash:expectedHash,rows:rowCount,contentHeight:22000,paintCount:1,fcpMs:100,
    nav:{...timings,type:'navigate',responseEnd:9,domInteractive:48,domContentLoadedEventEnd:59,loadEventEnd:61,
      encodedBodySize:bytes,decodedBodySize:bytes,transferSize:bytes+120}};
  assert.equal(validate(valid).afterResponseMs,92);
  for(const changes of [{encodedBodySize:1},{connectStart:-1},{connectEnd:Infinity},
    {domainLookupEnd:10},{domainLookupStart:undefined},{responseStart:22},{type:'reload'}])
    assert.throws(()=>validate({...valid,nav:{...valid.nav,...changes}}));
  for(const changes of [{fcpMs:0},{fcpMs:3},{hash:'unexpected'},{rows:1099},{paintCount:0}])
    assert.throws(()=>validate({...valid,...changes}));
});
