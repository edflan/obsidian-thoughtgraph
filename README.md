# ThoughtGraph for Obsidian

A keyboard-first visual brainstorming canvas plugin for Obsidian with **non-destructive negation**, structured branching layouts (**Left → Right**, **Top → Down**, **Freeform**, and **Force Graph**), **Obsidian Vim coexistence**, and **lossless standard `.md` storage**.

Want to give it a test without leaving your browser? Check out the [local standalone version **here**](https://edflan.github.io/thoughtgraph-minimal/brainstorm-canvas.html) from the [thoughtgraph-minimal](https://github.com/edflan/thoughtgraph-minimal/) repository!

This is an early experiment with AI agents using Antigravity-CLI. Almost everything has been written by Gemini Neon. So far, I'm very impressed by its capabilities.

This is not intended as a major user-facing plugin. If you find some use from it, I encourage you to explore forking and developing your own branch to add the features that are important to you.

Thus far, "ThoughtGraph Contributors" consists of myself (edflan) using Antigravity.

---

## Features

- **Standard `.md` Storage (`format: brainstorm-canvas-v1`):** Every brainstorm is a regular Markdown note compatible with Obsidian Search, Backlinks, `[[Note#^id]]` block embeds, Git, and Obsidian Sync. Toggle seamlessly between **ThoughtGraph** and **Markdown** view at any time (even side-by-side in split panes).
- **Questions & Ideas with Clear Hierarchy:**
  - Two card types (**Question** and **Idea**) with 3-tier visual emphasis (**Root Question** > **Sub-Question** > **Idea**) and visible outgoing link counts (`→ N`, always showing `→ 0` on leaves).
  - Switch card types in place (`~` / `ct` / click the type pill) while preserving block IDs (`^id`) and safely converting outgoing `negates` links to `relates to`.
  - **Mark as Duplicate (`m`):** Merge a duplicating card into its canonical card—moving all sub-trees and rewiring incoming links in one undoable step.
  - **Optional Width Resizing:** Drag a card's right-edge hover handle (double-click to reset) or press `>` / `<`. Only resized cards persist `; w: N` inside their `<!-- pos: x,y -->` comment.
- **Non-Destructive Negation & Collapse:**
  - Draw a `negates` link (`!`) from any **Idea** to refute another card. Negation cascades along `branch` descendants (with DAG rescue for shared nodes and negation-of-negation restoration) and collapses refuted branches into compact `⊘ N hidden` badges (`za` / `zR` / `zM`).
- **Four Layout Views:**
  - `1` **Freeform** · `2` **Left → Right** (anchors original Questions on the left, branching right) · `3` **Top → Down** · `4` / `p` **Force Graph** · `v` cycle views · `0` Fit All · `gg` focus original Questions.
- **Native Obsidian Editing & Rendering:**
  - Resting cards render Markdown natively (bold, inline code, headings, code blocks, `#tags`, and `[[wikilinks]]` with Obsidian Page Preview on hover).
  - Inline editing embeds Obsidian's CodeMirror Markdown editor (Live Preview, `[[wikilink]]` autocomplete, and Obsidian's Vim keybindings / `.obsidian.vimrc`), with automatic `<textarea>` fallback.
  - Connected edges highlight automatically for the currently selected card or badge.
- **Vault-Aware Active Outline Export:**
  - Export only your non-negated thinking to `<Note Name> - Outline.md` (preserving Obsidian's tab/space indentation, fenced code blocks, internal `[[#^id|alias]]` cross-links, and a YAML `source: "[[Canvas Note]]"` backlink) or copy directly to your clipboard.

---

## Keyboard Shortcuts (Pane-Scoped Vim Mode)

ThoughtGraph keeps all shortcuts strictly scoped to the focused ThoughtGraph pane so Obsidian workspace shortcuts (`Mod+P`, `Mod+O`, `Ctrl+W`, etc.) and adjacent Markdown Vim tabs work seamlessly. Press `?` inside any canvas to toggle the in-pane Quick Reference drawer.

### Navigation & Chain Traversal
| Keys | Action |
| --- | --- |
| `h` `j` `k` `l` / Arrow keys | Spatial focus |
| `gu` / `[[` | Move up connected chain (parent) |
| `gd` / `]]` | Move down connected chain (child) |
| `gn` / `gp` | Next / previous sibling (or root Question) |
| `gg` | Cycle original root Questions |
| `f` / `F` | Quick-jump hints on cards / link curves |
| `/` or `Mod+F` | In-canvas search (`n` / `N` next/prev, `Esc` clears) |
| `H` `J` `K` `L` | Pan canvas |
| `+` `-` `0` `zz` | Zoom in / out / Fit All / Center on selection |

### Editing, Branching & Negation
| Keys | Action |
| --- | --- |
| `i` / `F2` | Edit selected card (editor **Insert** mode) |
| `Enter` / Double-click | Edit selected card (editor **Normal** mode) or expand badge |
| `Esc` (in editor Normal) / `Mod+Enter` | Save and return to canvas `NORMAL` mode |
| `o` / `O` | Branch new **Idea** / **Question** from selected card |
| `q` / Double-click canvas | Spawn new standalone root **Question** |
| `~` / `ct` | Switch **Question** ↔ **Idea** (keeps `^id`) |
| `>` / `<` | Widen / narrow selected card width |
| `b` / `r` / `!` | Connect via `branches` / `relates to` / `negates` (Ideas only) |
| `m` | Mark selected card as duplicate & merge into another card |
| `za` / `zR` / `zM` | Toggle single / reveal all / collapse all negated branches |

### Deletion, Views & Undo
| Keys | Action |
| --- | --- |
| `dd` / `Delete` | Delete selected card or selected link |
| `d$` | Delete entire exclusively downstream branch (saves shared DAG nodes) |
| `dt` / `df` | Delete range till (exclusive) / through (inclusive) hint, relinking descendants |
| `de` / `dl` | Delete link via connected-box hints / direct link-curve hints |
| `u` / `Mod+Z` | Undo |
| `Ctrl+R` / `Mod+Shift+Z` | Redo |
| `1` `2` `3` `4` / `v` / `p` | Freeform / Left → Right / Top → Down / Force / Cycle / Toggle Force |
| `?` | Toggle Quick Reference drawer |

---

## Markdown Format

ThoughtGraph auto-opens any `.md` note containing `format: brainstorm-canvas-v1` in YAML frontmatter (configurable in **Settings → ThoughtGraph**):

```markdown
---
title: "Product Launch"
format: brainstorm-canvas-v1
view: tree-lr
created: 2026-12-23T00:00:00.000Z
updated: 2026-12-23T00:00:00.000Z
tags:
  - brainstorm
  - canvas
---

# Product Launch

## Nodes

- **Question** #question: How should we acquire our first 500 users? <!-- pos: 0,0 --> ^q1
- **Idea** #idea: Publish an open-source demo with [[Obsidian]] round-trip <!-- pos: 344,-80; w: 360 --> ^i1

## Links

- [[#^q1]] --(branches)--> [[#^i1]]
```

---

## Installation

### Via BRAT (Recommended for Beta Releases)
1. Install the **BRAT** community plugin in Obsidian.
2. Open **Settings → BRAT → Add Beta plugin**.
3. Enter this repository's GitHub URL and click **Add Plugin**.
4. Enable **ThoughtGraph** in **Settings → Community plugins**.

### Manual Installation (from a GitHub Release or Local Build)
1. Download `main.js`, `manifest.json`, and `styles.css` from the latest GitHub Release (or run `npm run build` locally).
2. Copy those three files into `<YourVault>/.obsidian/plugins/thoughtgraph/`.
3. Reload Obsidian and enable **ThoughtGraph** under **Settings → Community plugins**.

---

## Development & Releasing

```bash
npm install
npm run dev        # Watch & bundle src/main.ts -> main.js
npm run typecheck  # TypeScript check
npm test           # Run pure core/view unit tests
npm run build      # Typecheck + production bundle -> main.js
npm run verify:ui  # Run Playwright Chromium visual & interaction harness
```

### Publishing a New GitHub Release
1. Push `main` and confirm the **CI** workflow is green under GitHub **Actions**.
2. For the initial `0.1.0` release:
   ```bash
   git tag 0.1.0
   git push origin 0.1.0
   ```
3. For subsequent releases (`0.1.1`, `0.2.0`, etc.):
   ```bash
   npm version patch   # syncs package.json, manifest.json, versions.json, and tags without "v"
   git push origin main --follow-tags
   ```
GitHub Actions (`release.yml`) automatically verifies the tag matches `manifest.json`, runs tests, builds `main.js`, and publishes the release with `main.js`, `manifest.json`, and `styles.css` attached.

---

## License

[MIT](LICENSE)
