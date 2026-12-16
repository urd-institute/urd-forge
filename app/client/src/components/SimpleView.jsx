import React, { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SessionMark, UntrustedMarkdown } from './bits.jsx';

/*
 * A Claude Code session as a conversation (SPEC-05 §3.3): what was said, the
 * steps folded together, and the open question as buttons. A reader on top of
 * the real terminal session, which keeps running and is one click away.
 */
const COUNTS = {
  read: ['read 1 file', (n) => 'read ' + n + ' files'],
  edit: ['changed 1 file', (n) => 'made ' + n + ' file changes'],
  run: ['ran 1 command', (n) => 'ran ' + n + ' commands'],
  search: ['searched once', (n) => 'searched ' + n + ' times'],
  agent: ['started 1 agent', (n) => 'started ' + n + ' agents'],
  ask: ['asked you a question', (n) => 'asked you ' + n + ' questions'],
  other: ['used 1 other tool', (n) => 'used other tools ' + n + ' times'],
};

/** Only what has happened: a step that waits for approval or failed did not. */
function summarize(all) {
  const tools = all.filter((t) => t.done && !t.error);
  const failed = all.filter((t) => t.error).length;
  const counts = new Map();
  for (const t of tools) counts.set(t.act, (counts.get(t.act) || 0) + 1);
  const parts = [...counts].map(([act, n]) => (n === 1 ? COUNTS[act][0] : COUNTS[act][1](n)));
  if (failed) parts.push(failed === 1 ? '1 step did not go through' : failed + ' steps did not go through');
  if (!parts.length) return all[all.length - 1].label;
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Consecutive tool calls become one entry. */
function group(items) {
  const out = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (item.kind !== 'tool') out.push(item);
    else if (last && last.kind === 'tools') last.tools.push(item);
    else out.push({ id: 'g' + item.id, kind: 'tools', tools: [item] });
  }
  return out;
}

// Markdown is re-rendered only when its own text changes, not on every step.
const Text = memo(function Text({ text }) {
  return (
    <div>
      <UntrustedMarkdown text={text} />
    </div>
  );
});

function Entry({ item }) {
  if (item.kind === 'user') return <div className="said">{item.text}</div>;
  if (item.kind === 'text') return <Text text={item.text} />;
  if (item.kind === 'note') return <p className="simple-note">{item.text}</p>;
  return (
    <details className="tool-group">
      <summary>{summarize(item.tools)}</summary>
      <ul>
        {item.tools.map((t) => (
          <li key={t.id} className={t.error ? 'failed' : undefined}>
            {t.label}
            {t.error ? ' (did not go through)' : t.done ? '' : ' (not done yet)'}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Ask({ ask, onSend, onFull }) {
  const answer = (choice) => onSend({ type: 'claude-answer', id: ask.id, choice });
  const full = (
    <button type="button" className="button" onClick={onFull}>
      Answer in the full terminal
    </button>
  );
  if (ask.kind === 'question') {
    return (
      <div className="ask">
        {ask.questions.map((q, i) => (
          <React.Fragment key={i}>
            <h3>{q.question}</h3>
            {ask.simple ? (
              <div className="ask-options">
                {q.options.map((o, j) => (
                  <button key={j} type="button" onClick={() => answer(j)}>
                    <strong>{o.label}</strong>
                    {o.description && <span className="row-sub">{o.description}</span>}
                  </button>
                ))}
              </div>
            ) : (
              <ul>
                {q.options.map((o, j) => (
                  <li key={j}>{o.label}</li>
                ))}
              </ul>
            )}
          </React.Fragment>
        ))}
        <div className="ask-actions">
          {ask.simple && (
            <button type="button" className="button" onClick={() => answer('deny')}>
              Skip the question
            </button>
          )}
          {full}
        </div>
      </div>
    );
  }
  return (
    <div className="ask">
      <h3>
        {ask.kind === 'plan' ? 'Claude has a plan. Approve it?' : (ask.agent ? 'An agent (' + ask.agent + ')' : 'Claude') + ' asks to: ' + ask.label}
      </h3>
      {ask.detail && <pre>{ask.detail}</pre>}
      <div className="ask-actions">
        {ask.simple && (
          <>
            <button type="button" className="button primary" onClick={() => answer('allow')}>
              Allow once
            </button>
            <button type="button" className="button" onClick={() => answer('deny')}>
              Deny
            </button>
          </>
        )}
        {full}
      </div>
    </div>
  );
}

function nowText(view, items) {
  if (view.state === 'closed' && view.headless) return 'The run has ended';
  if (view.state === 'closed') return 'Claude Code has ended. The shell is in the full terminal';
  if (view.state === 'waiting') return 'Waiting for you';
  if (view.state === 'finished') return 'Finished';
  if (view.state !== 'working') return 'Ready';
  const step = [...items].reverse().find((x) => x.kind === 'tool' && !x.done);
  return step ? step.label : 'Working';
}

export default function SimpleView({ items, view, onSend, onFull }) {
  const [text, setText] = useState('');
  const log = useRef(null);
  const pinned = useRef(true); // follow new output unless the user scrolled up
  useLayoutEffect(() => {
    if (pinned.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  });
  useEffect(() => {
    const el = log.current;
    const ro = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  function send(e) {
    if (e) e.preventDefault();
    if (!text.trim()) return;
    onSend({ type: 'claude-say', text });
    setText('');
    pinned.current = true;
  }

  const working = view.state === 'working';
  return (
    <div className="simple">
      <div
        className="simple-log"
        ref={log}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        <div className="simple-col">
          {items.length === 0 && <p className="simple-note">Nothing said yet.</p>}
          {group(items).map((item) => (
            <Entry key={item.id} item={item} />
          ))}
        </div>
      </div>
      <div className="simple-foot">
        <div className="simple-col">
          <div className="simple-now" role="status">
            <SessionMark state={view.state === 'closed' ? 'stopped' : view.state} />
            <span>{nowText(view, items)}</span>
            {working && !view.headless && (
              <button type="button" className="button" onClick={() => onSend({ type: 'claude-interrupt' })}>
                Interrupt
              </button>
            )}
            {view.state === 'closed' && (
              <button type="button" className="button" onClick={onFull}>
                Full terminal
              </button>
            )}
          </div>
          {view.ask && <Ask key={view.ask.id} ask={view.ask} onSend={onSend} onFull={onFull} />}
          {!view.ask && !view.headless && view.state !== 'closed' && (
            <form className="simple-say" onSubmit={send}>
              <textarea
                rows={1}
                value={text}
                maxLength={20000}
                aria-label="Message to Claude"
                placeholder={working ? 'Add something while Claude works' : 'Write to Claude'}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
                }}
              />
              <button type="submit" className="button primary" disabled={!text.trim()}>
                Send
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
