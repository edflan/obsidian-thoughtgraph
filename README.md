# ThoughtGraph for Obsidian

A keyboard-first visual brainstorming canvas plugin for Obsidian with non-destructive negation, structured branching views (`Left → Right`, `Top → Down`, `Freeform`, `Force Graph`), Vim-standard navigation, and lossless `.md` storage (`format: brainstorm-canvas-v1`).

## Development

```bash
npm install
npm run dev      # Watch & bundle src/main.ts -> main.js
npm run build    # Type-check and create production main.js
npm test         # Run unit tests
```

## Installing Locally in a Test Vault

1. Run `npm run build`.
2. Create `<YourVault>/.obsidian/plugins/thoughtgraph/`.
3. Copy (or symlink) `main.js`, `manifest.json`, and `styles.css` into that folder.
4. Reload Obsidian and enable **ThoughtGraph** under **Settings → Community Plugins**.
