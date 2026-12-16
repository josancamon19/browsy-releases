// Imported exclusively by the separate, loopback-only test extension.
// Its manifest grants 127.0.0.1 for its lifetime. Simulate the site prompt
// boundary and check both the request and release. Tests with --interactive
// instead use the unmodified bundled extension and Chromium permission dialog.
import {importSites as run} from './production-cookies.js';
export {maxFileBytes,parseCookies} from './production-cookies.js';

export async function importSites(records,api) {
  const state=document.body.dataset;
  const expected=JSON.stringify({permissions:['cookies'],origins:['http://127.0.0.1/*']});
  const cookies={async set(details) {
    const saved=await api.cookies.set(details);
    if (details.name==='browsy_session') state.session=String(saved?.session && saved.expirationDate===undefined);
    return saved;
  }};
  return run(records,{cookies,permissions:{
    async request(scope) {
      if (JSON.stringify(scope)!==expected) throw new Error('Unexpected site access');
      state.requested='loopback';
      return api.permissions.contains(scope);
    },
    async remove(scope) {
      if (JSON.stringify(scope)!==expected) throw new Error('Unexpected release');
      state.released='loopback';
      return true;
    }
  }});
}
