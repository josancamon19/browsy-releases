import {lookup} from 'node:dns/promises';
import {BlockList} from 'node:net';

// A local site blocker can return a loopback IPv4 address alongside a
// public IPv6 result. Never exercise an unrelated local service in a
// public-site test or route around the user's choice. DNS errors propagate.
const local=new BlockList();
local.addSubnet('127.0.0.0',8);
local.addAddress('0.0.0.0');
local.addAddress('::1','ipv6');
local.addAddress('::','ipv6');

export async function hasLocalMapping(hostname,resolve=lookup) {
  const addresses=await resolve(hostname,{all:true});
  return addresses.some(({address,family})=>local.check(address,family===6?'ipv6':'ipv4'));
}

export async function publicTarget(name,hostname) {
  if (!await hasLocalMapping(hostname)) return true;
  console.warn('SKIP',name,'because macOS maps',hostname,'to a local or unspecified address');
  return false;
}
