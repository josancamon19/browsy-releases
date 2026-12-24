// Test Chromium's WebAuthn path with disposable authenticators. This never
// consults Apple Passwords, a physical phone or the user's platform key store.
import assert from 'node:assert/strict';
import {createHash,randomBytes,verify} from 'node:crypto';
import {createServer} from 'node:http';
import {fixture,focus,log,visit,withProfile} from './session.mjs';

const nonce=()=>randomBytes(32).toString('base64url');
const decode=value=>Buffer.from(value,'base64url');
const sha256=value=>createHash('sha256').update(value).digest();

function checkResponse(credential,origin,action,challenge) {
  const client=decode(credential.response.clientDataJSON);
  const data=JSON.parse(client);
  assert.equal(data.origin,origin);
  assert.equal(data.type,'webauthn.'+action);
  assert.equal(data.challenge,challenge);
  const auth=decode(credential.response.authenticatorData);
  assert.deepEqual(auth.subarray(0,32),sha256('localhost'));
  assert.equal(auth[32]&5,5,'Expected both user presence and verification');
  return Buffer.concat([auth,sha256(client)]);
}

async function exercise(tab,origin,transport) {
  const attachment=transport==='internal'?'platform':'cross-platform';
  const {authenticatorId}=await tab.send('WebAuthn.addVirtualAuthenticator',{options:{
    protocol:'ctap2',transport,hasResidentKey:true,hasUserVerification:true,
    isUserVerified:true,automaticPresenceSimulation:true
  }});
  const invoke=(method,options)=>tab.evaluate(`(async()=>{
    const publicKey=PublicKeyCredential.parse${method==='create'?'Creation':'Request'}OptionsFromJSON(${JSON.stringify(options)});
    const credential=await navigator.credentials.${method}({publicKey,signal:AbortSignal.timeout(5000)});
    return credential.toJSON();
  })()`,{userGesture:true});
  try {
    const registration={
      challenge:nonce(),rp:{id:'localhost',name:'Local test'},
      user:{id:nonce(),name:'generated-user',displayName:'Test'},
      pubKeyCredParams:[{type:'public-key',alg:-7}],
      authenticatorSelection:{authenticatorAttachment:attachment,residentKey:'required',userVerification:'required'}
    };
    const credential=await invoke('create',registration);
    checkResponse(credential,origin,'create',registration.challenge);
    assert.equal(credential.authenticatorAttachment,attachment);
    await assert.rejects(invoke('create',{...registration,challenge:nonce(),
      excludeCredentials:[{id:credential.id,type:'public-key'}]}),/InvalidStateError/);

    // Omit allowCredentials so the authenticator must discover the account.
    const challenge=nonce();
    const assertion=await invoke('get',{rpId:'localhost',challenge,userVerification:'required'});
    assert.equal(assertion.id,credential.id);
    assert.equal(assertion.response.userHandle,registration.user.id);
    const signed=checkResponse(assertion,origin,'get',challenge);
    const key={key:decode(credential.response.publicKey),format:'der',type:'spki'};
    assert.ok(verify('sha256',signed,key,decode(assertion.response.signature)),
      'Invalid '+transport+' passkey signature');
    log('Verified registration, duplicate rejection and discoverable sign-in with virtual '+transport+' passkey.');
  } finally {
    await tab.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId});
  }
}

const site=createServer((req,res)=>res.writeHead(200,{'Content-Type':'text/html'})
  .end('<!doctype html><title>Passkeys</title>'));
await fixture(site,url=>withProfile(async({start})=>{
  const origin=url.replace('127.0.0.1','localhost');
  const app=await start();
  const tab=await app.page();
  try {
    await visit(tab,origin);
    await focus(tab);
    await tab.send('WebAuthn.enable',{enableUI:false});
    for(const transport of ['internal','hybrid'])await exercise(tab,origin,transport);
    await tab.send('WebAuthn.disable');
  } finally {tab.close();}
}));
