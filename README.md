# URD Forge

**The open web interface for spec-driven AI development.**

Spec-driven conventions already exist — Spec Kit, Kiro, OpenSpec. What's
missing is the layer that makes the generated files navigable, visual and
searchable. Forge is that layer: **the reader, not another standard.** It
reads your project files, renders roadmap progress, a spec board, a decision
log and a concept timeline — and gives every project a terminal panel for
Claude Code plus agents that watch the project and file suggestions. The
files are the database; Forge reads them and never edits the ones you wrote.

Developed by [URD Institute](https://urdinstitute.org).

![Project overview](docs/screenshots/overview.jpg)

<details>
<summary>More screenshots</summary>

![Spec list](docs/screenshots/specs.jpg)
![Roadmap](docs/screenshots/roadmap.jpg)
![Project list](docs/screenshots/home.jpg)
![Claude Code beside the project](docs/screenshots/terminal.jpg)
![Agents and suggestions](docs/screenshots/agents.jpg)

</details>

## Requirements

- **Node.js ≥ 20.19 (LTS)** or 22.12+ — npm included ([nodejs.org](https://nodejs.org))
- **Git** — on Windows: [Git for Windows](https://gitforwindows.org) (required by Claude Code, which uses Git Bash)
- **A browser** — the UI runs on localhost
- **Claude Code** (optional, for the command window): `npm install -g @anthropic-ai/claude-code` + an Anthropic subscription or API key
- Without Claude Code, Forge still works as a full overview — the command window is simply an ordinary shell

## Install & run

```bash
git clone https://github.com/urd-institute/urd-forge.git
cd urd-forge
npm install
npm run forge
```

Open **http://localhost:4400**. Forge binds to localhost only.

Prefer `git clone` over GitHub's "Download ZIP": the built-in Updates
screen installs new releases with `git pull`, so a ZIP copy cannot update
itself.

### Troubleshooting the first start

**`Cannot find native binding` (or `Cannot find module '@rolldown/binding-…'`)
during "Building client…".** npm skipped the platform-specific package that
the bundler needs (a known npm bug, npm/cli#4828). Nothing is wrong with
your download. It almost always means an old Node.js with an old bundled
npm — for example Node 22.2 ships npm 10.8, which has this bug.

1. Install the current LTS from [nodejs.org](https://nodejs.org). Forge
   needs Node 20.19+ or 22.12+; `node -v` shows what you have. (Do not run
   `npm install -g npm@latest` on an old Node — the latest npm refuses to
   install there.)
2. Reinstall the dependencies from scratch:

```bash
rm -rf node_modules package-lock.json   # PowerShell: Remove-Item -Recurse -Force node_modules, package-lock.json
npm install
npm run forge
```

This also happens when Node.js is a 32-bit build: the bundler only ships
x64 and arm64 binaries. `node -p process.arch` should print `x64` or
`arm64`; if not, install 64-bit Node.js.

**`URD Forge requires Node.js 20.19+ (LTS) or 22.12+`** during
`npm install`: your Node is too old for the build tooling (Node 21.x and
22.0–22.11 are not supported either). Install the current LTS from
[nodejs.org](https://nodejs.org) and run `npm install` again.

## Your projects

Every folder under `projects/` is a project. Forge understands the
**Forge format**:

```
projects/<slug>/
├── README.md        # orientation — summary and README on the Overview
├── CLAUDE.md        # AI instructions (template in templates/CLAUDE.md)
├── CONCEPT.md       # canonical concept + "## Changelog" section → timeline
├── ROADMAP.md       # "## Fase N — name" phases, "- [ ]" steps → progress
├── DOCS.md          # living docs; "### ADR-…" headings → decision log
├── DESIGN.md        # optional: design tokens and components
├── specs/           # SPEC-xx-<slug>.md with YAML frontmatter → Specs screen
├── agents/          # agent definitions (*.md); standard agents installed by Forge
│   └── suggestions/ # S-NNN-<slug>.md written by agent runs → Agents screen
└── .forge/          # Forge's generated cache — never hand-edited
```

Spec frontmatter (Danish and English keys both accepted):

```yaml
---
id: SPEC-01
titel: My area          # or: title
status: draft           # draft | approved | in-progress | done | superseded
afhaenger_af: [SPEC-00] # or: depends_on
blokkerer: []           # or: blocks
topics: [auth, ui]      # optional: filter chips on the Specs screen
---
```

Copy `templates/CLAUDE.md` into new projects so AI sessions maintain the
structure automatically (projects scaffolded from the UI get it). Forge
itself installs the `/forge` Claude Code command (`.claude/commands/forge.md`)
and the standard agents (`agents/*.md`) into every project that lacks them,
and never overwrites your edits. In a running Claude Code session:

- `/forge <description>` drafts a new spec in `specs/` and adds a roadmap step
- `/forge q SPEC-XX` walks through a spec's open questions one at a time,
  recording each answer in its Decisions section
- `/forge agent <description>` drafts a new agent; `/forge agent from SPEC-XX`
  drafts one that guards that spec

Every question the command asks comes with numbered suggested answers.
Parsing is tolerant: files that deviate are shown as "could not be parsed"
instead of breaking the UI.

## Screens

A bar at the top of every screen holds the **project picker** (search, arrow
keys, progress per project), the project's tabs, search and settings.

1. **Project list** — all projects with overall progress and open-suggestion
   counts, plus a **dev servers** panel: every `http://localhost:…` URL
   printed in a terminal tab (or declared in the config) is probed and
   listed with its project and an up/down state
2. **Project overview** — progress per phase, next steps, open specs,
   suggestions to review, latest decisions and recent activity, with the
   README one click away; pin the project to the top of the list, give it its
   own color scheme, export it as a zip, or archive it
3. **Roadmap** — phases with progress bars; every step links to its source file
4. **Specs** — a sortable list (status, dependencies, roadmap phase, last
   change) or a board by status; click for rendered markdown. A filter field
   and topic chips narrow both (kept in the URL); **Import spec** files a spec drafted elsewhere under the next free
   number and can hand it to Claude Code to integrate into the roadmap
5. **Search** — free text across all files in all projects
6. **Terminal** — below the page, beside it or over the whole window, with
   several sessions per project (Claude Code in one, a dev server in another)
   and background agents listed separately, each a shell started in the
   project folder (xterm.js + node-pty). Start Claude Code from a sentence,
   a suggestion, a spec, a roadmap step or a preset (`forge.config.yaml`),
   and follow it in a simple view: readable answers, steps folded together,
   questions and permissions as buttons, and which sessions wait for you. The
   full terminal is the same session, one click away.
   Claude Code runs full-screen inside a session and survives resizing (on
   Windows Forge bundles a current ConPTY)
7. **Decision log** — the ADR list from DOCS.md, newest first
8. **Agents** — file-defined agents (`agents/*.md`; Security, Docs and Spec
   Drift ship as standard) run manually or on a schedule as Claude Code
   sessions in the terminal panel, and their suggestions are reviewed here:
   approve (the agent carries it out), draft a spec, decline or archive
9. **New project** — scaffold a project from a description (Claude Code drafts
   the documents), or import a project zip exported from another Forge
   installation
10. **Archive** — archived projects stay on disk and in search but leave the
    project picker; restore them here
11. **Settings** — light/dark/system theme, seven color schemes (each with a
    light and dark variant) and the terminal font size, stored per browser
12. **Updates** — checks github.com/urd-institute/urd-forge for new versions
    and installs one only when it applies cleanly (fast-forward; local
    commits or changed files block it); restart or stop Forge from here

## Configuration

Copy `forge.config.example.yaml` to `forge.config.yaml` to configure the
port, the projects directory, terminal presets (grouped by topic, per
project), dev servers started outside Forge's terminals (`servers:`), agent
limits and which standard agents to leave out (`agents:`), and `updates:
false` to disable self-update for a development copy. Everything has
defaults; without the file Forge runs on port 4400 with a built-in preset
set. Pins and archived projects are remembered per installation in
`forge.state.json`. Both files are gitignored, so updates never touch them.

## Security

Localhost binding only, and every request must come from Forge's own page:
the server checks the `Host` and `Origin` headers on the HTTP API and on both
WebSockets, so a web page on another origin cannot post to Forge, open a
terminal, or reach it through DNS rebinding. No command execution via the
HTTP API — the terminal runs over a dedicated WebSocket, and preset commands
are validated against the server-side configuration. Agent permission rules
are restricted to characters no shell expands. Zip import refuses paths that
escape the target folder, reserved Windows names and archives that would
unpack past a size limit. Found a problem? See [SECURITY.md](SECURITY.md). Agent runs are built server-side from the agent
files (the browser only names an agent), and headless runs get Claude Code
permission rules that allow writes under `agents/suggestions/` only. Sessions
die with the app. Self-update is fast-forward only. A hosted edition needs
its own security spec (v2).

## License

[Apache-2.0](LICENSE) © URD Institute. The name **URD FORGE** and the URD
Institute marks are reserved — see [TRADEMARKS.md](TRADEMARKS.md).
