// A single-use loopback page for someone at the Mac. No browser launch,
// device access in Node or endpoint to receive a result.
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';

function integrity(html,tag) {
  const blocks=[...html.matchAll(new RegExp('<'+tag+'>([\\s\\S]*?)</'+tag+'>','g'))];
  if(blocks.length!==1)throw Error('Expected one inline '+tag);
  return "'sha256-"+createHash('sha256').update(blocks[0][1]).digest('base64')+"'";
}

export async function callCheck() {
  const page=(await readFile(new URL('../tests/call-check.html',import.meta.url),'utf8')).replaceAll('\r\n','\n');
  const path='/'+randomBytes(20).toString('hex');
  const headers={
    'Content-Type':'text/html; charset=utf-8',
    'Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; "+
      "connect-src 'none'; style-src "+integrity(page,'style')+'; script-src '+integrity(page,'script'),
    'Permissions-Policy':'camera=(self), microphone=(self), display-capture=(self), geolocation=()',
    'Referrer-Policy':'no-referrer',
    'Cross-Origin-Opener-Policy':'same-origin',
    'X-Content-Type-Options':'nosniff',
    'Connection':'close',
  };
  let served=false;
  const server=createServer({requestTimeout:5000,headersTimeout:5000},(request,response)=>{
    if(served || request.method!=='GET' || request.url!==path ||
       request.headers.host!=='127.0.0.1:'+request.socket.localPort ||
       request.headers['sec-fetch-dest']!=='document') {
      response.writeHead(404,{'Cache-Control':'no-store','Connection':'close'}).end();
      return;
    }
    served=true;
    response.writeHead(200,headers).end(page);
    server.close();
  });
  server.setTimeout(5000);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const close=()=>{
    server.close();
    server.closeAllConnections();
  };
  const expiry=setTimeout(close,120000);
  server.once('close',()=>clearTimeout(expiry));
  return {url:'http://127.0.0.1:'+server.address().port+path,close};
}

if(resolve(process.argv[1]??'')===import.meta.filename) {
  if(process.argv.length!==2)throw Error('Usage: node scripts/call-check.mjs');
  const {url}=await callCheck();
  console.log('Open this one-use address in Browsy within two minutes. Press Control-C to cancel.');
  console.log(url);
}
