/**
 * The phone's own share sheet (Messages, WhatsApp, Telegram…), offered only on touch devices whose
 * browser has one, next to the X and copy-link buttons. Nothing is sent anywhere by the app itself.
 */
export function canNativeShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function'
    && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

/** Opens the share sheet; true if something was shared, false if the person closed it or it failed. */
export async function nativeShare(data: { title: string; text: string; url: string }): Promise<boolean> {
  try {
    await navigator.share(data);
    return true;
  } catch {
    // Closing the sheet rejects with AbortError: not an error worth showing.
    return false;
  }
}
