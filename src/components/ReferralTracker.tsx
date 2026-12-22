import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { useLanternWallet } from '../wallet/WalletContext';

const SOL_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const REF_STORAGE_KEY = 'lantern_ref_wallet';

export function ReferralTracker() {
  const { search } = useLocation();
  const w = useLanternWallet();

  useEffect(() => {
    const ref = new URLSearchParams(search).get('ref')?.trim() ?? '';
    if (SOL_ADDR.test(ref)) {
      try {
        localStorage.setItem(REF_STORAGE_KEY, ref);
      } catch {
        // ignore storage errors
      }
    }
  }, [search]);

  useEffect(() => {
    const referee = w.address;
    if (!referee || !SOL_ADDR.test(referee)) return;

    let referrer = '';
    try {
      referrer = localStorage.getItem(REF_STORAGE_KEY) ?? '';
      if (!SOL_ADDR.test(referrer) || referrer === referee) return;
      if (localStorage.getItem(`lantern_ref_sent_${referee}`) === '1') return;
    } catch {
      return;
    }

    fetch('/api/referrals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'track', referrer, referee }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.ok) {
          try {
            localStorage.setItem(`lantern_ref_sent_${referee}`, '1');
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {
        // ignore network errors
      });
  }, [w.address]);

  return null;
}