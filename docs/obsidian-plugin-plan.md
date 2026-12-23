# ThoughtGraph — Obsidian Plugin Implementation Plan

## 1. Goal & Approach

Turn **ThoughtGraph** (currently a standalone single-file HTML/CSS/JS app in `brainstorm-canvas.html`) into a native, offline-first **Obsidian Plugin** (`obsidian-thoughtgraph`) built with TypeScript and esbuild, while keeping the zero-framework vanilla DOM/SVG rendering engine fast, lightweight, and 100% faithful to the existing Vim-first UX.

> **Separate Repository:** Obsidian community plugins (and BRAT installs) require `manifest.json` at the repository root and clean release assets (`main.js`, `manifest.json`, `styles.css`). A dedicated repository (`obsidian-thoughtgraph`) is the cleanest setup.

---

## 2. Core Architectural Decisions

### A. Vault File Format & View Binding
ThoughtGraph already exports and imports a lossless Markdown format (`format: brainstorm-canvas-v1` with YAML frontmatter, `## Nodes`, `^id` block IDs, `<!-- pos: x,y -->` comments, and `## Links`).

| Option | How it Works | Trade-offs |
| --- | --- | --- |
| **1. Standard `.md` + Frontmatter Detection *(Recommended)*** | Any `.md` file with `format: brainstorm-canvas-v1` opens in `ThoughtGraphView` (`TextFileView`), with a header button & command to toggle between **Canvas View** and **Markdown View** (same pattern used by Obsidian Kanban & Excalidraw). | Full Obsidian superpower: cards are real Markdown blocks searchable via Obsidian Search, linkable/embeddable from any note via `[[Brainstorm#^i2]]`, visible in Backlinks & Graph View, and readable outside Obsidian. |
| **2. Suffix Convention (`*.tgraph.md`)** | Same Markdown benefits, plus instant filename recognition before metadata cache finishes indexing. | Slightly noisier filenames, though still standard `.md`. |
| **3. Custom Extension (`.tgraph`)** | Uses `registerExtensions(['tgraph'], VIEW_TYPE)` directly. | Simplest routing, but loses Obsidian Search, Backlinks, and `[[#^id]]` block embeds. |

### B. Obsidian-Native Integration vs. Standalone Differences
Moving from a standalone browser page into Obsidian requires adapting five browser-global assumptions:

1. **Persistence (`TextFileView` instead of `localStorage`):**
   - Graph state is read via `setViewData(data, clear)` and written via `getViewData()` + debounced `requestSave()` directly to the vault `.md` file.
   - Preferences (`viewMode`, defaults, etc.) move to `Plugin.loadData()` / `saveData()` with a `PluginSettingTab`.
   - External edits (e.g., editing the `.md` file in a split pane or via Obsidian Sync) reload cleanly without jolting the camera when `clear === false`.
2. **Scoped Keyboard Handling (No Global `window` Listeners):**
   - Replace `window.addEventListener('keydown', ...)` with leaf-scoped handlers (`this.scope` / `this.registerDomEvent(this.contentEl, 'keydown', ...)`) active **only** when the ThoughtGraph pane is focused and no Obsidian modal is open.
   - Allow Obsidian's core modifier shortcuts (`Mod+P`, `Mod+O`, `Mod+W`, `Mod+,`, etc.) to pass through untouched.
   - Ensure zero conflict if the user has Obsidian's built-in Vim editor mode enabled in other Markdown tabs.
3. **Scoped CSS & Native Obsidian Theming:**
   - Prefix all rules under `.thoughtgraph-view` in `styles.css` so zero styles leak into Obsidian's workspace, menus, or Markdown panes.
   - Map neutral surfaces/text/borders/focus to Obsidian's CSS variables (`--background-primary`, `--background-secondary`, `--text-normal`, `--text-muted`, `--interactive-accent`, `.theme-light` / `.theme-dark`) while preserving ThoughtGraph's semantic amber (Root/Sub Question), teal (Idea), and coral (Negates) accents.
4. **Native UI Primitives:**
   - Replace `window.confirm()` with lightweight Obsidian `Modal` dialogs.
   - Replace custom toasts with Obsidian's `new Notice(...)` (or keep compact in-pane status hints where helpful).
   - Move global toolbar controls cleanly into Obsidian's pane header (`addAction`) + compact in-view canvas bar so split panes stay spacious.
5. **Lifecycle & Leak-Free Cleanup:**
   - Register all DOM/workspace listeners via `registerDomEvent` / `registerEvent`, cancel `requestAnimationFrame` physics loops and timers in `onClose()`, and avoid raw unsanitized `innerHTML` (satisfying Obsidian plugin security review rules).

---

## 3. Proposed Modular Repository Structure

Decomposing the single-file app into clean, testable TypeScript modules:

```text
obsidian-thoughtgraph/
├── manifest.json              # Plugin metadata (id, name, minAppVersion, isDesktopOnly)
├── package.json               # Scripts: dev, build, test, lint
├── tsconfig.json
├── esbuild.config.mjs         # Bundles src/main.ts -> main.js
├── versions.json              # Obsidian version compatibility map
├── styles.css                 # Scoped .thoughtgraph-view styles using Obsidian vars
├── src/
│   ├── main.ts                # Plugin class: view registration, commands, ribbon, folder menu, frontmatter auto-open
│   ├── settings.ts            # ThoughtGraphSettings + PluginSettingTab
│   ├── types.ts               # Graph, Node, Edge, ViewMode, InteractionMode types
│   ├── model/
│   │   ├── graph.ts           # Pure mutations: spawn, toggleType, mergeDuplicate, deleteBranch (d$), deleteRange (dt/df), undo/redo
│   │   ├── negation.ts        # computeNegationState (fixed-point, DAG rescue, negation-of-negation)
│   │   └── navigation.ts      # Spatial hjkl + connected gu/gd/[[/]]/gn/gp + trail memory
│   ├── layout/
│   │   ├── structured.ts      # Left->Right & Top->Down layout engine (DAG relaxation, negator satellites)
│   │   └── physics.ts         # Force Graph simulation loop
│   ├── markdown/
│   │   ├── parser.ts          # Full Canvas Markdown -> Graph (+ auto-placement for hand-edited nodes)
│   │   └── serializer.ts      # Graph -> Full Canvas (.md) & Active Outline (.md)
│   ├── view/
│   │   ├── ThoughtGraphView.ts # TextFileView subclass: lifecycle, file sync, camera, toolbar
│   │   ├── renderer.ts        # Card/badge DOM rendering (hierarchy, outgoing counts), SVG Bezier edges, link hint overlay
│   │   ├── interactions.ts    # Pointer drag, pan, wheel zoom, edge/card click dispatch
│   │   └── keyboard.ts        # Scoped Vim modal state machine (NORMAL, INSERT, CONNECT/DUPLICATE, SEARCH, JUMP, DELETE_LINK, DELETE_RANGE, LINK_HINT)
│   └── modals/
│       └── ConfirmModal.ts    # Native Obsidian confirmation modal
└── tests/
    ├── model.test.ts          # Unit tests: negation, d$, dt/df, duplicate merge, type toggle, chain nav
    ├── layout.test.ts         # Non-overlap & Left->Right / Top->Down geometry invariants
    └── markdown.test.ts       # Lossless Full Canvas round-trip & Active Outline export tests
```

---

## 4. Phased Implementation Roadmap

### Phase 0 — Repository Bootstrap & Dev Workflow
- Initialize the separate `obsidian-thoughtgraph` repo on `main` with TypeScript, esbuild, `obsidian` types, and ESLint (`eslint-plugin-obsidianmd` / standard TS rules).
- Configure `npm run dev` (watch build) and `npm run build` (production bundle producing `main.js`, `manifest.json`, `styles.css`).
- Document how to symlink or copy the build output into a test Obsidian vault's `.obsidian/plugins/thoughtgraph/` folder (plus hot-reload via `pjeby/hot-reload`).

### Phase 1 — Pure Core Extraction & Unit Test Suite
- Port the pure logic from `brainstorm-canvas.html` into `src/model/`, `src/layout/`, and `src/markdown/` with strict TypeScript types and zero DOM dependencies.
- Build comprehensive automated unit tests (`node --test` or Vitest) covering:
  - Negation cascade, DAG rescue, and negation-of-negation
  - Left → Right and Top → Down layout invariants (zero overlaps, root alignment, DAG forward depth, negator satellites)
  - `d$` dominator deletion, `dt`/`df` range deletion with relinking, `m` duplicate merging, and `~`/`ct` type toggling
  - Connected chain navigation (`gu`/`gd`/`[[`/`]]`/`gn`/`gp`) & trail memory
  - Full Canvas round-trip & Active Outline export

### Phase 2 — Obsidian `TextFileView` & Core Parity
- Implement `ThoughtGraphView extends TextFileView` with full feature parity from the standalone canvas:
  - All 4 view modes (`Freeform`, `Left → Right`, `Top → Down`, `Force Graph`)
  - Full scoped Vim modal engine (`hjkl`, `gu/gd/[[/]]/gn/gp`, `gg`, `o/O/q`, `~/ct`, `b/r/!/m`, `dd/d$/dt/df/de/dl`, `f/F`, `/`, `za/zR/zM`, `1-4/v/p`, `u/Ctrl+r`, `?`)
  - Root vs. Sub-Question styling hierarchy + outgoing link counts (`→ N`)
  - View-header action & command palette action to toggle **Canvas View ↔ Markdown View**
  - Ribbon icon, Command Palette **"Create new ThoughtGraph"**, and File Explorer folder right-click menu **"New ThoughtGraph"**
- Replace raw `innerHTML` templating with safe DOM APIs (`createEl`, `createSpan`, `textContent`) to pass Obsidian plugin review cleanly.

### Phase 3 — Obsidian-Native Vault Enhancements
- **Plugin Settings Tab:**
  - Default layout view (`Left → Right`, `Freeform`, `Top → Down`, `Force Graph`)
  - Default folder for new ThoughtGraph files (current folder / vault root / custom folder)
  - Auto-open `.md` files containing `format: brainstorm-canvas-v1` in Canvas View (on/off)
- **Vault-Aware Markdown Export:**
  - "Export Active Outline to Note" (creates or updates an outline `.md` note directly in the vault) + "Copy Active Outline to Clipboard".
- **Wikilink Support Inside Cards *(Optional / Phase 3b)*:**
  - Render `[[Note]]` links inside card text as clickable Obsidian links with native hover page-preview (`hover-link`) and Cmd/Ctrl+click to open in a split pane.
- **Per-File View Mode *(Optional)*:**
  - Optionally store `view: tree-lr` in the note's YAML frontmatter so individual brainstorms remember their preferred layout across devices.

### Phase 4 — Verification & Release Readiness
- Manual testing in a real Obsidian desktop vault across:
  - Default Light & Dark themes + popular community themes (e.g. Minimal)
  - Split panes (Canvas left + Markdown right editing the same file simultaneously)
  - Obsidian Vim mode enabled globally (confirming zero keystroke hijacking between panes)
  - Large graphs (zoomed in/out with `f`, `F`, `dl`, `dt`, `df`, `d$`, `m`)
- Package GitHub Release workflow (uploading `main.js`, `manifest.json`, `styles.css`) for easy installation via BRAT or submission to `obsidianmd/obsidian-releases`.

---

## 5. Risks & Watch-Outs

- **Obsidian MetadataCache Race on File Open:** Newly created/modified `.md` files may open before `metadataCache` parses frontmatter. Reading the top ~15 lines or using `fileManager` + a fast frontmatter check avoids missed auto-opens.
- **Scroll & Zoom in Nested Panes:** Mouse wheel zoom and drag-pan must stop propagation cleanly within `this.contentEl` without interfering with Obsidian's tab drag-and-drop or sidebar scrolling.
- **Undo/Redo vs. File Sync:** When `requestSave()` writes back to the vault file, Obsidian may call `setViewData()` with the content we just saved; compare against `lastSavedMarkdown` to avoid wiping the in-memory `app.history` undo stack on every auto-save!
- **Mobile (`isDesktopOnly`):** Start with `isDesktopOnly: true` in v1 (since touch gestures/pinch-zoom aren't built yet), with a clean path to flip to `false` once touch support is added.
