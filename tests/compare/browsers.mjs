import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {isAbsolute,join} from 'node:path';

// Both vendors ship ArcCore under the same bundle ID and version. Keep
// separate labels only for the exact signed code measured in each host.
export const frameworkVersion='159.0.8154.59';
export const engineSources=Object.freeze({
  arc:'1.177.0',dia:'1.62.0',
  arcCDHash:'b11ca9a7f98bdd808bda867d50eb6992543c94c317ae6bb4d583070f36d123f4',
  diaCDHash:'6ce64ac568fdb17af4c6dade5b3891a4058470732e8e8d341e746afa5fd4176c',
});

function version(app) {
  return execFileSync('/usr/bin/plutil',['-extract','CFBundleShortVersionString','raw',
    join(app,'Contents/Info.plist')],{encoding:'utf8'}).trim();
}

function frameworkHash(host) {
  const framework=join(host,'Contents/Frameworks/ArcCore.framework');
  const result=spawnSync('/usr/bin/codesign',['-d','--arch','arm64','-vvv',framework],
    {encoding:'utf8',timeout:10000});
  assert.equal(result.status,0,'Cannot read the engine signature');
  const match=result.stderr.match(/^CandidateCDHashFull sha256=([0-9a-f]{64})$/m);
  assert.ok(match,'Missing the full arm64 CodeDirectory hash');
  return match[1];
}

export function comparisonBrowsers(work,requested,env=process.env,read=version,hash=frameworkHash) {
  const browsers=[];
  function add(name,kind,app,file) {
    browsers.push({name,kind,binary:join(app,'Contents/MacOS',file),version:read(app)});
  }
  const chrome='/Applications/Google Chrome.app';
  const arc=join(work,'ArcKit.app');
  add('Browsy','browsy',join(work,'Browsy Comparison.app'),'Browsy');
  if(requested==='engines') {
    const dia=join(work,'DiaKit.app');
    assert.ok(env.BROWSY_COMPARE_DIA && isAbsolute(env.BROWSY_COMPARE_DIA),
      'Use BROWSY_COMPARE_DIA with an absolute Dia.app path');
    const sources={
      arc:read('/Applications/Arc.app'),dia:read(env.BROWSY_COMPARE_DIA),
      arcCDHash:hash(arc),diaCDHash:hash(dia),
    };
    assert.deepEqual(sources,engineSources,'Unexpected browser build or framework identity');
    add('Chrome','chrome',env.BROWSY_COMPARE_CHROME||chrome,'Google Chrome');
    add('ArcCore (engine only)','arc-core',arc,'ArcKit');
    add('Dia (engine only)','arc-core',dia,'ArcKit');
    assert.ok(browsers.slice(2).every(b=>b.version===frameworkVersion),'Unexpected host version');
    return {mode:'compiler',browsers,sources};
  }
  add('Chrome','chrome',chrome,'Google Chrome');
  if(env.BROWSY_COMPARE_CHROME)
    add('Chrome additional','chrome',env.BROWSY_COMPARE_CHROME,'Google Chrome');
  if(env.BROWSY_COMPARE_ARC==='1')add('ArcCore (engine only)','arc-core',arc,'ArcKit');
  return {mode:requested,browsers};
}
