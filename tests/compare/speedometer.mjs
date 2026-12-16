// Run the pinned WebKit release locally. Only its packaged static assets
// enter the fixture. No package manager or upstream build script is run.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,readdir,readFile,writeFile} from 'node:fs/promises';
import {extname,join,relative} from 'node:path';
import {median} from './results.mjs';

const revision='1386415be8fef2f6b6bbdbe1828872471c5d802a';
const digest='cfefa818d7789ed2f2b9f3f1bf608cc35e4e8241489eef47049296ce92791313';
const types={'.html':'text/html;charset=utf-8','.js':'text/javascript','.mjs':'text/javascript',
  '.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon',
  '.json':'application/json','.csv':'text/csv','.tsv':'text/tab-separated-values','.txt':'text/plain'};

export function assetType(path) {
  // Perf-Dashboard fetches captured JSON responses named like API routes.
  if(path.startsWith('/resources/perf.webkit.org/public/api/')) return 'application/json';
  return types[extname(path)];
}

export async function speedometerFiles(work,cache='.build/compare') {
  await mkdir(cache,{recursive:true});
  const path=join(cache,'speedometer-3.1.tar.gz');
  const local=await readFile(path).catch(e=>{if(e.code!=='ENOENT') throw e;});
  const archive=local??execFileSync('curl',['-fsS','--proto','=https','--retry','2','--max-time','120',
    'https://codeload.github.com/WebKit/Speedometer/tar.gz/'+revision],{maxBuffer:16*1024*1024});
  assert.equal(createHash('sha256').update(archive).digest('hex'),digest,'Incorrect Speedometer archive');
  if(!local) await writeFile(path,archive);
  const root=join(work,'speedometer');
  await mkdir(root);
  execFileSync('tar',['-xzf','-','-C',root,'--strip-components','1',
    ...['index.html','resources','LICENSE'].map(f=>'Speedometer-'+revision+'/'+f)],{input:archive});
  const files=new Map();
  for(const file of await readdir(root,{withFileTypes:true,recursive:true})) {
    if(!file.isFile()) continue;
    const source=join(file.parentPath,file.name);
    const key='/'+relative(root,source);
    const type=assetType(key);
    if(type) files.set(key,{type,body:await readFile(source)});
  }
  // Preserve the released tests, timing code and configuration. The driver
  // only presses Start and reads the resulting summary.
  const index=files.get('/index.html');
  index.body=index.body.toString().replace('</head>','<script defer src="drive.js"></script></head>');
  files.set('/drive.js',{type:'text/javascript',body:await readFile(new URL('speedometer.js',import.meta.url))});
  return files;
}

export function serveAsset(files,path) {
  const key=path.split('?')[0];
  return files.get(key.endsWith('/')?key+'index.html':key);
}

// Default suite order from release/3.1. The two editor suites each have
// two steps. All others have three, for 58 steps per iteration.
export const suites=[
  'TodoMVC-JavaScript-ES5','TodoMVC-JavaScript-ES6-Webpack-Complex-DOM',
  'TodoMVC-WebComponents','TodoMVC-React-Complex-DOM','TodoMVC-React-Redux',
  'TodoMVC-Backbone','TodoMVC-Angular-Complex-DOM','TodoMVC-Vue','TodoMVC-jQuery',
  'TodoMVC-Preact-Complex-DOM','TodoMVC-Svelte-Complex-DOM','TodoMVC-Lit-Complex-DOM',
  'NewsSite-Next','NewsSite-Nuxt','Editor-CodeMirror','Editor-TipTap',
  'Charts-observable-plot','Charts-chartjs','React-Stockcharts-SVG','Perf-Dashboard',
];

export function checkSpeedometer({valid,completed,scores}) {
  assert.ok(valid && completed===580 && scores.length===10,'Incomplete Speedometer run');
  let sum=0;
  for(const {score,times} of scores) {
    assert.deepEqual(Object.keys(times),suites,'The default suite changed');
    let product=1;
    for(const name of suites) {
      const [ms,steps]=times[name];
      assert.equal(steps,name.startsWith('Editor-')?2:3);
      assert.ok(Number.isFinite(ms) && ms>0,'Missing suite timing');
      product*=ms;
    }
    assert.ok(Number.isFinite(score) && Math.abs(1000/product**(1/suites.length)-score)<1e-6,
      'Score disagrees with suite timings');
    sum+=score;
  }
  return {score:sum/scores.length,editorMs:median(scores.map(x=>x.times['Editor-CodeMirror'][0]))};
}
