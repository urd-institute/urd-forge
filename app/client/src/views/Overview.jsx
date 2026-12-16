import React, { useEffect, useRef, useState } from 'react';
import { api, apiPost } from '../api.js';
import {
  StatusText,
  StepCells,
  Markdown,
  ErrorNote,
  useFetch,
  useDismiss,
  fileLink,
  timeAgo,
  splitPhase,
  plainText,
  SchemePicker,
} from '../components/bits.jsx';
import { projectScheme, setSetting } from '../settings.js';
import { specStart, startSession, stepStart } from '../start.js';

const base = (slug) => '#/p/' + encodeURIComponent(slug);

/** The project screen (SPEC-05 §1.3): where the project stands, what comes
 *  next, and what needs a decision. The README is one click away. */
export default function Overview({ slug, tick, panel, onChanged }) {
  const { data: project, error } = useFetch(() => api('/projects/' + encodeURIComponent(slug)), [slug, tick]);
  const [showReadme, setShowReadme] = useState(false);
  useEffect(() => setShowReadme(false), [slug]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  // `useFetch` keeps the previous project while the next one loads.
  if (!project || project.slug !== slug) return <div className="view muted">Loading…</div>;

  const adrs = [...(project.adrs || [])].reverse().slice(0, 3);
  const suggestions = (project.suggestions || []).filter((s) => s.status === 'open');
  const timeline = project.changelog.slice(-3).reverse();

  return (
    <div className="view overview">
      <header className="overview-head">
        <div>
          <h1>{project.name}</h1>
          {project.summary && <p className="lede clamp">{plainText(project.summary)}</p>}
        </div>
        <div className="overview-actions">
          {project.hasReadme && (
            <button type="button" className="button" aria-expanded={showReadme} onClick={() => setShowReadme(!showReadme)}>
              {showReadme ? 'Hide README' : 'README'}
            </button>
          )}
          {project.hasConcept && (
            <a className="button" href={fileLink(slug, 'CONCEPT.md')}>
              Concept
            </a>
          )}
          <ProjectMenu project={project} onChanged={onChanged} />
        </div>
      </header>

      {!project.hasReadme && <ErrorNote>No README.md — this folder does not follow the Forge format yet.</ErrorNote>}
      {showReadme && <Readme slug={slug} tick={tick} />}

      <Progress slug={slug} roadmap={project.roadmap} />

      <div className="overview-columns">
        <div>
          <NextSteps slug={slug} roadmap={project.roadmap} panel={panel} />
          <section>
            <div className="section-head">
              <h2>Open specs</h2>
              <a href={base(slug) + '/specs'}>See all specs</a>
            </div>
            <ul className="rows">
              {project.openSpecs.map((s) => (
                <li key={s.file}>
                  <span className="mono row-id">{s.id || s.file}</span>
                  <a className="row-main strong" href={fileLink(slug, 'specs/' + s.file)}>
                    {s.title || s.file}
                  </a>
                  <StatusText status={s.status} />
                  <StartButton panel={panel} start={specStart(s)} />
                </li>
              ))}
              {project.openSpecs.length === 0 && <li className="muted">No open specs in this project.</li>}
            </ul>
          </section>
        </div>

        <div>
          {suggestions.length > 0 && (
            <section className="card attention">
              <div className="section-head">
                <h2>
                  {suggestions.length} suggestion{suggestions.length === 1 ? '' : 's'} to review
                </h2>
                <a href={base(slug) + '/agents/suggestions'}>Review</a>
              </div>
              <ul className="rows">
                {suggestions.slice(0, 3).map((s) => (
                  <li key={s.file}>
                    <span className="row-main">
                      {plainText(s.title)}
                      {s.agent && <span className="row-sub">{s.agent}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {adrs.length > 0 && (
            <section>
              <div className="section-head">
                <h2>Latest decisions</h2>
                <a href={base(slug) + '/decisions'}>See all {project.adrs.length}</a>
              </div>
              <ul className="rows">
                {adrs.map((a) => (
                  <li key={a.id + a.line}>
                    <span className="mono row-id">{a.id}</span>
                    <span className="row-main">{plainText(a.title)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {timeline.length > 0 && (
            <section>
              <div className="section-head">
                <h2>Concept timeline</h2>
                <a href={fileLink(slug, 'CONCEPT.md')}>Open</a>
              </div>
              <ul className="rows">
                {timeline.map((e, i) => (
                  <li key={i}>
                    {e.label && <span className="mono row-id">{e.label}</span>}
                    <span className="row-main">
                      <span className="clamp">{plainText(e.text)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <div className="section-head">
              <h2>Recent activity</h2>
            </div>
            <ul className="rows">
              {project.recentFiles.slice(0, 6).map((f) => (
                <li key={f.path}>
                  <a className="row-main mono small" href={fileLink(slug, f.path)}>
                    {f.path}
                  </a>
                  <span className="row-sub nowrap">{timeAgo(f.mtime)}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

function Readme({ slug, tick }) {
  const { data, error } = useFetch(() => api('/projects/' + encodeURIComponent(slug) + '/file?path=README.md'), [slug, tick]);
  if (error) return <ErrorNote>{error}</ErrorNote>;
  return <section className="card">{data ? <Markdown text={data.content} /> : <span className="muted">Loading…</span>}</section>;
}

function Progress({ slug, roadmap }) {
  if (!roadmap) return <ErrorNote>No ROADMAP.md in this project, so there is no progress to show.</ErrorNote>;
  if (roadmap.parseError) return <ErrorNote>ROADMAP.md could not be parsed: {roadmap.parseError}</ErrorNote>;
  const phases = roadmap.phases.filter((p) => p.total > 0);
  if (phases.length === 0) {
    return (
      <ErrorNote>
        ROADMAP.md has no steps yet. Write them as <code>- [ ] step</code> under a phase heading.
      </ErrorNote>
    );
  }
  const now = phases.find((p) => p.done < p.total);
  const { no, name } = splitPhase(now && now.title);
  return (
    <section className="card phase-track" aria-label="Progress by phase">
      <div className="track-head">
        <h2>{now ? (no ? no + ': ' : '') + name : 'Every step is done'}</h2>
        <span className="muted">
          {roadmap.done} of {roadmap.total} steps done
        </span>
      </div>
      <div className="track-phases">
        {phases.map((p, i) => {
          const t = splitPhase(p.title);
          return (
            <a key={i} href={base(slug) + '/roadmap'} className={p === now ? 'now' : ''} style={{ flexGrow: p.total }} title={p.title}>
              <StepCells done={p.done} total={p.total} />
              <span className="track-name">{t.name}</span>
              <span className="row-sub">
                {t.no ? t.no + ', ' : ''}
                {p.done}/{p.total}
              </span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

/** Hands a spec or step to Claude Code in the terminal (SPEC-05 §2.4). */
function StartButton({ panel, start }) {
  if (!start) return null;
  return (
    <button type="button" className="link-button start-button" title={start.hint} onClick={() => startSession(panel, start)}>
      {start.label}
    </button>
  );
}

function NextSteps({ slug, roadmap, panel }) {
  if (!roadmap || !roadmap.phases) return null;
  const next = [];
  for (const p of roadmap.phases) {
    for (const item of p.items) if (!item.done) next.push({ ...item, phase: splitPhase(p.title) });
  }
  if (next.length === 0) return null;
  return (
    <section>
      <div className="section-head">
        <h2>Next steps</h2>
        <a href={base(slug) + '/roadmap'}>See the roadmap</a>
      </div>
      <ul className="rows">
        {next.slice(0, 4).map((s) => (
          <li key={s.line}>
            <span className="step-box" aria-hidden="true" />
            <span className="row-main">
              <span className="clamp">{plainText(s.text)}</span>
            </span>
            <span className="row-sub nowrap">{s.phase.no}</span>
            <StartButton panel={panel} start={stepStart(s)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Pin, export, archive and color scheme — settings about the project, not
 *  its state, so they stay off the page itself (SPEC-05 §1.3). */
function ProjectMenu({ project, onChanged }) {
  const { slug } = project;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [scheme, setScheme] = useState(() => projectScheme(slug));
  const wrap = useRef(null);
  useDismiss(wrap, open, () => setOpen(false));
  useEffect(() => setScheme(projectScheme(slug)), [slug]);

  async function change(what, body) {
    setBusy(true);
    setError(null);
    try {
      await apiPost('/projects/' + encodeURIComponent(slug) + '/' + what, body);
      if (onChanged) onChanged();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }
  function pickScheme(key) {
    setScheme(key);
    setSetting('scheme:' + slug, key || '');
  }

  return (
    <div className="project-menu" ref={wrap}>
      <button type="button" className="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        Project options
      </button>
      {open && (
        <div className="popover" role="dialog" aria-label="Project options">
          <button type="button" className="menu-item" disabled={busy} onClick={() => change('pin', { pinned: !project.pinned })}>
            {project.pinned ? 'Unpin project' : 'Pin project'}
            <span className="row-sub">{project.pinned ? 'Now listed first in the project picker' : 'List it first in the project picker'}</span>
          </button>
          <a className="menu-item" href={'/api/projects/' + encodeURIComponent(slug) + '/export'} download>
            Export project (.zip)
            <span className="row-sub">Documents, specs and git history, without node_modules</span>
          </a>
          <button type="button" className="menu-item" disabled={busy} onClick={() => change('archive', { archived: !project.archived })}>
            {project.archived ? 'Restore project' : 'Archive project'}
            <span className="row-sub">
              {project.archived ? 'Show it in the project picker again' : 'Hide it from the project picker. Its files are untouched'}
            </span>
          </button>
          <div className="menu-section">
            <h3>Color scheme</h3>
            <SchemePicker value={scheme} onChange={pickScheme} allowInherit />
            <p className="row-sub">Stored in this browser.</p>
          </div>
          {error && <p className="error-note small">{error}</p>}
        </div>
      )}
    </div>
  );
}
