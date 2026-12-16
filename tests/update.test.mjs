import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {candidate} from '../scripts/update.mjs';

const pin={release:'v1.99.9',sha256:'a'.repeat(64)};
function fixture(tag=pin.release) {
  const name='Brave-Browser-arm64.dmg';
  const url='https://github.com/brave/brave-browser/releases/download/'+tag+'/'+name;
  return {draft:false,prerelease:false,tag_name:tag,assets:[{name,state:'uploaded',browser_download_url:url,digest:'sha256:'+pin.sha256}]};
}
test('selects a newer stable Apple silicon engine with a published SHA-256',()=>{
  assert.equal(candidate(pin,fixture()),null);
  const release=fixture('v1.100.0');
  const sha256='b'.repeat(64);
  release.assets[0].digest='sha256:'+sha256;
  assert.deepEqual(candidate(pin,release),{release:'v1.100.0',sha256});
});
test('rejects unexpected or changed upstream assets and downgrades',()=>{
  for(const tag of ['v1.98.25','v1.99.8','../../test','v2.0.0-beta','v1.0.x']) {
    assert.throws(()=>candidate(pin,fixture(tag)));
  }
  for (const change of [{prerelease:true},{draft:true},{assets:[]}]) {
    assert.throws(()=>candidate(pin,{...fixture(),...change}));
  }
  for(const change of [{browser_download_url:'https://example.test/file'},{digest:null},
                         {digest:'sha256:'+'b'.repeat(64)},{state:'pending'}]) {
    const release=fixture();
    Object.assign(release.assets[0],change);
    assert.throws(()=>candidate(pin,release));
  }
});

test('retrying an update with a current pin reports the local status without installing',async t=>{
  const root=await mkdtemp(join(tmpdir(),'browsy-update.'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'scripts'));
  await copyFile(new URL('../scripts/update.mjs',import.meta.url),join(root,'scripts/update.mjs'));
  await writeFile(join(root,'engine.json'),JSON.stringify(pin));
  await writeFile(join(root,'upstream.mjs'),`globalThis.fetch=async()=>Response.json(${JSON.stringify(fixture())});`);
  // Only the read-only launcher command exists in this checkout. No browser,
  // installer, build tools or personal profile are available to the test.
  await writeFile(join(root,'browsy'),`#!/bin/sh
[ "$#" = 1 ] && [ "$1" = --status ] || exit 2
echo 'The staged build differs. Quit Browsy before installing.'
`,{mode:0o700});
  const update=(...args)=>spawnSync(process.execPath,['--import','./upstream.mjs','scripts/update.mjs',...args],
    {cwd:root,env:{HOME:root,PATH:root},encoding:'utf8'});
  const check=update();
  assert.equal(check.status,0,check.stderr);
  assert.match(check.stdout,/Engine pin is current/);
  assert.doesNotMatch(check.stdout,/staged build/);
  const retry=update('--apply');
  assert.equal(retry.status,0,retry.stderr);
  assert.match(retry.stdout,/Engine pin is current/);
  assert.match(retry.stdout,/staged build differs.*Quit Browsy/);
  assert.equal(await readFile(join(root,'engine.json'),'utf8'),JSON.stringify(pin));
});
