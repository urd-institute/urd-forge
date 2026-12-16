/*
 * Starting Claude Code with a message written in the UI (SPEC-05 §2).
 *
 * The client sends text over the terminal WebSocket; the command line is
 * built here. Text is never escaped for a shell: PowerShell, bash and zsh
 * disagree on quoting, and PowerShell 5.1 mangles quotes it hands to other
 * programs. Text made only of characters that are literal inside a
 * double-quoted string in all of them goes on the command line; anything
 * else goes in a file that Claude is asked to read.
 */
import fs from 'node:fs';
import path from 'node:path';

const MAX_LENGTH = 20_000;
const MAX_INLINE = 400;
// No quotes (typographic ones end a PowerShell string too), $, `, \, ! or %.
// The first character rules out an option ("--…").
const INLINE_RE = /^[\p{L}\p{N}/(][\p{L}\p{M}\p{N} .,:;?()/_@#+=*'-]*$/u;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
const KEEP_MS = 7 * 24 * 3600 * 1000;

export class AskError extends Error {}

export function checkText(value) {
  const text = String(value || '').replace(/\r\n?/g, '\n').trim();
  if (!text) throw new AskError('Write what Claude should do first.');
  if (text.length > MAX_LENGTH) throw new AskError('The message is too long (' + MAX_LENGTH + ' characters at most).');
  if (CONTROL_RE.test(text)) throw new AskError('The message contains control characters.');
  return text;
}

/** The command line that starts Claude Code with `value` as its first message. */
export function askCommand(projectDir, tabId, value) {
  const text = checkText(value);
  if (text.length <= MAX_INLINE && INLINE_RE.test(text)) return 'claude "' + text + '"';
  const dir = path.join(projectDir, '.forge', 'asks');
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    try {
      if (Date.now() - fs.statSync(file).mtimeMs > KEEP_MS) fs.rmSync(file);
    } catch {
      /* already gone */
    }
  }
  // Claude Code names the session after what it sees, so the file says what
  // it is about.
  const words = text.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 40);
  const name = (words + '-' + tabId).replace(/-{2,}/g, '-').replace(/^-/, '') + '.md';
  fs.writeFileSync(path.join(dir, name), text + '\n');
  const rel = '.forge/asks/' + name;
  return text.startsWith('/')
    ? 'claude "Read ' + rel + ' - it holds a slash command with its arguments. Run that command."'
    : 'claude "Read ' + rel + ' - it is my message to you. Do what it says."';
}
