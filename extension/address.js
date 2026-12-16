// The native omnibox stays in charge of keyboard searches. This handles the
// optional field on a new tab without sending keystrokes to a server.
export function destination(input) {
  const text = input.trim();
  if (!text) return null;
  const search = () => 'https://www.google.com/search?' + new URLSearchParams({ q: text });
  if (/^https?:\/\//i.test(text)) {
    try { return new URL(text).href; } catch { return null; }
  }
  // Spaces in a path or a query are valid input. Only the host and port
  // need to be a single token. Check bare numbers before URL turns them
  // into IPv4 addresses (for example a year or a fraction).
  const authority = text.split(/[/?#]/, 1)[0];
  // Keep a damaged HTTP prefix or pasted user:password@host out of
  // Google queries. The user can correct the original text in place.
  if (/^https?\s*:/i.test(text) || /^[^\s:@]*:[^\s@]*@/.test(authority)) return null;
  // Keep mistyped ports and their paths out of search, even when the
  // authority would otherwise look like a search operator or a scheme.
  const addressPort = /^(?:localhost|[^:\s]+\.[^:\s]+|\[[^\]]+\])(\s*):(.*)$/i.exec(authority);
  if (addressPort && (addressPort[1] || !/^\d+$/.test(addressPort[2]))) return null;
  if (/^\d+\.\d+(?:\.\d+)?$/.test(text)) return search();
  if (!authority || /[\s\\]/.test(authority) || /^(?:\d+|0x[0-9a-f]+)$/i.test(authority) ||
      /^[a-z][\w.+-]*:(?!\d+$)/i.test(authority)) return search();
  try {
    const url = new URL('https://' + text);
    if (url.username || url.password) return search();
    const host = url.hostname;
    const local = host === 'localhost' || host.endsWith('.localhost') ||
      host.endsWith('.local') || host === '[::1]' || /^\d+\.\d+\.\d+\.\d+$/.test(host);
    // Parsing as HTTPS normalizes :443 away. Parse the original input
    // again when choosing HTTP so the local server's port is preserved.
    if (local || (/:\d+$/.test(authority) && !host.includes('.') && !host.startsWith('['))) {
      return new URL('http://' + text).href;
    }
    if (!host.includes('.') && !host.startsWith('[')) return search();
    return url.href;
  } catch { return /:\d+$/.test(authority) ? null : search(); }
}
