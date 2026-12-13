import { useLocation } from 'react-router';
import { PREVIEW_TOOLS } from '../config';

/**
 * Preview-only switch for checking every UI state: add ?state=loading (or empty,
 * error, connected, disconnected, wrong-network, tx-rejected, tx-failed) to any URL.
 * Combine with commas, e.g. ?state=connected,empty. Ignored in production builds.
 */
export type DevState = 'loading' | 'empty' | 'error' | 'connected' | 'disconnected' | 'wrong-network' | 'tx-rejected' | 'tx-failed';

const KNOWN: DevState[] = ['loading', 'empty', 'error', 'connected', 'disconnected', 'wrong-network', 'tx-rejected', 'tx-failed'];
const NONE = new Set<DevState>();

export function parseDevStates(search: string): Set<DevState> {
  if (!PREVIEW_TOOLS) return NONE;
  const raw = new URLSearchParams(search).get('state') ?? '';
  return new Set(raw.split(',').map((s) => s.trim()).filter((s): s is DevState => KNOWN.includes(s as DevState)));
}

/** Non-hook version for data functions. */
export function currentDevStates(): Set<DevState> {
  return parseDevStates(window.location.search);
}

export function useDevStates(): Set<DevState> {
  const { search } = useLocation();
  return parseDevStates(search);
}
