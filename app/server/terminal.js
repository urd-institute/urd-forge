/*
 * Command window backend (SPEC-00 §6, SPEC-03).
 * Sessions are keyed by project slug and tab id: a project may have several
 * tabs (up to `terminal.maxTabs`), each its own pty with cwd = the project
 * folder. Attached over WebSocket only — commands are never executed via the
 * HTTP API. Sessions die with the app.
 *
 * node-pty is an optional dependency (native module). If it failed to
 * install, Forge still runs as an overview and the terminal reports itself
 * unavailable (SPEC-00 §8a).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionSignals, withSignals } from './claude-signals.js';
import { checkText } from './ask.js';

let ptyLib = null;
let ptyError = null;
// True when the upstream node-pty is in use on Windows: it ships its own,
// current ConPTY (conpty.dll + OpenConsole.exe from the Windows Terminal
// project), which we prefer over the one built into Windows 10 — the built-in
// one repaints the whole screen on every resize and loses scrollback lines
// and the running program's UI while doing so (measured in ADR-025; the same
// reason VS Code loads the bundled one).
let bundledConpty = false;

export async function loadPty() {
  // Windows: upstream node-pty first, for its bundled ConPTY. Elsewhere the
  // @lydell fork first — it has prebuilt binaries for Linux, upstream has not.
  const order = process.platform === 'win32' ? ['node-pty', '@lydell/node-pty'] : ['@lydell/node-pty', 'node-pty'];
  const errors = [];
  for (const name of order) {
    try {
      ptyLib = await import(name);
      // FORGE_CONPTY=inbox forces the ConPTY built into Windows (diagnostics).
      bundledConpty = process.platform === 'win32' && name === 'node-pty' && process.env.FORGE_CONPTY !== 'inbox';
      break;
    } catch (err) {
      errors.push(err.message);
    }
  }
  if (!ptyLib) ptyError = errors[0];
  return ptyLib != null;
}

// Claude Code is a separate global install; the terminal is a plain shell
// without it. New users hit "claude is not recognized" and cannot tell
// whether it is missing or merely not on Forge's PATH, so look it up once —
// the shells Forge spawns inherit Forge's own environment, which is fixed for
// the life of the process, so the answer cannot change until Forge is
// stopped and started again (the UI restart keeps the supervisor's env).
let claudeStatus = null;
export function detectClaude() {
  if (claudeStatus) return claudeStatus;
  const win = process.platform === 'win32';
  const dirs = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  const exts = win ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.toLowerCase()) : [''];
  let found = null;
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, 'claude' + ext);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        found = candidate;
        break;
      } catch {
        /* keep looking */
      }
    }
    if (found) break;
  }
  // Common install locations that are NOT on this process's PATH: the user
  // installed Claude Code after starting Forge (npm's global bin or the
  // native installer's ~/.local/bin). Report it so the hint can say
  // "restart Forge" instead of "install".
  let installedElsewhere = null;
  if (!found) {
    const home = os.homedir();
    const spots = win
      ? [path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm', 'claude.cmd'), path.join(home, '.local', 'bin', 'claude.exe')]
      : [path.join(home, '.local', 'bin', 'claude'), '/usr/local/bin/claude', '/opt/homebrew/bin/claude', path.join(home, '.npm-global', 'bin', 'claude')];
    installedElsewhere = spots.find((p) => fs.existsSync(p)) || null;
  }
  claudeStatus = { found: found != null, path: found, installedElsewhere };
  return claudeStatus;
}

export function terminalAvailable() {
  return { available: ptyLib != null, error: ptyLib ? null : ptyError, bundledConpty, claude: detectClaude() };
}

// Replayed to a client that (re)attaches. Sized to match the client's
// 10,000-line xterm scrollback rather than a screenful or two.
const SCROLLBACK_LIMIT = 1_000_000;
const TAB_ID_RE = /^[a-z0-9]{4,16}$/;
const TITLE_MAX = 40;
const EOL = process.platform === 'win32' ? '\r' : '\n';
// slug → Map<tabId, { pty, buffer, clients:Set<ws>, dead, tabId, title, createdAt }>
const sessions = new Map();

// index.js registers a listener that broadcasts tab events over /ws/events,
// so every open browser window keeps the same tab list (SPEC-03 §4.1).
let tabListener = null;
export function onTabEvent(fn) {
  tabListener = fn;
}
function emitTab(slug, session, event) {
  if (tabListener) tabListener({ type: 'terminal-tab', slug, event, ...describeTab(session) });
}

/** What the session list shows about a tab. `run` is the agent run in it
 *  (SPEC-04), `spec` the spec it was started for (SPEC-05 §2.4). */
function describeTab(s) {
  return { tabId: s.tabId, title: s.title, locked: Boolean(s.locked), createdAt: s.createdAt, run: s.run || null, spec: s.spec || null, claude: s.signals.summary() };
}

/** Set `run`, `spec` or a title on a session and tell every open window. */
export function updateSession(slug, session, patch) {
  Object.assign(session, patch);
  emitTab(slug, session, 'updated');
}

function defaultShell() {
  if (process.platform === 'win32') return process.env.COMSPEC ? 'powershell.exe' : 'powershell.exe';
  return process.env.SHELL || (process.platform === 'darwin' ? 'zsh' : 'bash');
}

function projectTabs(slug) {
  let tabs = sessions.get(slug);
  if (!tabs) {
    tabs = new Map();
    sessions.set(slug, tabs);
  }
  return tabs;
}

function liveCount(slug) {
  let n = 0;
  for (const s of projectTabs(slug).values()) if (!s.dead) n += 1;
  return n;
}

function cleanTitle(value) {
  return String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, TITLE_MAX);
}

function getSession(slug, tabId, cwd, cols, rows, title) {
  const tabs = projectTabs(slug);
  const existing = tabs.get(tabId);
  if (existing && !existing.dead) return existing;

  const send = (msg) => {
    const payload = JSON.stringify(msg);
    for (const ws of session.clients) if (ws.readyState === 1) ws.send(payload);
  };
  let summary = null;
  const signals = new SessionSignals({
    slug,
    tabId,
    cwd,
    onChange(change) {
      send({ type: 'claude', ...change });
      const next = JSON.stringify(signals.summary());
      if (next === summary) return;
      summary = next;
      emitTab(slug, session, 'updated');
    },
  });
  const proc = ptyLib.spawn(defaultShell(), [], {
    name: 'xterm-256color',
    cols: cols || 100,
    rows: rows || 30,
    cwd,
    env: { ...process.env, FORGE_PROJECT: slug, ...signals.env },
    useConptyDll: bundledConpty,
  });
  const session = {
    pty: proc,
    signals,
    buffer: '',
    clients: new Set(),
    dead: false,
    tabId,
    title: cleanTitle(title) || '',
    createdAt: Date.now(),
  };

  proc.onData((data) => {
    session.buffer = (session.buffer + data).slice(-SCROLLBACK_LIMIT);
    for (const ws of session.clients) {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'data', data }));
    }
  });
  proc.onExit(({ exitCode }) => {
    session.dead = true;
    signals.dispose();
    // `closed` tells other windows the user closed the tab (remove it) as
    // opposed to the program ending on its own (keep it, offer a restart).
    for (const ws of session.clients) {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'exit', exitCode, closed: session.closed }));
    }
    if (tabs.get(tabId) === session) tabs.delete(tabId);
    emitTab(slug, session, session.closed ? 'closed' : 'exit');
  });

  tabs.set(tabId, session);
  emitTab(slug, session, 'created');
  return session;
}

/** Server-generated tab id (the client normally makes its own, SPEC-03 §4.1). */
function newTabId() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 8; i += 1) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

/**
 * Start a tab without a browser attached — scheduled agent runs (SPEC-04
 * §B.2). The tab is announced over the events socket like any other, so an
 * open panel picks it up and attaches with replay. Throws when the terminal
 * is unavailable or the project is at its tab limit.
 */
export function spawnSession(slug, { cwd, title, cols, rows, maxTabs }) {
  if (!ptyLib) throw new Error('Terminal is unavailable: node-pty could not be loaded.');
  const limit = Math.max(1, Number(maxTabs) || 6);
  if (liveCount(slug) >= limit) {
    throw new Error('This project already has ' + limit + ' terminal tabs open (terminal.maxTabs).');
  }
  let tabId = newTabId();
  while (projectTabs(slug).has(tabId)) tabId = newTabId();
  const session = getSession(slug, tabId, cwd, cols || 120, rows || 40, title);
  // The agent's name stays on the tab; programs' window titles do not replace it.
  session.locked = true;
  return session;
}

export function findSession(slug, tabId) {
  const s = projectTabs(slug).get(tabId);
  return s && !s.dead ? s : null;
}

/** Type a command line into a session, as if entered at the prompt. */
export function writeCommand(session, command) {
  if (!session || session.dead) return false;
  // A running Claude Code takes the message of `claude "message"`, not the
  // command line around it.
  if (session.signals.active) {
    sayToClaude(session, command.replace(/^claude "([^"]+)"$/, '$1'));
    return true;
  }
  session.signals.starting(command);
  session.pty.write(withSignals(command) + EOL);
  return true;
}

/** Subscribe to a session's end; returns a disposer. */
export function onSessionExit(session, fn) {
  const sub = session.pty.onExit(({ exitCode }) => fn(exitCode));
  return () => sub.dispose();
}

/** A message for a running Claude Code. Bracketed paste keeps line breaks and
 *  quotes; Enter has to come after Claude Code has taken the paste in. */
function sayToClaude(session, text) {
  const write = (keys) => {
    if (!session.dead && session.signals.active) session.pty.write(keys);
  };
  write('\x1b[200~' + text + '\x1b[201~');
  setTimeout(() => write('\r'), 400);
  if (!text.startsWith('/')) return;
  // Commands like /model open a dialog that neither hooks nor log mention:
  // when nothing has happened, the terminal is where to look.
  const sentAt = Date.now();
  setTimeout(() => {
    const { signals } = session;
    if (session.dead || !signals.active || signals.state === 'working' || signals.lastAt >= sentAt) return;
    for (const ws of session.clients) if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'claude-dialog' }));
  }, 2200);
}

/**
 * The Simple view's buttons and text field (SPEC-05 §3.3), turned into the
 * keys Claude Code's own interface expects. Only while the hooks say it is
 * running, so nothing meant for Claude lands in a shell.
 */
function talkToClaude(session, msg) {
  const { signals } = session;
  if (!signals.active) throw new Error('Claude Code is not running in this session.');
  if (signals.headless) throw new Error('This run takes no input.');
  const write = (keys) => {
    if (!session.dead && signals.active) session.pty.write(keys);
  };
  if (msg.type === 'claude-interrupt') {
    signals.noteInput('\x1b');
    write('\x1b');
    return;
  }
  if (msg.type === 'claude-answer') {
    const answer = signals.answerKeys(msg.id, msg.choice);
    if (!answer) throw new Error('That question is no longer open.');
    setTimeout(() => write(answer.keys), answer.delay);
    return;
  }
  if (msg.type === 'claude-say') {
    const text = checkText(msg.text);
    if (signals.view().ask) throw new Error('Answer the open question first.');
    sayToClaude(session, text);
  }
}

/** Sessions of a project where Claude waits for an answer (project picker). */
export function waitingCount(slug) {
  let n = 0;
  for (const s of projectTabs(slug).values()) if (!s.dead && s.signals.asks.length) n += 1;
  return n;
}

export function attachTerminal(ws, { slug, tabId, cwd, cols, rows, presets, maxTabs, title, onMessage }) {
  const refuse = (message) => {
    ws.send(JSON.stringify({ type: 'unavailable', message }));
    ws.close();
  };
  if (!ptyLib) {
    refuse(
      'Terminal is unavailable: node-pty could not be loaded (' +
        (ptyError || 'unknown error') +
        '). Forge still works as an overview. See README → Requirements.'
    );
    return;
  }
  if (!TAB_ID_RE.test(tabId || '')) {
    refuse('Invalid terminal tab id.');
    return;
  }

  const existing = projectTabs(slug).get(tabId);
  const fresh = !existing || existing.dead;
  const limit = Math.max(1, Number(maxTabs) || 6);
  if (fresh && liveCount(slug) >= limit) {
    refuse('This project already has ' + limit + ' terminal tabs open (terminal.maxTabs) — close one first.');
    return;
  }
  let session;
  try {
    session = getSession(slug, tabId, cwd, cols, rows, title);
  } catch (err) {
    refuse('Could not start shell: ' + err.message);
    return;
  }

  session.clients.add(ws);
  ws.send(
    JSON.stringify({
      type: 'ready',
      presets,
      shell: defaultShell(),
      cwd,
      fresh,
      tabId,
      title: session.title,
    })
  );
  if (session.buffer) ws.send(JSON.stringify({ type: 'data', data: session.buffer, replay: true }));

  if (session.signals.view()) {
    ws.send(JSON.stringify({ type: 'claude', reset: true, items: session.signals.items, view: session.signals.view() }));
  }

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (session.dead) return;
    if (msg.type === 'input' && typeof msg.data === 'string') {
      session.signals.noteInput(msg.data);
      session.pty.write(msg.data);
    } else if (msg.type === 'resize' && msg.cols > 0 && msg.rows > 0) {
      try {
        session.pty.resize(Math.floor(msg.cols), Math.floor(msg.rows));
      } catch {
        /* pty may be closing */
      }
    } else if (msg.type === 'kill') {
      // User asked to stop the session (Stop button) or close the tab
      // (`close: true`). onExit does the cleanup and notifies every client.
      if (msg.close === true) session.closed = true;
      try {
        session.pty.kill();
      } catch {
        /* already gone */
      }
    } else if (msg.type === 'preset' && typeof msg.command === 'string') {
      // Presets come from forge.config.yaml (or the built-in defaults) and are
      // matched against the server-side list — the client cannot invent commands.
      const found = presets.flatMap((g) => g.items).find((p) => p.command === msg.command);
      if (found) writeCommand(session, found.command);
    } else if (msg.type === 'title' && typeof msg.title === 'string') {
      // Tab name (from a preset label, the program's OSC title, or the user).
      // Kept server-side so it survives reloads and is shared between windows.
      // A locked name (an agent's, or one the user typed) only changes on an
      // explicit rename (`locked: true`) — never from a program's window title.
      const title = cleanTitle(msg.title);
      if (title !== session.title && (!session.locked || msg.locked === true)) {
        session.title = title;
        if (msg.locked === true) session.locked = true;
        emitTab(slug, session, 'updated');
      }
    } else if (typeof msg.type === 'string' && msg.type.startsWith('claude-')) {
      try {
        talkToClaude(session, msg);
      } catch (err) {
        if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'notice', message: err.message }));
      }
    } else if (onMessage && typeof msg.type === 'string') {
      // Anything else (agent runs, SPEC-04): the caller decides, and builds
      // whatever gets typed into the pty from files on disk — never from
      // the message itself.
      try {
        onMessage(msg, session);
      } catch (err) {
        if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'notice', message: err.message }));
      }
    }
  });

  ws.on('close', () => {
    session.clients.delete(ws);
    // Session stays alive for reattachment; it dies with the app (§6).
  });
}

/** Live tabs of a project, in creation order. */
export function listTabs(slug) {
  const out = [];
  for (const s of projectTabs(slug).values()) {
    if (!s.dead) out.push({ ...describeTab(s), alive: true });
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

/** Live sessions for the dev-server scan: [{slug, tabId, title, buffer}]. */
export function liveSessions() {
  const out = [];
  for (const [slug, tabs] of sessions) {
    for (const s of tabs.values()) {
      if (!s.dead) out.push({ slug, tabId: s.tabId, title: s.title, buffer: s.buffer });
    }
  }
  return out;
}

export function killAll() {
  for (const tabs of sessions.values()) {
    for (const s of tabs.values()) {
      try {
        s.pty.kill();
      } catch {
        /* already gone */
      }
    }
  }
  sessions.clear();
}
