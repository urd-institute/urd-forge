import React, { useMemo, useState } from 'react';
import { specStart } from '../start.js';
import { Highlight, StatusMark, StatusText, STATUS_LABELS, fileLink, splitPhase } from './bits.jsx';

/*
 * The spec list (SPEC-05 §1.4): one sortable row per spec, with a status
 * filter on top of the text/topic filter the Specs screen already applied
 * (`visible`: Map(file → { snippet })).
 */
const STATUS_ORDER = ['in-progress', 'approved', 'draft', 'done', 'superseded', 'unknown'];

const SORTS = {
  id: (s) => (s.id || s.file).toLowerCase(),
  title: (s) => (s.title || '').toLowerCase(),
  status: (s) => STATUS_ORDER.indexOf(s.status),
  updated: (s) => s.mtime || 0,
};

/** The phases whose steps mention each spec id: Map(id → ['Phase 3']). */
function phasesBySpec(roadmap) {
  const out = new Map();
  for (const phase of (roadmap && roadmap.phases) || []) {
    const { no, name } = splitPhase(phase.title);
    for (const item of phase.items) {
      for (const id of item.text.match(/\bSPEC-[A-Za-z0-9]+/gi) || []) {
        const key = id.toUpperCase();
        const list = out.get(key) || [];
        if (!list.includes(no || name)) out.set(key, [...list, no || name]);
      }
    }
  }
  return out;
}

export default function SpecList({ slug, specs, visible, roadmap, words, topics, onTopic, onCreateAgent, onStart }) {
  const [sort, setSort] = useState({ key: 'id', dir: 1 });
  const [status, setStatus] = useState(null); // null = every status
  const phases = useMemo(() => phasesBySpec(roadmap), [roadmap]);
  const byId = new Map(specs.filter((s) => s.id).map((s) => [s.id.toUpperCase(), s]));
  const found = specs.filter((s) => visible.has(s.file));
  const present = STATUS_ORDER.filter((k) => specs.some((s) => s.status === k));
  // A status that no longer occurs (its last spec moved on) must not hide everything.
  const active = present.includes(status) ? status : null;
  const value = SORTS[sort.key];
  const rows = found
    .filter((s) => !active || s.status === active)
    .sort((a, b) => {
      const x = value(a);
      const y = value(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || SORTS.id(a).localeCompare(SORTS.id(b));
    });

  function head(key, label) {
    const on = sort.key === key;
    return (
      <th scope="col" aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
        <button type="button" onClick={() => setSort({ key, dir: on ? -sort.dir : 1 })}>
          {label}
          <span aria-hidden="true">{on ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</span>
        </button>
      </th>
    );
  }

  /** Another spec, linked and with its own status when it is in this project. */
  function specRef(id) {
    const other = byId.get(id.toUpperCase());
    if (!other) {
      return (
        <span key={id} className="spec-ref muted">
          {id}
        </span>
      );
    }
    return (
      <a key={id} className="spec-ref" href={fileLink(slug, 'specs/' + other.file)} title={other.title || undefined}>
        <StatusMark status={other.status} size={12} label={STATUS_LABELS[other.status]} />
        {id}
      </a>
    );
  }

  return (
    <>
      <div className="status-filter" role="group" aria-label="Filter by status">
        <button type="button" aria-pressed={!active} onClick={() => setStatus(null)}>
          All <span className="count">{found.length}</span>
        </button>
        {present.map((k) => (
          <button key={k} type="button" aria-pressed={active === k} onClick={() => setStatus(active === k ? null : k)}>
            <StatusMark status={k} />
            {STATUS_LABELS[k]} <span className="count">{found.filter((s) => s.status === k).length}</span>
          </button>
        ))}
      </div>
      {rows.length === 0 && found.length > 0 && <p className="muted">None of the matching specs has this status.</p>}
      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="spec-table">
            <thead>
              <tr>
                {head('id', 'Spec')}
                {head('title', 'Title')}
                {head('status', 'Status')}
                <th scope="col">Depends on</th>
                <th scope="col">Blocks</th>
                <th scope="col">Roadmap</th>
                {head('updated', 'Updated')}
                <th scope="col">Claude Code</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const { snippet } = visible.get(s.file);
                const start = specStart(s);
                return (
                  <tr key={s.file}>
                    <th scope="row" className="mono">
                      <Highlight text={s.id || s.file} words={words} />
                    </th>
                    <td className="spec-main">
                      <a className="spec-link" href={fileLink(slug, 'specs/' + s.file)}>
                        <Highlight text={s.title || s.file} words={words} />
                      </a>
                      {(s.topics || []).length > 0 && (
                        <div className="row-topics">
                          {s.topics.map((t) => (
                            <button key={t} type="button" aria-pressed={topics.includes(t)} onClick={() => onTopic(t)} title={'Filter by #' + t}>
                              #{t}
                            </button>
                          ))}
                        </div>
                      )}
                      {snippet && (
                        <div className="spec-snippet">
                          <Highlight text={snippet} words={words} />
                        </div>
                      )}
                      {s.parseError && <div className="small error-text">{s.parseError}</div>}
                    </td>
                    <td>
                      <StatusText status={s.status} />
                    </td>
                    <td>{s.dependsOn.map(specRef)}</td>
                    <td>{s.blocks.map(specRef)}</td>
                    <td className="muted">{((s.id && phases.get(s.id.toUpperCase())) || []).join(', ')}</td>
                    <td className="muted nowrap">{s.mtime ? new Date(s.mtime).toISOString().slice(0, 10) : ''}</td>
                    <td>
                      <span className="row-actions">
                        {start && (
                          <button type="button" className="link-button" onClick={() => onStart(start)} title={start.hint}>
                            {start.label}
                          </button>
                        )}
                        {s.id && !s.parseError && (
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => onCreateAgent(s)}
                            title={'Draft an agent that keeps the project in line with ' + s.id}
                          >
                            Make agent
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
