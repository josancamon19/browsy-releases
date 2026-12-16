import {createHash} from 'node:crypto';
import {realpathSync} from 'node:fs';

const releases='https://api.github.com/repos/josancamon19/browsy-releases/releases';
const image='Browsy-arm64.dmg';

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

export async function checkRelease(tag,digest,channel,request=fetch) {
  const candidate=version(tag);
  if(!/^[0-9a-f]{64}$/.test(digest) || !['local','notarized'].includes(channel))throw Error('Invalid release inputs');
  // /latest excludes test builds. Read every page anonymously and never follow
  // a URL from a response. The release list is ordered by date, not version.
  for(let page=1;;page++) {
    const response=await request(releases+'?per_page=100&page='+page,{
      headers:{Accept:'application/vnd.github+json','User-Agent':'Browsy-release-check'},
      credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)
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
    }
    if(entries.length<100)return;
  }
}

if(process.argv[1] && realpathSync(process.argv[1])===import.meta.filename)
  await checkRelease(...process.argv.slice(2));
