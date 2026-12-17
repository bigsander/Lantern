import { StrictMode, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/pages.css';
import { Toaster } from './components/Toaster';
import { LanternWalletProvider } from './wallet/WalletContext';
import { AppShell } from './components/shell';
import LandingPage from './pages/LandingPage';
import { initAnalytics } from './lib/analytics';
import { PRESALE_ENABLED } from './config/presale';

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

// Home loads with the first bundle; every other page loads its own code on demand.
const MarketsPage = lazy(() => import('./pages/MarketsPage'));
const MarketDetailPage = lazy(() => import('./pages/MarketDetailPage'));
const FundingCurvePage = lazy(() => import('./pages/FundingCurvePage'));
const VaultPage = lazy(() => import('./pages/VaultPage'));
const ProposePage = lazy(() => import('./pages/ProposePage'));
const PortfolioPage = lazy(() => import('./pages/PortfolioPage'));
const LeaderboardPage = lazy(() => import('./pages/LeaderboardPage'));
const HowItWorksPage = lazy(() => import('./pages/StaticPages').then((m) => ({ default: m.HowItWorksPage })));
const NotFoundPage = lazy(() => import('./pages/StaticPages').then((m) => ({ default: m.NotFoundPage })));
const TermsPage = lazy(() => import('./pages/StaticPages').then((m) => ({ default: m.TermsPage })));
const PresalePage = lazy(() => import('./pages/PresalePage'));
const PrivacyPage = lazy(() => import('./pages/StaticPages').then((m) => ({ default: m.PrivacyPage })));

// Product analytics, if a provider is configured (src/lib/analytics.ts); nothing loads otherwise.
initAnalytics();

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
            <Route path="propose" element={<ProposePage />} />
            <Route path="portfolio" element={<PortfolioPage />} />
            <Route path="leaderboard" element={<LeaderboardPage />} />
            {PRESALE_ENABLED && <Route path="presale" element={<PresalePage />} />}
            <Route path="how-it-works" element={<HowItWorksPage />} />
            <Route path="terms" element={<TermsPage />} />
            <Route path="privacy" element={<PrivacyPage />} />
            <Route path="app" element={<Navigate to="/markets" replace />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </LanternWalletProvider>
      <Toaster />
    </BrowserRouter>
  </StrictMode>,
);
