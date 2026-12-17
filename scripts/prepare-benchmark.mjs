import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {lstat,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {assets} from '../tests/compare/assets.mjs';
import {comparisonRelease,hostedViewer,measuredRelease} from './comparison-view.mjs';
import {codingCopy,engineCopy,siteRepeatCopy} from './performance-site.mjs';

async function compiler() {
  const cache='.build/compare';
  const files=await assets(cache,'typescript');
  // The benchmark fixture extracts just the compiler. Pin the archive again
  // before extracting the two notices that accompany the public copy.
  const input=await readFile(join(cache,'typescript-5.9.3.tgz'));
  const sha512='jl1vZzPDinLr9eUt3J/t7V6FgNEw9QjvBPdysz9KfQDD41fQrC2Y4vKQdiaUpFT4bXlb1RHhLpp8wtm6M5TgSw==';
  if(createHash('sha512').update(input).digest('base64')!==sha512)throw Error('Invalid TypeScript archive');
  const notice=name=>execFileSync('tar',['-xzOf','-','package/'+name],{input});
  return {script:files.get('/typescript.js'),license:notice('LICENSE.txt'),thirdParty:notice('ThirdPartyNoticeText.txt')};
}

export function versionedIcons(html,version) {
  if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Invalid browser version');
  return html.replaceAll('"/browsy.png"','"/browsy.png?v='+version+'"');
}

export async function prepareTrials(report,version=process.env.BROWSY_VERSION) {
  // The icon follows the download. The trial labels must match /performance.
  if(comparisonRelease(report.revision,report.browsers?.[0]?.version)!==measuredRelease)
    throw Error('Trials must match the measured revision and engine on the performance page');
  const files=await hostedViewer(report);
  files['index.html']=versionedIcons(files['index.html'],version);
  return files;
}

// The reports share the same viewer script and stylesheet. Keep their
// source checks and workloads independent, just as on the performance page.
export async function prepareEnginePage(report,version=process.env.BROWSY_VERSION) {
  engineCopy(report);
  const files=await hostedViewer(report);
  return versionedIcons(files['index.html'],version);
}

export async function prepareSiteRepeatPage(report,version=process.env.BROWSY_VERSION) {
  siteRepeatCopy(report);
  const files=await hostedViewer(report);
  return versionedIcons(files['index.html'],version);
}

export async function prepareCodingPage(report,version=process.env.BROWSY_VERSION) {
  codingCopy(report);
  const files=await hostedViewer(report);
  return versionedIcons(files['index.html'],version);
}

export async function prepareBenchmark(root,load=compiler,version=process.env.BROWSY_VERSION) {
  if(!(await lstat(root)).isDirectory())throw Error('Expected a staged Hosting directory');
  const dir=join(root,'benchmark');
  await mkdir(dir);
  try {
    const {script,license,thirdParty}=await load();
    const write=async(name,data)=>{
      if(!data?.length)throw Error('Missing benchmark file '+name);
      await writeFile(join(dir,name),data,{flag:'wx'});
    };
    // The internal page sends results to its test harness. Ship only its worker.
    for(const [name,path] of [
      ['index.html','web/benchmark.html'],['benchmark.css','web/benchmark.css'],
      ['benchmark.js','web/benchmark.js'],['worker.js','tests/compare/worker.js']
    ]) {
      const source=new URL('../'+path,import.meta.url);
      if(!(await lstat(source)).isFile())throw Error('Expected a regular file for '+name);
      await write(name,name==='index.html'?versionedIcons(await readFile(source,'utf8'),version):await readFile(source));
    }
    await write('typescript.js',script);
    await write('LICENSE.txt',license);
    await write('ThirdPartyNoticeText.txt',thirdParty);
  } catch(error) {
    await rm(dir,{recursive:true,force:true});
    throw error;
  }
}

if(process.argv[1] && realpathSync(process.argv[1])===import.meta.filename) {
  if(process.argv.length!==3)throw Error('Usage: node scripts/prepare-benchmark.mjs HOSTING_ROOT');
  const root=process.argv[2];
  await prepareBenchmark(root);
  const files=await prepareTrials(JSON.parse(await readFile('docs/comparison-trials.json','utf8')));
  const dir=join(root,'trials');
  await mkdir(dir);
  for(const [name,data] of Object.entries(files))await writeFile(join(dir,name),data,{flag:'wx'});
  for(const [route,report,render] of [
    ['engines','docs/comparison-engines.json',prepareEnginePage],
    ['sites','docs/comparison-repeat.json',prepareSiteRepeatPage],
    ['coding','docs/comparison-coding.json',prepareCodingPage],
  ]) {
    const trials=JSON.parse(await readFile(report,'utf8'));
    await mkdir(join(dir,route));
    await writeFile(join(dir,route,'index.html'),await render(trials),{flag:'wx'});
  }
}
