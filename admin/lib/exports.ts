/**
 * The admin panel's downloads. The two CSVs are byte-for-byte what `npm run presale:snapshot` writes
 * (same functions); the audit snapshot is its summary.json plus when, how and from where it was read.
 */
import { PRESALE_END_ISO, PRESALE_START_ISO } from '../../src/config/presale.ts';
import type { PresaleStatus } from '../../src/lib/presale.ts';
import { allocationsCsv, presaleSettings, refundsCsv, summaryObject, toJson, type PresaleReport } from '../../src/lib/presaleReport.ts';
import type { VaultSafety } from './accounts.ts';

export const EXPORT_FILES = {
  allocations: 'presale-allocations.csv',
  refunds: 'presale-refunds.csv',
  audit: 'presale-audit-snapshot.json',
} as const;

export interface AuditMeta {
  generatedAt: string;
  rpcHost: string;
  status: PresaleStatus;
  multisig: string;
  squadsUrl: string;
  vaultSafety: VaultSafety | null;
  configProblems: string[];
}

/** The full record: when and how it was read, then everything summary.json has. */
export const auditSnapshot = (r: PresaleReport, meta: AuditMeta) => ({
  generatedAt: meta.generatedAt,
  generatedBy: 'Lantern admin panel (local, read-only)',
  rpcHost: meta.rpcHost,
  presaleStatus: meta.status,
  configProblems: meta.configProblems,
  custody: { vault: r.vault, multisig: meta.multisig, squadsUrl: meta.squadsUrl, safety: meta.vaultSafety },
  ...summaryObject(r, presaleSettings(PRESALE_START_ISO, PRESALE_END_ISO, r.decimals)),
});

export const exportFiles = (r: PresaleReport, meta: AuditMeta) => ({
  [EXPORT_FILES.allocations]: allocationsCsv(r),
  [EXPORT_FILES.refunds]: refundsCsv(r),
  [EXPORT_FILES.audit]: toJson(auditSnapshot(r, meta)),
});

/** Saves text as a file through the browser (nothing leaves the PC). */
export function download(name: string, text: string) {
  const type = name.endsWith('.json') ? 'application/json' : 'text/csv';
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
