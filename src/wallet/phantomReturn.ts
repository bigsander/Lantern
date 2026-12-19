/**
 * Phantom deep links (iPhone and iPad browsers), the part that runs at boot. Phantom answers a connect
 * or signing request by opening `/phantom-return/<kind>/<id>?…` in the browser, often in a new tab.
 * Before the router reads the address, this keeps Phantom's (encrypted) answer for this tab and puts
 * back the page the request was made from. The answer is opened later by the wallet code
 * (src/wallet/phantomDeeplink.ts), which also holds the keys. No imports: this ships in the first bundle.
 */

export const PHANTOM_STORE = {
  /** The connect request waiting for Phantom: { id, dappSecret, returnPath, createdAt } (localStorage). */
  connectRequest: 'lantern.phantom.connect-request',
  /** The connected session: { publicKey, session, dappSecret, phantomPublicKey, cluster } (localStorage). */
  session: 'lantern.phantom.session',
  /** Signing requests by id: `${prefix}${id}` → { id, message, feePayer, … } (localStorage). */
  signRequestPrefix: 'lantern.phantom.sign-request.',
  /** What happened to each request, so the tab that asked can follow along: `${prefix}${id}` (localStorage). */
  resultPrefix: 'lantern.phantom.result.',
  /** Phantom's answer, kept for this tab only until the wallet code opens it (sessionStorage). */
  callback: 'lantern.phantom.callback',
} as const;

export type PhantomReturnKind = 'connect' | 'sign';
export interface CapturedReturn {
  kind: PhantomReturnKind;
  id: string;
  params: Record<string, string>;
  at: number;
}

const RETURN_PATH = /^\/phantom-return\/(connect|sign)\/([A-Za-z0-9]{8,64})\/?$/;

/** The path a request was made from, if it's a plain path on this site. */
function returnPathFor(kind: PhantomReturnKind, id: string): string {
  try {
    const key = kind === 'connect' ? PHANTOM_STORE.connectRequest : PHANTOM_STORE.signRequestPrefix + id;
    const req = JSON.parse(localStorage.getItem(key) ?? 'null') as { id?: string; returnPath?: string } | null;
    const path = req && req.id === id ? req.returnPath : null;
    return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/phantom-return/') ? path : '/';
  } catch {
    return '/';
  }
}

/**
 * Call once at boot, before the router renders. On a Phantom return address: keeps the answer for this
 * tab and replaces the address with the page the request came from. Anywhere else: does nothing.
 */
export function captureWalletReturn(loc: Pick<Location, 'pathname' | 'search'> = window.location): CapturedReturn | null {
  const m = RETURN_PATH.exec(loc.pathname);
  if (!m) return null;
  const kind = m[1] as PhantomReturnKind;
  const id = m[2];
  const params: Record<string, string> = {};
  new URLSearchParams(loc.search).forEach((v, k) => {
    if (/^(nonce|data|phantom_encryption_public_key|errorCode|errorMessage)$/.test(k)) params[k] = v.slice(0, 4096);
  });
  const captured: CapturedReturn = { kind, id, params, at: Date.now() };
  try {
    sessionStorage.setItem(PHANTOM_STORE.callback, JSON.stringify(captured));
  } catch {
    // No storage: the answer can't be kept. The wallet code then reports nothing came back.
  }
  window.history.replaceState(null, '', returnPathFor(kind, id));
  return captured;
}

/** Whether this tab holds a Phantom answer the wallet code hasn't opened yet. */
export function hasCapturedReturn(): boolean {
  try {
    return !!sessionStorage.getItem(PHANTOM_STORE.callback);
  } catch {
    return false;
  }
}

/** iPhone or iPad (iPadOS reports itself as a Mac with touch). */
export function isIOS(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): boolean {
  return /iPhone|iPad|iPod/i.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

/** The Phantom answer this tab captured at boot, removed so it's only handled once. */
export function takeCapturedReturn(): CapturedReturn | null {
  try {
    const raw = sessionStorage.getItem(PHANTOM_STORE.callback);
    sessionStorage.removeItem(PHANTOM_STORE.callback);
    return raw ? (JSON.parse(raw) as CapturedReturn) : null;
  } catch {
    return null;
  }
}
