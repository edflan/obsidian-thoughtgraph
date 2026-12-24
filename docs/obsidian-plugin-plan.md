# ThoughtGraph — Obsidian Plugin Implementation Plan

## 1. Goal & Guiding Principles

Turn **ThoughtGraph** (reference standalone app in `../thoughtgraph-minimal/brainstorm-canvas.html`) into a native, offline-first **Obsidian Plugin** (`obsidian-thoughtgraph`) built with TypeScript and esbuild.

**Core principles agreed for this plugin:**
- **Standard `.md` + Frontmatter Detection:** Brainstorms are ordinary `.md` notes with `format: brainstorm-canvas-v1` in YAML frontmatter (preserving Obsidian Search, Backlinks, `[[Note#^id]]` block embeds, and clean Canvas ↔ Markdown view toggling).
- **Leverage Obsidian natively & keep it simple/performant:** Avoid reimplementing what Obsidian already provides—use `TextFileView`, `Notice`, `Modal`, `Menu`, `setIcon` (Lucide icons), `PluginSettingTab`, Obsidian CSS theme variables, and zero runtime frameworks.
- **Conform to Obsidian's Vim standards:** Assume Obsidian's built-in Vim keybindings are enabled. Keep all canvas keybindings strictly scoped to the focused ThoughtGraph pane (`this.scope` / `contentEl`) so Obsidian's Command Palette (`Mod+P`), Quick Switcher (`Mod+O`), pane switching, and adjacent Vim Markdown tabs work harmoniously without hijacking.

---

## 2. Architecture & Module Map

```text
obsidian-thoughtgraph/
├── manifest.json              # Plugin metadata (id: "thoughtgraph", isDesktopOnly: true)
├── package.json               # Scripts: dev, build, typecheck, test
├── tsconfig.json
├── esbuild.config.mjs         # Bundles src/main.ts -> main.js
├── versions.json
├── styles.css                 # Scoped .thoughtgraph-view styles mapped to Obsidian CSS vars
├── scripts/
│   └── run-tests.mjs          # Bundles tests/*.test.ts with esbuild and runs node --test
├── docs/
│   └── obsidian-plugin-plan.md
├── NOTES.md                   # Working notes & invariants for seamless continuation
├── src/
│   ├── main.ts                # Plugin lifecycle, view registration, commands, ribbon, folder menu, frontmatter auto-open
│   ├── settings.ts            # ThoughtGraphSettings + PluginSettingTab
│   ├── types.ts               # Shared domain types
│   ├── model/                 # [Phase 1] Pure, DOM-free graph logic
│   │   ├── graph.ts           # Mutations: spawn, toggleType, mergeDuplicate, deleteBranch (d$), deleteRange (dt/df), undo/redo
│   │   ├── negation.ts        # computeNegationState (fixed-point, DAG rescue, negation-of-negation)
│   │   └── navigation.ts      # Spatial hjkl + connected gu/gd/[[/]]/gn/gp + trail memory
│   ├── layout/                # [Phase 1] Pure layout engines
│   │   ├── structured.ts      # Left->Right & Top->Down layout engine (DAG relaxation, negator satellites)
│   │   └── physics.ts         # Force Graph simulation step
│   ├── markdown/              # [Phase 1] Lossless Markdown I/O
│   │   ├── frontmatter.ts     # Fast frontmatter detection & new-note template (done in Phase 0)
│   │   ├── parser.ts          # Full Canvas Markdown -> Graph (+ auto-placement for hand-edited nodes)
│   │   └── serializer.ts      # Graph -> Full Canvas (.md) & Active Outline (.md)
│   ├── view/                  # [Phase 2] Obsidian TextFileView & DOM/SVG rendering
│   │   ├── ThoughtGraphView.ts # TextFileView subclass (lifecycle, file sync, camera, header actions, toolbar)
│   │   ├── renderer.ts        # Safe DOM API card/badge rendering + SVG Bezier edges + link hint overlay
│   │   ├── interactions.ts    # Pointer drag, pan, wheel zoom, edge/card click dispatch
│   │   └── keyboard.ts        # Pane-scoped Vim modal engine
│   └── modals/                # [Phase 2/3] Native Obsidian modals
│       └── ConfirmModal.ts
└── tests/
    ├── frontmatter.test.ts    # [Phase 0] Done
    ├── model.test.ts          # [Phase 1] Negation, d$, dt/df, duplicate merge, type toggle, chain nav
    ├── layout.test.ts         # [Phase 1] Non-overlap & Left->Right / Top->Down geometry invariants
    └── markdown.test.ts       # [Phase 1] Lossless Full Canvas round-trip & Active Outline export
```

---

## 3. Phased Implementation Roadmap

### Phase 0 — Repository Bootstrap & Dev Workflow *(Completed — commit `cba75f2`)*
- Moved standalone app into `../thoughtgraph-minimal/`.
- Initialized `obsidian-thoughtgraph/` with TypeScript, esbuild, `obsidian` typings, `scripts/run-tests.mjs`, `ThoughtGraphView` shell, frontmatter auto-open + Canvas ↔ Markdown toggle, Ribbon/Command Palette/File Explorer entry points, and `PluginSettingTab`.
- Verified `npm run build` (`main.js` = 6.9 KB) and `npm test`.

### Phase 1 — Pure Core Extraction & Unit Test Suite *(Completed — commits `4d14d2f`, `69570d2`, `12046ab`)*
Extracted all pure, DOM-free logic into typed TypeScript modules with 17/17 unit tests passing:
- `src/model/negation.ts`, `src/model/graph.ts`, `src/model/navigation.ts` + `tests/model.test.ts`
- `src/markdown/parser.ts`, `src/markdown/serializer.ts` + `tests/markdown.test.ts`
- `src/layout/structured.ts`, `src/layout/physics.ts` + `tests/layout.test.ts`

### Phase 2 — Obsidian `TextFileView` & Full Canvas Parity *(Completed)*
Agreed design decisions:
- **Chrome & Controls:** Native Obsidian pane header actions (`addAction`: View selector `Menu`, Negated reveal toggle, Shortcuts drawer toggle `?`, Open as Markdown) + slim bottom Vim status bar; on-demand floating Search bar (`/` / `Mod+F`) and Edge Inspector pill; slim collapsible Quick Reference side drawer inside the pane (`?`).
- **Obsidian Vim & Hotkey Coexistence:** Strict pane scoping (`this.contentEl` / `this.scope`). Pass all `Mod+*` / `Ctrl+*` chords through to Obsidian except Undo/Redo (`Mod+Z`, `Mod+Shift+Z`, `Ctrl+R`) and Search (`Mod+F`, plus `Ctrl+N`/`Ctrl+P` in Search). Unbind standalone theme key `t`.
- **Card Editing (`EmbeddableMarkdownEditor`):** Use Obsidian's `EmbeddableMarkdownEditor` pattern (`app.embedRegistry.embedByExtension.md`) for native Live Preview, `[[wikilink]]` autocomplete, and Obsidian's Vim / `.obsidian.vimrc` — with automatic `<textarea>` fallback. Brand-new cards (`o`/`O`/`q`) and `i` on existing cards start in editor Insert mode; `Enter`/double-click on existing cards starts in editor Normal mode; `Esc` in editor Normal mode (or `Mod+Enter` / click outside) commits and returns to canvas `NORMAL` mode.
- **Resting Card Display (`MarkdownRenderer.render`):** Render card text via `MarkdownRenderer.render` managed by a child `Component` lifecycle. `Mod+Click` opens `[[wikilinks]]`, plain click selects/drags the card, hover triggers Obsidian's native Page Preview (`hover-link`).
- **Title & External Edit Sync:** Filename (`file.basename`) is the source of truth for `graph.title` and `# Heading`. Suppress self-save echoes via `lastSavedMarkdown`. On genuine external edits, preserve camera pan/zoom and re-select the same node ID if present, resetting the undo stack.
- **Verification:** Pure unit tests (SVG Bezier geometry, keyboard/mode engine, save-echo guard) + Playwright Chromium visual/interaction harness mocking Obsidian DOM helpers + real-vault smoke checklist.

### Phase 3 — Obsidian-Native Vault Enhancements *(Completed)*
- **Vault-Aware Active Outline Export:** Writes/updates `<Note Name> - Outline.md` in place with `source: "[[<Canvas Note>]]"` YAML frontmatter backlink + internal `[[#^id|alias]]` cross-links, reusing an already-open tab or opening in a split pane, plus **Copy Active Outline to Clipboard**.
- **Native Pane Menu & Command Palette:** Added Export/Copy Active Outline to Obsidian's pane `...` menu (`onPaneMenu`) and registered scoped Obsidian Command Palette commands (Export/Copy Active Outline, Switch/Cycle View, Fit All, Focus Original Questions, Toggle Negated), plus `F2` card edit shortcut.

### Phase 4 — Real-Vault Verification & Release Packaging *(Completed)*
- Verified inside a real desktop Obsidian vault (Light/Dark themes, split panes, Obsidian Vim mode, Page Preview hover, external Markdown edits, Active Outline export with code blocks and tab indentation).
- Audited `src/`, `styles.css` (133/133 rules scoped under `.thoughtgraph-view`), and `manifest.json` against Obsidian Community Plugin review rules.
- Added `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `version-bump.mjs`, `.npmrc` (`tag-version-prefix=""`), `LICENSE` (MIT), and complete user-facing `README.md`.

---

## 4. Key Watch-Outs

- **Self-save echo in `TextFileView`:** Compare incoming `setViewData(data)` against `lastSavedMarkdown` so our own debounced `requestSave()` never clears undo history or resets camera/selection.
- **MetadataCache timing:** `isThoughtGraphFile()` already falls back to `vault.cachedRead` when `metadataCache` hasn't indexed a newly created file yet—keep this path fast.
- **Scoped Vim key handling:** Register key handlers on `this.contentEl` (or `this.scope`), never `window`; pass through `Mod+*` workspace shortcuts and ignore events when an Obsidian modal is open.
- **CSS cascade for question tiers:** Keep `.node-card:where(.type-question.is-root-question)` low-specificity for borders/shadows so `.selected`, `.is-negated`, and target highlights win cleanly, while keeping `.node-card.type-question.is-root-question .type-pill` specific enough for the solid root pill.
