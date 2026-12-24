import * as Switch from '@radix-ui/react-switch';
import {
  Activity, ArrowUpRight, Cable, Check, CircleAlert, Clipboard, Copy, Download, Link2, ListFilter,
  LoaderCircle, LockKeyhole, PanelTopClose, Play, Search, Settings2, Square, Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { native } from './native';
import type { ActivityEntry, Check as CheckState, Client, CopyField, Destination, GatewayState, Level, Page, Phase, Settings, Tunnel, UpdateStatus } from './native';

const navigation = [
  { id: 'overview', name: 'Connection', icon: Link2 },
  { id: 'setup', name: 'Clients', icon: Cable },
  { id: 'activity', name: 'Activity', icon: Activity },
  { id: 'settings', name: 'Settings', icon: Settings2 },
] as const;

type Actions = {
  go: (page: Page) => void;
  run: (task: () => Promise<unknown>, success?: string) => void;
  copy: (field: CopyField, label: string) => Promise<boolean>;
  open: (link: Destination) => void;
};

const defaults: Settings = { funnelPort: null, callbackUri: '', closeToTray: true, tunnel: 'tailscale', autoCheckUpdates: true };
const tunnelNames: Record<Tunnel, string> = { tailscale: 'Tailscale Funnel', cloudflare: 'Cloudflare Quick Tunnel' };
const checkLabels: Record<CheckState, string> = { waiting: 'Waiting', passed: 'Passed', failed: 'Failed' };
const initialUpdate: UpdateStatus = { phase: 'idle', version: null, progress: null, message: null };
const phaseLabels: Record<Phase, string> = {
  stopped: 'Stopped', starting: 'Starting', running: 'Running', stopping: 'Stopping', error: 'Needs attention',
};

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function Status({ phase, awaitingApproval }: { phase: Phase, awaitingApproval: boolean }) {
  return <span className={`status ${phase}`}><span className="dot" />{awaitingApproval ? 'Waiting for approval' : phaseLabels[phase]}</span>;
}

function CopyButton({ field, label, copy, disabled }: { field: CopyField, label: string, copy: Actions['copy'], disabled?: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return <button className="button secondary small" disabled={disabled} type="button" aria-label={`Copy ${label}`} onClick={async () => {
    if (await copy(field, label)) setCopied(true);
  }}>{copied ? <Check /> : <Copy />}{copied ? 'Copied' : 'Copy'}</button>;
}

function Notice({ state, actions }: { state: GatewayState, actions: Actions }) {
  if (!state.message && !state.setupUrl) return null;
  return <div className="notice" role="status">
    <CircleAlert />
    <div>
      <strong>{state.setupUrl ? 'Funnel needs approval' : 'Connection could not start'}</strong>
      <p>{state.setupUrl ? 'Approve Funnel in your browser and start the connection again if prompted.' : state.message}</p>
      {state.setupUrl && <button className="text-button" onClick={() => actions.open('enable')}>Open approval page <ArrowUpRight /></button>}
      {state.message?.includes('sudo tailscale set --operator=') && <button className="text-button" onClick={() => void actions.copy('operator', 'Terminal command')}>Copy terminal command <Copy /></button>}
    </div>
  </div>;
}

function activeTunnel(state: GatewayState) {
  return ['running', 'starting', 'stopping'].includes(state.phase) && state.activeTunnel
    ? state.activeTunnel : state.settings.tunnel;
}

function CheckResult({ status }: { status: CheckState }) {
  return <span className={`check-result ${status}`}><span className="dot" />{checkLabels[status]}</span>;
}

function ConnectionChecks({ state }: { state: GatewayState }) {
  const { https, chatgptOauth, chatgptMcp, geminiOauth, geminiMcp } = state.diagnostics;
  const running = state.phase === 'running';
  return <section className="panel">
    <div className="panel-heading"><h2>Connection checks</h2><div className="inline-status">Public HTTPS {running ? <CheckResult status={https} /> : <span className="muted">—</span>}</div></div>
    <div className="checks">
      <table><thead><tr><th scope="col">Client</th><th scope="col">OAuth exchange</th><th scope="col">MCP session</th></tr></thead>
        <tbody>{([['ChatGPT', chatgptOauth, chatgptMcp], ['Gemini', geminiOauth, geminiMcp]] as const).map(([name, oauth, mcp]) => <tr key={name}>
          <th scope="row">{name}</th><td>{running ? <CheckResult status={oauth} /> : '—'}</td><td>{running ? <CheckResult status={mcp} /> : '—'}</td>
        </tr>)}</tbody></table>
    </div>
  </section>;
}

function Overview({ state, entries, actions }: { state: GatewayState, entries: ActivityEntry[], actions: Actions }) {
  const [pending, setPending] = useState(false);
  const running = state.phase === 'running';
  const starting = state.phase === 'starting';
  const stopping = state.phase === 'stopping';
  const inProgress = running || starting;
  const tunnel = activeTunnel(state);
  const installed = tunnel === 'cloudflare' ? state.cloudflaredInstalled : state.tailscaleInstalled;
  const buttonLabel = stopping ? 'Stopping…' : running ? 'Stop connection' : starting ? 'Cancel' : 'Start connection';

  async function toggle() {
    if (!installed && !inProgress) {
      actions.go('setup');
      return;
    }
    setPending(true);
    try {
      await (inProgress ? native.stop() : native.start());
    } catch (error) {
      actions.run(() => Promise.reject(error));
    } finally {
      setPending(false);
    }
  }

  return <div className="stack">
    <header className="view-heading"><h1>MCP connection</h1>
      <button className={`button ${inProgress ? 'secondary' : 'primary'}`} disabled={pending || stopping} onClick={() => void toggle()}>
        {stopping ? <LoaderCircle className="spin" /> : inProgress ? <Square /> : <Play />}{!installed && !inProgress ? 'Set up tunnel…' : buttonLabel}
      </button>
    </header>
    <Notice state={state} actions={actions} />
    <dl className="connection-details">
      <div><dt>Tunnel</dt><dd>{tunnelNames[tunnel]}{tunnel === 'cloudflare' && <span className="muted"> · Temporary URL</span>}</dd>
        <button className="text-button" type="button" onClick={() => actions.go('settings')}>Change…</button></div>
      <div><dt>Server URL</dt><dd>{running && state.url ? <code>{state.url}</code> : <span className="muted">Available when the tunnel starts</span>}</dd>
        <CopyButton field="url" label="server URL" copy={actions.copy} disabled={!running || !state.url} /></div>
      {state.startedAt && <div><dt>Started</dt><dd>{clock.format(state.startedAt)}</dd></div>}
    </dl>
    <ConnectionChecks state={state} />
    {entries.length > 0 && <section className="panel recent">
      <div className="panel-heading"><h2>Recent activity</h2><button className="text-button" onClick={() => actions.go('activity')}>Open activity log</button></div>
      <LogRows entries={entries.slice(-3).reverse()} empty="" />
    </section>}
  </div>;
}

function Setup({ state, actions, provider, setProvider }: {
  state: GatewayState, actions: Actions, provider: Client, setProvider: (value: Client) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const gemini = provider === 'gemini';
  const name = gemini ? 'Gemini' : 'ChatGPT';
  const running = state.phase === 'running';
  const quick = activeTunnel(state) === 'cloudflare';
  const installed = quick ? state.cloudflaredInstalled : state.tailscaleInstalled;
  const credentials: { field: CopyField, label: string, value: string }[] = [
    { field: 'url', label: 'Server URL', value: state.url ?? 'Available after startup' },
    { field: gemini ? 'geminiClientId' : 'clientId', label: 'OAuth client ID', value: (gemini ? state.geminiClientId : state.clientId) ?? 'Available after startup' },
    { field: gemini ? 'geminiClientSecret' : 'clientSecret', label: 'OAuth client secret', value: '••••••••••••' },
    { field: gemini ? 'geminiLoginPassword' : 'loginPassword', label: 'Login password', value: '••••••••••••' },
  ];

  return <div className="stack">
    <header className="view-heading"><h1>Client setup</h1>
      <div className="client-choice" role="group" aria-label="Client to connect">
        <button type="button" aria-pressed={!gemini} onClick={() => setProvider('chatgpt')}>ChatGPT</button>
        <button type="button" aria-pressed={gemini} onClick={() => setProvider('gemini')}>Gemini</button>
      </div>
    </header>
    <Notice state={state} actions={actions} />
    <div className="setup-grid">
      <section aria-labelledby="setup-instructions">
        <h2 id="setup-instructions">Connect {name}</h2>
        <ol className="steps">
        <li><h3>{installed ? 'Start the connection' : quick ? 'Install cloudflared' : 'Install and sign in to Tailscale'}</h3>
          <p>{quick ? 'Start the tunnel from Connection. Link the client again if the URL changes.' : 'Start Tailscale Funnel from Connection.'}</p>
          <div className="row-actions">
            {installed ? <button className="text-button" onClick={() => actions.go('overview')}>Open Connection</button> : <>
              <button className="text-button" onClick={() => actions.open(quick ? 'cloudflared' : 'tailscale')}>Get {quick ? 'cloudflared' : 'Tailscale'} <ArrowUpRight /></button>
              <button className="text-button" onClick={() => actions.run(native.state)}>Check again</button>
            </>}
          </div>
        </li>
        <li><h3>Add the server in {name}</h3>
          {gemini
            ? <p>Open <strong>Settings → Connected Apps → Custom apps</strong>. Enter the server URL, then use <strong>Advanced features → Show more</strong> to enter the client ID and secret.</p>
            : <p>Open <strong>Plugins → Add custom MCP server</strong>. Paste the server URL, choose <strong>OAuth</strong>, and enter the client ID and secret.</p>}
          <button className="text-button" onClick={() => actions.open(provider)}>Open {name} <ArrowUpRight /></button>
        </li>
        <li><h3>Authorize</h3><p>When Desktop Commander opens in your browser, paste the login password and select <strong>Authorize</strong>.</p></li>
        </ol>
      </section>
      <section className="panel credentials">
        <div className="panel-heading"><h2>Connection values</h2></div>
        {credentials.map(({ field, label, value }) => <div className="credential" key={field}>
          <div><span className="field-label">{label}</span><code>{running ? value : 'Available after startup'}</code></div>
          <CopyButton field={field} label={label} copy={actions.copy} disabled={!running} />
        </div>)}
        <div className="credential-hint"><LockKeyhole /> Keep the client secret and login password private.</div>
        {running && <div className="credential-footer revoke-actions">
          {confirm ? <><p>This ends {name} sessions and invalidates its tokens. You can link it again with the same credentials.</p><div className="row-actions">
            <button className="button secondary small" type="button" onClick={() => setConfirm(false)}>Cancel</button>
            <button className="button secondary small" type="button" onClick={() => { actions.run(() => native.revoke(provider)); setConfirm(false); }}>Revoke {name} access</button>
          </div></> : <button className="text-button" type="button" onClick={() => setConfirm(true)}>Revoke {name} access</button>}
        </div>}
      </section>
    </div>
  </div>;
}

function LogRows({ entries, empty }: { entries: ActivityEntry[], empty: string }) {
  if (!entries.length) return <div className="empty"><Activity /><p>{empty}</p></div>;
  return <ul className="logs" aria-label="Activity entries">{entries.map(entry => <li key={entry.id}>
    <time dateTime={new Date(entry.timestamp).toISOString()} title={new Date(entry.timestamp).toLocaleString()}>{clock.format(entry.timestamp)}</time>
    <span className={`level ${entry.level}`}>{entry.level}</span>
    <span className="log-source">{entry.source}</span>
    <span className="log-message">{entry.message}</span>
  </li>)}</ul>;
}

function ActivityPage({ entries, actions }: { entries: ActivityEntry[], actions: Actions }) {
  const [filter, setFilter] = useState<Level | ''>('');
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const visible = entries.filter(entry => (!filter || entry.level === filter) && `${entry.source} ${entry.message}`.toLowerCase().includes(term)).reverse();
  return <section className="stack activity-view">
    <header className="view-heading"><h1>Activity</h1><div className="row-actions log-actions">
      <button className="button secondary small" disabled={!entries.length} onClick={() => void actions.copy('activity', 'Redacted activity log')}><Clipboard />Copy redacted log</button>
      <button className="button quiet small" disabled={!entries.length} onClick={() => actions.run(native.clearActivity, 'Activity cleared')}><Trash2 />Clear</button>
    </div></header>
    <div className="log-filters">
      <label className="input-wrap"><Search /><input type="search" aria-label="Search activity" placeholder="Search activity" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <label className="input-wrap"><ListFilter /><select aria-label="Log level" value={filter} onChange={event => setFilter(event.target.value as Level | '')}>
        <option value="">All levels</option><option value="info">Info</option><option value="warning">Warning</option><option value="error">Error</option>
      </select></label>
    </div>
    <div className="activity-list">
      <div className="log-columns" aria-hidden="true"><span>Time</span><span>Level</span><span>Source</span><span>Event</span></div>
      <LogRows entries={visible} empty={entries.length ? 'No activity matches this filter.' : 'Start a connection to collect activity.'} />
    </div>
  </section>;
}

function UpdatePanel({ version, status, autoCheck, setAutoCheck, actions }: {
  version: string; status: UpdateStatus; autoCheck: boolean; setAutoCheck: (value: boolean) => void; actions: Actions;
}) {
  const downloading = status.phase === 'downloading';
  const ready = status.phase === 'ready';
  const message = status.message ?? {
    idle: 'Check GitHub Releases for a signed update.',
    checking: 'Checking for updates…',
    current: 'You’re up to date.',
    available: `Version ${status.version} is available. Install it the next time you quit.`,
    downloading: status.progress === null ? 'Downloading the signed update…' : `Downloading the signed update… ${status.progress}%`,
    ready: `Version ${status.version} is ready to install when you quit.`,
    error: 'Update check failed.',
  }[status.phase];

  return <section className="panel preferences" id="updates" tabIndex={-1} aria-labelledby="update-heading">
    <div className="panel-heading"><h2 id="update-heading">Updates</h2><span className="muted">Version {version}</span></div>
    <div className="update-controls">
      <p role="status">{message}</p>
      {downloading && <progress aria-label="Update download" max={100} value={status.progress ?? undefined} />}
      <div className="row-actions">
        {status.phase === 'available' && <button className="button primary small" type="button" onClick={() => actions.run(native.downloadUpdate)}>Download update</button>}
        {ready && <><button className="button primary small" type="button" onClick={() => actions.run(native.quit)}>Quit and install</button><button className="button quiet small" type="button" onClick={() => actions.run(native.cancelUpdate)}>Cancel update</button></>}
        {!ready && !downloading && <button className="button secondary small" type="button" disabled={status.phase === 'checking'} onClick={() => actions.run(native.checkUpdates)}>Check for updates</button>}
        <button className="text-button" type="button" onClick={() => actions.open('releases')}>GitHub Releases <ArrowUpRight /></button>
      </div>
    </div>
    <div className="form-row"><div><label htmlFor="auto-updates">Check for updates at startup</label></div>
      <Switch.Root id="auto-updates" className="switch" checked={autoCheck} onCheckedChange={setAutoCheck}><Switch.Thumb className="switch-thumb" /></Switch.Root>
    </div>
  </section>;
}

function SettingsPage({ state, update, actions }: { state: GatewayState; update: UpdateStatus; actions: Actions }) {
  const [draft, setDraft] = useState(state.settings);
  const dirty = (Object.keys(draft) as (keyof Settings)[]).some(key => draft[key] !== state.settings[key]);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    actions.run(async () => setDraft(await native.save(draft)), 'Settings saved');
  }

  return <form className="stack" onSubmit={save}>
    <header className="view-heading"><h1>Settings</h1><div className="row-actions">
      <button className="button quiet" type="button" onClick={() => setDraft({ ...defaults })}>Restore defaults</button>
      <button className="button primary" type="submit" disabled={!dirty}>Save changes</button>
    </div></header>
    <section className="panel preferences">
      <div className="panel-heading"><h2>Connection</h2><span className="muted">Applies on next start</span></div>
      <div className="form-row"><div><label htmlFor="tunnel">Public tunnel</label><p>{draft.tunnel === 'cloudflare' ? 'Every start creates a fresh URL. Connect your clients again when it changes.' : 'Tailscale gives your clients a stable URL while the hostname and port stay the same.'}</p></div>
        <select id="tunnel" value={draft.tunnel} onChange={event => setDraft({ ...draft, tunnel: event.target.value as Tunnel })}>
          <option value="tailscale">Tailscale Funnel</option><option value="cloudflare">Cloudflare Quick Tunnel</option>
        </select>
      </div>
      {draft.tunnel === 'tailscale' && <div className="form-row"><div><label htmlFor="port">Public Funnel port</label><p>Automatic selects the first free port.</p></div>
        <select id="port" value={draft.funnelPort ?? ''} onChange={event => setDraft({ ...draft, funnelPort: event.target.value ? Number(event.target.value) : null })}>
          <option value="">Automatic</option><option value="443">443</option><option value="8443">8443</option><option value="10000">10000</option>
        </select>
      </div>}
      <div className="form-row callback"><div><label htmlFor="callback">ChatGPT callback URL <span>Optional</span></label><p>Enter the exact callback URL only if ChatGPT provides a custom one.</p></div>
        <input id="callback" type="url" spellCheck={false} placeholder="https://chatgpt.com/connector/oauth/…" value={draft.callbackUri} onChange={event => setDraft({ ...draft, callbackUri: event.target.value })} />
      </div>
    </section>
    <section className="panel preferences">
      <div className="panel-heading"><h2>Window</h2></div>
      <div className="form-row"><div><label htmlFor="tray">Keep running in the tray</label><p>{state.canHide ? 'The tray menu can reopen the window or quit the app.' : 'The system tray is unavailable in this desktop session.'}</p></div>
        <Switch.Root id="tray" className="switch" checked={draft.closeToTray} disabled={!state.canHide} onCheckedChange={closeToTray => setDraft({ ...draft, closeToTray })}><Switch.Thumb className="switch-thumb" /></Switch.Root>
      </div>
    </section>
    <UpdatePanel version={state.version} status={update} autoCheck={draft.autoCheckUpdates}
      setAutoCheck={autoCheckUpdates => setDraft({ ...draft, autoCheckUpdates })} actions={actions} />
  </form>;
}

export function App() {
  const [update, setUpdate] = useState(initialUpdate);
  const [page, setPage] = useState<Page>('overview');
  const [provider, setProvider] = useState<Client>('chatgpt');
  const [state, setState] = useState<GatewayState>();
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [toast, setToast] = useState<{ message: string, error: boolean }>();
  const cleared = useRef(0);
  const toastTimeout = useRef<number>(undefined);
  const content = useRef<HTMLElement>(null);

  function announce(message: string, error = false) {
    window.clearTimeout(toastTimeout.current);
    setToast({ message, error });
    toastTimeout.current = window.setTimeout(() => setToast(undefined), error ? 5700 : 2700);
  }

  useEffect(() => {
    let active = true;
    function merge(incoming: ActivityEntry[]) {
      if (!active) return;
      setEntries(current => [...new Map([...current, ...incoming].map(entry => [entry.id, entry])).values()]
        .filter(entry => entry.id > cleared.current).sort((left, right) => left.id - right.id).slice(-300));
    }

    let receivedUpdate = false;
    const subscriptions = Promise.all([
      native.onState(next => { if (active) setState(next); }),
      native.onPage(next => {
        if (!active) return;
        if (next === 'chatgpt' || next === 'gemini') {
          setProvider(next);
          setPage('setup');
        } else {
          setPage(next);
        }
      }),
      native.onUpdate(next => {
        receivedUpdate = true;
        if (active) setUpdate(next);
      }),
      native.onActivity(entry => merge([entry])),
      native.onClear(id => {
        cleared.current = Math.max(cleared.current, id);
        if (active) setEntries(current => current.filter(entry => entry.id > cleared.current));
      }),
    ]);
    void subscriptions.then(async () => {
      const [initial, history, initialStatus] = await Promise.all([native.state(), native.activity(), native.update()]);
      if (active) {
        setState(current => current ?? initial);
        if (!receivedUpdate) setUpdate(initialStatus);
      }
      merge(history);
    }).catch(error => { if (active) announce(String(error), true); });
    return () => {
      active = false;
      window.clearTimeout(toastTimeout.current);
      void subscriptions.then(cleanups => cleanups.forEach(unlisten => unlisten())).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (page === 'updates') {
      const section = document.getElementById('updates');
      section?.scrollIntoView({ block: 'start' });
      section?.focus({ preventScroll: true });
    } else if (content.current) {
      content.current.scrollTop = 0;
    }
  }, [page, Boolean(state)]);

  const actions: Actions = {
    go: setPage,
    run(task, success) {
      void task().then(() => { if (success) announce(success); }).catch(error => announce(String(error), true));
    },
    async copy(field, label) {
      try {
        await native.copy(field);
        announce(`${label} copied`);
        return true;
      } catch (error) {
        announce(String(error), true);
        return false;
      }
    },
    open: link => actions.run(() => native.open(link)),
  };

  const view = page === 'updates' ? 'settings' : page;
  const canHide = !!state?.canHide;
  return <div className="shell">
    <header className="window-toolbar">
      <nav aria-label="Main navigation">{navigation.map(({ id, icon: Icon, name }) => <button key={id} type="button" aria-current={view === id ? 'page' : undefined} onClick={() => setPage(id)}><Icon aria-hidden="true" /><span>{name}</span></button>)}</nav>
      <button className="button quiet tray-button" type="button" aria-label={canHide ? 'Hide to tray' : 'Minimize'} title={canHide ? 'Hide to tray' : 'Minimize'} onClick={() => actions.run(native.hide)}><PanelTopClose /><span>{canHide ? 'Hide to tray' : 'Minimize'}</span></button>
    </header>
    <main ref={content}>
      <div className="work-area">{!state ? <div className="empty"><LoaderCircle className="spin" /><p>Loading Desktop Commander…</p></div> : <>
        {view === 'overview' && <Overview state={state} entries={entries} actions={actions} />}
        {view === 'setup' && <Setup key={provider} state={state} actions={actions} provider={provider} setProvider={setProvider} />}
        {view === 'activity' && <ActivityPage entries={entries} actions={actions} />}
        {view === 'settings' && <SettingsPage state={state} update={update} actions={actions} />}
      </>}</div>
    </main>
    <footer className="status-bar">
      <Status phase={state?.phase ?? 'stopped'} awaitingApproval={!!state?.setupUrl} />
      {toast ? <span className={`status-message ${toast.error ? 'error' : ''}`} role="status" title={toast.message}>{toast.message}</span>
        : state?.phase === 'running' && <span className="status-message muted">{tunnelNames[activeTunnel(state)]}</span>}
      <div className="status-actions">
        {(update.phase === 'available' || update.phase === 'ready') && <button className="text-button" type="button" onClick={() => setPage('updates')}><Download /><span>{update.phase === 'ready' ? 'Update ready' : 'Update available'}</span></button>}
        {state?.version && <span className="muted">v{state.version}</span>}
      </div>
    </footer>
  </div>;
}
