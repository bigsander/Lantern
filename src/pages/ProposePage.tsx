import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { CheckCircle2, Circle, Info, LayoutTemplate } from 'lucide-react';
import { CATEGORIES, type Category, type Market } from '../data/types';
import { IS_DEVNET, MAX_FUNDING_TARGET, MIN_FUNDING_TARGET, ON_CHAIN, PROPOSAL_BOND, RESOLVER_COUNCIL_ADDRESS, SIMULATED_TX } from '../config';
import { fmtDuration, fmtPct, fmtShares, fmtUsdc, nowMs } from '../lib/format';
import { useTx } from '../lib/tx';
import { useLanternWallet } from '../wallet/WalletContext';
import { MarketCard } from '../components/market';
import { PageIntro, WalletAction } from '../components/ui';
import { Select } from '../components/Select';
import { DateTimePicker } from '../components/DateTimePicker';
import { Icon } from '../components/Icon';
import { TxDetails, parseUnits } from '../components/panels';
import { TestMarketPanel } from '../components/TestMarketPanel';
import { usePageMeta } from '../lib/pageMeta';
import { DAY, PARAMS, RESOLVER_COUNCIL } from '../protocol/ledger';
import { curveBuy, makeCurve } from '../protocol/math';
import { toUsdc } from '../protocol/indexer';
import { getLedger, sampleLedger, useLedgerVersion } from '../protocol/store';
import { api } from '../data/api';
import { useAsync } from '../lib/useAsync';
import { milestoneMarket } from '../components/LanternMilestones';
import { chain } from '../protocol/chain';
import { LANTERN_MILESTONES, milestoneById, shortUsd } from '../config/lanternMilestones';
import { LANTERN_CHART_URL, LANTERN_MINT, LANTERN_SYMBOL } from '../config/lanternToken';

type Resolver = 'me' | 'council';

/** The resolver council's address from the deployment (on devnet the deployer stands in; the preview ledger uses a sample key). */
const COUNCIL = ON_CHAIN ? RESOLVER_COUNCIL_ADDRESS : RESOLVER_COUNCIL;

/**
 * On-chain, a market's rules travel in a memo inside the propose transaction, and its category and
 * source in rules_uri (128 bytes max). A transaction holds 1,232 bytes; the two priority-fee
 * instructions + memo + propose_market + fund take 727 of them before the question, rules and
 * rules_uri (measured with LanternClient.txSize), so this is what's left, less a small margin.
 */
const TX_TEXT_ROOM = 1232 - 727 - 8;
const RULES_URI_MAX = 128;
const bytes = (t: string) => new TextEncoder().encode(t).length;
const uriBytes = (f: { category: string; source: string }) => bytes(`lantern:${f.category}|${f.source.trim()}`);
/** On-chain: bytes of rules that still fit with this question, category and source. */
const rulesRoom = (f: { question: string; category: string; source: string }) => TX_TEXT_ROOM - bytes(f.question.trim()) - uriBytes(f);

interface Form {
  question: string;
  category: Category;
  closes: Date | null;
  source: string;
  rules: string;
  target: string;
  startOdds: string;
  fundingDays: string;
  resolver: Resolver;
  seed: string;
}

const FIELD_LABEL: Record<keyof Form, string> = {
  question: 'Question', category: 'Category', closes: 'Trading closes', source: 'Resolution source',
  rules: 'What counts as Yes', target: 'Vault target', startOdds: 'Starting chance of Yes', fundingDays: 'Funding window',
  resolver: 'Resolver', seed: 'Your seed',
};

function defaultClose() {
  const d = new Date(nowMs() + 30 * 86_400_000);
  d.setHours(18, 0, 0, 0);
  return d;
}

function validate(f: Form, balance: number | null) {
  const e: Partial<Record<keyof Form, string>> = {};
  const q = f.question.trim();
  if (q.length < 15) e.question = 'Write the full question (at least 15 characters).';
  else if (new TextEncoder().encode(q).length > 160) e.question = 'Keep it under 160 characters.';
  else if (!q.endsWith('?')) e.question = 'End the question with a question mark.';
  const fundingEnds = nowMs() + Number(f.fundingDays) * 86_400_000;
  if (!f.closes) e.closes = 'Pick when trading should close.';
  else if (f.closes.getTime() < fundingEnds + 86_400_000) e.closes = `Trading has to stay open at least a day after funding ends, so pick a time after ${new Date(fundingEnds + 86_400_000).toLocaleDateString()}.`;
  try {
    const u = new URL(f.source);
    if (!/^https?:$/.test(u.protocol)) throw new Error('bad protocol');
  } catch {
    e.source = 'Add a public link people can check, starting with https://';
  }
  if (f.rules.trim().length < 30) e.rules = 'Say exactly what counts as Yes (at least 30 characters).';
  if (ON_CHAIN && !e.source && uriBytes(f) > RULES_URI_MAX)
    e.source = `The link is stored on the market account: keep it under ${RULES_URI_MAX - uriBytes({ ...f, source: '' })} characters.`;
  if (ON_CHAIN && !e.rules && bytes(f.rules.trim()) > rulesRoom(f))
    e.rules = `The rules travel inside the transaction: shorten them by ${bytes(f.rules.trim()) - Math.max(0, rulesRoom(f))} characters, or shorten the question or link.`;
  const t = parseFloat(f.target);
  if (!t || t < MIN_FUNDING_TARGET) e.target = `Enter at least ${fmtUsdc(MIN_FUNDING_TARGET)} USDC.`;
  else if (t > MAX_FUNDING_TARGET) e.target = `Enter at most ${fmtUsdc(MAX_FUNDING_TARGET)} USDC.`;
  const o = parseFloat(f.startOdds);
  if (!(o >= 5 && o <= 95)) e.startOdds = 'Enter a chance between 5 and 95.';
  const s = parseFloat(f.seed) || 0;
  if (s < 0) e.seed = 'Enter 0 or more.';
  else if (t && s > t) e.seed = 'Your seed can’t be more than the vault target. Lower it.';
  else if (balance != null && s + PROPOSAL_BOND > balance) e.seed = `You have ${fmtUsdc(balance, 2)} USDC; the bond plus your seed needs ${fmtUsdc(PROPOSAL_BOND + s, 2)}. Lower your seed.`;
  return e;
}

/**
 * Quick, non-blocking checks for an unambiguous question, as the proposer types. Suggestions only: the
 * form's own validation still decides what can be submitted.
 */
function ClarityChecks({ question, rules, source }: { question: string; rules: string; source: string }) {
  const q = question.trim();
  const r = rules.trim();
  const dated = /\b(19|20)\d{2}\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(by|before|until|end of)\b/i;
  const checks = [
    { ok: q.endsWith('?') && !/\b(and|or)\b.*\?$/i.test(q.slice(q.indexOf(' '))), text: 'One yes/no question, ending with “?”' },
    { ok: dated.test(q) || dated.test(r), text: 'Names a date or deadline' },
    { ok: /\byes\b/i.test(r) && r.length >= 40, text: 'Rules say exactly what counts as Yes' },
    { ok: /\b(utc|gmt|cet|est|pst|time ?zone)\b|\d{1,2}:\d{2}/i.test(r), text: 'Rules give a time and time zone' },
    { ok: /^https:\/\/\S+\.\S+/.test(source.trim()), text: 'Source is a public link' },
  ];
  if (!q && !r) return null;
  return (
    <div className="clarity" aria-label="Clarity checks">
      <p className="clarity-title">Clarity checks</p>
      <ul>
        {checks.map((c) => (
          <li key={c.text} className={c.ok ? 'is-ok' : undefined}>
            <Icon as={c.ok ? CheckCircle2 : Circle} /> <span>{c.text}</span><span className="sr-only">{c.ok ? ': done' : ': not yet'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className={`field${error ? ' has-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? <p className="field-error" id={`${id}-err`}>{error}</p> : hint && <p className="field-hint" id={`${id}-hint`}>{hint}</p>}
    </div>
  );
}

export default function ProposePage() {
  usePageMeta('/propose');
  const w = useLanternWallet();
  const tx = useTx();
  const [f, setF] = useState<Form>({
    question: '', category: 'Crypto', closes: defaultClose(), source: '', rules: '', target: '5000', startOdds: '50', fundingDays: '7', resolver: 'me', seed: '',
  });
  const [touched, setTouched] = useState<Partial<Record<keyof Form, boolean>>>({});
  const [params] = useSearchParams();
  const [template, setTemplate] = useState('none');
  /** Fills the form from a $LANTERN milestone template (only active milestones can be picked). */
  const applyTemplate = (id: string) => {
    const t = milestoneById(id);
    if (!t || t.status !== 'active') return;
    setTemplate(id);
    setF((x) => ({
      ...x, question: t.label, rules: t.defaultResolutionRule, category: 'Lantern',
      source: LANTERN_MINT ? LANTERN_CHART_URL(LANTERN_MINT) : x.source || 'https://dexscreener.com/solana',
    }));
  };
  // /propose?milestone=lantern-mc-50k (from the Markets strip) opens with that template filled in.
  const milestoneParam = params.get('milestone');
  useEffect(() => {
    if (milestoneParam) applyTemplate(milestoneParam);
  }, [milestoneParam]);
  // /propose?sample=btc-150k-q1 (from a sample market's panel) opens with that sample's question, rules,
  // category, source and closing time filled in, to propose it on-chain for real.
  const sampleParam = params.get('sample');
  useEffect(() => {
    const s = sampleParam ? sampleLedger()?.bySlug(sampleParam) : undefined;
    if (!s) return;
    setF((x) => ({
      ...x, question: s.question, rules: s.rules,
      category: (CATEGORIES as string[]).includes(s.category) ? (s.category as Category) : x.category,
      source: /^https?:\/\//.test(s.source) ? s.source : x.source,
      closes: s.closeTs * 1000 > Date.now() + DAY * 1000 ? new Date(s.closeTs * 1000) : x.closes,
    }));
  }, [sampleParam]);
  const chosen = milestoneById(template);
  // The market this milestone already has, matched the same way as the Markets page strip.
  const live = useLedgerVersion();
  const markets = useAsync(api.listMarkets, [], live);
  const existing = chosen && markets.data ? milestoneMarket(chosen, markets.data) : undefined;
  const [submitted, setSubmitted] = useState(false);
  const [created, setCreated] = useState<{ slug: string; text: string } | null>(null);

  const errors = validate(f, w.status === 'connected' ? w.usdc : null);
  const show = (k: keyof Form) => (submitted || touched[k] ? errors[k] : undefined);
  const set = (k: 'question' | 'source' | 'rules' | 'target' | 'seed' | 'startOdds') => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const blur = (k: keyof Form) => () => setTouched((t) => ({ ...t, [k]: true }));
  const described = (k: keyof Form) => (show(k) ? `p-${k}-err` : `p-${k}-hint`);
  const aria = (k: keyof Form) => ({ 'aria-invalid': !!show(k), 'aria-describedby': described(k) });

  const target = parseFloat(f.target) || 0;
  const seed = parseFloat(f.seed) || 0;
  const hasQuestion = f.question.trim().length > 0;

  // Seed quote and card preview from the same curve math as the program.
  const seedQuote = useMemo(() => {
    if (!(target >= MIN_FUNDING_TARGET && target <= MAX_FUNDING_TARGET) || seed <= 0 || seed > target) return null;
    try {
      const c = makeCurve(parseUnits(f.target), PARAMS.curveEndPriceBps);
      const b = curveBuy(c, 0n, parseUnits(f.seed));
      return { shares: toUsdc(b.shares), cost: toUsdc(b.cost), supplyAtTarget: toUsdc(c.supplyAtTarget), price: 1 + (2 * (toUsdc(c.target) - toUsdc(c.supplyAtTarget)) * toUsdc(b.shares)) / toUsdc(c.supplyAtTarget) ** 2 };
    } catch {
      return null;
    }
  }, [f.target, f.seed, target, seed]);

  /** Card preview only: just the fields MarketCard reads. */
  const preview = useMemo(() => ({
    id: 'preview', question: f.question.trim(), category: f.category, stage: 'funding',
    fundingTarget: Math.max(target, 1), fundingRaised: seedQuote?.cost ?? 0, backers: seedQuote ? 1 : 0,
    sharePrice: seedQuote?.price ?? 1, fundingEndsAt: new Date(nowMs() + Number(f.fundingDays) * 86_400_000).toISOString(),
    closesAt: (f.closes ?? defaultClose()).toISOString(), yesPrice: Number(f.startOdds) / 100 || 0.5, history: [], volume: 0,
  }) as unknown as Market, [f, target, seedQuote]);

  const submit = async () => {
    setSubmitted(true);
    const bad = Object.keys(errors) as (keyof Form)[];
    if (bad.length) {
      toast.error(bad.length === 1 ? '1 field needs fixing' : `${bad.length} fields need fixing`, {
        description: `Check ${bad.map((k) => FIELD_LABEL[k]).join(', ')}. Each one says what to change.`,
      });
      document.getElementById(`p-${bad[0]}`)?.focus();
      return;
    }
    const me = w.address!;
    let slug = '';
    const text = await tx.run({
      label: `Propose a market and pay ${fmtUsdc(PROPOSAL_BOND + (seedQuote?.cost ?? 0), 2)} USDC`,
      action: 'propose',
      exec: async () => {
        // A minute's margin so a wallet clock slightly ahead of the chain can't overshoot the 14-day limit.
        const now = getLedger().now() - (ON_CHAIN ? 60 : 0);
        // propose_market (+ fund for the seed) in one transaction: both land or neither does.
        const r = await chain.propose(me, {
          question: f.question, rules: f.rules, source: f.source, category: f.category,
          resolver: f.resolver === 'me' ? me : COUNCIL,
          fundingDeadline: now + Number(f.fundingDays) * DAY,
          closeTs: Math.floor(f.closes!.getTime() / 1000),
          target: parseUnits(f.target),
          yesPriceBps: BigInt(Math.round(parseFloat(f.startOdds) * 100)),
          seed: seed > 0 ? parseUnits(f.seed) : 0n,
        });
        slug = r.slug;
        return seed > 0 ? `Market proposed and seeded with ${fmtUsdc(seedQuote?.cost ?? seed, 2)} USDC` : 'Market proposed';
      },
    });
    if (!text) return;
    setCreated({ slug, text });
  };

  if (created)
    return (
      <div className="container page narrow">
        <div className="empty-state">
          <div className="empty-icon" aria-hidden><Icon as={CheckCircle2} size="lg" /></div>
          <h1>Your market is live for funding</h1>
          <p>{created.text}. Anyone can now back its vault; trading opens the moment it reaches {fmtUsdc(target)} USDC.{SIMULATED_TX && ' Preview only: nothing was sent on-chain.'}</p>
          <div className="empty-actions">
            <Link to={`/markets/${created.slug}`} className="btn btn-primary">Open your market</Link>
            <button type="button" className="btn btn-secondary" onClick={() => { setCreated(null); setSubmitted(false); setTouched({}); setF((x) => ({ ...x, question: '', rules: '', source: '', seed: '' })); }}>Propose another</button>
          </div>
        </div>
      </div>
    );

  return (
    <div className="container page">
      <PageIntro title="Propose a market" lede="Ask a yes/no question with a clear answer. If the community funds its vault, trading opens." />
      {IS_DEVNET && <TestMarketPanel />}
      <div className="detail-layout propose-layout">
        <form className="detail-body propose-form card" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <h2 className="form-step"><span aria-hidden>1</span> The question</h2>
          {LANTERN_MILESTONES.length > 0 && (
            <Field id="p-template" label={`Use a ${LANTERN_SYMBOL} milestone template`} hint="Fills in the question, rules, category and source. Edit anything before you propose.">
              <Select
                id="p-template" value={template} onChange={(v) => (v === 'none' ? setTemplate('none') : applyTemplate(v))}
                options={[
                  { value: 'none', label: 'No template' },
                  ...LANTERN_MILESTONES.map((t) => ({
                    value: t.id, disabled: t.status !== 'active',
                    label: `${shortUsd(t.targetMcUsd)} MC${t.status === 'active' ? '' : t.status === 'upcoming' ? ' (upcoming)' : ' (done)'}: ${t.label}`,
                  })),
                ]}
              />
              {existing && (
                <p className="field-hint">
                  This milestone already has a market: <Link to={`/markets/${existing.id}`}>{existing.question}</Link>
                </p>
              )}
            </Field>
          )}
          <Field id="p-question" label="Question" hint="One yes/no question, ending with a question mark." error={show('question')}>
            <textarea id="p-question" rows={2} maxLength={160} value={f.question} onChange={set('question')} onBlur={blur('question')} placeholder="Will … happen by …?" {...aria('question')} />
          </Field>
          <div className="field-pair">
            <Field id="p-category" label="Category">
              <Select id="p-category" value={f.category} onChange={(c) => setF((x) => ({ ...x, category: c }))} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
            </Field>
            <Field id="p-closes" label="Trading closes" hint="Your local time. Set it before the answer can be known." error={show('closes')}>
              <DateTimePicker
                id="p-closes"
                value={f.closes}
                onChange={(d) => setF((x) => ({ ...x, closes: d }))}
                onClose={blur('closes')}
                minDate={new Date(nowMs() + 2 * 86_400_000)}
                invalid={!!show('closes')}
                describedBy={described('closes')}
              />
            </Field>
          </div>
          <h2 className="form-step"><span aria-hidden>2</span> How it resolves</h2>
          <Field id="p-source" label="Resolution source" hint="A public page that will show the answer." error={show('source')}>
            <input id="p-source" type="url" inputMode="url" value={f.source} onChange={set('source')} onBlur={blur('source')} placeholder="https://" {...aria('source')} />
          </Field>
          <Field id="p-rules" label="What counts as Yes" error={show('rules')}
            hint={`Be exact: dates, time zone, thresholds, what happens in edge cases. It’s fixed once proposed.${ON_CHAIN ? ` It travels inside the transaction: ${Math.max(0, rulesRoom(f) - bytes(f.rules.trim()))} characters left.` : ''}`}>
            <textarea id="p-rules" rows={4} value={f.rules} onChange={set('rules')} onBlur={blur('rules')} {...aria('rules')} />
          </Field>
          <Field id="p-resolver" label="Resolver" hint={f.resolver === 'me'
            ? `You propose the outcome within ${fmtDuration(PARAMS.resolutionPeriod)} after trading closes, by your rules and source. If you don’t, anyone can settle the market as Invalid and your bond goes to the vault’s backers.`
            : 'The Lantern resolver council proposes the outcome by your rules and source, so write them so anyone would reach the same answer.'}>
            <Select<Resolver> id="p-resolver" value={f.resolver} onChange={(v) => setF((x) => ({ ...x, resolver: v }))}
              options={[{ value: 'me', label: 'Me (this wallet)' }, { value: 'council', label: 'Lantern resolver council' }]} />
          </Field>
          <h2 className="form-step"><span aria-hidden>3</span> Vault and funding</h2>
          <div className="field-pair">
            <Field id="p-target" label="Vault target (USDC)" hint={`Trading opens when backers reach this. ${fmtUsdc(MIN_FUNDING_TARGET)}–${fmtUsdc(MAX_FUNDING_TARGET)}.`} error={show('target')}>
              <input id="p-target" inputMode="decimal" value={f.target} onChange={set('target')} onBlur={blur('target')} {...aria('target')} />
            </Field>
            <Field id="p-startOdds" label="Starting chance of Yes (%)" hint="Where trading opens. Set it near your honest estimate." error={show('startOdds')}>
              <input id="p-startOdds" inputMode="decimal" value={f.startOdds} onChange={set('startOdds')} onBlur={blur('startOdds')} {...aria('startOdds')} />
            </Field>
          </div>
          <div className="field-pair">
            <Field id="p-fundingDays" label="Funding window">
              <Select id="p-fundingDays" value={f.fundingDays} onChange={(v) => setF((x) => ({ ...x, fundingDays: v }))}
                options={[{ value: '3', label: '3 days' }, { value: '7', label: '7 days' }, { value: '14', label: '14 days' }]} />
            </Field>
            <Field id="p-seed" label="Your seed (USDC, optional)" hint="Fund the vault yourself at the lowest price, in the same transaction." error={show('seed')}>
              <input id="p-seed" inputMode="decimal" value={f.seed} onChange={set('seed')} onBlur={blur('seed')} placeholder="0" {...aria('seed')} />
            </Field>
          </div>
          <button type="submit" className="sr-only" tabIndex={-1}>Submit proposal</button>
        </form>

        <aside className="detail-panel" aria-label="Preview and submit">
          <section className="panel" aria-labelledby="propose-cost">
            <h2 id="propose-cost" className="panel-title">Preview</h2>
            {hasQuestion ? (
              <MarketCard m={preview} preview />
            ) : (
              <div className="preview-empty">
                <Icon as={LayoutTemplate} size="lg" />
                <p>Start typing your question and its market card appears here, exactly as backers will see it.</p>
              </div>
            )}
            <ClarityChecks question={f.question} rules={f.rules} source={f.source} />
            <dl className="quote">
              <div><dt>Proposal bond</dt><dd className="mono">{fmtUsdc(PROPOSAL_BOND, 2)} USDC</dd></div>
              <div><dt>Your seed</dt><dd className="mono">{fmtUsdc(seedQuote?.cost ?? 0, 2)} USDC</dd></div>
              {seedQuote && <div><dt>Seed buys</dt><dd className="mono">{fmtShares(seedQuote.shares)} shares · {fmtPct(seedQuote.shares / seedQuote.supplyAtTarget, 1)} of the vault</dd></div>}
              <div className="quote-total"><dt>Total now</dt><dd className="mono">{fmtUsdc(PROPOSAL_BOND + (seedQuote?.cost ?? 0), 2)} USDC</dd></div>
            </dl>
            <WalletAction label="Submit proposal" onClick={submit} busy={tx.busy} />
            <TxDetails name="propose_market" args={[['target', (parseUnits(f.target)).toString()], ['yes_price_bps', String(Math.round((parseFloat(f.startOdds) || 0) * 100))], ['resolver', f.resolver === 'me' ? 'your wallet' : 'resolver council']]} />
            <p className="panel-hint"><Icon as={Info} /> The bond comes back when the market settles Yes or No, or if funding doesn’t reach the target. It goes to the vault’s backers if the market settles Invalid, because the question couldn’t be answered fairly.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
