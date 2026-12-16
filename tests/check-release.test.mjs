import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {checkRelease,downloadDigest} from '../scripts/check-release.mjs';

const hash=text=>createHash('sha256').update(text).digest('hex');
const digest=hash('disk image');
const image='Browsy-arm64.dmg';
const asset=(name,sha)=>({name,state:'uploaded',digest:'sha256:'+sha});
const release=tag_name=>({
  tag_name,draft:false,prerelease:true,immutable:true,
  assets:[asset(image,digest),asset(image+'.sha256',hash(digest+'  '+image+'\n'))]
});
const page=entries=>({ok:true,json:async()=>entries});
const check=(tag,entries,channel='local')=>checkRelease(tag,digest,channel,async()=>page(entries));

test('a website checksum must match the GitHub asset when the tag is pinned',()=>{
  const line=digest+'  '+image+'\n';
  assert.equal(downloadDigest(line),digest);
  assert.equal(downloadDigest(line,digest),digest);
  assert.throws(()=>downloadDigest(line,hash('different image')),/does not match/);
  assert.throws(()=>downloadDigest(line,''),/does not match/);
  for(const invalid of [line.trim(),line+line,line+'\n',line.replace(image,'another.dmg'),
    line.replace(digest,digest.toUpperCase()),' '+line,null]) {
    assert.throws(()=>downloadDigest(invalid,digest),/Invalid/);
  }
});

test('the first release and numeric upgrades can publish',async()=>{
  await check('v0.1.0',[]);
  await check('v0.1.10',[release('v0.1.9'),{...release('v1.0.0'),draft:true}]);
  await check('v1.0.0',[release('v0.99.99')]);
  await check('v1.10.0',[release('v1.9.99')]);
});

test('the upgrade starts from the newest older public release, including pre-releases and retries',async()=>{
  assert.equal(await check('v0.1.0',[]),'');
  assert.equal(await check('v0.1.0',[release('v0.1.0')]),'');
  const entries=[
    {...release('v5.0.0'),draft:true},release('v0.4.10'),release('v0.4.11'),
    {...release('v0.4.9'),prerelease:false},release('v0.3.101'),
  ];
  assert.equal(await check('v0.4.11',entries),'v0.4.10');
  assert.equal(await check('v0.4.12',entries.reverse()),'v0.4.11');
  let calls=0;
  assert.equal(await checkRelease('v1.1.0',digest,'local',async()=>page(
    ++calls===1?Array.from({length:100},()=>release('v0.9.0')):[release('v1.0.8')]
  )),'v1.0.8');
  assert.equal(calls,2);
});

test('only an explicit CI token is sent to the fixed, non-redirecting release endpoint',async()=>{
  let called=0;
  await checkRelease('v0.1.4',digest,'local',async(url,options)=>{
    assert.equal(url,'https://api.github.com/repos/josancamon19/browsy-releases/releases?per_page=100&page='+(++called));
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.equal(new Headers(options.headers).get('authorization'),'Bearer test-only');
    return page(called===1?Array.from({length:100},()=>release('v0.1.1')):[]);
  },'test-only');
  assert.equal(called,2);
});

test('an older draft cannot replace a newer release, including a prerelease on a later page',async()=>{
  let calls=0;
  await assert.rejects(checkRelease('v0.1.9',digest,'local',async(url,options)=>{
    assert.equal(url,'https://api.github.com/repos/josancamon19/browsy-releases/releases?per_page=100&page='+(++calls));
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.equal(new Headers(options.headers).has('authorization'),false);
    return page(calls===1?[release('v0.1.9'),...Array.from({length:99},(_,i)=>release('v0.0.'+i))]:[release('v0.1.10')]);
  }),/Refusing to replace v0\.1\.10/);
  assert.equal(calls,2);
  await assert.rejects(check('v0.99.99',[{...release('v1.0.0'),prerelease:false}]),/older release/);
});

test('an immutable public release permits only an identical retry',async()=>{
  const tag='v1.2.3';
  await check(tag,[release(tag)]);
  await check(tag,[{...release(tag),prerelease:false}],'notarized');
  await assert.rejects(check(tag,[release(tag)],'notarized'),/different channel/);
  for(const index of [0,1]) {
    const published=release(tag);
    published.assets[index].digest='sha256:'+hash('different');
    await assert.rejects(check(tag,[published]),/different public assets/);
    published.assets.splice(index,1);
    await assert.rejects(check(tag,[published]),/missing/);
  }
});

test('malformed tags and unavailable public release data block publication',async()=>{
  for(const invalid of ['1.2.3','v1.02.3','v1.2','v1.2.3-beta','v1.2.3.4']) {
    await assert.rejects(check(invalid,[]),/Browsy tag/);
    await assert.rejects(check('v1.2.3',[release(invalid)]),/Browsy tag/);
  }
  await assert.rejects(check('v1.2.3',{}),/Invalid public release list/);
  await assert.rejects(checkRelease('v1.2.3',digest,'local',async()=>({ok:false,status:403})),/HTTP 403/);
});
