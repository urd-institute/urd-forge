import React, { useEffect, useRef, useState } from 'react';
import { suggestStarts } from '../start.js';

/*
 * Starting a session (SPEC-05 §2.3): write what Claude should do, take one of
 * the suggestions read from the project's own state, or run a preset.
 */
export default function NewSession({ project, presets, claudeFound, full, onStart, onPreset, onShell }) {
  const [text, setText] = useState('');
  const field = useRef(null);
  useEffect(() => {
    if (field.current) field.current.focus();
  }, []);

  const starts = suggestStarts(project);
  // "/model" and the like are typed into a session that already runs.
  const groups = presets.map((g) => ({ ...g, items: g.items.filter((p) => !p.command.startsWith('/')) })).filter((g) => g.items.length);

  function submit(e) {
    if (e) e.preventDefault();
    const t = text.trim();
    if (!t) {
      field.current.focus();
      return;
    }
    if (onStart({ title: t.replace(/\s+/g, ' ').slice(0, 40), text: t })) setText('');
  }

  return (
    <div className="new-session">
      <form onSubmit={submit}>
        <label htmlFor="new-session-text">What should Claude do?</label>
        <textarea
          id="new-session-text"
          ref={field}
          rows={3}
          value={text}
          maxLength={20000}
          placeholder="Describe the task, or ask about the project"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
          }}
        />
        <div className="new-session-go">
          <span className="row-sub">{full ? 'This project is at its session limit. Stop one first.' : 'Enter starts, Shift+Enter makes a new line'}</span>
          <button type="button" className="button" onClick={onShell} disabled={full}>
            Open empty shell
          </button>
          <button type="submit" className="button primary" disabled={full || !claudeFound}>
            Start session
          </button>
        </div>
      </form>

      {starts.length > 0 && (
        <section>
          <h3>Suggested for this project</h3>
          <div className="start-cards">
            {starts.map((s) => (
              <button key={s.name} type="button" disabled={full || !claudeFound} title={s.hint} onClick={() => onStart(s)}>
                <span className="strong">{s.name}</span>
                <span className="row-sub clamp">{s.detail}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {groups.length > 0 && (
        <section className="start-presets">
          {groups.map((g, i) => (
            <div key={g.group || i}>
              <h3>{g.group || 'Presets'}</h3>
              {g.items.map((p) => (
                <button key={p.label} type="button" className="link-button" disabled={full} title={p.command} onClick={() => onPreset(p)}>
                  {p.label}
                </button>
              ))}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
