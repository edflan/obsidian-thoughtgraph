# Phase 2 Real-Vault Smoke Checklist

Use this quick checklist to test `obsidian-thoughtgraph` inside a local desktop Obsidian vault (with Obsidian's **Vim key bindings** enabled).

## 1. Install into a Test Vault
1. Build the plugin:
   ```bash
   cd obsidian-thoughtgraph
   npm run build
   ```
2. Copy (or symlink) `main.js`, `manifest.json`, and `styles.css` into:
   `<YourVault>/.obsidian/plugins/thoughtgraph/`
3. Reload Obsidian (`Ctrl/Cmd+R` or restart) and enable **ThoughtGraph** in **Settings → Community plugins**.

## 2. Core Lifecycle & Native Obsidian Chrome
- [ ] Click the Ribbon `git-branch` icon (or run Command Palette → **Create new ThoughtGraph**) — opens a new `.md` file directly in ThoughtGraph view.
- [ ] Pane header shows compact icons: **Layout & View** (`Menu`), **Show/Hide Negated**, **Shortcuts (`?`)**, and **Open as Markdown**.
- [ ] Rename the note in Obsidian's tab header or File Explorer — open as Markdown and confirm YAML `title:` and `# Heading` updated to match `file.basename`.
- [ ] Toggle **Open as Markdown** and back (**Toggle ThoughtGraph / Markdown view**); confirm round-trip preserves all cards, links, coordinates, and `view:`.

## 3. Embedded CodeMirror + Obsidian Vim Coexistence
- [ ] With Obsidian **Vim key bindings** enabled:
  - Press `o` / `O` / `q` — new card opens immediately in editor **Insert** mode so you can type right away.
  - Press `Esc` once — drops to editor **Normal** mode (verify Vim motions like `b`, `dw`, `ciw` work inside the card).
  - Press `Esc` a second time (or `Mod+Enter`, or click outside) — commits text and returns focus to canvas `NORMAL` mode (`h/j/k/l` moves between cards).
  - Press `i` on an existing card — starts in editor **Insert** mode.
  - Press `Enter` or double-click an existing card — starts in editor **Normal** mode.
  - Test `[[` wikilink autocomplete inside a card editor — pressing `Esc` closes the suggestion popup without closing the card editor; clicking a suggestion does not blur-close the card.
- [ ] Verify workspace hotkeys pass through to Obsidian: `Mod+P` (Command Palette), `Mod+O` (Quick Switcher), `Ctrl+W` split controls; confirm `Mod+F` opens ThoughtGraph's in-canvas search bar, `Mod+Z`/`Mod+Shift+Z`/`Ctrl+R` undo/redo, and `t` is unbound.

## 4. Resting Markdown & Wikilinks
- [ ] Type `**bold**`, `` `code` ``, and `[[Another Note]]` inside a card and exit editing.
- [ ] Confirm resting card renders Markdown cleanly with compact spacing.
- [ ] Hover `[[Another Note]]` — triggers Obsidian's native Page Preview popover.
- [ ] `Mod+Click` `[[Another Note]]` — opens the linked note in Obsidian without dragging the card; plain click selects/drags the card normally.

## 5. Split-Pane Sync & Self-Save Echo Guard
- [ ] Open the same `.md` file in two split panes: ThoughtGraph on the left, Markdown view on the right.
- [ ] Drag a card or edit text in ThoughtGraph — confirm undo (`u`) still works (auto-save echo does not clear undo history or jump camera).
- [ ] Edit a card's text in the right Markdown pane and save — confirm the left ThoughtGraph pane updates in place while preserving your current camera pan/zoom and selected card ID.
- [ ] Test both **Light** and **Dark** Obsidian themes (plus a community theme if used).
