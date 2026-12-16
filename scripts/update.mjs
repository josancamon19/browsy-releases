// User-invoked only. This app does not run the upstream product's updater.
// A candidate is built and tested before it replaces the checked-in engine pin.
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const upstream='https://github.com/brave/brave-browser/releases/download/';
const file='Brave-Browser-arm64.dmg';

function version(tag) {
  if(typeof tag!=='string' || !/^v[0-9]{1,8}\.[0-9]{1,8}\.[0-9]{1,8}$/.test(tag))
    throw Error('Unrecognized release name');
  return tag.slice(1).split('.').map(Number);
}

export function candidate(current, release) {
  if(release.draft!==false || release.prerelease!==false) throw Error('Expected a stable release');
  const old=version(current.release), latest=version(release.tag_name);
  const dmg=release.assets?.find(a=>a.name===file);
  if (!dmg || dmg.state!=='uploaded' || dmg.browser_download_url!==upstream+release.tag_name+'/'+file ||
      !/^sha256:[0-9a-f]{64}$/.test(dmg.digest)) throw Error('Missing verified Apple silicon release metadata');
  const sha256=dmg.digest.slice(7);
  for(let i=0;i<3;i++) {
    if(latest[i]<old[i]) throw Error('Refusing to downgrade the engine');
    if(latest[i]>old[i]) return {release:release.tag_name,sha256};
  }
  if(current.sha256!==sha256) throw Error('The published digest changed for the same release');
  return null;
}

function run(command,args,options={}) {
  const result=spawnSync(command,args,{stdio:'inherit',...options});
  if(result.status!==0) throw result.error ?? Error(command+' failed');
}

async function main() {
  process.chdir(fileURLToPath(new URL('../',import.meta.url)));
  const apply=process.argv[2]==='--apply';
  const original=await readFile('engine.json','utf8');
  const current=JSON.parse(original);
  const response=await fetch('https://api.github.com/repos/brave/brave-browser/releases/latest',{
    headers:{Accept:'application/vnd.github+json','User-Agent':'Browsy-version-check'},
    redirect:'error',signal:AbortSignal.timeout(15000)
  });
  if(!response.ok) throw Error('GitHub returned HTTP '+response.status);
  const next=candidate(current,await response.json());
  if(!next) {
    console.log('Engine pin is current ('+current.release+').');
    // A running app can block installation after the pin advances. On a
    // retry, report both copies. The staged build may have changed since.
    if(apply) run('./browsy',['--status']);
    return;
  }
  console.log('Available engine update from '+current.release+' to '+next.release+'.');
  if(!apply) { console.log('Quit Browsy, then use make update to verify and install.');return; }
  await mkdir('.build',{recursive:true});
  const work=await mkdtemp(resolve('.build/update.'));
  try {
    const staged=join(work,'engine.json');
    await writeFile(staged,JSON.stringify(next,null,2)+'\n',{flag:'wx'});
    run('make',['verify'],{env:{...process.env,BROWSY_CANDIDATE:staged}});
    if(await readFile('engine.json','utf8')!==original) throw Error('engine.json changed while testing');
    await rename(staged,'engine.json');
    console.log('Verified the new pin. To retry installation later use make install.');
    run('./scripts/install.sh',[]);
  } finally { await rm(work,{recursive:true,force:true}); }
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
