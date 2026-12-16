import React from 'react';
import { marked, Marked } from 'marked';
import { SCHEMES } from '../settings.js';

marked.setOptions({ gfm: true, breaks: false });

export function ProgressBar({ pct, slim = false }) {
  const value = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <div className={'progress' + (slim ? ' slim' : '')} title={value + '%'}>
      <div className="progress-fill" style={{ width: value + '%' }} />
      {!slim && <span className="progress-label mono">{value}%</span>}
    </div>
  );
}

export function StatusPill({ status }) {
  return <span className={'pill status-' + (status || 'unknown')}>{status || 'unknown'}</span>;
}

export const STATUS_LABELS = {
  draft: 'Draft',
  approved: 'Approved',
  'in-progress': 'In progress',
  done: 'Done',
  superseded: 'Superseded',
  unknown: 'Not parsed',
};

/** A spec status as a shape, so statuses differ by more than color (SPEC-05):
 *  dashed ring = draft, dot = approved, half = in progress, check = done,
 *  slash = superseded. */
export function StatusMark({ status, size = 14, label }) {
  const key = STATUS_LABELS[status] ? status : 'unknown';
  return (
    <svg
      className={'status-mark status-' + key}
      width={size}
      height={size}
      viewBox="0 0 14 14"
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : 'true'}
    >
      <circle cx="7" cy="7" r="5.7" />
      {key === 'approved' && <circle className="solid" cx="7" cy="7" r="2.4" />}
      {key === 'in-progress' && <path className="solid" d="M7 3.4a3.6 3.6 0 0 1 0 7.2z" />}
      {key === 'done' && <path className="check" d="M4.4 7.2l1.8 1.8 3.4-3.8" />}
      {key === 'superseded' && <path d="M3.2 10.8l7.6-7.6" />}
    </svg>
  );
}

export function StatusText({ status }) {
  const key = STATUS_LABELS[status] ? status : 'unknown';
  return (
    <span className={'status-text status-' + key}>
      <StatusMark status={key} />
      {STATUS_LABELS[key]}
    </span>
  );
}

/** What a terminal session is doing, as a shape: turning arc = working,
 *  dot = ready, "!" = waits for an answer, check = finished, square = stopped. */
export function SessionMark({ state, size = 14 }) {
  return (
    <svg className={'session-mark state-' + state} width={size} height={size} viewBox="0 0 14 14" aria-hidden="true">
      {state === 'working' && <path d="M7 1.6a5.4 5.4 0 1 1-5.4 5.4" />}
      {state === 'ready' && <circle className="solid" cx="7" cy="7" r="3" />}
      {state === 'waiting' && (
        <>
          <circle className="solid" cx="7" cy="7" r="6.4" />
          <path className="cutout" d="M7 3.6v4M7 9.9v.5" />
        </>
      )}
      {state === 'finished' && <path d="M2.6 7.4l3 3 5.8-6.6" />}
      {state === 'stopped' && <rect x="3" y="3" width="8" height="8" rx="1.4" />}
    </svg>
  );
}

/** Progress as a ring — the project picker. */
export function ProgressRing({ pct, size = 24 }) {
  const full = 2 * Math.PI * 9;
  const value = Math.max(0, Math.min(100, pct || 0));
  return (
    <svg className="ring" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      {value > 0 && (
        <circle
          className="ring-fill"
          cx="12"
          cy="12"
          r="9"
          strokeDasharray={(value / 100) * full + ' ' + full}
          transform="rotate(-90 12 12)"
        />
      )}
    </svg>
  );
}

/** One cell per roadmap step, done ones filled. */
export function StepCells({ done, total }) {
  return (
    <span className="cells" aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={i < done ? 'on' : undefined} />
      ))}
    </span>
  );
}

/** Wraps the matched words in <mark>. */
export function Highlight({ text, words }) {
  const plain = words.filter((w) => !w.topicOnly).map((w) => w.word);
  if (!text || !plain.length) return text || null;
  const re = new RegExp('(' + plain.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig');
  return text.split(re).map((part, i) => (plain.includes(part.toLowerCase()) ? <mark key={i}>{part}</mark> : part));
}

/** Calls `onClose` on a click outside `ref` or Escape, while `open`. */
export function useDismiss(ref, open, onClose) {
  const cb = React.useRef(onClose);
  cb.current = onClose;
  React.useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) cb.current();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') cb.current();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, ref]);
}

/** "Phase 2 — Core logging" → { no: 'Phase 2', name: 'Core logging' }. */
export function splitPhase(title) {
  const m = /^(.{1,24}?)\s+[—–-]\s+(.+)$/.exec(title || '');
  return m ? { no: m[1], name: m[2] } : { no: '', name: title || 'Steps' };
}

/** Inline markdown → plain text, for one-line summaries. */
export function plainText(text) {
  return String(text || '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '');
}

/** Renders local, trusted project markdown. */
export function Markdown({ text }) {
  const html = React.useMemo(() => marked.parse(text || ''), [text]);
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

/* For text Forge did not get from the project's own files: what Claude writes
 * may quote a web page or a hostile file, and this page can reach a terminal.
 * Raw HTML is shown as text, only web links are links, and images are not
 * loaded. */
const untrusted = new Marked({
  renderer: {
    // Positional arguments: marked 12. Newer versions pass one token object.
    html(html) {
      return escapeHtml(html);
    },
    link(href, title, label) {
      return /^https?:\/\//i.test(href) ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;
    },
    image(href, title, text) {
      return escapeHtml(text || href);
    },
  },
});

export function untrustedHtml(text) {
  return untrusted.parse(text || '');
}

export function UntrustedMarkdown({ text }) {
  const html = React.useMemo(() => untrustedHtml(text), [text]);
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function fileLink(slug, path) {
  return '#/p/' + encodeURIComponent(slug) + '/file?path=' + encodeURIComponent(path);
}

export function ViewHeader({ kicker, title, children }) {
  return (
    <header className="view-header">
      {kicker && <div className="kicker mono">{kicker}</div>}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function ErrorNote({ children }) {
  return <div className="error-note">{children}</div>;
}

export function useFetch(loader, deps) {
  const [state, setState] = React.useState({ data: null, error: null, loading: true });
  React.useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    loader()
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((err) => alive && setState({ data: null, error: err.message, loading: false }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

export function timeAgo(ms) {
  if (!ms) return '';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(ms).toISOString().slice(0, 10);
}

/** Swatch buttons for the color schemes (Settings and a project's Overview).
 *  `allowInherit` adds a first option meaning "follow the browser setting". */
export function SchemePicker({ value, onChange, allowInherit = false }) {
  return (
    <div className="scheme-picker" role="group" aria-label="Color scheme">
      {allowInherit && (
        <button
          type="button"
          className={'scheme-option' + (value == null ? ' active' : '')}
          onClick={() => onChange(null)}
          title="Use the scheme chosen on the Settings screen"
        >
          <span className="scheme-swatch inherit" aria-hidden="true">
            ◐
          </span>
          <span>Default</span>
        </button>
      )}
      {SCHEMES.map((s) => (
        <button
          key={s.key}
          type="button"
          className={'scheme-option' + (value === s.key ? ' active' : '')}
          onClick={() => onChange(s.key)}
          title={s.hint}
        >
          <span className="scheme-swatch" aria-hidden="true">
            {s.swatch.map((c) => (
              <i key={c} style={{ background: c }} />
            ))}
          </span>
          <span>{s.label}</span>
        </button>
      ))}
    </div>
  );
}
