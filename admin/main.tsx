// Buffer for web3.js and Anchor in the browser, before anything else loads them.
import '../src/protocol/devnet/polyfill.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/styles/fonts.css';
import '../src/styles/tokens.css';
import './admin.css';
import { App } from './App.tsx';

/** Marker admin/server/isolation.ts looks for in dist/: if it's ever there, admin code was bundled. */
export const LANTERN_ADMIN_LOCAL_ONLY = true;

if (!['127.0.0.1', 'localhost'].includes(window.location.hostname)) {
  document.body.textContent = 'The Lantern admin panel only runs on this computer (127.0.0.1).';
} else if (LANTERN_ADMIN_LOCAL_ONLY) {
  createRoot(document.getElementById('lantern-admin-panel')!).render(<StrictMode><App /></StrictMode>);
}
