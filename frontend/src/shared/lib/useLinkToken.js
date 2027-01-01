import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';

/**
 * The one-time token after the # of an emailed link. It is taken out of the address bar at once, so
 * it stays out of the history, screenshots and anything that reads the page address.
 */
export function useLinkToken() {
  const { hash, pathname } = useLocation();
  const [token] = useState(() => new URLSearchParams(hash.slice(1)).get('token') ?? '');
  useEffect(() => {
    if (!hash) return;
    const opened = new URLSearchParams(hash.slice(1)).get('token');
    // Another link opened in this tab changes only the fragment, so the page starts over for it.
    if (opened && opened !== token) window.location.reload();
    else window.history.replaceState(window.history.state, '', pathname);
  }, [hash, pathname, token]);
  return token;
}
