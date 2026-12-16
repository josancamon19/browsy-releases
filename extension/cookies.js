// File import only. There is deliberately no API to enumerate, read or export
// browser cookies. The caller supplies an explicit file and selected sites.
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_COOKIES = 20000;
const sameSite = new Map([
  ['strict','strict'], ['lax','lax'], ['none','no_restriction'],
  ['no_restriction','no_restriction'], ['unspecified','unspecified'],
]);

function parseNetscape(line) {
  const httpOnly = line.startsWith('#HttpOnly_');
  if (httpOnly) line = line.slice('#HttpOnly_'.length);
  const fields=line.split('\t');
  if (fields.length !== 7) return null;
  const [domain, includeSubdomains, path, secure, expires, name, value] = fields;
  // MozillaCookieJar writes an empty expiry column for session cookies.
  if (![secure, includeSubdomains].every(flag => /^(true|false)$/i.test(flag)) || !/^\d*$/.test(expires)) return null;
  return { domain, hostOnly:includeSubdomains.toUpperCase()!=='TRUE', path,
    secure:secure.toUpperCase()==='TRUE', expirationDate:Number(expires),
    session:expires==='' || expires==='0', httpOnly, name, value };
}

function record(input,now) {
  if (!input || typeof input.domain!=='string' || typeof input.name!=='string' ||
      typeof input.value!=='string' || input.name.length+input.value.length>4096) return null;
  if (/[^\x21-\x7e]|[()<>@,;:\\"/\[\]?={}]/.test(input.name) ||
      /[\0-\x1f;\x7f]/.test(input.value)) return null;
  const domain=input.domain.toLowerCase();
  const base=domain.replace(/^\./,'');
  if (!base || base.length>253 || base.split('.').some(part =>
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) return null;
  if (!base.includes('.') && base!=='localhost') return null;
  for (const key of ['hostOnly','secure','httpOnly','session']) {
    if (key in input && typeof input[key]!=='boolean') return null;
  }
  const path=input.path ?? '/';
  if (typeof path!=='string' || !path.startsWith('/') || /[\0-\x1f;\x7f]/.test(path)) return null;
  const hostOnly=input.hostOnly ?? !domain.startsWith('.');
  const secure=!!input.secure;
  if (input.name.startsWith('__Host-') && (!hostOnly || !secure || path!=='/')) return null;
  if (input.name.startsWith('__Secure-') && !secure) return null;
  const protocol=secure?'https:':'http:';
  const site=protocol+'//'+base;
  // Chromium reads a cookie back at the supplied URL before resolving set().
  // A root URL writes /private cookies but returns no matching cookie. Append
  // the actual path without letting a leading "//" replace the selected host.
  const url=site+path;
  try {
    const parsed=new URL(url);
    if (parsed.hostname!==base || parsed.pathname!==path) return null;
  } catch { return null; }
  const policy=sameSite.get(String(input.sameSite ?? 'unspecified').toLowerCase());
  if (!policy || (policy==='no_restriction' && !secure)) return null;
  const details={url, name:input.name, value:input.value, path, httpOnly:!!input.httpOnly, secure, sameSite:policy};
  if (!hostOnly) details.domain='.'+base;
  const expiry=input.expirationDate ?? input.expires;
  if (!input.session && expiry!=null && expiry!==-1 && expiry!==0) {
    if (!Number.isFinite(expiry) || expiry<=now) return null;
    details.expirationDate=expiry;
  }
  if (input.partitionKey!=null) {
    const {topLevelSite,hasCrossSiteAncestor}=input.partitionKey;
    try {
      const site=new URL(topLevelSite);
      if (!secure || !/^https?:$/.test(site.protocol) || site.origin!==topLevelSite) return null;
    } catch {return null;}
    if (hasCrossSiteAncestor!==undefined && typeof hasCrossSiteAncestor!=='boolean') return null;
    details.partitionKey={topLevelSite};
    if (hasCrossSiteAncestor!==undefined) details.partitionKey.hasCrossSiteAncestor=hasCrossSiteAncestor;
  }
  return {host:base,origin:site+'/*',details};
}

export const maxFileBytes=MAX_FILE_BYTES;
export function parseCookies(text,now=Date.now()/1000) {
  if (text.length>MAX_FILE_BYTES) throw new Error('Choose a file smaller than 8 MB.');
  text=text.trimStart();
  let entries;
  if (text.startsWith('[') || text.startsWith('{')) {
    let data;
    try { data=JSON.parse(text); } catch { throw new Error('Could not parse this JSON file.'); }
    entries=Array.isArray(data)?data:data.cookies;
    if (!Array.isArray(entries)) throw new Error('Expected a JSON array of cookies.');
  } else {
    entries=text.split(/\r?\n/).filter(line=>line.trim() && (!line.startsWith('#') || line.startsWith('#HttpOnly_'))).map(parseNetscape);
  }
  if (entries.length>MAX_COOKIES) throw new Error('Choose a smaller export with fewer than 20,000 entries.');
  const records=entries.map(c=>record(c,now)).filter(Boolean);
  return {records,skipped:entries.length-records.length};
}

export async function writeCookies(records,setCookie) {
  let imported=0;
  // Keep file order for duplicates. Values never enter the interface or logs.
  for (const {details} of records) {
    // Review, permission prompts and earlier writes can outlast a cookie.
    if (details.expirationDate!==undefined && details.expirationDate<=Date.now()/1000) continue;
    try { if (await setCookie(details)) imported++; }
    catch { /* Some sites bind sessions to the original browser. */ }
  }
  return {imported,failed:records.length-imported};
}

export async function importSites(records,api) {
  if (!records.length) throw new Error('Select at least one site.');
  const access={permissions:['cookies'],origins:[...new Set(records.map(r=>r.origin))]};
  // Must be the first asynchronous call inside the user's Import click.
  const granted=await api.permissions.request(access);
  if (!granted) throw new Error('Access was declined. No cookies were imported.');
  try {
    return await writeCookies(records,details=>api.cookies.set(details));
  } finally {
    await api.permissions.remove(access);
  }
}
