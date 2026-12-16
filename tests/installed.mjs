// An explicit, opt-in check of the installed app through Launch Services.
// This never runs under make verify, which only uses temporary profiles.
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {renderCheck} from './e2e/render-check.mjs';

const app=join(homedir(),'Applications/Browsy.app');
execFileSync('codesign',['--verify','--strict','--deep','-R=identifier "com.browsy.desktop"',app]);
const page='/'+randomBytes(16).toString('hex');
const reply='/'+randomBytes(16).toString('hex');
const ready=Promise.withResolvers();
let start,requested=false;
const site=createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  if(req.method==='GET' && req.url===page) {
    requested=true;
    console.log('✓ Installed app requested the test page in '+Math.round(performance.now()-start)+' ms');
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(renderCheck(reply,{close:true}));
  } else if(requested && req.method==='POST' && req.url===reply) {
    res.writeHead(200,{'Content-Type':'text/plain'}).end('Browsy',()=>ready.resolve(true));
  } else res.writeHead(404).end();
});
site.listen(0,'127.0.0.1');
await once(site,'listening');
try {
  start=performance.now();
  execFileSync('open',['-a',app,'http://127.0.0.1:'+site.address().port+page],{timeout:10000});
  if(await Promise.race([ready.promise,delay(30000,false,{ref:false})])) {
    console.log('✓ Normal launch passed JavaScript, CSS Grid, WebGL 2 pixel and fetch checks');
    await delay(350);
  } else {
    console.error(requested ? 'The page opened but rendering did not finish. Check the Browsy tab.' :
      'No page load. Check the Mac for a Browsy Keychain prompt before retrying.');
    process.exitCode=1;
  }
} finally {
  site.close();
  site.closeAllConnections();
}
