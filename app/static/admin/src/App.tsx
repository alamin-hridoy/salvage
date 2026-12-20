import { useCallback, useEffect, useRef, useState } from 'react';
import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import Tabs, { Tab, TabList, TabPanel } from '@atlaskit/tabs';
import { ApiError, listJobs, type JobSummary } from './api';
import { AuditTab } from './audit/AuditTab';
import { ImportsTab } from './imports/ImportsTab';
import { EMPTY_RECIPE, RecipesTab } from './recipes/RecipesTab';
import { RunsTab } from './runs/RunsTab';

const RETRY_MS = 5_000;
const MAX_SETUP_ATTEMPTS = 36; // about 3 minutes of "Setting up storage…"

/** Position of the Runs tab below. */
const RUNS_TAB = 2;

type Phase =
  | { kind: 'loading' }
  | { kind: 'setting-up'; attempt: number }
  | { kind: 'ready'; jobs: JobSummary[] }
  | { kind: 'setup-timeout' }
  | { kind: 'forbidden' }
  | { kind: 'error' };

export function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [tab, setTab] = useState(0);
  const [runId, setRunId] = useState<string | null>(null);
  // Kept here, so the form survives a look at another tab.
  const [recipe, setRecipe] = useState(EMPTY_RECIPE);
  const timer = useRef<number | undefined>(undefined);

  const load = useCallback(async (attempt: number) => {
    window.clearTimeout(timer.current);
    try {
      setPhase({ kind: 'ready', jobs: await listJobs() });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'NOT_READY') {
        if (attempt >= MAX_SETUP_ATTEMPTS) {
          setPhase({ kind: 'setup-timeout' });
          return;
        }
        setPhase({ kind: 'setting-up', attempt });
        timer.current = window.setTimeout(() => void load(attempt + 1), RETRY_MS);
        return;
      }
      setPhase(error instanceof ApiError && error.code === 'FORBIDDEN' ? { kind: 'forbidden' } : { kind: 'error' });
    }
  }, []);

  useEffect(() => {
    void load(1);
    return () => window.clearTimeout(timer.current);
  }, [load]);

  const reload = useCallback(() => load(1), [load]);
  const onRunStarted = (started: string) => {
    setRunId(started);
    setTab(RUNS_TAB);
  };

  return (
    <main style={{ padding: 24, display: 'grid', gap: 16, maxWidth: 1100 }}>
      <Heading size="large">Salvage</Heading>
      <div role="status" aria-live="polite">
        {phase.kind === 'loading' && <p>Loading…</p>}
        {phase.kind === 'setting-up' && <p>Setting up storage… (this can take up to a minute after an install or upgrade)</p>}
        {phase.kind === 'setup-timeout' && <p>Storage setup is taking longer than expected. Check the app logs, then try again.</p>}
        {phase.kind === 'forbidden' && <p>Salvage is available to Jira administrators only.</p>}
        {phase.kind === 'error' && <p>Something went wrong. Check the app logs, then try again.</p>}
      </div>
      {(phase.kind === 'setup-timeout' || phase.kind === 'error') && (
        <div>
          <Button onClick={() => void load(1)}>Try again</Button>
        </div>
      )}
      {phase.kind === 'ready' && (
        <Tabs id="salvage-tabs" selected={tab} onChange={setTab}>
          <TabList>
            <Tab>Imports</Tab>
            <Tab>Recipes</Tab>
            <Tab>Runs</Tab>
            <Tab>Audit</Tab>
          </TabList>
          <TabPanel>
            <ImportsTab jobs={phase.jobs} reload={reload} onRunStarted={onRunStarted} />
          </TabPanel>
          <TabPanel>
            <RecipesTab text={recipe} onChange={setRecipe} />
          </TabPanel>
          <TabPanel>
            <RunsTab selectedId={runId} onSelect={setRunId} />
          </TabPanel>
          <TabPanel>
            <AuditTab />
          </TabPanel>
        </Tabs>
      )}
    </main>
  );
}
