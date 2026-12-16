import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {assets} from './assets.mjs';
import {median} from './results.mjs';

export async function compilerFiles() {
  const files=await assets('.build/compare','typescript');
  files.set('/worker.js',await readFile(new URL('worker.js',import.meta.url)));
  files.set('/page.js',await readFile(new URL('compiler.js',import.meta.url)));
  return files;
}

export function checkCompilation({outputs,frames,progress}) {
  assert.equal(outputs.length,180);
  const times=outputs.map(r=>r.ms);
  assert.ok(times.every(ms=>Number.isFinite(ms) && ms>0));
  assert.ok(frames.length>20 && frames.every(ms=>Number.isFinite(ms) && ms>=0),'No page animation');
  assert.deepEqual(progress,Array.from({length:30},(_,i)=>6*(i+1)),'Compiler progress updates differ');
  // Each pass emits all 36 variants of the same module and their source maps.
  for(let i=0;i<outputs.length;i+=36) {
    const hashes=outputs.slice(i,i+36).map(r=>r.hash).join('');
    assert.equal(createHash('sha256').update(hashes).digest('hex'),
      'ec519504319ed4218b852740cb8bcf7eddfd6f98ab7ac4f03e6e7724e49189ae','Compiler output differs');
  }
  return {compileMs:median(times),p95FrameMs:frames.toSorted((a,b)=>a-b)[Math.ceil(frames.length*.95)-1]};
}
