import { useCallback, useEffect, useRef, useState } from 'react';
import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import { hello, ping, type PingData, type ResolverResult } from './api';
import { papaparseWorks } from './csv-check';

const RETRY_MS = 5_000;
const MAX_SETUP_ATTEMPTS = 36; // about 3 minutes of "Setting up storage…"

type Phase =
  | { kind: 'loading' }
  | { kind: 'setting-up'; attempt: number }
  | { kind: 'ready'; message: string }
  | { kind: 'setup-timeout' }
  | { kind: 'forbidden' }
  | { kind: 'error' };

function phaseFrom<T>(result: ResolverResult<T>, attempt: number): Phase | null {
  if (!result.ok) return result.error === 'FORBIDDEN' ? { kind: 'forbidden' } : { kind: 'error' };
  if (!result.schemaReady) {
    return attempt >= MAX_SETUP_ATTEMPTS ? { kind: 'setup-timeout' } : { kind: 'setting-up', attempt };
  }
  return null;
}

export function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [pingState, setPingState] = useState<{ busy: boolean; result?: PingData; failed?: boolean }>({ busy: false });
  const timer = useRef<number | undefined>(undefined);
  const csvOk = useRef(papaparseWorks());

  const load = useCallback(async (attempt: number) => {
    window.clearTimeout(timer.current);
    try {
      const result = await hello();
      const next = phaseFrom(result, attempt);
      if (next === null && result.ok && result.schemaReady) {
        setPhase({ kind: 'ready', message: result.data.message });
        return;
      }
      if (next !== null) setPhase(next);
      if (next?.kind === 'setting-up') {
        timer.current = window.setTimeout(() => void load(attempt + 1), RETRY_MS);
      }
    } catch {
      setPhase({ kind: 'error' });
    }
  }, []);

  useEffect(() => {
    void load(1);
    return () => window.clearTimeout(timer.current);
  }, [load]);

  const onPing = async () => {
    setPingState({ busy: true });
    try {
      const result = await ping();
      if (result.ok && result.schemaReady) {
        setPingState({ busy: false, result: result.data });
        return;
      }
      setPingState({ busy: false });
      const next = phaseFrom(result, 1);
      if (next !== null) setPhase(next);
      if (next?.kind === 'setting-up') void load(1);
    } catch {
      setPingState({ busy: false, failed: true });
    }
  };

  return (
    <main style={{ padding: 24, display: 'grid', gap: 16, maxWidth: 720 }}>
      <Heading size="large">Salvage</Heading>
      <div role="status" aria-live="polite">
        {phase.kind === 'loading' && <p>Loading…</p>}
        {phase.kind === 'setting-up' && <p>Setting up storage… (this can take up to a minute after an install or upgrade)</p>}
        {phase.kind === 'setup-timeout' && <p>Storage setup is taking longer than expected. Check the app logs, then try again.</p>}
        {phase.kind === 'forbidden' && <p>Salvage is available to Jira administrators only.</p>}
        {phase.kind === 'error' && <p>Something went wrong. Check the app logs, then try again.</p>}
        {phase.kind === 'ready' && <p>{phase.message}</p>}
      </div>
      {(phase.kind === 'setup-timeout' || phase.kind === 'error') && (
        <div>
          <Button onClick={() => void load(1)}>Try again</Button>
        </div>
      )}
      {phase.kind === 'ready' && (
        <section style={{ display: 'grid', gap: 8 }}>
          <div>
            <Button appearance="primary" isLoading={pingState.busy} onClick={() => void onPing()}>
              Ping
            </Button>
          </div>
          <div aria-live="polite">
            {pingState.result !== undefined && (
              <p>
                Audit rows: {pingState.result.auditRows} · run {pingState.result.runId}
              </p>
            )}
            {pingState.failed === true && <p>Ping failed. Check the app logs.</p>}
          </div>
          <p style={{ fontSize: 12 }}>CSV parser: {csvOk.current ? 'loaded' : 'failed to load'}</p>
        </section>
      )}
    </main>
  );
}
