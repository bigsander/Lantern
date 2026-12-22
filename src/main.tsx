import { StrictMode, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/pages.css';
import './styles/home.css';
// Winter edition, active only between the dates in src/config/season.ts. Remove this line to drop it.
import './styles/season.css';
import { Toaster } from './components/Toaster';
import { LanternWalletProvider } from './wallet/WalletContext';
import { AppShell } from './components/shell';
import LandingPage from './pages/LandingPage';
import { PRESALE_ENABLED } from './config/presale';
import { PREVIEW_TOOLS } from './config';
import { overridePresaleStatus } from './lib/presale';
import { initAnalytics, track } from './lib/analytics';
import { previousVisit } from './lib/watchlist';
import { applySeason } from './lib/season';
import { captureWalletReturn } from './wallet/phantomReturn';

// After a redeploy, a tab that's still open points at the previous build's page files, which are gone,
// so opening another page would fail and leave a blank screen. Vite reports the failed import here:
// reload once to pick up the new build (at most once a minute, so a file that's really missing can't
// cause a reload loop).
window.addEventListener('vite:preloadError', (event) => {
  const key = 'lantern-reloaded-for-new-build';
  try {
    if (Date.now() - Number(sessionStorage.getItem(key) ?? 0) < 60_000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return; // no storage to guard against a loop
  }
  event.preventDefault();
  window.location.reload();
});

// Preview builds only (dev servers, e2e): ?presale=upcoming|live|paused|ended shows the site in that
// presale state for the rest of the visit, whatever src/config/presale.ts says. Production ignores it.
if (PREVIEW_TOOLS) {
  const key = 'lantern-presale-override';
  let state = new URLSearchParams(window.location.search).get('presale');
  try {
    if (state) sessionStorage.setItem(key, state);
    else state = sessionStorage.getItem(key);
  } catch {
    // No storage: only this page load uses it.
  }
  if (state && ['upcoming', 'live', 'paused', 'ended'].includes(state)) overridePresaleStatus(state);
}

// Home loads with the first bundle; every other page loads its own code on demand.
const MarketsPage = lazy(() => import('./pages/MarketsPage'));
const MarketDetailPage = lazy(() => import('./pages/MarketDetailPage'));
const FundingCurvePage = lazy(() => import('./pages/FundingCurvePage'));
const VaultPage = lazy(() => import('./pages/VaultPage'));
const ProposePage = lazy(() => import('./pages/ProposePage'));
const PortfolioPage = lazy(() => import('./pages/PortfolioPage'));
const LeaderboardPage = lazy(() => import('./pages/LeaderboardPage'));
const ReferralsPage = lazy(() => import('./pages/ReferralsPage'));
const WalletPage = lazy(() => import('./pages/WalletPage'));
const HowItWorksPage = lazy(() => import('./pages/StaticPages').then((m) => ({ default: m.HowItWorksPage })));
const NotFoundPage = lazy(() => import('./pages/StaticPages').then((m) => ({ default: m.NotFoundPage })));
const TermsPage = lazy(() => import('./pages/StaticPages').then((m) => ({ default: m.TermsPage })));
const PresalePage = lazy(() => import('./pages/PresalePage'));
const RoadmapPage = lazy(() => import('./pages/RoadmapPage'));
const PrivacyPage = lazy(() => import('./pages/StaticPages').then((m) => ({ default: m.PrivacyPage })));
const AdminPage = lazy(() => import('./pages/AdminPage'));

// Product analytics, if a provider is configured (src/lib/analytics.ts); nothing loads otherwise.
initAnalytics();
// One event per visit from a browser that has been here before (how long ago, roughly; nothing else).
if (previousVisit) {
  const days = (Date.now() / 1000 - previousVisit) / 86_400;
  track('Returning visitor', { gap: days < 1 ? 'under 1 day' : days < 7 ? '1-7 days' : days < 30 ? '1-4 weeks' : 'over 4 weeks' });
}
applySeason();

// Phantom's answer to a connect or signing request (iPhone/iPad browsers): kept for the wallet code,
// and the address put back to the page the request came from, before the router reads it.
captureWalletReturn();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <LanternWalletProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<LandingPage />} />
            <Route path="markets" element={<MarketsPage />} />
            <Route path="markets/:id" element={<MarketDetailPage />} />
            <Route path="markets/:id/funding" element={<FundingCurvePage />} />
            <Route path="vault" element={<VaultPage />} />
            <Route path="vaults" element={<Navigate to="/vault" replace />} />
            <Route path="propose" element={<ProposePage />} />
            <Route path="portfolio" element={<PortfolioPage />} />
            <Route path="leaderboard" element={<LeaderboardPage />} />
            <Route path="referrals" element={<ReferralsPage />} />
            <Route path="roadmap" element={<RoadmapPage />} />
            {PRESALE_ENABLED && <Route path="presale" element={<PresalePage />} />}
            <Route path="wallet/:address" element={<WalletPage />} />
            <Route path="how-it-works" element={<HowItWorksPage />} />
            <Route path="terms" element={<TermsPage />} />
            <Route path="privacy" element={<PrivacyPage />} />
            <Route path="app" element={<Navigate to="/markets" replace />} />
            <Route path="admin" element={<AdminPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </LanternWalletProvider>
      <Toaster />
    </BrowserRouter>
  </StrictMode>,
);
