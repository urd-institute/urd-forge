import { splitPhase } from './components/bits.jsx';

/*
 * What Claude Code is asked when a spec or a roadmap step is started from the
 * UI (SPEC-05 §2.4). Only text is decided here; the server turns it into a
 * command (app/server/ask.js).
 *
 * A start is { label, hint, title, text, spec } — `spec` ties the session to
 * the spec, so starting it again opens the session that already exists.
 */
const SPEC_ID_RE = /^[A-Za-z0-9._-]{1,40}$/;

export function specStart(spec) {
  if (!spec.id || spec.parseError || !SPEC_ID_RE.test(spec.id)) return null;
  const where = spec.id + ' (specs/' + spec.file + ')';
  const rules =
    ' Follow CLAUDE.md, tick the matching steps in ROADMAP.md as they are done, and set the status to done when the Definition of Done is met. Ask me if something is unclear.';
  if (spec.status === 'draft') {
    return {
      label: 'Refine',
      hint: 'Go through the open questions in ' + spec.id + ' with Claude Code',
      title: spec.id + ' Refine',
      text: '/forge q ' + spec.id,
      spec: spec.id,
    };
  }
  if (spec.status === 'approved') {
    return {
      label: 'Implement',
      hint: 'Implement ' + spec.id + ' with Claude Code',
      title: spec.id + ' Implement',
      text: 'Implement ' + where + '. Set its status to in-progress first.' + rules,
      spec: spec.id,
    };
  }
  if (spec.status === 'in-progress') {
    return {
      label: 'Continue',
      hint: 'Carry on with ' + spec.id + ' in Claude Code',
      title: spec.id + ' Continue',
      text: 'Continue the work on ' + where + '. Check what is already done, tell me briefly what is left, and carry on.' + rules,
      spec: spec.id,
    };
  }
  return null;
}

export function stepStart(step) {
  return {
    label: 'Start',
    hint: 'Hand this step to Claude Code',
    title: step.text.replace(/\*\*|`/g, '').slice(0, 40),
    text:
      'Do this step from ROADMAP.md (line ' +
      step.line +
      '): ' +
      step.text +
      '\nExplain briefly how you will do it and start when I confirm. Tick the step when it is done.',
  };
}

/** At most three things worth starting now: work under way, work that is
 *  ready, then the next step. */
export function suggestStarts(project) {
  const specs = (project && project.specs) || [];
  const out = [];
  for (const status of ['in-progress', 'approved', 'draft']) {
    const spec = specs.find((s) => s.status === status && specStart(s));
    if (spec) out.push({ ...specStart(spec), name: specStart(spec).label + ' ' + spec.id, detail: spec.title });
  }
  const phases = (project && project.roadmap && project.roadmap.phases) || [];
  for (const p of phases) {
    const step = p.items.find((i) => !i.done);
    if (step) {
      const { no } = splitPhase(p.title);
      out.splice(Math.min(1, out.length), 0, { ...stepStart(step), name: 'Next step' + (no ? ' in ' + no : ''), detail: step.text.replace(/\*\*|`/g, '') });
      break;
    }
  }
  return out.slice(0, 3);
}

export function startSession(panel, start) {
  if (panel && panel.current && start) panel.current.start(start);
}
