import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hasLocalMapping} from './e2e/public-host.mjs';

test('a public-site test should never visit a locally redirected target',async()=>{
  const remote={address:'2001:db8::1',family:6};
  const check=(address,family)=>hasLocalMapping('public.example',async(host,options)=>{
    assert.equal(host,'public.example');
    assert.ok(options.all);
    return [remote,{address,family}];
  });
  assert.equal(await check('192.0.2.25',4),false);
  for(const ip of ['127.0.0.1','127.0.1.1','0.0.0.0']) assert.equal(await check(ip,4),true);
  for(const ip of ['::1','::','::ffff:127.0.0.1']) assert.equal(await check(ip,6),true);
  await assert.rejects(hasLocalMapping('public.example',async()=>{throw Error('DNS failed');}),/DNS failed/);
});
