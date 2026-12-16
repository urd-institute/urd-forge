/*
 * Run by Claude Code as a hook in sessions Forge starts (SPEC-05 §3.1): adds
 * one line to the session's signal file, which claude-signals.js reads. It
 * prints nothing and always exits 0, so it can never affect the session.
 */
import fs from 'node:fs';

const MAX_STRING = 6000;
const FIELDS = ['hook_event_name', 'session_id', 'transcript_path', 'source', 'reason', 'agent_id', 'agent_type', 'tool_name', 'tool_input'];

function trim(v) {
  if (typeof v === 'string') return v.length > MAX_STRING ? v.slice(0, MAX_STRING) + '\n[cut]' : v;
  if (Array.isArray(v)) return v.map(trim);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x)]));
  return v;
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  try {
    const event = JSON.parse(raw);
    const out = { t: Date.now() };
    for (const f of FIELDS) if (event[f] !== undefined) out[f] = trim(event[f]);
    fs.appendFileSync(process.env.FORGE_SIGNALS, JSON.stringify(out) + '\n');
  } catch {
    /* no signal file, or not JSON: nothing to report */
  }
});
