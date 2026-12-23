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

### Phase 1 — Pure Core Extraction & Unit Test Suite *(Next)*
Extract all pure, DOM-free logic from `../thoughtgraph-minimal/brainstorm-canvas.html` into typed TypeScript modules and verify with unit tests:
1. **`src/markdown/parser.ts` & `src/markdown/serializer.ts`**:
   - Lossless Full Canvas `.md` round-trip (`format: brainstorm-canvas-v1`, YAML `view:` support, multiline cards, `~~strikethrough~~`, `#question`/`#idea`/`#negated`, `<!-- pos: x,y -->`, `^id`, `[[#^src]] --(type)--> [[#^tgt]]`, auto-placement when positions are omitted).
   - Active Outline `.md` export (excludes negated nodes, multi-root `## Question` sections, nested bullets, `[[#^id|alias]]` cross-links).
2. **`src/model/negation.ts`**:
   - Iterative fixed-point `computeNegationState` (cascade, DAG rescue, negation-of-negation with cycle protection, collapsed badge grouping).
3. **`src/model/graph.ts`**:
   - Graph creation, counter syncing, history snapshot/undo/redo (`{ graph, viewMode }`).
   - Mutations: `spawnChildNode`, `spawnStandaloneQuestion`, `createEdge` (Idea-only `negate`), `deleteNode`, `deleteEdge`, `toggleNodeType` (`~`/`ct`, converting outgoing `negate` → `relate`), `mergeDuplicateNode` (`m`, moving sub-trees & rewiring incoming links), `deleteBranch` (`d$` dominator check saving shared DAG nodes), `deleteRange` (`dt`/`df` exclusive/inclusive with descendant relinking).
4. **`src/model/navigation.ts`**:
   - Spatial `h/j/k/l` focus selection.
   - Graph-connected `gu`/`gd` (`[[`/`]]`) chain navigation, `gn`/`gp` sibling/root cycling, `gg` root question cycling, and parent/child trail memory.
5. **`src/layout/structured.ts` & `src/layout/physics.ts`**:
   - Left → Right (`tree-lr`) and Top → Down (`tree-td`) layout engines (original questions anchored left/top, variable measured widths/heights, DAG depth relaxation, cycle safety, collapsed badge subtree translation, negator satellite placement).
   - Obsidian Graph View-style force physics step function.
6. **Unit Tests (`tests/markdown.test.ts`, `tests/model.test.ts`, `tests/layout.test.ts`)**:
   - Comprehensive coverage of every invariant before wiring the Obsidian DOM view.

### Phase 2 — Obsidian `TextFileView` & Full Canvas Parity
- Implement `ThoughtGraphView` using safe Obsidian DOM helpers (`createEl`, `createDiv`, `createSpan`, `setIcon`) and native `Menu` / `Notice` / `Modal` primitives (no `window.confirm`, no raw unsanitized `innerHTML`).
- Mount full SVG Bezier edges (directional S-curves in `tree-lr`/`tree-td`), 3-tier question hierarchy styling (Root Question > Sub-Question > Idea), outgoing link count badges (`→ N`, showing `0`), collapsed negation badges, inline card editing, and compact in-view controls (View selector via native Obsidian `Menu`, Negated toggle, Undo/Redo, Quick Reference).
- Implement pane-scoped Vim keyboard engine (`NORMAL`, `INSERT`, `CONNECT`/`DUPLICATE`, `SEARCH`, `JUMP`, `DELETE_LINK`, `DELETE_RANGE`, `LINK_HINT`) respecting Obsidian's built-in Vim mode and workspace hotkeys.
- Wire debounced `requestSave()` with self-save echo suppression (`lastSavedMarkdown` comparison so auto-saving does not wipe the undo stack or reset camera).
- Verify clean resource teardown in `onClose()` (cancel physics RAF & pending-key timers).

### Phase 3 — Obsidian-Native Vault Enhancements
- **Vault-Aware Active Outline Export:** Create/update an outline `.md` note directly in the vault + "Copy Active Outline to Clipboard".
- **Per-File View Mode:** Persist active `view:` in YAML frontmatter (falling back to `settings.defaultViewMode`).
- **Clickable `[[wikilinks]]` Inside Cards:** Render vault wikilinks clickable with native Obsidian hover preview (`hover-link`) and `Mod+Click` open-in-split.
- **Quick Reference / Help:** Clean Obsidian `Modal` (triggered via `?` or pane header action) rather than a custom floating drawer if simpler, or a slim pane-local drawer.

### Phase 4 — Real-Vault Verification & Release Packaging
- Test inside a real Obsidian desktop vault across Light/Dark & community themes, split panes (Canvas + Markdown side by side), and Obsidian Vim mode enabled globally.
- Add GitHub Actions release workflow bundling `main.js`, `manifest.json`, `styles.css` for BRAT / Community Plugin submission.

---

## 4. Key Watch-Outs

- **Self-save echo in `TextFileView`:** Compare incoming `setViewData(data)` against `lastSavedMarkdown` so our own debounced `requestSave()` never clears undo history or resets camera/selection.
- **MetadataCache timing:** `isThoughtGraphFile()` already falls back to `vault.cachedRead` when `metadataCache` hasn't indexed a newly created file yet—keep this path fast.
- **Scoped Vim key handling:** Register key handlers on `this.contentEl` (or `this.scope`), never `window`; pass through `Mod+*` workspace shortcuts and ignore events when an Obsidian modal is open.
- **CSS cascade for question tiers:** Keep `.node-card:where(.type-question.is-root-question)` low-specificity for borders/shadows so `.selected`, `.is-negated`, and target highlights win cleanly, while keeping `.node-card.type-question.is-root-question .type-pill` specific enough for the solid root pill.
