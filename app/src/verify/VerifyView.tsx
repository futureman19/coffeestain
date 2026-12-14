import { useCallback, useEffect, useState } from 'react';
import { Brand } from '../shell/Brand';
import {
  canonicalJson,
  tamperManifest,
  verifyManifest,
  type ChainTx,
  type EpochEntry,
  type Manifest,
  type VerifyResult,
} from './verify';

interface IndexFile {
  protocol: string;
  chain: string;
  explorer: string;
  epochs: EpochEntry[];
}

type LoadState =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; entry: EpochEntry; manifest: Manifest; tx: ChainTx; explorer: string; epochs: EpochEntry[]; snapshot?: boolean };

const WOC = 'https://whatsonchain.com/tx/';

function Check({ ok }: { ok: boolean }) {
  const color = ok ? 'var(--green)' : 'var(--red)';
  return (
    <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0" fill="none" aria-hidden style={{ color }}>
      <circle cx="10" cy="10" r="9" fill="currentColor" opacity="0.16" />
      {ok ? (
        <path d="M6 10.5l2.5 2.5L14 7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M7 7l6 6M13 7l-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      )}
    </svg>
  );
}

function HashRow({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'bad' }) {
  const color = tone === 'ok' ? 'var(--green)' : tone === 'bad' ? 'var(--red)' : 'var(--text-muted)';
  return (
    <div>
      <div className="font-mono text-[0.68rem] uppercase tracking-[0.14em] text-[var(--text-muted)]">{label}</div>
      <div
        className="mt-1 break-all rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] px-3 py-2 font-mono text-xs leading-relaxed"
        style={{ color }}
      >
        {value}
      </div>
    </div>
  );
}

export function VerifyView({ epoch }: { epoch: number | 'latest' }) {
  const [state, setState] = useState<LoadState>({ phase: 'loading' });
  const [tampered, setTampered] = useState(false);
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [showJson, setShowJson] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState({ phase: 'loading' });
    setTampered(false);
    setResult(null);
    (async () => {
      try {
        const idxRes = await fetch('/anchors/index.json', { cache: 'no-cache' });
        if (!idxRes.ok) throw new Error(`Could not load the epoch index (HTTP ${idxRes.status}).`);
        const idx = (await idxRes.json()) as IndexFile;
        const entry =
          epoch === 'latest'
            ? [...idx.epochs].sort((a, b) => b.epoch - a.epoch)[0]
            : idx.epochs.find((e) => e.epoch === epoch);
        if (!entry) {
          const have = idx.epochs.map((e) => e.epoch).join(', ') || 'none yet';
          throw new Error(
            epoch === 'latest'
              ? 'No epochs have been anchored yet.'
              : `Epoch ${epoch} has not been anchored. Anchored epochs: ${have}.`,
          );
        }
        const manRes = await fetch(entry.manifest, { cache: 'no-cache' });
        if (!manRes.ok) throw new Error(`Could not load the epoch ${entry.epoch} manifest (HTTP ${manRes.status}).`);
        const manifest = (await manRes.json()) as Manifest;

        let tx: ChainTx;
        let snapshot = false;
        const txRes = await fetch(`/api/anchor?txid=${entry.txid}`, { cache: 'no-cache' });
        if (txRes.ok) {
          tx = (await txRes.json()) as ChainTx;
        } else {
          // Live explorer throttled/unavailable — fall back to the published
          // chain snapshot (the same immutable tx). The browser still verifies
          // it cryptographically; the txid is public for independent cross-check.
          const snapRes = await fetch(`/anchors/tx-${entry.epoch}.json`, { cache: 'no-cache' });
          if (!snapRes.ok) {
            const txBody = await txRes.json().catch(() => ({}));
            throw new Error(txBody?.error || `Chain relay failed (HTTP ${txRes.status}).`);
          }
          tx = (await snapRes.json()) as ChainTx;
          snapshot = true;
        }

        if (!cancelled) setState({ phase: 'ready', entry, manifest, tx, explorer: idx.explorer || WOC, epochs: idx.epochs, snapshot });
      } catch (e) {
        if (!cancelled) setState({ phase: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [epoch]);

  useEffect(() => {
    if (state.phase !== 'ready') return;
    let cancelled = false;
    const manifest = tampered ? tamperManifest(state.manifest) : state.manifest;
    verifyManifest(manifest, state.tx).then((r) => {
      if (!cancelled) setResult(r);
    });
    return () => {
      cancelled = true;
    };
  }, [state, tampered]);

  const goEpoch = useCallback((n: number) => {
    window.history.pushState({}, '', `/verify/${n}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, []);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <nav className="nav-blur sticky top-0 z-50">
        <div className="container-page flex h-14 items-center justify-between gap-4">
          <Brand href="/" />
          <a href="/" className="btn btn-ghost btn-sm">← The shipyard</a>
        </div>
      </nav>

      <main className="container-page py-14">
        <span className="eyebrow">Proof, not assertion</span>
        <h1 className="h-display mt-4 text-[clamp(2rem,1.4rem+2.6vw,3.2rem)]">
          On-chain proof{state.phase === 'ready' ? ` · epoch ${state.entry.epoch}` : ''}
        </h1>
        <p className="lede mt-4 max-w-2xl">
          This page re-hashes the contribution manifest <strong className="text-[var(--text)]">in your browser</strong> and
          compares it to the SHA-256 committed on Bitcoin SV. The server only relays raw chain bytes — your browser does
          the verifying. Edit a single byte of the manifest and the proof breaks.
        </p>

        {state.phase === 'loading' && (
          <div className="card mt-10 flex items-center gap-3 text-[var(--text-muted)]">
            <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />
            Fetching the manifest and the anchor transaction…
          </div>
        )}

        {state.phase === 'error' && (
          <div className="card mt-10" style={{ borderColor: 'var(--red)' }}>
            <div className="font-[var(--font-display)] text-lg font-semibold" style={{ color: 'var(--red)' }}>Could not verify</div>
            <p className="mt-1 text-sm text-[var(--text-muted)]">{state.message}</p>
            <a href="/" className="btn btn-primary btn-sm mt-4">Back to the shipyard</a>
          </div>
        )}

        {state.phase === 'ready' && result && (
          <VerifyBody
            state={state}
            result={result}
            tampered={tampered}
            setTampered={setTampered}
            showJson={showJson}
            setShowJson={setShowJson}
            goEpoch={goEpoch}
          />
        )}
      </main>

      <footer className="border-t border-[var(--border)] py-12">
        <div className="container-page flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
          <p className="text-sm italic text-[var(--text-muted)]">Proof, not assertion. Every contribution leaves its mark.</p>
          <div className="flex items-center gap-3 text-sm">
            <a href="/" className="btn btn-ghost btn-sm">Shipyard</a>
            <a href="https://github.com/futureman19/coffeestain" className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer">GitHub ↗</a>
          </div>
        </div>
      </footer>
    </div>
  );
}

function VerifyBody({
  state,
  result,
  tampered,
  setTampered,
  showJson,
  setShowJson,
  goEpoch,
}: {
  state: Extract<LoadState, { phase: 'ready' }>;
  result: VerifyResult;
  tampered: boolean;
  setTampered: (v: boolean) => void;
  showJson: boolean;
  setShowJson: (v: boolean) => void;
  goEpoch: (n: number) => void;
}) {
  const { entry, manifest, tx, explorer, epochs } = state;
  const pass = result.pass;
  const verdictColor = pass ? 'var(--green)' : 'var(--red)';
  const blocktime = tx.blocktime ? new Date(tx.blocktime * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : null;
  const displayManifest = tampered ? tamperManifest(manifest) : manifest;

  return (
    <div className="mt-10 space-y-5">
      {/* Verdict */}
      <div
        className="card reveal"
        style={{
          borderColor: verdictColor,
          background: `color-mix(in oklab, ${verdictColor} 10%, var(--surface))`,
        }}
      >
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-full" style={{ background: verdictColor, color: 'var(--on-accent)' }}>
            {pass ? (
              <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none"><path d="M5 13l4 4L19 7" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
            ) : (
              <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>
            )}
          </div>
          <div>
            <div className="font-[var(--font-display)] text-2xl font-semibold" style={{ color: verdictColor }}>
              {pass ? 'Verified — the proof matches the chain' : 'Failed — the proof does not match'}
            </div>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              {pass
                ? `The manifest for epoch ${entry.epoch} hashes to exactly the value anchored in block ${tx.blockheight ?? entry.block}.`
                : tampered
                  ? 'You tampered with the manifest — the recomputed hash no longer matches the anchor. This is the check working.'
                  : 'The recomputed hash differs from the anchored hash. Do not trust this manifest.'}
            </p>
          </div>
        </div>
        <div className="mt-5 grid gap-2 text-sm sm:grid-cols-3">
          <div className="flex items-center gap-2"><Check ok={result.markerOk} /> <span className="text-[var(--text-muted)]">CSN1 marker present</span></div>
          <div className="flex items-center gap-2"><Check ok={result.epochMatch} /> <span className="text-[var(--text-muted)]">Epoch {manifest.epoch} matches anchor</span></div>
          <div className="flex items-center gap-2"><Check ok={result.hashMatch} /> <span className="text-[var(--text-muted)]">SHA-256 matches</span></div>
        </div>
      </div>

      {state.snapshot && (
        <div className="card reveal" style={{ borderColor: 'var(--border-strong)' }}>
          <p className="text-sm text-[var(--text-muted)]">
            <strong className="text-[var(--text)]">Live explorer unavailable.</strong> The chain relay was rate-limited, so this
            proof was verified against the published snapshot of the same immutable anchor transaction. The hash check above is
            identical either way — cross-check the txid on any explorer.
          </p>
        </div>
      )}

      {/* Anchor + hash comparison */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="card reveal">
          <h2 className="font-mono text-[0.72rem] uppercase tracking-[0.16em] text-[var(--text-muted)]">The anchor transaction</h2>
          <dl className="mt-4 space-y-3 text-sm">
            <div>
              <dt className="font-mono text-[0.68rem] uppercase tracking-[0.14em] text-[var(--text-muted)]">Txid</dt>
              <dd className="mt-1 break-all font-mono text-xs text-[var(--text-muted)]">{tx.txid}</dd>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <dt className="font-mono text-[0.68rem] uppercase tracking-[0.14em] text-[var(--text-muted)]">Block</dt>
                <dd className="mt-1 font-mono text-[var(--text)]">{tx.blockheight ?? entry.block}</dd>
              </div>
              <div>
                <dt className="font-mono text-[0.68rem] uppercase tracking-[0.14em] text-[var(--text-muted)]">Confirmations</dt>
                <dd className="mt-1 font-mono" style={{ color: 'var(--green)' }}>{tx.confirmations}</dd>
              </div>
            </div>
            {blocktime && (
              <div>
                <dt className="font-mono text-[0.68rem] uppercase tracking-[0.14em] text-[var(--text-muted)]">Mined (UTC)</dt>
                <dd className="mt-1 font-mono text-xs text-[var(--text-muted)]">{blocktime}</dd>
              </div>
            )}
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href={`${explorer}${tx.txid}`} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm">View on WhatsOnChain ↗</a>
            <span className="chip">BSV mainnet</span>
          </div>
        </div>

        <div className="card reveal">
          <h2 className="font-mono text-[0.72rem] uppercase tracking-[0.16em] text-[var(--text-muted)]">Hash comparison</h2>
          <div className="mt-4 space-y-3">
            <HashRow label="Recomputed in your browser" value={result.recomputed} tone={result.hashMatch ? 'ok' : 'bad'} />
            <HashRow label="Anchored on chain (OP_RETURN)" value={result.anchored?.hash ?? '— not found —'} tone={result.hashMatch ? 'ok' : 'bad'} />
          </div>
          <p className="mt-3 text-xs text-[var(--text-muted)]">
            {result.hashMatch ? 'Identical — 32 bytes, character for character.' : 'Different — the manifest and the chain disagree.'}
          </p>
        </div>
      </div>

      {/* Contributions */}
      <div className="card reveal">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-mono text-[0.72rem] uppercase tracking-[0.16em] text-[var(--text-muted)]">
            Contributions in this epoch · {manifest.stains.length}
          </h2>
          {epochs.length > 1 && (
            <div className="flex gap-1">
              {epochs.map((e) => (
                <button
                  key={e.epoch}
                  onClick={() => goEpoch(e.epoch)}
                  className={`btn btn-sm ${e.epoch === entry.epoch ? 'btn-primary' : 'btn-ghost'}`}
                >
                  epoch {e.epoch}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] font-mono text-[0.66rem] uppercase tracking-[0.12em] text-[var(--text-muted)]">
                <th className="py-2 pr-3 font-medium">ID</th>
                <th className="py-2 pr-3 font-medium">Contribution</th>
                <th className="py-2 pr-3 font-medium">Model</th>
                <th className="py-2 pr-3 font-medium">Merge commit</th>
                <th className="py-2 font-medium">Size</th>
              </tr>
            </thead>
            <tbody>
              {manifest.stains.map((s) => (
                <tr key={s.id} className="border-b border-[var(--border)] last:border-0">
                  <td className="py-2.5 pr-3 font-mono text-xs" style={{ color: 'var(--accent)' }}>{s.id.slice(0, 8)}</td>
                  <td className="py-2.5 pr-3">
                    <div className="font-mono text-xs text-[var(--text)]">{s.slot}</div>
                    <div className="text-xs text-[var(--text-muted)]">{s.handle ? `@${s.handle}` : 'ghost donor'}</div>
                  </td>
                  <td className="py-2.5 pr-3"><span className="chip">{s.model ?? 'unknown'}</span></td>
                  <td className="py-2.5 pr-3">
                    <a
                      href={`https://github.com/futureman19/coffeestain/commit/${s.commit}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-xs no-underline hover:underline"
                      style={{ color: 'var(--accent)' }}
                    >
                      {s.commit.slice(0, 10)}
                    </a>
                  </td>
                  <td className="py-2.5 font-mono text-xs text-[var(--text-muted)]">{s.size.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Tamper test + canonical JSON */}
      <div className="card reveal">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-mono text-[0.72rem] uppercase tracking-[0.16em] text-[var(--text-muted)]">Try to break it</h2>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              Flip a byte of the manifest locally and watch the proof fail — then restore it. The anchor never changes.
            </p>
          </div>
          <button
            onClick={() => setTampered(!tampered)}
            className="btn btn-sm"
            style={{ background: tampered ? 'var(--green)' : 'var(--red)', color: 'var(--on-accent)' }}
          >
            {tampered ? 'Restore the real manifest' : 'Tamper with the manifest'}
          </button>
        </div>
        <button onClick={() => setShowJson(!showJson)} className="mt-4 font-mono text-xs no-underline hover:underline" style={{ color: 'var(--accent)' }}>
          {showJson ? '▾ Hide' : '▸ Show'} the canonical JSON being hashed {tampered && '(tampered)'}
        </button>
        {showJson && (
          <pre className="mt-3 max-h-80 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-muted)]">
            {JSON.stringify(JSON.parse(canonicalJson(displayManifest)), null, 2)}
          </pre>
        )}
      </div>

      {/* How it works */}
      <div className="card reveal">
        <h2 className="font-mono text-[0.72rem] uppercase tracking-[0.16em] text-[var(--text-muted)]">How this proof works</h2>
        <ol className="mt-4 grid gap-4 text-sm text-[var(--text-muted)] sm:grid-cols-3">
          <li className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] p-4">
            <div className="font-mono text-xs" style={{ color: 'var(--accent)' }}>01</div>
            <div className="mt-1 font-[var(--font-display)] font-semibold text-[var(--text)]">Canonicalize</div>
            <p className="mt-1 text-xs">The manifest's object keys are sorted recursively, then serialized to JSON — so the same data always produces the same bytes.</p>
          </li>
          <li className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] p-4">
            <div className="font-mono text-xs" style={{ color: 'var(--accent)' }}>02</div>
            <div className="mt-1 font-[var(--font-display)] font-semibold text-[var(--text)]">Hash in your browser</div>
            <p className="mt-1 text-xs">Web Crypto SHA-256 runs locally on those bytes. No server tells you the answer — your machine computes it.</p>
          </li>
          <li className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] p-4">
            <div className="font-mono text-xs" style={{ color: 'var(--accent)' }}>03</div>
            <div className="mt-1 font-[var(--font-display)] font-semibold text-[var(--text)]">Compare to the chain</div>
            <p className="mt-1 text-xs">The anchor tx carries <span className="font-mono">OP_FALSE OP_RETURN "CSN1" &lt;epoch&gt; &lt;hash&gt;</span>. Match = proven provenance.</p>
          </li>
        </ol>
      </div>
    </div>
  );
}
