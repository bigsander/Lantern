/**
 * Terms of use and privacy notice, shown at /terms and /privacy with links in the footer.
 *
 * A document left null keeps its page and link hidden (the route answers like any unknown page), so
 * nothing half-written goes live. Fill one in with text you've written or had approved by counsel,
 * then redeploy. To also list a page in the sitemap and give it its own share preview, add its route
 * to src/meta.json.
 *
 * Example:
 *   export const TERMS: LegalDoc | null = {
 *     title: 'Terms of use',
 *     updated: '1 January 2027',
 *     intro: 'These terms apply when you use lanternmarkets.fun.',
 *     sections: [{ heading: 'Who can use Lantern', paragraphs: ['…'] }],
 *   };
 */
export interface LegalSection {
  heading: string;
  paragraphs: string[];
}

export interface LegalDoc {
  title: string;
  /** Shown as "Last updated …". */
  updated: string;
  intro?: string;
  sections: LegalSection[];
}

export const TERMS: LegalDoc | null = null;
export const PRIVACY: LegalDoc | null = null;
