/**
 * Seasonal theme: Lantern's winter edition. Edit the dates here; nothing else needs to change.
 *
 * While the current time is between `start` and `end`, the app marks <html data-season="winter">
 * and src/styles/season.css adds its details (faint pine light at the top of pages, a warmer logo
 * glow, a "Winter edition" label, light snow in the home hero and at the top of /markets). Outside
 * those dates, or with `enabled: false`, Lantern looks exactly as usual, with no redeploy needed when
 * the season ends. To remove it for good, delete the season.css import in src/main.tsx.
 *
 * Nothing seasonal touches prices, odds, charts, trading or transaction screens.
 */
export const SEASON = {
  enabled: true,
  theme: 'winter',
  label: 'Winter edition',
  /** First moment of the season (ISO 8601, UTC). */
  start: '2026-12-17T00:00:00Z',
  /** First moment after the season (UTC): the theme shows through 5 January 2027. */
  end: '2027-01-06T00:00:00Z',
} as const;
