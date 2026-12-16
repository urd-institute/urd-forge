/*
 * What a Claude Code session is doing, read from two sources (SPEC-05 §3):
 * hooks tell the status, the session log (JSONL) holds the content. Terminal
 * output is never parsed.
 *
 * The hooks come from a settings file of Forge's own, passed as `--settings`
 * on commands Forge types; the project's and the user's settings are left
 * alone. A `claude` the user types has no hooks and so no signals.
 *
 * The log format belongs to Claude Code and may change: anything unknown is
 * skipped, and a log that cannot be read sets `problem`, which makes the
 * client show the terminal instead.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK_SCRIPT = fileURLToPath(new URL('./claude-hook.js', import.meta.url));
const POLL_MS = 300;
const MAX_ITEMS = 400;
const MAX_TEXT = 40_000;
// A resumed session's log can be very long; the view starts near its end.
const MAX_BACKLOG = 2_000_000;
const LOG_TIMEOUT = 10_000;

let dir = null;
let settingsFile = null;

/** Writes the hook settings. Without them every session is a plain terminal. */
export function initSignals(rootDir) {
  try {
    dir = path.join(rootDir, '.forge', 'signals');
    fs.rmSync(dir, { recursive: true, force: true }); // left over from a previous run
    fs.mkdirSync(dir, { recursive: true });
    const forward = (p) => p.replace(/\\/g, '/');
    const file = forward(path.join(dir, 'settings.json'));
    // Both paths end up inside double quotes in a shell.
    if (/["$`%!]/.test(file + HOOK_SCRIPT)) throw new Error('the installation path has characters a shell would interpret');
    const command = 'node "' + forward(HOOK_SCRIPT) + '"';
    const hook = (extra) => [{ hooks: [{ type: 'command', command, timeout: 10, ...extra }] }];
    const hooks = {};
    for (const name of ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PermissionRequest', 'SubagentStart', 'SubagentStop', 'Stop']) hooks[name] = hook();
    // These fire around every tool call and must not slow Claude down.
    for (const name of ['PreToolUse', 'PostToolUse']) hooks[name] = hook({ async: true });
    fs.writeFileSync(file, JSON.stringify({ hooks }, null, 2));
    settingsFile = file;
  } catch (err) {
    settingsFile = null;
    console.warn('[forge] Session status is unavailable:', err.message);
  }
}

/** Adds Forge's hooks to a command line that starts Claude Code. */
export function withSignals(command) {
  if (!settingsFile || !/^claude(\s|$)/.test(command) || /\s--settings[\s=]/.test(command)) return command;
  return 'claude --settings "' + settingsFile + '"' + command.slice('claude'.length);
}

/** Complete new lines of a growing file, parsed; `pos` moves along. */
class Tail {
  constructor(file, backlog) {
    this.file = file;
    this.pos = 0;
    this.skipFirst = false;
    const size = this.size();
    if (backlog && size > backlog) {
      this.pos = size - backlog;
      this.skipFirst = true; // starts in the middle of a line
    }
  }

  size() {
    try {
      return fs.statSync(this.file).size;
    } catch {
      return -1;
    }
  }

  read() {
    const size = this.size();
    if (size <= this.pos) return [];
    const buf = Buffer.alloc(size - this.pos);
    const fd = fs.openSync(this.file, 'r');
    try {
      fs.readSync(fd, buf, 0, buf.length, this.pos);
    } finally {
      fs.closeSync(fd);
    }
    const end = buf.lastIndexOf(10) + 1;
    if (end === 0) return [];
    this.pos += end;
    let lines = buf.subarray(0, end).toString('utf8').split('\n');
    if (this.skipFirst) {
      lines = lines.slice(1);
      this.skipFirst = false;
    }
    const out = [];
    for (const line of lines) {
      if (!line) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        /* not a record we know */
      }
    }
    return out;
  }
}

const str = (v) => (typeof v === 'string' ? v : '');
const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

/** { act, label }: what a tool call does, in words. */
function describeTool(name, input, cwd) {
  const i = input && typeof input === 'object' ? input : {};
  const file = str(i.file_path || i.notebook_path || i.path);
  const rel = file && path.isAbsolute(file) ? path.relative(cwd, file) : file;
  const shown = (rel.startsWith('..') ? file : rel).replace(/\\/g, '/');
  switch (name) {
    case 'Read':
      return { act: 'read', label: 'Read ' + shown };
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { act: 'edit', label: (name === 'Write' ? 'Write ' : 'Edit ') + shown };
    case 'Bash':
    case 'PowerShell':
      return { act: 'run', label: clip(str(i.description) || 'Run ' + str(i.command), 160) };
    case 'Grep':
    case 'Glob':
    case 'WebSearch':
      return { act: 'search', label: 'Search for ' + clip(str(i.pattern || i.query), 120) };
    case 'WebFetch':
      return { act: 'search', label: 'Fetch ' + clip(str(i.url), 120) };
    case 'Agent':
    case 'Task':
      return { act: 'agent', label: 'Agent: ' + clip(str(i.description), 120) };
    case 'AskUserQuestion':
      return { act: 'ask', label: 'Asked you a question' };
    default:
      return { act: 'other', label: clip(name.replace(/^mcp__(.+?)__/, '$1: '), 120) };
  }
}

/** The part of a permission request that a person needs to see to decide. */
function describeAsk(event, cwd) {
  const input = event.tool_input && typeof event.tool_input === 'object' ? event.tool_input : {};
  const ask = { id: event.t + '-' + event.tool_name, at: event.t, tool: str(event.tool_name), agent: event.agent_id ? str(event.agent_type) || 'agent' : null };
  if (ask.tool === 'AskUserQuestion') {
    const questions = (Array.isArray(input.questions) ? input.questions : []).map((q) => ({
      question: str(q.question),
      options: (Array.isArray(q.options) ? q.options : []).map((o) => ({ label: str(o.label), description: str(o.description) })),
      multi: Boolean(q.multiSelect),
    }));
    // One question with one answer is a single key in the dialog; anything
    // else has to be answered there.
    const simple = questions.length === 1 && !questions[0].multi && questions[0].options.length > 0 && questions[0].options.length < 9;
    return { ...ask, kind: 'question', questions, simple };
  }
  if (ask.tool === 'ExitPlanMode') return { ...ask, kind: 'plan', label: 'Approve the plan', detail: str(input.plan), simple: false };
  const { label } = describeTool(ask.tool, input, cwd);
  let detail;
  if (typeof input.command === 'string') detail = input.command;
  else if (typeof input.content === 'string') detail = input.content;
  else if (typeof input.new_string === 'string') detail = 'Replace:\n' + str(input.old_string) + '\n\nWith:\n' + input.new_string;
  else detail = JSON.stringify(input, null, 2);
  return { ...ask, kind: 'permission', label, detail, simple: true };
}

/**
 * Follows one terminal session. `onChange({ items, reset, view })` is called
 * with what is new; `view` is null when only items changed.
 */
export class SessionSignals {
  constructor({ slug, tabId, cwd, onChange }) {
    this.cwd = cwd;
    this.onChange = onChange;
    this.file = settingsFile ? path.join(dir, slug.replace(/[^A-Za-z0-9._-]/g, '_') + '--' + tabId + '.jsonl') : null;
    this.events = this.file ? new Tail(this.file) : null;
    this.log = null;
    this.reset();
    // `claude -p`: no interface, so no dialogs to answer and nowhere to type.
    this.headless = false;
    this.state = null; // null until the first hook: a plain terminal
    this.timer = this.file ? setInterval(() => this.poll(), POLL_MS) : null;
  }

  reset() {
    this.items = [];
    this.byTool = new Map();
    this.asks = [];
    this.subagents = new Map();
    this.problem = null;
    this.promptAt = 0;
    this.stopAt = 0;
    this.escAt = 0;
    this.lastAt = 0;
  }

  get env() {
    return this.file ? { FORGE_SIGNALS: this.file } : {};
  }

  /** Claude Code is running in the terminal, as far as the hooks tell. */
  get active() {
    return this.state != null && this.state !== 'closed';
  }

  /** Forge is about to type `command` into the shell. */
  starting(command) {
    this.headless = /\s(-p|--print)(\s|$)/.test(command.replace(/"[^"]*"/g, ''));
  }

  dispose() {
    clearInterval(this.timer);
    if (this.file) fs.rm(this.file, { force: true }, () => {});
  }

  view() {
    if (this.state == null) return null;
    return {
      state: this.asks.length ? 'waiting' : this.state,
      since: this.since,
      ask: this.asks[0] || null,
      subagents: [...this.subagents.values()],
      problem: this.problem,
      headless: this.headless,
    };
  }

  /** The view without the ask's details: for the session list. */
  summary() {
    const v = this.view();
    return v && { state: v.state, since: v.since, subagents: v.subagents, problem: v.problem };
  }

  setState(state, at) {
    if (this.state !== state) this.since = at || Date.now();
    this.state = state;
  }

  poll() {
    const before = JSON.stringify(this.view());
    this.changed = new Map();
    this.didReset = false;
    try {
      for (const e of this.events.read()) this.onEvent(e);
      if (this.log) for (const r of this.log.read()) this.onRecord(r);
    } catch (err) {
      this.problem = 'The session log could not be read: ' + err.message;
    }
    const now = Date.now();
    if (this.state === 'working' && !this.items.length && this.promptAt && now - this.promptAt > LOG_TIMEOUT) {
      this.problem = 'The session log could not be read. This version of Claude Code may store it differently.';
    } else if (this.items.length) this.problem = null;
    // Esc before Claude has answered leaves no trace in the hooks or the log.
    if (this.state === 'working' && this.escAt && now - this.escAt > 2500) {
      if (this.lastAt < this.escAt) this.setState('ready');
      this.escAt = 0;
    }
    if (this.items.length > MAX_ITEMS) this.items.splice(0, this.items.length - MAX_ITEMS);
    const view = this.view();
    const moved = JSON.stringify(view) !== before;
    if (moved || this.changed.size || this.didReset) {
      this.onChange({ items: [...this.changed.values()], reset: this.didReset, view: moved ? view : null });
    }
  }

  put(item) {
    const i = this.items.findIndex((x) => x.id === item.id);
    if (i >= 0) this.items[i] = item;
    else this.items.push(item);
    this.changed.set(item.id, item);
  }

  // ── Hooks: status ──────────────────────────────────────────────────────

  onEvent(e) {
    const name = e.hook_event_name;
    this.lastAt = Math.max(this.lastAt, e.t);
    if (!e.agent_id && typeof e.transcript_path === 'string' && /\.jsonl$/.test(e.transcript_path) && (!this.log || this.log.file !== e.transcript_path)) {
      // First event, or /clear, which starts a new session with its own log.
      this.reset();
      this.lastAt = e.t;
      this.didReset = true;
      this.log = new Tail(e.transcript_path, MAX_BACKLOG);
    }
    if (name === 'SessionStart') {
      if (this.state !== 'working' || e.source !== 'compact') this.setState('ready', e.t);
    } else if (name === 'UserPromptSubmit') {
      this.asks = [];
      this.promptAt = e.t;
      this.escAt = 0;
      this.setState('working', e.t);
    } else if (name === 'PermissionRequest') {
      // Headless, a request nobody can answer is refused at once.
      if (!this.headless) this.asks.push(describeAsk(e, this.cwd));
    } else if (name === 'PostToolUse') {
      this.settle((a) => a.tool === e.tool_name && a.at <= e.t);
    } else if (name === 'PreToolUse') {
      const agent = e.agent_id && this.subagents.get(e.agent_id);
      if (agent && !agent.done) agent.action = describeTool(str(e.tool_name), e.tool_input, this.cwd).label;
    } else if (name === 'SubagentStart') {
      this.subagents.set(e.agent_id, { id: e.agent_id, type: str(e.agent_type) || 'agent', action: null, startedAt: e.t, done: false });
      if (this.subagents.size > 12) for (const [id, a] of this.subagents) if (a.done && this.subagents.size > 12) this.subagents.delete(id);
    } else if (name === 'SubagentStop') {
      const agent = this.subagents.get(e.agent_id); // may be one we never saw start
      if (agent) agent.done = true;
    } else if (name === 'Stop') {
      this.asks = [];
      this.stopAt = e.t;
      this.setState('finished', e.t);
    } else if (name === 'SessionEnd' && e.reason !== 'clear') {
      this.asks = [];
      for (const a of this.subagents.values()) a.done = true;
      this.setState('closed', e.t);
    }
  }

  /** Remove the first pending ask that matches. */
  settle(match) {
    const i = this.asks.findIndex(match);
    if (i >= 0) this.asks.splice(i, 1);
  }

  // ── The session log: content ───────────────────────────────────────────

  onRecord(r) {
    if ((r.type !== 'user' && r.type !== 'assistant') || r.isMeta || r.isSidechain || !r.message) return;
    const at = Date.parse(r.timestamp) || 0;
    this.lastAt = Math.max(this.lastAt, at);
    const content = r.message.content;
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
    blocks.forEach((b, i) => {
      const id = r.uuid + ':' + i;
      if (b.type === 'text' && typeof b.text === 'string') {
        if (r.type === 'assistant') {
          if (b.text.trim()) this.put({ id, kind: 'text', text: clip(b.text, MAX_TEXT) });
        } else this.onUserText(id, b.text, at);
      } else if (b.type === 'tool_use' && r.type === 'assistant') {
        // The message itself, when ask.js had to put it in a file.
        if (b.name === 'Read' && /[\\/]\.forge[\\/]asks[\\/]/.test(str(b.input && b.input.file_path))) return;
        const item = { id, kind: 'tool', ...describeTool(str(b.name), b.input, this.cwd), done: false, error: false };
        this.byTool.set(b.id, item);
        this.put(item);
      } else if (b.type === 'tool_result') {
        const item = this.byTool.get(b.tool_use_id);
        if (item) {
          this.byTool.delete(b.tool_use_id);
          this.put(Object.assign(item, { done: true, error: Boolean(b.is_error) }));
        }
      }
    });
    // A background agent that finishes wakes Claude without a new prompt.
    if (r.type === 'assistant' && this.state === 'finished' && at > this.stopAt) this.setState('working', at);
    if (r.isApiErrorMessage) this.setState('finished', at);
  }

  onUserText(id, raw, at) {
    if (raw.startsWith('[Request interrupted by user')) {
      this.asks = [];
      this.put({ id, kind: 'note', text: 'Interrupted' });
      if (at >= this.promptAt) this.setState('ready', at);
      return;
    }
    const command = /<command-name>([^<]*)<\/command-name>/.exec(raw);
    if (command) {
      const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(raw);
      const text = (command[1] + ' ' + (args ? args[1] : '')).trim();
      if (text !== '/clear') this.put({ id, kind: 'user', text: clip(text, MAX_TEXT) });
      return;
    }
    if (/^\s*<[a-z-]+>/.test(raw)) return; // notifications and reminders from Claude Code itself
    if (/^Read \.forge\/agents\/runs\/\S+ and follow it exactly\.$/.test(raw)) {
      this.put({ id, kind: 'note', text: "Started with the agent's instructions" });
      return;
    }
    // A message ask.js put in a file: show what the user wrote.
    const ask = /^Read (\.forge\/asks\/[a-z0-9-]+\.md) - it /.exec(raw);
    let text = raw;
    if (ask) {
      try {
        text = fs.readFileSync(path.join(this.cwd, ask[1]), 'utf8').trim();
      } catch {
        /* cleaned up since */
      }
    }
    if (text.trim()) this.put({ id, kind: 'user', text: clip(text, MAX_TEXT) });
  }

  // ── Input ──────────────────────────────────────────────────────────────

  /** Keys the user typed in the terminal: they may answer the open dialog. */
  noteInput(data) {
    if (!this.active) return;
    if (data === '\x1b') this.escAt = Date.now();
    const ask = this.asks[0];
    if (ask && ask.kind !== 'question' && /^(\r|\n|[1-9]|\x1b|y|n)$/.test(data)) this.asks.shift();
  }

  /**
   * The keys that answer the open dialog, or null when `id` is no longer the
   * one that is open. `choice`: 'allow' | 'deny' | an option's index.
   */
  answerKeys(id, choice) {
    const ask = this.asks[0];
    if (!ask || ask.id !== id || !ask.simple) return null;
    let keys = null;
    if (choice === 'deny') keys = '\x1b';
    else if (ask.kind === 'permission' && choice === 'allow') keys = '1';
    else if (ask.kind === 'question' && Number.isInteger(choice) && choice >= 0 && choice < ask.questions[0].options.length) keys = String(choice + 1);
    if (!keys) return null;
    this.asks.shift();
    if (choice === 'deny') this.escAt = Date.now();
    this.changed = new Map();
    this.onChange({ items: [], reset: false, view: this.view() });
    // The hook runs just before the dialog is drawn.
    return { keys, delay: Math.max(0, 700 - (Date.now() - ask.at)) };
  }
}
