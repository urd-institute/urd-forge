import React, { useEffect, useRef, useState } from 'react';
import { api, subscribeEvents } from './api.js';
import Overview from './views/Overview.jsx';
import Roadmap from './views/Roadmap.jsx';
import Specs from './views/Specs.jsx';
import Decisions from './views/Decisions.jsx';
import TerminalPanel from './components/TerminalPanel.jsx';
import Search from './views/Search.jsx';
import FileView from './views/FileView.jsx';
import Home from './views/Home.jsx';
import Help from './views/Help.jsx';
import NewProject from './views/NewProject.jsx';
import ImportSpec from './views/ImportSpec.jsx';
import Update from './views/Update.jsx';
import Settings from './views/Settings.jsx';
import Archive from './views/Archive.jsx';
import Agents from './views/Agents.jsx';
import TopBar from './components/TopBar.jsx';
import { getSetting, onSettingsChange, schemeFor } from './settings.js';

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  const query = new URLSearchParams(queryPart || '');
  if (parts[0] === 'p' && parts[1]) {
    // `sub` is a view's own second level (e.g. agents/suggestions).
    return { view: parts[2] || 'overview', sub: parts[3] || null, slug: decodeURIComponent(parts[1]), query };
  }
  if (parts[0] === 'search') return { view: 'search', slug: null, query };
  if (parts[0] === 'help') return { view: 'help', slug: null, query };
  if (parts[0] === 'new') return { view: 'new', slug: null, query };
  if (parts[0] === 'updates') return { view: 'updates', slug: null, query };
  if (parts[0] === 'archive') return { view: 'archive', slug: null, query };
  if (parts[0] === 'settings') return { view: 'settings', slug: null, query };
  return { view: 'home', slug: null, query };
}

const BRIEF_ASK = 'Read .forge/brief.md and follow the instructions in it.';

/** What a `#/p/<slug>/terminal?autostart=…` link asks Claude to do. */
function autostartAsk(autostart, file) {
  if (autostart === 'brief') return BRIEF_ASK;
  if (autostart === 'spec' && file && /^[A-Za-z0-9._-]+$/.test(file)) {
    return (
      'Read specs/' +
      file +
      ' - a newly imported spec. Review it against CLAUDE.md and the existing specs,' +
      ' set its status and dependencies, add its steps to ROADMAP.md, and log an ADR in DOCS.md if it changes any decisions.'
    );
  }
  return null;
}

/** Applies the theme (light/dark) and the color scheme to the document. The
 *  scheme follows the project being viewed when it has its own. */
function useApplyTheme(slug) {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const setting = getSetting('theme', 'dark');
      const dark = setting === 'dark' || (setting === 'system' && mq.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.documentElement.dataset.scheme = schemeFor(slug);
    };
    apply();
    mq.addEventListener('change', apply);
    const off = onSettingsChange(apply);
    return () => {
      mq.removeEventListener('change', apply);
      off();
    };
  }, [slug]);
}

export default function App() {
  const [route, setRoute] = useState(parseHash);
  const [projects, setProjects] = useState([]);
  const [tick, setTick] = useState(0); // bumped on file-watcher events → views refetch
  const [sessions, setSessions] = useState(''); // who waits for an answer → the picker refetches
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [version, setVersion] = useState('');
  // The terminal panel follows the selected project; on screens without one
  // (Home, Help, Updates…) it keeps showing the last project's sessions.
  const [lastSlug, setLastSlug] = useState(null);
  const panelRef = useRef(null);
  const panelSlug = route.slug || lastSlug;

  useApplyTheme(route.slug);

  useEffect(() => {
    if (route.slug) setLastSlug(route.slug);
  }, [route.slug]);

  // `#/p/<slug>/terminal` is an alias for "open the panel" (at its normal
  // height, never maximized — the page behind should stay visible); an
  // `autostart` query starts Claude Code in a new session, `?tab=<id>` on any
  // project route activates that tab (dev-server list). The query is
  // stripped afterwards so a reload never starts it twice.
  useEffect(() => {
    if (!route.slug || !panelRef.current) return;
    const tab = route.query.get('tab');
    if (route.view === 'terminal') {
      const text = autostartAsk(route.query.get('autostart'), route.query.get('file'));
      if (text) panelRef.current.start({ title: route.query.get('autostart') === 'brief' ? 'Draft the project' : 'Integrate the new spec', text });
      panelRef.current.show('open');
      location.replace('#/p/' + encodeURIComponent(route.slug));
    } else if (tab) {
      panelRef.current.activate(tab);
      location.replace('#/p/' + encodeURIComponent(route.slug) + (route.view === 'overview' ? '' : '/' + route.view));
    }
  }, [route]);

  useEffect(() => {
    // Quiet cached read — the server checks in the background after start.
    const t = setTimeout(() => {
      fetch('/api/update')
        .then((r) => r.json())
        .then((s) => {
          setUpdateAvailable(Boolean(s.available));
          if (s.current && s.current.version) setVersion(s.current.version);
        })
        .catch(() => {});
    }, 5000);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    api('/projects').then(setProjects).catch(() => setProjects([]));
  }, [tick, sessions]);

  useEffect(
    () =>
      subscribeEvents((msg) => {
        if (msg.type === 'project-updated' || msg.type === 'projects-changed' || msg.type === 'agent-run') {
          setTick((t) => t + 1);
        } else if (msg.type === 'terminal-tab') {
          const key = msg.slug + '/' + msg.tabId;
          const waits = msg.event === 'updated' && msg.claude && msg.claude.state === 'waiting';
          setSessions((s) => {
            const rest = s.split(' ').filter((k) => k && k !== key);
            return (waits ? [...rest, key] : rest).join(' ');
          });
        }
      }),
    []
  );

  // Archived projects (local installation state) stay out of the project
  // picker and the home screen; they are reachable through the Archive link instead.
  const activeProjects = projects.filter((p) => !p.archived);
  const archivedProjects = projects.filter((p) => p.archived);

  return (
    <div className="shell">
      <TopBar
        route={route}
        projects={activeProjects}
        archivedCount={archivedProjects.length}
        current={projects.find((p) => p.slug === route.slug) || null}
        updateAvailable={updateAvailable}
        version={version}
      />

      <main className="content">
        <div className="content-view">
        {route.view === 'home' && <Home projects={activeProjects} />}
        {route.view === 'archive' && (
          <Archive projects={archivedProjects} onChanged={() => setTick((t) => t + 1)} />
        )}
        {route.view === 'help' && <Help />}
        {route.view === 'new' && <NewProject />}
        {route.view === 'updates' && <Update />}
        {route.view === 'settings' && <Settings />}
        {route.view === 'search' && <Search query={route.query.get('q') || ''} tick={tick} />}
        {route.slug && route.view === 'overview' && (
          <Overview slug={route.slug} tick={tick} panel={panelRef} onChanged={() => setTick((t) => t + 1)} />
        )}
        {route.slug && route.view === 'roadmap' && <Roadmap slug={route.slug} tick={tick} />}
        {route.slug && route.view === 'specs' && <Specs key={route.slug} slug={route.slug} tick={tick} panel={panelRef} />}
        {route.slug && route.view === 'decisions' && <Decisions slug={route.slug} tick={tick} />}
        {route.slug && route.view === 'agents' && (
          <Agents key={route.slug} slug={route.slug} sub={route.sub} tick={tick} panel={panelRef} />
        )}
        {route.slug && route.view === 'import-spec' && <ImportSpec slug={route.slug} />}
        {route.slug && route.view === 'terminal' && (
          <Overview slug={route.slug} tick={tick} panel={panelRef} onChanged={() => setTick((t) => t + 1)} />
        )}
        {route.slug && route.view === 'file' && (
          <FileView slug={route.slug} path={route.query.get('path') || ''} tick={tick} />
        )}
        </div>
        <TerminalPanel ref={panelRef} slug={panelSlug} badge={!route.slug} tick={tick} />
      </main>
    </div>
  );
}
