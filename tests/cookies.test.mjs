import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCookies,importSites,writeCookies} from '../extension/cookies.js';

const item={name:'mode',value:'sample',domain:'.example.test',path:'/x',secure:true,expirationDate:8000};
test('JSON import preserves site, path, secure, partition and expiration fields',()=>{
  const valid={...item, httpOnly:true, hostOnly:false,sameSite:'None',
    partitionKey:{topLevelSite:'https://example.test',hasCrossSiteAncestor:true}};
  const {records,skipped}=parseCookies(JSON.stringify({cookies:[valid,{...item,expirationDate:100}]}),200);
  assert.equal(skipped,1);
  const {hostOnly,...properties}=valid;
  assert.deepEqual(records,[{host:'example.test',origin:'https://example.test/*',
    details:{...properties,sameSite:'no_restriction',url:'https://example.test/x'}}]);
});

test('cookie lookup follows the path without widening the selected host or collapsing segments',()=>{
  const paths=['/','/private','/a%20b/','//other.test/profile','/a/../private','/x?y','/x#y','/a\\b'];
  const {records,skipped}=parseCookies(JSON.stringify(paths.map(path=>({...item,path}))),100);
  assert.equal(skipped,4);
  assert.deepEqual(records.map(({details})=>details.url),paths.slice(0,4).map(p=>'https://example.test'+p));
  assert.ok(records.every(r=>r.origin==='https://example.test/*' && new URL(r.details.url).hostname==='example.test'));
});

test('Netscape format handles HttpOnly and host-only sessions',()=>{
  const {records,skipped}=parseCookies('# Netscape HTTP Cookie File\r\n#HttpOnly_.example.test\tTRUE\t/\tTRUE\t0\tlang\ten\r\nlocalhost\tFALSE\t/\tFALSE\t0\tx\t\r\n');
  assert.equal(skipped,0);
  assert.equal(records.length,2);
  assert.equal(records[0].details.httpOnly,true);
  assert.equal(records[0].details.domain,'.example.test');
  assert.equal(records[1].details.domain,undefined);
  assert.equal(records[1].details.expirationDate,undefined);
  assert.equal(records[1].details.value,'');
});

test('Netscape session exports can leave the expiry column empty',()=>{
  const {records,skipped}=parseCookies([
    '# Netscape HTTP Cookie File',
    'example.invalid\tFALSE\t/\tFALSE\t\tsample\ttest',
    'example.invalid\tFALSE\t/\tFALSE\tsample\ttest',
    'example.invalid\tFALSE\t/\tFALSE\t \tsample\ttest',
    'example.invalid\tFALSE\t/\tFALSE\t1\tsample\ttest',
  ].join('\n'),100);
  assert.equal(skipped,3);
  assert.equal(records.length,1);
  assert.equal(records[0].details.name,'sample');
  assert.equal(records[0].details.expirationDate,undefined);
});

test('no widening on malformed domains, paths, cookies or partitions',()=>{
  const bad=[{domain:'*'},{domain:'evil.test/@good.test'},{domain:'ex%20ample.test'},
    {domain:'one.test:80'},{domain:'...local'},{domain:'127.1'},{domain:'com'},{path:'garbage'},
    {name:'bad;value'},{name:'__Host-ID',hostOnly:false},{name:'__Secure-x',secure:false},
    {value:'foo\nbar'}, {expirationDate:'forever'},{secure:'false'},{httpOnly:'no'},
    {sameSite:'bogus'},{sameSite:'none',secure:false},{partitionKey:{}},{partitionKey:{topLevelSite:'file:///tmp/'}}];
  const {records,skipped}=parseCookies(JSON.stringify(bad.map(b=>({...item,...b}))),100);
  assert.equal(skipped,bad.length);
  assert.equal(records.length,0);
  assert.throws(()=>parseCookies('[{"secret":"do not emit"'),/^Error: Could not parse this JSON file\.$/);
});

test('cookies that expire during review are never submitted to the browser',async()=>{
  const now=Date.now()/1000;
  const {records}=parseCookies(JSON.stringify([
    {...item,expirationDate:now-10},
    {...item,name:'session',session:true},
  ]),now-20);
  assert.equal(records.length,2);
  const submitted=[];
  const result=await writeCookies(records,async details=>{submitted.push(details.name);return details;});
  assert.deepEqual(submitted,['session']);
  assert.deepEqual(result,{imported:1,failed:1});
});

test('only approved sites are requested and permissions are released after a failed write',async()=>{
  const current={...item,expirationDate:Date.now()/1000+3600};
  const records=parseCookies(JSON.stringify([current,{...current,name:'two'}])).records;
  let grant,release;
  const api={permissions:{request:async a=>{grant=a;return true;},remove:async a=>{release=a;}},
    cookies:{set:async c=>{if(c.name==='two')throw new Error('rejected');return c;}}};
  assert.deepEqual(await importSites(records,api),{imported:1,failed:1});
  assert.deepEqual(grant,{permissions:['cookies'],origins:['https://example.test/*']});
  assert.deepEqual(release,grant);
  api.permissions.request=async()=>false;
  await assert.rejects(()=>importSites(records,api),/declined/);
  await assert.rejects(()=>importSites([],api),/Select/);
  assert.deepEqual(await writeCookies(records,async()=>null),{imported:0,failed:2});
});
