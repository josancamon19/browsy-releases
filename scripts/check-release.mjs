import {createHash} from 'node:crypto';
import {realpathSync} from 'node:fs';

const releases='https://api.github.com/repos/josancamon19/browsy-releases/releases';
const image='Browsy-arm64.dmg';

export function downloadDigest(proof,expected) {
  const hash=typeof proof==='string' && proof.slice(0,64);
  if(!hash || !/^[0-9a-f]{64}$/.test(hash) || proof!==hash+'  '+image+'\n')
    throw Error('Invalid Browsy download checksum');
  if(expected!==undefined && expected!==hash)
    throw Error('Website checksum does not match the release asset');
  return hash;
}

function version(tag) {
  const match=typeof tag==='string' && /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.exec(tag);
  if(!match)throw Error('Expected a Browsy tag in the form vX.Y.Z');
  return match.slice(1).map(BigInt);
}

function checkRetry(release,digest,channel) {
  const checksum=createHash('sha256').update(digest+'  '+image+'\n').digest('hex');
  if(release.prerelease!==(channel==='local'))throw Error('This release already has a different channel');
  for(const [name,hash] of [[image,digest],[image+'.sha256',checksum]]) {
    const asset=release.assets.find(a=>a.name===name);
    if(asset?.state!=='uploaded' || asset.digest!=='sha256:'+hash)
      throw Error('Cannot retry this release with missing or different public assets');
  }
}

export async function checkRelease(tag,digest,channel,request=fetch,token) {
  const candidate=version(tag);
  let previous='',latest;
  if(!/^[0-9a-f]{64}$/.test(digest) || !['local','notarized'].includes(channel))throw Error('Invalid release inputs');
  // /latest excludes test builds. The list is ordered by date. Keep the
  // destination fixed and never follow a response URL with the job token.
  const headers={Accept:'application/vnd.github+json','User-Agent':'Browsy-release-check'};
  if(token)headers.Authorization='Bearer '+token;
  for(let page=1;;page++) {
    const response=await request(releases+'?per_page=100&page='+page,{
      headers,credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)
    });
    if(!response.ok)throw Error('Cannot check public Browsy releases. GitHub returned HTTP '+response.status);
    const entries=await response.json();
    if(!Array.isArray(entries))throw Error('Invalid public release list');
    for(const release of entries) {
      if(release.draft===true)continue;
      if(release.draft!==false)throw Error('Invalid public release metadata');
      const published=version(release.tag_name);
      const index=published.findIndex((part,i)=>part!==candidate[i]);
      if(index<0)checkRetry(release,digest,channel);
      else if(published[index]>candidate[index])
        throw Error('Refusing to replace '+release.tag_name+' with older release '+tag);
      else {
        // Publication order can differ from version order. During a retry
        // the candidate itself may already be listed.
        const delta=latest && published.findIndex((part,i)=>part!==latest[i]);
        if(!latest || (delta>=0 && published[delta]>latest[delta])) {
          latest=published;
          previous=release.tag_name;
        }
      }
    }
    if(entries.length<100)return previous;
  }
}

if(process.argv[1] && realpathSync(process.argv[1])===import.meta.filename) {
  if(process.argv.length!==5)throw Error('Usage: check-release.mjs TAG SHA256 CHANNEL');
  const [tag,digest,channel]=process.argv.slice(2);
  console.log(await checkRelease(tag,digest,channel,fetch,process.env.BROWSY_RELEASE_READ_TOKEN));
}
