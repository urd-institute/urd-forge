import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ProgressRing, useDismiss } from './bits.jsx';

/*
 * The frame around every screen (SPEC-05 §1): brand, project picker, global
 * search and the app-wide screens on one line; below it the current
 * project's own screens as tabs.
 */
const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'roadmap', label: 'Roadmap' },
  { key: 'specs', label: 'Specs', count: (p) => p.specCount },
  { key: 'decisions', label: 'Decisions' },
  // Agents and their suggestions (SPEC-04); the count is open suggestions.
  { key: 'agents', label: 'Agents', count: (p) => p.openSuggestionCount, alert: true },
];

function projectLink(slug, view) {
  return '#/p/' + encodeURIComponent(slug) + (view && view !== 'overview' ? '/' + view : '');
}

/** Which tab a route belongs to — a file opened from a screen keeps its tab lit. */
function activeTab(route) {
  if (route.view === 'terminal') return 'overview';
  if (route.view === 'import-spec') return 'specs';
  if (route.view !== 'file') return route.view;
  const path = route.query.get('path') || '';
  if (path.startsWith('specs/')) return 'specs';
  if (path.startsWith('agents/')) return 'agents';
  if (path === 'ROADMAP.md') return 'roadmap';
  if (path === 'DOCS.md') return 'decisions';
  return 'overview';
}

function projectMeta(p) {
  const parts = p.waitingSessions > 0 ? ['Waiting for you'] : [];
  parts.push(p.specCount ? `${p.openSpecCount} open of ${p.specCount} spec${p.specCount === 1 ? '' : 's'}` : 'No specs');
  if (p.openSuggestionCount > 0) parts.push(`${p.openSuggestionCount} suggestion${p.openSuggestionCount === 1 ? '' : 's'}`);
  if (p.runningAgents > 0) parts.push(`${p.runningAgents} agent${p.runningAgents === 1 ? '' : 's'} working`);
  return parts.join(', ');
}

function ProjectPicker({ projects, current, archivedCount }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const wrap = useRef(null);
  const button = useRef(null);
  const list = useRef(null);
  useDismiss(wrap, open, () => setOpen(false));

  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return projects.filter((p) => words.every((w) => (p.name + ' ' + p.slug).toLowerCase().includes(w)));
  }, [projects, query]);

  function show() {
    setQuery('');
    setCursor(Math.max(0, projects.findIndex((p) => current && p.slug === current.slug)));
    setOpen(true);
  }
  useEffect(() => {
    const el = open && list.current && list.current.querySelector('[data-cursor="true"]');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [open, cursor]);

  function onKey(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (found.length) setCursor((c) => (c + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length);
    } else if (e.key === 'Enter' && found[cursor]) {
      e.preventDefault();
      setOpen(false);
      location.hash = projectLink(found[cursor].slug);
    } else if (e.key === 'Escape') {
      setOpen(false);
      if (button.current) button.current.focus();
    }
  }

  return (
    <div className="picker" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="picker-button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => (open ? setOpen(false) : show())}
      >
        {current ? (
          <>
            <ProgressRing pct={current.progress} />
            <span className="picker-name">{current.name}</span>
            {current.progress != null && <span className="picker-pct">{Math.round(current.progress)}%</span>}
          </>
        ) : (
          <span className="picker-name">Choose a project</span>
        )}
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M4 5.2L7 2.2l3 3M4 8.8l3 3 3-3" />
        </svg>
      </button>
      {open && (
        <div className="popover picker-menu" role="dialog" aria-label="Choose a project">
          <div className="picker-find">
            <input
              type="search"
              autoFocus
              value={query}
              placeholder="Find a project"
              aria-label="Find a project"
              onChange={(e) => {
                setQuery(e.target.value);
                setCursor(0);
              }}
              onKeyDown={onKey}
            />
          </div>
          <div className="picker-list" ref={list}>
            {found.map((p, i) => (
              <React.Fragment key={p.slug}>
                {/* The server lists pinned projects first; mark where they end. */}
                {i > 0 && found[i - 1].pinned && !p.pinned && <div className="picker-divider" />}
                <a
                  href={projectLink(p.slug)}
                  className="picker-row"
                  data-cursor={i === cursor}
                  aria-current={current && current.slug === p.slug ? 'true' : undefined}
                  onMouseMove={() => i !== cursor && setCursor(i)}
                  onClick={() => setOpen(false)}
                >
                  <ProgressRing pct={p.progress} size={28} />
                  <span className="picker-text">
                    <span className="picker-title">
                      {p.name}
                      {p.pinned && (
                        <span className="pin-mark" title="Pinned">
                          ★
                        </span>
                      )}
                    </span>
                    <span className="row-sub">{projectMeta(p)}</span>
                  </span>
                  <span className="picker-pct">{p.progress != null ? Math.round(p.progress) + '%' : ''}</span>
                </a>
              </React.Fragment>
            ))}
            {found.length === 0 && <p className="picker-empty">{projects.length ? 'No project matches.' : 'No projects yet.'}</p>}
          </div>
          <div className="picker-foot" onClick={(e) => e.target.closest('a') && setOpen(false)}>
            <a className="button" href="#/new">
              New project
            </a>
            <a className="button" href="#/">
              All projects
            </a>
            {archivedCount > 0 && (
              <a className="button" href="#/archive">
                Archive ({archivedCount})
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function TopBar({ route, projects, archivedCount, current, updateAvailable, version }) {
  const [draft, setDraft] = useState('');
  const tab = route.slug ? activeTab(route) : null;

  function submitSearch(e) {
    e.preventDefault();
    if (draft.trim()) location.hash = '#/search?q=' + encodeURIComponent(draft.trim());
  }
  const link = (view, label, title) => (
    <a className="top-link" href={'#/' + view} aria-current={route.view === view ? 'page' : undefined} title={title}>
      {label}
    </a>
  );

  return (
    <header className="topbar">
      <div className="topbar-row">
        <a className="brand" href="#/" title={version ? 'urd-forge v' + version + ' · URD Institute' : 'All projects'}>
          <span className="brand-mark" aria-hidden="true">
            ⌘
          </span>
          URD Forge
        </a>
        <span className="brand-slash" aria-hidden="true">
          /
        </span>
        <ProjectPicker projects={projects} current={current} archivedCount={archivedCount} />
        <form className="top-search" onSubmit={submitSearch}>
          <input
            type="search"
            placeholder="Search all projects"
            aria-label="Search all projects"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        </form>
        <nav className="top-links" aria-label="Forge">
          {link('help', 'Help')}
          {link(
            'updates',
            <>Updates{updateAvailable && <span className="update-dot" role="img" aria-label="Update available" />}</>,
            version ? 'This is v' + version : undefined
          )}
          {link('settings', 'Settings')}
        </nav>
      </div>
      {current && (
        <nav className="tabs" aria-label={current.name}>
          {TABS.map((t) => {
            const n = t.count ? t.count(current) : 0;
            return (
              <a key={t.key} href={projectLink(current.slug, t.key)} aria-current={tab === t.key ? 'page' : undefined}>
                {t.label}
                {n > 0 && (
                  <span
                    className={'tab-count' + (t.alert ? ' alert' : '')}
                    title={t.alert ? n + ' open suggestion' + (n === 1 ? '' : 's') : undefined}
                  >
                    {n}
                  </span>
                )}
              </a>
            );
          })}
        </nav>
      )}
    </header>
  );
}
