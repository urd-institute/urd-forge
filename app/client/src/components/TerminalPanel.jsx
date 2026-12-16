import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import TerminalTab from './TerminalTab.jsx';
import NewSession from './NewSession.jsx';
import SessionList, { agentWorking } from './SessionList.jsx';
import { api, apiPost, subscribeEvents } from '../api.js';
import { useDismiss } from './bits.jsx';
import {
  PANEL_SIDE_MIN_WINDOW,
  TERM_FONT_MAX,
  TERM_FONT_MIN,
  clampPanelHeight,
  clampPanelWidth,
  getSetting,
  onSettingsChange,
  panelHeight,
  panelMode,
  panelPlace,
  panelWidth,
  setSetting,
  termFontSize,
} from '../settings.js';

/*
 * The terminal panel (SPEC-03, SPEC-05 §2): one pty session per entry in the
 * session list, for the project shown. Lives in App.jsx outside the route
 * switch so the xterm instances survive navigation.
 *
 * Modes: 'closed' (a one-line status bar), 'open' (below the page or beside
 * it, draggable), 'max' (the whole window). Open/closed, place and size are
 * remembered per browser, as is the active session per project.
 */

function newTabId() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 8; i += 1) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

// OSC window titles worth showing as the tab name. Shells announce
// themselves or the working directory on start; that would overwrite a
// preset label ("Claude Code") the moment the shell comes up.
function interestingTitle(t, slug) {
  const s = String(t || '').trim();
  if (!s) return false;
  if (/powershell|cmd\.exe|command prompt|^bash$|^zsh$|^sh$|^fish$|^administrator:/i.test(s)) return false;
  if (/[\\/]/.test(s)) return false;
  if (s === slug) return false;
  return true;
}

function nextDefaultTitle(tabs) {
  let n = 1;
  const used = new Set(tabs.map((t) => t.title));
  while (used.has('Terminal ' + n)) n += 1;
  return 'Terminal ' + n;
}

function fromServer(t) {
  return { tabId: t.tabId, title: t.title, locked: Boolean(t.locked), createdAt: t.createdAt, run: t.run || null, spec: t.spec || null, claude: t.claude || null };
}

const TerminalPanel = forwardRef(function TerminalPanel({ slug, badge, tick }, ref) {
  const [mode, setModeState] = useState(panelMode);
  const [height, setHeight] = useState(panelHeight);
  const [width, setWidth] = useState(panelWidth);
  const [place, setPlaceState] = useState(panelPlace);
  const [roomy, setRoomy] = useState(window.innerWidth >= PANEL_SIDE_MIN_WINDOW);
  const [fontSize, setFontSize] = useState(termFontSize);
  const [composing, setComposing] = useState(false); // the new-session view
  const [tabs, setTabs] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [maxTabs, setMaxTabs] = useState(6);
  const [presets, setPresets] = useState([]);
  const [available, setAvailable] = useState(true);
  const [notice, setNotice] = useState(null);
  // { found, path, installedElsewhere } from the server — Claude Code is a
  // separate global install, and "claude is not recognized" is the first
  // thing a new user hits without it. Dismissable for the page's lifetime.
  const [claude, setClaude] = useState(null);
  const [claudeDismissed, setClaudeDismissed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [simple, setSimple] = useState(() => getSetting('term-view', 'simple') !== 'full');
  const [project, setProject] = useState(null);
  const [forgeError, setForgeError] = useState(null);
  const [forgeTick, setForgeTick] = useState(0);
  const tabRefs = useRef(new Map());
  const panelEl = useRef(null);
  const menuEl = useRef(null);
  const pendingActivate = useRef(null);
  const stateRef = useRef({});
  stateRef.current = { mode, tabs, activeId, maxTabs, slug };

  const setMode = useCallback((m) => {
    setModeState(m);
    setSetting('panel', m);
  }, []);

  // ── Project change: load its tabs, presets and /forge status ────────
  useEffect(() => {
    setTabs([]);
    setActiveId(null);
    setNotice(null);
    setMenuOpen(false);
    setComposing(false);
    setProject(null);
    if (!slug) return undefined;
    let alive = true;
    api('/projects/' + encodeURIComponent(slug) + '/terminals')
      .then((d) => {
        if (!alive) return;
        const list = (d.tabs || []).map(fromServer);
        setMaxTabs(d.maxTabs || 6);
        setTabs((prev) => {
          // Tabs opened locally before the list arrived (autostart) win.
          const ids = new Set(prev.map((t) => t.tabId));
          return [...prev, ...list.filter((t) => !ids.has(t.tabId))];
        });
        setActiveId((cur) => {
          // A `?tab=` link may have asked for a tab before the list arrived.
          const wanted = pendingActivate.current;
          pendingActivate.current = null;
          if (wanted && list.some((t) => t.tabId === wanted)) return wanted;
          if (cur) return cur;
          const remembered = getSetting('tab:' + slug, '');
          return list.some((t) => t.tabId === remembered) ? remembered : list[0] ? list[0].tabId : null;
        });
      })
      .catch(() => {});
    api('/projects/' + encodeURIComponent(slug) + '/presets')
      .then((d) => {
        if (!alive) return;
        setPresets(d.presets || []);
        if (d.terminal && d.terminal.available === false) {
          setAvailable(false);
          setNotice('Terminal is unavailable: node-pty could not be loaded (' + (d.terminal.error || 'unknown error') + ').');
        }
        setClaude(d.terminal && d.terminal.claude ? d.terminal.claude : null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [slug]);

  useEffect(() => {
    if (!slug) return undefined;
    let alive = true;
    api('/projects/' + encodeURIComponent(slug))
      .then((p) => alive && setProject(p))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [slug, forgeTick, tick]);

  useEffect(() => {
    if (slug && activeId) setSetting('tab:' + slug, activeId);
  }, [slug, activeId]);

  // ── Tab list shared between browser windows ─────────────────────────
  useEffect(
    () =>
      subscribeEvents((msg) => {
        if (msg.type !== 'terminal-tab' || msg.slug !== stateRef.current.slug) return;
        if (msg.event === 'created') {
          setTabs((ts) => (ts.some((t) => t.tabId === msg.tabId) ? ts : [...ts, fromServer(msg)]));
        } else if (msg.event === 'updated') {
          setTabs((ts) => ts.map((t) => (t.tabId === msg.tabId ? { ...t, ...fromServer(msg) } : t)));
        } else if (msg.event === 'closed') {
          removeTab(msg.tabId);
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  function removeTab(tabId) {
    setTabs((ts) => {
      const next = ts.filter((t) => t.tabId !== tabId);
      setActiveId((cur) => {
        if (cur !== tabId) return cur;
        const i = ts.findIndex((t) => t.tabId === tabId);
        const fallback = next[Math.min(i, next.length - 1)];
        return fallback ? fallback.tabId : null;
      });
      return next;
    });
  }

  function patchTab(tabId, patch) {
    setTabs((ts) => ts.map((t) => (t.tabId === tabId ? { ...t, ...patch } : t)));
  }

  // ── Opening tabs ────────────────────────────────────────────────────
  const openTab = useCallback(
    // `command` is typed into the fresh shell (`viaPreset`: validated server
    // side); `message` is sent as-is instead — for agent runs, where the
    // server builds the command from the agent file (SPEC-04).
    // `locked`: keep the given title (an agent's name) even when the program
    // sets a window title.
    ({ title, command, viaPreset, message, locked, spec } = {}) => {
      const { tabs: cur, maxTabs: limit, mode: m } = stateRef.current;
      if (!stateRef.current.slug) return null;
      if (cur.filter((t) => !t.ended).length >= limit) {
        setNotice('This project already has ' + limit + ' sessions open (terminal.maxTabs). Stop one first.');
        return null;
      }
      const tabId = newTabId();
      const tab = {
        tabId,
        title: title || nextDefaultTitle(cur),
        locked: Boolean(locked && title),
        initialCommand: command || null,
        initialMessage: message || null,
        viaPreset: Boolean(viaPreset),
        generation: 0,
        createdAt: Date.now(),
        run: null,
        spec: spec || null,
        claude: null,
      };
      setTabs((ts) => [...ts, tab]);
      setActiveId(tabId);
      setComposing(false);
      setNotice(null);
      if (m === 'closed') setMode('open');
      return tabId;
    },
    [setMode]
  );

  /** Start Claude Code with a message (see start.js). A spec that already has
   *  a live session gets that session instead of a second one. */
  const start = useCallback(
    ({ title, text, spec }) => {
      const live = spec && stateRef.current.tabs.find((t) => t.spec === spec && !t.ended);
      if (live) {
        setActiveId(live.tabId);
        setComposing(false);
        if (stateRef.current.mode === 'closed') setMode('open');
        return live.tabId;
      }
      return openTab({ title, locked: true, spec, message: { type: 'ask', text, spec: spec || null } });
    },
    [openTab, setMode]
  );

  const compose = useCallback(() => {
    setComposing(true);
    if (stateRef.current.mode === 'closed') setMode('open');
  }, [setMode]);

  useImperativeHandle(
    ref,
    () => ({
      start,
      show(m) {
        setMode(m || 'open');
      },
      toggle() {
        setMode(stateRef.current.mode === 'closed' ? 'open' : 'closed');
      },
      openTab,
      activate(tabId) {
        if (stateRef.current.tabs.some((t) => t.tabId === tabId)) setActiveId(tabId);
        else pendingActivate.current = tabId;
        setComposing(false);
        if (stateRef.current.mode === 'closed') setMode('open');
      },
    }),
    [openTab, setMode, start]
  );

  // ── Keyboard ────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (ev) => {
      if (!stateRef.current.slug) return;
      const inPanel = panelEl.current && panelEl.current.contains(document.activeElement);
      if (ev.ctrlKey && !ev.altKey && !ev.shiftKey && (ev.key === 'j' || ev.key === 'J' || ev.code === 'Backquote')) {
        ev.preventDefault();
        const m = stateRef.current.mode;
        if (m === 'closed') {
          setMode('open');
          // Focus the active tab once it is laid out (Ctrl+J opens *and* focuses).
          requestAnimationFrame(() => {
            const r = tabRefs.current.get(stateRef.current.activeId);
            if (r) r.focus();
          });
        } else if (inPanel) {
          setMode('closed');
          if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        } else {
          const r = tabRefs.current.get(stateRef.current.activeId);
          if (r) r.focus();
        }
        return;
      }
      if (!inPanel || !ev.altKey || ev.ctrlKey) return;
      if (ev.key === 'n' || ev.key === 'N') {
        ev.preventDefault();
        compose();
      } else if (/^[1-9]$/.test(ev.key)) {
        const t = stateRef.current.tabs[Number(ev.key) - 1];
        if (t) {
          ev.preventDefault();
          setActiveId(t.tabId);
          setComposing(false);
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [compose, setMode]);

  useDismiss(menuEl, menuOpen, () => setMenuOpen(false));

  // Keep the stored size within the window, and fall back to the bottom when
  // there is no room for two columns.
  useEffect(() => {
    const onResize = () => {
      setHeight((h) => clampPanelHeight(h));
      setWidth((w) => clampPanelWidth(w));
      setRoomy(window.innerWidth >= PANEL_SIDE_MIN_WINDOW);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useEffect(() => onSettingsChange(() => setFontSize(termFontSize())), []);

  const side = place === 'side' && roomy;
  function setPlace(p) {
    if (p === 'max') {
      setMode('max');
      return;
    }
    setPlaceState(p);
    setSetting('panel-place', p);
    setMode('open');
  }

  // ── Drag handle ─────────────────────────────────────────────────────
  function startDrag(ev) {
    if (mode !== 'open') return;
    ev.preventDefault();
    const from = side ? ev.clientX : ev.clientY;
    const size = side ? width : height;
    let next = size;
    const onMove = (e) => {
      const moved = from - (side ? e.clientX : e.clientY);
      next = side ? clampPanelWidth(size + moved) : clampPanelHeight(size + moved);
      if (side) setWidth(next);
      else setHeight(next);
    };
    const onUp = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      setSetting(side ? 'panel-width' : 'panel-height', next);
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  }

  // ── Actions ─────────────────────────────────────────────────────────
  const activeTab = tabs.find((t) => t.tabId === activeId) || null;

  function runPreset(p, inNewTab) {
    setMenuOpen(false);
    if (inNewTab || !activeTab || activeTab.ended) {
      openTab({ title: p.label, command: p.command, viaPreset: true });
      return;
    }
    const r = tabRefs.current.get(activeTab.tabId);
    if (r) {
      r.runPreset(p.command);
      r.focus();
    }
  }

  function pickView(next) {
    setSimple(next);
    setSetting('term-view', next ? 'simple' : 'full');
  }

  function selectTab(tabId) {
    setActiveId(tabId);
    setComposing(false);
    patchTab(tabId, { unread: false });
  }

  function stopTab(tab) {
    const r = tabRefs.current.get(tab.tabId);
    if (r) r.kill(false);
  }

  function dropTab(tab) {
    const r = tabRefs.current.get(tab.tabId);
    if (r && !tab.ended) r.kill(true); // the shell a finished agent run left behind
    removeTab(tab.tabId);
  }

  function restartTab(tab) {
    patchTab(tab.tabId, { ended: false, exitCode: null, initialCommand: null, initialMessage: null, generation: (tab.generation || 0) + 1 });
  }

  function setTitle(tab, title, lock) {
    const t = String(title || '').trim().slice(0, 40);
    if (!t) return;
    const locked = lock ? true : tab.locked;
    patchTab(tab.tabId, { title: t, locked });
    const r = tabRefs.current.get(tab.tabId);
    if (r) r.setTitle(t, locked);
  }

  function renameTab(tabId, title) {
    const tab = tabs.find((t) => t.tabId === tabId);
    if (tab) setTitle(tab, title, true);
  }

  async function installForge() {
    setForgeError(null);
    try {
      await apiPost('/projects/' + encodeURIComponent(slug) + '/commands/forge');
      setForgeTick((t) => t + 1);
    } catch (err) {
      setForgeError(err.message);
    }
  }

  if (!slug) return null;

  const unreadAny = tabs.some((t) => t.unread);
  const full = tabs.filter((t) => !t.ended).length >= maxTabs;
  const working = tabs.filter(agentWorking).length;
  const waiting = tabs.filter((t) => t.claude && t.claude.state === 'waiting' && !t.ended).length;
  const waitingText = waiting > 0 ? (waiting === 1 ? '1 session waits' : waiting + ' sessions wait') + ' for you' : null;
  const workingText = working > 0 ? working + ' agent' + (working === 1 ? '' : 's') + ' working' : null;

  function renderTab(t, isActive) {
    return (
      <TerminalTab
        key={t.tabId}
        ref={(r) => {
          if (r) tabRefs.current.set(t.tabId, r);
          else tabRefs.current.delete(t.tabId);
        }}
        slug={slug}
        tabId={t.tabId}
        title={t.title}
        active={isActive}
        simple={simple}
        onFull={() => setSimple(false)}
        onDialog={() => setSimple(false)}
        initialCommand={t.initialCommand}
        initialMessage={t.initialMessage}
        viaPreset={t.viaPreset}
        generation={t.generation || 0}
        onReady={() => {
          if (t.initialCommand || t.initialMessage) patchTab(t.tabId, { initialCommand: null, initialMessage: null });
        }}
        onNotice={(message) => setNotice(message)}
        onExit={(exitCode, closed) => {
          if (closed) removeTab(t.tabId);
          else patchTab(t.tabId, { ended: true, exitCode, unread: !isActive || mode === 'closed' });
        }}
        onTitle={(title) => {
          const cur = stateRef.current.tabs.find((x) => x.tabId === t.tabId);
          // Claude Code puts a status symbol in front of its title.
          const clean = title.replace(/^[^\p{L}\p{N}]+/u, '');
          if (!cur || cur.locked || !interestingTitle(clean, slug) || /^claude( code)?$/i.test(clean) || cur.title === clean) return;
          setTitle(cur, clean, false);
        }}
        onActivity={() => {
          setTabs((ts) => (ts.some((x) => x.tabId === t.tabId && !x.unread) ? ts.map((x) => (x.tabId === t.tabId ? { ...x, unread: true } : x)) : ts));
        }}
        onUnavailable={(message) => {
          setNotice(message);
          removeTab(t.tabId);
        }}
      />
    );
  }

  // One tree shape for all modes: everything around it comes and goes, but
  // `.panel-body` keeps its position, so React keeps the TerminalTab instances
  // (and their sessions) across open/close and every change of place.
  const shown = mode !== 'closed';
  const newSession = composing || tabs.length === 0;
  const kind = mode === 'closed' ? 'panel-closed' : mode === 'max' ? 'panel-max' : side ? 'panel-open panel-side' : 'panel-open';
  const style = mode === 'open' ? (side ? { width: width + 'px' } : { height: height + 'px' }) : undefined;
  const places = [
    ['bottom', 'Bottom', 'Below the page'],
    ['side', 'Side', roomy ? 'Beside the page' : 'The window is too narrow for this'],
    ['max', 'Full', 'The whole window'],
  ];
  const current = mode === 'max' ? 'max' : side ? 'side' : 'bottom';

  return (
    <div className={'panel ' + kind} style={style} ref={panelEl}>
      {mode === 'closed' && (
        <button className="panel-status" onClick={() => setMode('open')} title="Open the terminal panel (Ctrl+J)">
          <span className="panel-caret">▲</span>
          <span className="panel-status-label">Terminal</span>
          {badge && <span className="panel-badge mono">{slug}</span>}
          {waitingText && <span className="waits">{waitingText}</span>}
          {workingText && <span className="agents-working">{workingText}</span>}
          <span className="panel-status-tabs muted">
            {tabs.length === 0 ? 'No sessions. Start one here' : tabs.map((t) => t.title + (t.ended ? ' (stopped)' : '')).join(', ')}
          </span>
          {unreadAny && <span className="update-dot" title="New output" />}
        </button>
      )}
      {mode === 'open' && <div className="panel-handle" onPointerDown={startDrag} title="Drag to resize" />}

      {shown && (
        <div className="panel-header">
          <span className="panel-title">
            Terminal
            {(badge || mode === 'max') && (
              <span className="muted" title="The sessions shown belong to this project">
                {(project && project.name) || slug}
              </span>
            )}
          </span>
          {waitingText && <span className="waits">{waitingText}</span>}
          {workingText && <span className="agents-working">{workingText}</span>}
          <span className="panel-tools">
            <button type="button" className="button" aria-pressed={newSession} onClick={compose} disabled={!available} title="Alt+N in the panel">
              New session
            </button>
            <span className="segmented" role="group" aria-label="Text size">
              <button type="button" aria-label="Smaller text" disabled={fontSize <= TERM_FONT_MIN} onClick={() => setSetting('term-font', fontSize - 1)}>
                A−
              </button>
              <button type="button" aria-label="Larger text" disabled={fontSize >= TERM_FONT_MAX} onClick={() => setSetting('term-font', fontSize + 1)}>
                A+
              </button>
            </span>
            <span className="segmented" role="group" aria-label="Placement">
              {places.map(([key, label, hint]) => (
                <button key={key} type="button" aria-pressed={current === key} disabled={key === 'side' && !roomy} title={hint} onClick={() => setPlace(key)}>
                  {label}
                </button>
              ))}
            </span>
            <button type="button" className="button" onClick={() => setMode('closed')} title="Ctrl+J. Sessions keep running.">
              Hide
            </button>
          </span>
        </div>
      )}

      {shown && project && project.hasForgeCommand === false && (
        <div className="panel-note">
          <span>
            <code>/forge</code> could not be installed in this project — the Claude Code command that drafts a new
            spec from a description. Forge installs it automatically; check the server log if this persists.
          </span>
          <button className="preset" onClick={installForge} title="Creates .claude/commands/forge.md in the project">
            Install /forge
          </button>
          {forgeError && <span className="error-text small">{forgeError}</span>}
        </div>
      )}
      {shown && available && claude && !claude.found && !claudeDismissed && (
        <div className="panel-note">
          <span>
            {claude.installedElsewhere ? (
              <>
                Claude Code is installed (<code>{claude.installedElsewhere}</code>) but was not on the PATH when Forge
                started, so <code>claude</code> will not be recognised here. Stop Forge with Ctrl+C in the window
                running <code>npm run forge</code> and start it again.
              </>
            ) : (
              <>
                Claude Code is not installed, so <code>claude</code> and the presets will not work — the terminal is
                still a normal shell. Install it in a separate window with{' '}
                <code>npm install -g @anthropic-ai/claude-code</code>, then stop Forge with Ctrl+C in the window
                running <code>npm run forge</code> and start it again.
              </>
            )}
          </span>
          <button className="panel-icon" onClick={() => setClaudeDismissed(true)} title="Dismiss until the page is reloaded">
            ×
          </button>
        </div>
      )}
      {shown && notice && (
        <div className="panel-note panel-note-error">
          <span>{notice}</span>
          <button className="panel-icon" onClick={() => setNotice(null)} title="Dismiss">
            ×
          </button>
        </div>
      )}
      <div className="panel-main" style={shown ? undefined : { display: 'none' }}>
        {tabs.length > 0 && (
          <SessionList
            tabs={tabs}
            activeId={newSession ? null : activeId}
            onSelect={selectTab}
            onStop={stopTab}
            onRemove={dropTab}
            onRename={renameTab}
          />
        )}
        {newSession && (
          <div className="panel-compose">
            {available ? (
              <NewSession
                project={project}
                presets={presets}
                claudeFound={!claude || claude.found}
                full={full}
                onStart={start}
                onPreset={(p) => runPreset(p, true)}
                onShell={() => openTab()}
              />
            ) : (
              <p className="muted">The terminal is unavailable. See the note above.</p>
            )}
          </div>
        )}
        {/* Sessions stay mounted while hidden so they keep streaming. */}
        <div className="panel-body" style={newSession ? { display: 'none' } : undefined}>
          {activeTab && (
            <div className="session-bar">
              <span className="session-bar-title">{activeTab.title}</span>
              {activeTab.ended ? (
                <>
                  <span className="muted">Stopped (exit code {activeTab.exitCode})</span>
                  <button type="button" className="button" onClick={() => restartTab(activeTab)}>
                    Start a new shell here
                  </button>
                </>
              ) : (
                <>
                {activeTab.claude && !activeTab.claude.problem && (
                  <span className="segmented" role="group" aria-label="View">
                    <button type="button" aria-pressed={simple} onClick={() => pickView(true)}>
                      Simple
                    </button>
                    <button type="button" aria-pressed={!simple} onClick={() => pickView(false)}>
                      Full terminal
                    </button>
                  </span>
                )}
                {presets.length > 0 && (
                  <span className="panel-menu-wrap" ref={menuEl}>
                    <button type="button" className="button" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
                      Type a preset
                    </button>
                    {menuOpen && (
                      <div className="popover panel-menu">
                        {presets.map((g, gi) => (
                          <React.Fragment key={g.group || gi}>
                            <div className="panel-menu-group">{g.group || 'Presets'}</div>
                            {g.items.map((p) => (
                              <button key={p.label} type="button" className="menu-item" onClick={() => runPreset(p)} title={p.command}>
                                {p.label}
                              </button>
                            ))}
                          </React.Fragment>
                        ))}
                      </div>
                    )}
                  </span>
                )}
                </>
              )}
            </div>
          )}
          {tabs.map((t) => renderTab(t, shown && !newSession && t.tabId === activeId))}
        </div>
      </div>
    </div>
  );
});

export default TerminalPanel;
