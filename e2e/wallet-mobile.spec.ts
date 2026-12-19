import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { test, expect } from './fixtures';

/**
 * Connecting from a phone's own browser. iPhone: Phantom's deep link, with Phantom's encrypted answer
 * played here, sent to the page the way Phantom would. Android: the Mobile Wallet Adapter comes first.
 * Desktop: the dialog is as before. "Open in wallet app" stays as the fallback on phones.
 */
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const WALLET = 'E422aXWeVnKxUWU2UMkjGG5jjKTZvBsHWbq1bQGjhHHV';

test.describe('iPhone browser', () => {
  test.use({ userAgent: IPHONE_UA, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('Phantom connects through its app and the answer lands back on the same page', async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'one phone run is enough');
    // After connecting, the app reads the wallet's USDC: answer it here (no RPC is reachable in tests).
    await page.route((url) => !['localhost', '127.0.0.1'].includes(url.hostname), (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: [] } }) }));
    await page.goto('/markets');
    await page.locator('.header-actions').getByRole('button', { name: 'Connect wallet' }).click();

    const phantom = page.getByRole('link', { name: /Phantom.*Approve in the app/ });
    await expect(phantom).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Or open Lantern in your wallet app' })).toBeVisible();
    const link = new URL((await phantom.getAttribute('href'))!);
    expect(`${link.origin}${link.pathname}`).toBe('https://phantom.com/ul/v1/connect');
    expect(link.searchParams.get('cluster')).toMatch(/^(mainnet-beta|devnet)$/);
    const redirect = new URL(link.searchParams.get('redirect_link')!);
    expect(redirect.pathname).toMatch(/^\/phantom-return\/connect\/[A-Za-z0-9]+$/);
    expect(link.searchParams.get('app_url')).toBe(redirect.origin);

    // Phantom approves: its key, and the wallet and session boxed for this browser.
    const phantomKeys = nacl.box.keyPair();
    const shared = nacl.box.before(bs58.decode(link.searchParams.get('dapp_encryption_public_key')!), phantomKeys.secretKey);
    const nonce = nacl.randomBytes(24);
    const data = nacl.box.after(new TextEncoder().encode(JSON.stringify({ public_key: WALLET, session: 'opaque-session' })), nonce, shared);
    const answer = new URLSearchParams({ phantom_encryption_public_key: bs58.encode(phantomKeys.publicKey), nonce: bs58.encode(nonce), data: bs58.encode(data) });
    await page.goto(`${redirect.pathname}?${answer}`);

    await expect(page).toHaveURL(/\/markets$/);
    await expect(page.locator('.header-actions .btn-account')).toContainText('E422…hHHV');
    await expect(page.getByText('Wallet connected')).toBeVisible();

    // A reload reconnects from the saved session, without going back to Phantom.
    await page.reload();
    await expect(page.locator('.header-actions .btn-account')).toContainText('E422…hHHV');
  });
});

test('Android browser: the wallet app on the phone comes first, opening Lantern in the app is the fallback', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Android phone only');
  await page.goto('/markets');
  await page.locator('.header-actions').getByRole('button', { name: 'Connect wallet' }).click();
  const options = page.locator('.wallet-list').first().locator('.wallet-option');
  await expect(options.first()).toContainText('Wallet app on this phone');
  await expect(options.first()).toContainText('Phantom, Solflare and others');
  await expect(page.getByRole('heading', { name: 'Or open Lantern in your wallet app' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Phantom Open app/ })).toHaveAttribute('href', /^https:\/\/phantom\.com\/ul\/browse\//);
  await expect(page.getByRole('link', { name: /Approve in the app/ })).toHaveCount(0);
});

test('desktop: the connect dialog is unchanged', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop only');
  await page.goto('/markets');
  await page.locator('.header-actions').getByRole('button', { name: 'Connect wallet' }).click();
  await expect(page.getByRole('heading', { name: /Get a wallet|Other wallets/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Phantom Install/ })).toHaveAttribute('href', 'https://phantom.com/download');
  await expect(page.getByText('Wallet app on this phone')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Approve in the app/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /open Lantern in your wallet app/i })).toHaveCount(0);
});
