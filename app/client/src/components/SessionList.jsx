import React, { useEffect, useState } from 'react';
import { SessionMark } from './bits.jsx';

/*
 * The sessions of a project (SPEC-05 §2.2), in two groups: the ones the user
 * works in, and agents running in the background. A session has to be stopped
 * before it can be removed from the list.
 */
function duration(from, to) {
  const min = Math.floor((to - from) / 60000);
  if (min < 1) return '';
  if (min < 60) return min + ' min';
  const h = Math.floor(min / 60);
  return h < 24 ? h + ' h ' + (min % 60) + ' min' : Math.floor(h / 24) + ' d';
}

export function agentWorking(t) {
  return Boolean(t.run && !t.run.endedAt && !t.ended);
}

/** { key, text }: what the session is doing, as a mark and as words. */
export function sessionState(t, now) {
  if (t.run) {
    const started = Date.parse(t.run.startedAt);
    if (agentWorking(t)) return { key: 'working', text: ['Working', duration(started, now)].filter(Boolean).join(', ') };
    if (t.run.outcome !== 'finished') return { key: 'stopped', text: 'Stopped' };
    const n = t.run.suggestions;
    return { key: 'finished', text: 'Finished' + (t.run.mode === 'approve' || n == null ? '' : ', ' + n + ' suggestion' + (n === 1 ? '' : 's')) };
  }
  if (t.ended) return { key: 'stopped', text: 'Stopped' };
  if (t.claude && t.claude.state !== 'closed') {
    const { state, since } = t.claude;
    if (state === 'waiting') return { key: 'waiting', text: 'Waiting for you' };
    if (state === 'working') return { key: 'working', text: ['Working', duration(since, now)].filter(Boolean).join(', ') };
    if (state === 'finished') return { key: 'finished', text: 'Finished' };
    return { key: 'ready', text: 'Ready' };
  }
  const open = duration(t.createdAt || now, now);
  return { key: 'ready', text: open ? 'Open for ' + open : 'Just opened' };
}

export default function SessionList({ tabs, activeId, onSelect, onStop, onRemove, onRename }) {
  const [now, setNow] = useState(Date.now());
  const [armed, setArmed] = useState(null); // tabId whose Stop was clicked once
  const [renaming, setRenaming] = useState(null); // { tabId, draft }
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!armed) return undefined;
    const id = setTimeout(() => setArmed(null), 4000);
    return () => clearTimeout(id);
  }, [armed]);

  function commit() {
    if (renaming && renaming.draft.trim()) onRename(renaming.tabId, renaming.draft);
    setRenaming(null);
  }

  function row(t) {
    const state = sessionState(t, now);
    // The shell an agent run leaves behind is not worth a second click.
    const removable = t.ended || (t.run && t.run.endedAt);
    const current = t.tabId === activeId;
    const subagents = !t.ended && t.claude ? t.claude.subagents.filter((a) => !a.done) : [];
    return (
      <li key={t.tabId} className="session" aria-current={current ? 'true' : undefined}>
        {renaming && renaming.tabId === t.tabId ? (
          <input
            autoFocus
            aria-label="Session name"
            value={renaming.draft}
            maxLength={40}
            onChange={(e) => setRenaming({ ...renaming, draft: e.target.value })}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setRenaming(null);
            }}
          />
        ) : (
          <button
            type="button"
            className="session-open"
            onClick={() => onSelect(t.tabId)}
            onDoubleClick={() => setRenaming({ tabId: t.tabId, draft: t.title })}
            title={t.title + '\nAlt+' + (tabs.indexOf(t) + 1) + '. Double-click to rename.'}
          >
            <SessionMark state={state.key} />
            <span className="session-text">
              <span className="session-title">{t.title}</span>
              <span className="row-sub">{state.text}</span>
            </span>
            {t.unread && !current && <span className="update-dot" title="New output" />}
          </button>
        )}
        {removable ? (
          <button type="button" className="session-act" onClick={() => onRemove(t)} title="Remove from the list">
            Remove
          </button>
        ) : (
          <button
            type="button"
            className={'session-act' + (armed === t.tabId ? ' armed' : '')}
            onClick={() => {
              if (armed === t.tabId) {
                setArmed(null);
                onStop(t);
              } else setArmed(t.tabId);
            }}
            title="Ends the shell and everything running in it"
          >
            {armed === t.tabId ? 'Stop now?' : 'Stop'}
          </button>
        )}
        {subagents.length > 0 && (
          <ul className="subagents" aria-label="Agents this session started">
            {subagents.map((a) => (
              <li key={a.id}>
                <SessionMark state="working" size={11} />
                <span>
                  {a.type}
                  {a.action && <span className="row-sub">{a.action}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  }

  const own = tabs.filter((t) => !t.run);
  const agents = tabs.filter((t) => t.run);
  return (
    <nav className="session-list" aria-label="Sessions">
      {own.length > 0 && (
        <div>
          <h3>Sessions</h3>
          <ul>{own.map(row)}</ul>
        </div>
      )}
      {agents.length > 0 && (
        <div>
          <h3>Agents</h3>
          <ul>{agents.map(row)}</ul>
        </div>
      )}
    </nav>
  );
}
