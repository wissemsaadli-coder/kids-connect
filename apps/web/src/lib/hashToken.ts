/**
 * Reads the one-time token from the URL fragment (#token=...). Fragments are
 * never sent to servers or written to access logs. The token is then removed
 * from the address bar so it does not stay in browser history.
 */
export function takeHashToken(): string | null {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const token = params.get('token');
  if (token) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  return token && /^[A-Za-z0-9_-]{32,128}$/.test(token) ? token : null;
}
