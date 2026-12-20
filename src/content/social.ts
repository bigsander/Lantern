/**
 * Lantern's own social accounts, shown as icon links in the site footer (and on the presale page).
 * Add only accounts that exist and that you control, then redeploy. `icon` picks the drawing in
 * src/components/SocialLinks.tsx; `label` is what screen readers announce.
 */
export interface SocialLink {
  label: string;
  url: string;
  icon: 'x' | 'telegram' | 'github';
}

export const SOCIAL_LINKS: SocialLink[] = [
  { label: 'Lantern on X', url: 'https://x.com/LanternPreps', icon: 'x' },
  { label: 'Lantern on Telegram', url: 'https://t.me/LanternMarkets', icon: 'telegram' },
  { label: 'Lantern source code on GitHub', url: 'https://github.com/bigsander/Lantern', icon: 'github' },
];
