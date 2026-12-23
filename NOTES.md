# ThoughtGraph Obsidian Plugin — Working Notes

Quick-reference context for continuing work cleanly across sessions / after context compaction.

---

## 1. Workspace & Repository Layout

`/workspace` contains **two separate Git repositories**:

1. **`/workspace/thoughtgraph-minimal/`** *(complete standalone single-file reference app)*
   - Single-file HTML/CSS/JS implementation: `brainstorm-canvas.html` (~6,600 lines)
   - Original handoff doc: `HANDOFF.md`
   - Do not break or pollute this repo; use `brainstorm-canvas.html` as the exact behavioral reference while porting to TypeScript.
2. **`/workspace/obsidian-thoughtgraph/`** *(active Obsidian plugin repo — current focus)*
   - Full roadmap: `docs/obsidian-plugin-plan.md`
   - Phase 0 scaffold already committed (`cba75f2`).

---

## 2. Environment, Conventions & User Preferences

- **Git author (already configured locally in both repos):** `Antigravity (AI Agent) <antigravity@localhost>`.
- **Git rules:**
  - Commit each feature set / phase step cleanly with a concise subject line and detailed body when multiple changes are involved.
  - Separate commits for distinct feature sets.
  - Never run `git push` or modify remote Git config (handled on host).
- **Artifacts / docs:** Always write plan or report documents under `/workspace/obsidian-thoughtgraph/docs/` (inside the mounted workspace) rather than only in the container's hidden appDataDir so the user can read them directly on the host.
- **Tooling installed in container:**
  - `node` v22.22.1, `npm` 9.2.0 (registry access works), `git` 2.53.0, `eslint`
  - Playwright + Chromium at `/usr/local/lib/node_modules/playwright` (`PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright`)
  - **Gotcha:** This Node 22 build does **not** include `--experimental-strip-types`. Unit tests run via `npm test` (`node scripts/run-tests.mjs`), which bundles `tests/*.test.ts` with `esbuild` (~15ms) and runs `node --test`.
  - Production build: `npm run build` (`tsc -noEmit -skipLibCheck && node esbuild.config.mjs production` → outputs gitignored `main.js`).
- **Product & Obsidian preferences from the user:**
  - **File format:** Standard `.md` notes detected via YAML frontmatter `format: brainstorm-canvas-v1` (Canvas ↔ Markdown toggle).
  - **Keep it simple & Obsidian-native:** Reuse Obsidian built-ins (`TextFileView`, `Notice`, `Modal`, `Menu`, `setIcon`, `PluginSettingTab`, Obsidian CSS variables) instead of reimplementing custom UI widgets or adding frameworks.
  - **Conform to Obsidian Vim standards:** Assume Obsidian's Vim keybindings are enabled; keep all canvas keybindings strictly scoped to the focused ThoughtGraph pane (`this.scope` / `contentEl`) without clashing with Obsidian's global shortcuts or adjacent Markdown Vim tabs.
  - **Card labels:** Keep `"Question"` and `"Idea"` (not `"Answer"`).

---

## 3. Feature Parity Checklist (from `thoughtgraph-minimal/brainstorm-canvas.html`)

Every feature already implemented in `brainstorm-canvas.html` that the Obsidian plugin should preserve:

- **Cards & Links:**
  - 2 card types (`question`, `idea`) and 3 directed link types (`branch`, `relate`, `negate`; only `idea` can originate `negate`).
  - Switch existing card type (`~` / `ct` / click `Question`/`Idea` pill): preserves block ID (`^id`), converts any outgoing `negate` links to `relate` when switching `idea → question`, undoable in one step.
  - Mark as duplicate (`m` / `Dup` action button): moves all outgoing sub-trees & links from duplicating card to canonical card, rewires incoming links to canonical card, deduplicates edges, prevents self-loops, converts outgoing `negate → relate` if merging into a `question`, undoable in one step.
  - Visible outgoing link count badge (`→ N`) on every card counting **all** outgoing links (`branch + relate + negate`), always showing `→ 0` on leaves, with per-type breakdown tooltip.
  - 3-tier visual emphasis hierarchy (Light & Dark): **Root Question** (no incoming `branch`, 5px amber left bar, rich tint, solid amber pill, semibold) > **Sub-Question** (branched question, 3px amber left bar, soft tint/pill, medium weight) > **Idea** (clean neutral surface, calm teal pill, regular weight).
- **Non-Destructive Negation:**
  - Fixed-point `computeNegationState`: cascade along `branch`, DAG rescue (alternate active `branch` parent keeps node visible), negation-of-negation restoration with cycle protection.
  - Collapsed `⊘ N hidden` badges (`za` expand/collapse single branch, `zR`/`zM` reveal/collapse all).
- **View Modes & Layout:**
  - `Freeform` (`1`), `Left → Right` (`2`), `Top → Down` (`3`), `Force Graph` (`4` / `p`), cycle (`v`), `Fit All` (`0`), `Focus Original Questions` (`gg`).
  - Left → Right anchors original Questions on the left, flows branches right with right→left S-curves, handles collapsed badges (translating hidden subtrees), DAG forward depth relaxation, cycle protection, and places standalone negating Ideas as satellites beside/below the node they refute (`satelliteGap`: 56px in L→R, 104px in T→D).
  - Dragging a card manually in `tree-lr`/`tree-td` smoothly switches to `freeform` (undoable via `u` back to the structured view & coordinates).
- **Vim Navigation & Deletion:**
  - Spatial focus: `h/j/k/l` (arrows), pan: `H/J/K/L`, zoom: `+`/`-`/`0`, center: `zz`.
  - Graph-connected chain navigation (independent of visual position): `gu`/`[[` (up/parent), `gd`/`]]` (down/child), `gn`/`gp` (next/prev sibling or root), with parent/child trail memory and collapsed-badge hints.
  - Quick hints & search: `f` (cards), `F` (links on curve midpoints → select & inspect), `/` (`n`/`N`, single-shot slash guard).
  - Deletion: `dd`/`Del` (selected card or link), `d$` (selected card + exclusively downstream branch, saving shared DAG nodes via dominator check), `dt`/`df` (exclusive/inclusive range deletion along upstream/downstream chain via on-screen hints, relinking surviving descendants to parent), `de` (delete link via connected-box hints), `dl` (delete any link directly via hints on link curves).
- **Markdown Format (`format: brainstorm-canvas-v1`):**
  - Lossless Full Canvas export/import + Active Outline export.

---

## 4. Critical Technical Invariants & Gotchas to Keep in Mind

1. **Undo stack vs. `TextFileView` auto-save:** Store `lastSavedMarkdown` when calling `requestSave()`. In `setViewData(data, clear)`, if `!clear && data === this.lastSavedMarkdown`, skip resetting graph/history/camera so typing or dragging doesn't wipe `history`!
2. **Obsidian plugin review hygiene:** Use `createEl` / `createDiv` / `createSpan` / `textContent` (no unsanitized `innerHTML`), register all DOM listeners via `this.registerDomEvent(...)` and workspace events via `this.registerEvent(...)`, and cancel any active `requestAnimationFrame` physics loop or `pendingTimer` inside `onClose()`.
3. **CSS scoping & specificity:** Scope every rule under `.thoughtgraph-view`. Keep `.node-card:where(.type-question.is-root-question)` low-specificity for border/shadow so `.selected`, `.is-negated`, and delete/connect target borders win automatically, while keeping `.node-card.type-question.is-root-question .type-pill` higher-specificity so the solid root pill isn't overridden by `.type-question .type-pill`.
4. **Pure Phase 1 modules:** Keep `src/model/`, `src/layout/`, and `src/markdown/` 100% free of `obsidian` and `DOM` imports so `npm test` runs directly in Node with zero mocks.

---

## 5. Settled Phase 2 Design Decisions

- **Chrome:** Native Obsidian pane header actions (`addAction`: View `Menu`, Negated toggle, Shortcuts `?`, Open as Markdown) + slim bottom Vim status bar; floating Search (`/` / `Mod+F`) and Edge Inspector only when active; slim collapsible side drawer for Quick Reference (`?`).
- **Hotkeys & Obsidian Vim:** Strictly pane-scoped; pass all `Mod`/`Ctrl` chords to Obsidian except Undo/Redo (`Mod+Z`, `Mod+Shift+Z`, `Ctrl+R`) and Search (`Mod+F`, `Ctrl+N`/`Ctrl+P` in Search); unbind standalone theme key `t`.
- **Card Editing:** Obsidian's `EmbeddableMarkdownEditor` (`app.embedRegistry.embedByExtension.md`) with automatic `<textarea>` fallback. New cards (`o`/`O`/`q`) and `i` start in editor Insert mode; `Enter`/double-click on existing cards starts in editor Normal mode; `Esc` in editor Normal mode (or `Mod+Enter` / click outside) commits and returns to canvas `NORMAL` mode.
- **Resting Cards:** `MarkdownRenderer.render` with child `Component` lifecycle; `Mod+Click` opens `[[wikilinks]]`, plain click selects/drags, hover triggers native Page Preview (`hover-link`).
- **Title & Sync:** `file.basename` is the source of truth for `graph.title`; self-save echo suppressed via `lastSavedMarkdown`; genuine external edits preserve camera pan/zoom & selection (if node ID still exists) and reset undo history.
- **Verification:** Pure unit tests + Playwright Chromium visual/interaction harness mocking Obsidian DOM helpers + real-vault checklist.
