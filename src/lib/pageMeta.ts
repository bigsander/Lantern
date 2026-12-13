import { useEffect } from 'react';
import meta from '../meta.json';

type RouteKey = keyof typeof meta.routes;

function setMeta(selector: string, attr: 'name' | 'property', key: string, value: string) {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = value;
}

/**
 * Sets the tab title, description and share tags for the current page.
 * Static routes read from meta.json, which the build also uses to write per-route HTML
 * so link previews (X, Discord) see the same text without running JavaScript.
 */
export function usePageMeta(route: RouteKey | { title: string; description: string }, opts: { noindex?: boolean } = {}) {
  const m = typeof route === 'string' ? meta.routes[route] : route;
  useEffect(() => {
    document.title = m.title;
    setMeta('meta[name="description"]', 'name', 'description', m.description);
    setMeta('meta[property="og:title"]', 'property', 'og:title', m.title);
    setMeta('meta[property="og:description"]', 'property', 'og:description', m.description);
    setMeta('meta[name="twitter:title"]', 'name', 'twitter:title', m.title);
    setMeta('meta[name="twitter:description"]', 'name', 'twitter:description', m.description);
    const url = window.location.origin + window.location.pathname;
    setMeta('meta[property="og:url"]', 'property', 'og:url', url);
    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = url;
    const robots = document.head.querySelector('meta[name="robots"]');
    if (opts.noindex) setMeta('meta[name="robots"]', 'name', 'robots', 'noindex');
    else robots?.remove();
  }, [m.title, m.description, opts.noindex]);
}
