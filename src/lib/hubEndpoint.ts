/**
 * Where the app finds the office hub.
 *
 * - On the office PC (EXE, or the browser served by the hub) the app is served
 *   by the hub itself, so relative "/api/..." already points at it.
 * - On a phone or a branch PC the bundle is loaded from the app shell
 *   (https://localhost on Android), so every /api call has to be sent to the
 *   configured hub address instead: http://<tailscale-ip>:3000.
 *
 * The address is stored once per install in localStorage and can be set from
 * the first-run screen. `installHubFetchRewrite` patches window.fetch so the
 * rest of the code keeps using plain relative paths.
 */

const HUB_URL_KEY = 'legalai_hub_url';

export function normalizeHubUrl(value: string): string {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  return withScheme.replace(/\/+$/, '');
}

export function getHubBaseUrl(): string {
  try {
    return normalizeHubUrl(localStorage.getItem(HUB_URL_KEY) || '');
  } catch {
    return '';
  }
}

export function setHubBaseUrl(value: string): void {
  try {
    const normalized = normalizeHubUrl(value);
    if (normalized) localStorage.setItem(HUB_URL_KEY, normalized);
    else localStorage.removeItem(HUB_URL_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** True inside the Android shell (Capacitor), where the app is not served by the hub. */
export function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const protocol = window.location.protocol;
  return protocol === 'capacitor:' || protocol === 'ionic:' || window.location.hostname === 'localhost' && Boolean((window as any).Capacitor?.isNativePlatform?.());
}

function isApiPath(path: string): boolean {
  return (
    path.startsWith('/api/') ||
    path === '/api' ||
    path.startsWith('/sync') ||
    path.startsWith('/api/mesh') ||
    path.startsWith('/api/p2p')
  );
}

/** Resolves an app-relative API path to the configured hub, when one is set. */
export function resolveHubUrl(path: string): string {
  const base = getHubBaseUrl();
  if (!base || !path.startsWith('/')) return path;
  return `${base}${path}`;
}

/** WebSocket URL for the hub (used by the live assistant). */
export function resolveHubWsUrl(path: string): string {
  const base = getHubBaseUrl();
  if (!base) {
    const protocol = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = typeof window !== 'undefined' ? window.location.host : 'localhost:3000';
    return `${protocol}//${host}${path}`;
  }
  return `${base.replace(/^http/i, 'ws')}${path}`;
}

let installed = false;

/**
 * Rewrites relative API calls to the hub. Installed once at startup; a no-op
 * when no hub URL is configured (the office PC case).
 */
export function installHubFetchRewrite(): void {
  if (installed || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  installed = true;
  const originalFetch = window.fetch.bind(window);

  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const base = getHubBaseUrl();
      if (base) {
        if (typeof input === 'string' && isApiPath(input)) {
          return originalFetch(`${base}${input}`, init);
        }
        if (input instanceof URL && isApiPath(input.pathname) && input.origin === window.location.origin) {
          return originalFetch(`${base}${input.pathname}${input.search}`, init);
        }
      }
    } catch {
      /* fall through to the original fetch */
    }
    return originalFetch(input as any, init);
  }) as typeof window.fetch;
}
