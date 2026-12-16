/**
 * Lantern's own social accounts, linked in the site footer. Empty: no links show. Add only accounts
 * that exist and that you control, then redeploy.
 *
 * Example:
 *   export const SOCIAL_LINKS: SocialLink[] = [
 *     { label: 'X', url: 'https://x.com/yourhandle' },
 *     { label: 'Telegram', url: 'https://t.me/yourchannel' },
 *   ];
 */
export interface SocialLink {
  label: string;
  url: string;
}

export const SOCIAL_LINKS: SocialLink[] = [];
