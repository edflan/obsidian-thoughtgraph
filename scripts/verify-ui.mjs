import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/lib/node_modules/playwright');

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const screenshotDir = process.env.TG_SCREENSHOT_DIR || null;

const sampleMarkdown = `---
title: "Local-First Notes Launch"
format: brainstorm-canvas-v1
view: tree-lr
created: 2026-12-23T00:00:00.000Z
updated: 2026-12-23T00:00:00.000Z
tags:
  - brainstorm
  - canvas
---

# Local-First Notes Launch

## Nodes

- **Question** #question: How should we acquire our first 500 users? <!-- pos: -360,-60 --> ^q1
- **Idea** #idea: Publish an open-source demo with [[Obsidian]] round-trip <!-- pos: -10,-210 --> ^i1
- **Question** #question: What makes someone bookmark it within 30 seconds? <!-- pos: 340,-250 --> ^q2
- **Idea** #idea: Instant Vim navigation + non-destructive negation <!-- pos: 690,-250 --> ^i2
- ~~**Idea** #idea #negated: Run paid social ads targeting influencers~~ <!-- pos: -10,70 --> ^i3
- ~~**Idea** #idea #negated: Hire a growth agency to manage ad funnels~~ <!-- pos: 340,70 --> ^i4
- **Idea** #idea: We have a $0 marketing budget for v1 <!-- pos: -10,260 --> ^i5
- **Question** #question: Should we support mobile touch gestures? <!-- pos: 340,290 --> ^q3
- **Idea** #idea: Optimize desktop keyboard flow first <!-- pos: 690,290 --> ^i6

## Links

- [[#^q1]] --(branches)--> [[#^i1]]
- [[#^i1]] --(branches)--> [[#^q2]]
- [[#^q2]] --(branches)--> [[#^i2]]
- [[#^q1]] --(branches)--> [[#^i3]]
- [[#^i3]] --(branches)--> [[#^i4]]
- [[#^i5]] --(negates)--> [[#^i3]]
- [[#^q3]] --(branches)--> [[#^i6]]
- [[#^i2]] --(relates to: "focus")--> [[#^i6]]
`;

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-phase2-harness-'));
  const entryTs = path.join(tmpDir, 'harness-entry.ts');
  const bundleJs = path.join(tmpDir, 'harness-bundle.js');

  fs.writeFileSync(
    entryTs,
    `
import { CanvasController } from ${JSON.stringify(path.join(repoRoot, 'src/view/CanvasController.ts'))};
import { parseFullCanvasMarkdown } from ${JSON.stringify(path.join(repoRoot, 'src/markdown/parser.ts'))};
import { serializeFullCanvasMarkdown } from ${JSON.stringify(path.join(repoRoot, 'src/markdown/serializer.ts'))};

(window as any).__TG__ = {
  CanvasController,
  parseFullCanvasMarkdown,
  serializeFullCanvasMarkdown,
};
`
  );

  await esbuild.build({
    entryPoints: [entryTs],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    outfile: bundleJs,
  });

  const css = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');
  const js = fs.readFileSync(bundleJs, 'utf8');

  const html = `<!doctype html>
<html class="theme-light">
<head>
  <meta charset="utf-8" />
  <style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #e8ebf0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    html.theme-dark, html.theme-dark body { background: #0f1115; }
    .mock-obsidian-workspace { display: flex; width: 100vw; height: 100vh; }
    .mock-sidebar { width: 200px; border-right: 1px solid rgba(128,128,128,0.2); padding: 14px; font-size: 12px; color: #6b7280; box-sizing: border-box; }
    .mock-pane { flex: 1; display: flex; flex-direction: column; min-width: 0; }
    .mock-pane-header { height: 38px; border-bottom: 1px solid rgba(128,128,128,0.2); display: flex; align-items: center; justify-content: space-between; padding: 0 14px; font-size: 13px; font-weight: 600; color: #374151; }
    html.theme-dark .mock-pane-header { color: #e5e7eb; }
    .mock-pane-body { flex: 1; position: relative; min-height: 0; }
  </style>
  <style>${css}</style>
</head>
<body>
  <div class="mock-obsidian-workspace">
    <div class="mock-sidebar">Obsidian Vault<br/>(Split-pane offset test)</div>
    <div class="mock-pane">
      <div class="mock-pane-header">
        <span>Local-First Notes Launch</span>
        <span id="mock-header-status"></span>
      </div>
      <div class="mock-pane-body">
        <div id="mount" class="thoughtgraph-view"></div>
      </div>
    </div>
  </div>
  <script>${js}</script>
</body>
</html>`;

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.setContent(html, { waitUntil: 'load' });

  // Mount CanvasController with a lightweight Obsidian Markdown/wikilink stub
  await page.evaluate((md) => {
    const { CanvasController, parseFullCanvasMarkdown } = window.__TG__;
    const mount = document.getElementById('mount');
    window.__events = {
      notices: [],
      dirtyCount: 0,
      wikilinkClicks: [],
      passthroughKeys: [],
    };
    window.addEventListener('keydown', (e) => {
      window.__events.passthroughKeys.push(
        `${e.metaKey ? 'Meta+' : ''}${e.ctrlKey ? 'Ctrl+' : ''}${e.key}`
      );
    });

    const ctrl = new CanvasController(mount, {
      notify: (msg) => window.__events.notices.push(msg),
      onDirty: () => {
        window.__events.dirtyCount++;
      },
      onHeaderStateChange: (info) => {
        const el = document.getElementById('mock-header-status');
        if (el) el.textContent = `${info.viewMode} · neg:${info.negatedCount}`;
      },
      renderMarkdown: (text, targetEl) => {
        // Simulates Obsidian MarkdownRenderer output: <p> with <br>\n between lines and draggable <a class="internal-link">
        targetEl.replaceChildren();
        const p = document.createElement('p');
        const lines = text.split('\n');
        lines.forEach((line, lineIdx) => {
          if (lineIdx > 0) {
            p.appendChild(document.createElement('br'));
            p.appendChild(document.createTextNode('\n'));
          }
          const parts = line.split(/(\[\[[^\]]+\]\])/g);
          for (const part of parts) {
            const m = /^\[\[([^\]]+)\]\]$/.exec(part);
            if (m) {
              const a = document.createElement('a');
              a.className = 'internal-link';
              a.setAttribute('href', m[1]);
              a.setAttribute('data-href', m[1]);
              a.draggable = true;
              a.textContent = m[1];
              p.appendChild(a);
            } else if (part) {
              p.appendChild(document.createTextNode(part));
            }
          }
        });
        targetEl.appendChild(p);
      },
      onWikilinkModClick: (linkText) => {
        window.__events.wikilinkClicks.push(linkText);
      },
    });
    window.__ctrl = ctrl;
    ctrl.loadGraph(parseFullCanvasMarkdown(md), 'tree-lr', { preserveView: false });
    ctrl.focusViewport();
  }, sampleMarkdown);

  await page.waitForTimeout(180);

  // 1. Verify initial Left -> Right render, 3-tier question classes, outgoing link counts, collapsed badge
  const initialState = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.node-card')).map((el) => ({
      id: el.dataset.nodeId,
      isQuestion: el.classList.contains('type-question'),
      isRootQuestion: el.classList.contains('is-root-question'),
      outCount: el.querySelector('.out-count-badge')?.textContent,
      pillBg: getComputedStyle(el.querySelector('.type-pill')).backgroundColor,
    }));
    const badges = document.querySelectorAll('.neg-badge').length;
    const edges = document.querySelectorAll('.edge-path').length;
    return { cards, badges, edges };
  });

  assert.equal(initialState.cards.length, 7, '2 negated cards collapsed into 1 badge -> 7 visible cards');
  assert.equal(initialState.badges, 1, '1 collapsed negation badge');
  assert.ok(initialState.edges >= 5, 'visible SVG Bezier edges rendered');
  assert.equal(
    await page.locator('.edge-path.edge-connected').count(),
    2,
    'selecting q1 highlights its 2 connected visible edges'
  );

  const q1 = initialState.cards.find((c) => c.id === 'q1');
  const q2 = initialState.cards.find((c) => c.id === 'q2');
  const q3 = initialState.cards.find((c) => c.id === 'q3');
  const i6 = initialState.cards.find((c) => c.id === 'i6');
  assert.equal(q1.isRootQuestion, true);
  assert.equal(q3.isRootQuestion, true);
  assert.equal(q2.isRootQuestion, false, 'sub-question q2 must not have is-root-question');
  assert.notEqual(q1.pillBg, q2.pillBg, 'root question pill must be visually stronger than sub-question pill');
  assert.equal(q1.outCount, '→ 2');
  assert.equal(i6.outCount, '→ 0', 'leaf card must visibly show → 0');

  if (screenshotDir) {
    fs.mkdirSync(screenshotDir, { recursive: true });
    await page.screenshot({ path: path.join(screenshotDir, 'phase2-light-lr.png') });
  }

  // 1b. Verify real-vault UX fixes:
  // - No aria-label on viewport (prevents Obsidian hover tooltip bubble)
  assert.equal(await page.locator('.tg-viewport').getAttribute('aria-label'), null);
  // - Selected card without mouse hover hides .node-actions toolbar
  await page.mouse.move(10, 10);
  const selectedActionsStyle = await page
    .locator('.node-card.selected .node-actions')
    .evaluate((el) => ({
      opacity: getComputedStyle(el).opacity,
      pointerEvents: getComputedStyle(el).pointerEvents,
    }));
  assert.equal(selectedActionsStyle.opacity, '0', 'selected card must not show mouse toolbar during keyboard nav');
  assert.equal(selectedActionsStyle.pointerEvents, 'none');

  // - Double-click and F2 open card for editing
  await page.locator('.node-card[data-node-id="i1"]').dblclick();
  assert.equal(await page.locator('.node-card[data-node-id="i1"] .node-editor').count(), 1, 'double-click must open card editor');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.node-card[data-node-id="i1"] .node-editor').count(), 0);
  await page.keyboard.press('F2');
  assert.equal(await page.locator('.node-card[data-node-id="i1"] .node-editor').count(), 1, 'F2 must open selected card editor');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.node-card[data-node-id="i1"] .node-editor').count(), 0);

  // - Clicking mouse toolbar Relate button then pressing Escape cancels CONNECT mode cleanly
  await page.locator('.node-card[data-node-id="i1"]').hover();
  await page.waitForTimeout(180);
  await page.locator('.node-card[data-node-id="i1"] .na-btn', { hasText: 'Relate' }).click();
  assert.equal(await page.locator('.mode-pill').textContent(), 'CONNECT');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.mode-pill').textContent(), 'NORMAL', 'Escape must cancel mouse-initiated Relate mode');

  // - Dragging starting on a draggable <a class="internal-link"> drags the card and releases cleanly on mouseup
  const linkBox = await page.locator('.node-card[data-node-id="i1"] a.internal-link').boundingBox();
  await page.mouse.move(linkBox.x + linkBox.width / 2, linkBox.y + linkBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(linkBox.x + linkBox.width / 2 + 40, linkBox.y + linkBox.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  const afterDropPos = await page.evaluate(() => {
    const n = window.__ctrl.getGraph().nodes.find((x) => x.id === 'i1');
    return { x: n.x, y: n.y };
  });
  await page.mouse.move(linkBox.x + 180, linkBox.y + 180, { steps: 3 });
  const afterMovePos = await page.evaluate(() => {
    const n = window.__ctrl.getGraph().nodes.find((x) => x.id === 'i1');
    return { x: n.x, y: n.y };
  });
  assert.deepEqual(afterMovePos, afterDropPos, 'card must NOT keep following cursor after dragging on a link');
  // Undo the drag so tree-lr view is restored for remaining assertions
  await page.keyboard.press('u');

  // - Multiline Markdown card uses white-space: normal (no double-height <br>+\n gap)
  const ws = await page.locator('.node-card[data-node-id="i1"] .node-text').evaluate((el) => getComputedStyle(el).whiteSpace);
  assert.equal(ws, 'normal', 'rendered Markdown card text must use white-space: normal');

  // - tg-world does NOT set permanent will-change: transform (prevents zoom blur)
  const willChange = await page.locator('.tg-world').evaluate((el) => getComputedStyle(el).willChange);
  assert.equal(willChange, 'auto', 'tg-world must not use permanent will-change: transform');

  // - Width-only card resize via drag handle, Markdown w: serialization, double-click reset, and > / < keys
  await page.locator('.node-card[data-node-id="i1"]').hover();
  const handleBox = await page.locator('.node-card[data-node-id="i1"] .node-resize-handle').boundingBox();
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 90, handleBox.y + handleBox.height / 2, { steps: 4 });
  await page.mouse.up();

  const resizeCheck = await page.evaluate(() => {
    const ctrl = window.__ctrl;
    const md = window.__TG__.serializeFullCanvasMarkdown(ctrl.getGraph());
    const i1 = ctrl.getGraph().nodes.find((n) => n.id === 'i1');
    const q1 = ctrl.getGraph().nodes.find((n) => n.id === 'q1');
    return {
      viewMode: ctrl.getViewMode(),
      i1W: i1.w,
      q1W: q1.w,
      hasI1WidthMeta: /<!-- pos: [^;]+; w: \d+ --> \^i1/.test(md),
      hasQ1WidthMeta: /; w: \d+ --> \^q1/.test(md),
    };
  });
  assert.equal(resizeCheck.viewMode, 'tree-lr', 'resizing must keep structured tree-lr view active');
  assert.ok(resizeCheck.i1W > 300, `expected resized i1 width > 300, got ${resizeCheck.i1W}`);
  assert.equal(resizeCheck.q1W, undefined);
  assert.equal(resizeCheck.hasI1WidthMeta, true, 'resized card serializes ; w: metadata');
  assert.equal(resizeCheck.hasQ1WidthMeta, false, 'default-sized card omits w: metadata');

  // Double-click resize handle resets card back to default width and removes w:
  await page.locator('.node-card[data-node-id="i1"]').hover();
  await page.locator('.node-card[data-node-id="i1"] .node-resize-handle').dblclick();
  const afterResetW = await page.evaluate(() => window.__ctrl.getGraph().nodes.find((n) => n.id === 'i1').w);
  assert.equal(afterResetW, undefined, 'double-clicking resize handle resets width to default');

  // Keyboard > widens and < narrows back to default
  await page.keyboard.press('>');
  assert.equal(await page.evaluate(() => window.__ctrl.getGraph().nodes.find((n) => n.id === 'i1').w), 288);
  await page.keyboard.press('<');
  assert.equal(await page.evaluate(() => window.__ctrl.getGraph().nodes.find((n) => n.id === 'i1').w), undefined);

  // 2. Test Obsidian hotkey pass-through (Mod+P passes to window, t is unbound)
  await page.keyboard.press('Control+p');
  await page.keyboard.press('t');
  const passthrough = await page.evaluate(() => window.__events.passthroughKeys);
  assert.ok(passthrough.includes('Ctrl+p'), 'Ctrl+p must bubble to Obsidian');
  assert.ok(passthrough.includes('t'), 'standalone theme key t must be unbound');

  // 3. Test Mod+F in-canvas search & Esc close
  await page.keyboard.press('Control+f');
  assert.equal(await page.locator('.search-bar.open').count(), 1, 'Mod+F opens in-canvas search bar');
  await page.keyboard.type('bookmark');
  assert.equal(await page.locator('.search-count').textContent(), '1 / 1');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.search-bar.open').count(), 0);

  // 4. Test Mod+Click on [[Obsidian]] wikilink inside i1
  await page.locator('.node-card[data-node-id="i1"] a.internal-link').click({ modifiers: ['Control'] });
  const wikiClicks = await page.evaluate(() => window.__events.wikilinkClicks);
  assert.deepEqual(wikiClicks, ['Obsidian']);

  // 5. Test Vim chain navigation (gd -> i1, gu -> q1), type switch (~ + u), link hints (F), and ? drawer
  await page.locator('.node-card[data-node-id="q1"]').click();
  await page.keyboard.press('g');
  await page.keyboard.press('d');
  assert.equal(
    await page.locator('.node-card.selected').getAttribute('data-node-id'),
    'i1',
    'gd moves down chain from q1 to i1'
  );
  await page.keyboard.press('~');
  assert.equal(
    await page.locator('.node-card[data-node-id="i1"]').evaluate((el) => el.classList.contains('type-question')),
    true,
    '~ switches i1 to Question'
  );
  await page.keyboard.press('u');
  assert.equal(
    await page.locator('.node-card[data-node-id="i1"]').evaluate((el) => el.classList.contains('type-idea')),
    true,
    'u undoes type switch'
  );

  // Link curve hint F selects a link and opens Edge Inspector
  await page.keyboard.press('Shift+F');
  assert.ok((await page.locator('.edge-jump-hint').count()) >= 5, 'F shows link curve hints');
  await page.keyboard.press('a');
  assert.equal(await page.locator('.edge-inspector.open').count(), 1, 'selecting link opens Edge Inspector');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.edge-inspector.open').count(), 0);

  // Inline card editing via `i` + typing + Esc
  await page.locator('.node-card[data-node-id="i6"]').click();
  await page.keyboard.press('i');
  assert.equal(await page.locator('.node-card[data-node-id="i6"] .node-editor').count(), 1);
  await page.keyboard.type(' (edited)');
  await page.keyboard.press('Escape');
  assert.ok(
    (await page.locator('.node-card[data-node-id="i6"] .node-text').textContent()).includes('(edited)')
  );

  // Top -> Down view (3) + verify collapsed badge stays synced with its rootNode coordinates
  await page.keyboard.press('3');
  const tdBadgeCheck = await page.evaluate(() => {
    const badgeEl = document.querySelector('.neg-badge[data-badge-root-id="i3"]');
    const n = window.__ctrl.getGraph().nodes.find((x) => x.id === 'i3');
    return {
      domLeft: parseFloat(badgeEl.style.left),
      domTop: parseFloat(badgeEl.style.top),
      nodeX: n.x,
      nodeY: n.y,
    };
  });
  assert.equal(tdBadgeCheck.domLeft, tdBadgeCheck.nodeX, 'badge left must match live rootNode.x in tree-td');
  assert.equal(tdBadgeCheck.domTop, tdBadgeCheck.nodeY, 'badge top must match live rootNode.y in tree-td');

  // Open shortcuts drawer (?) + switch to Dark theme
  await page.keyboard.press('?');
  assert.equal(await page.locator('.shortcuts-drawer.open').count(), 1);
  await page.evaluate(() => {
    document.documentElement.classList.remove('theme-light');
    document.documentElement.classList.add('theme-dark');
  });
  await page.waitForTimeout(220);

  if (screenshotDir) {
    await page.screenshot({ path: path.join(screenshotDir, 'phase2-dark-td-drawer.png') });
  }

  // Test external edit sync preserves camera & selection
  const syncResult = await page.evaluate((md) => {
    const ctrl = window.__ctrl;
    const { parseFullCanvasMarkdown } = window.__TG__;
    const beforeCam = document.querySelector('.tg-world').style.transform;
    const updatedMd = md.replace('Optimize desktop keyboard flow first', 'Updated from split Markdown pane');
    ctrl.loadGraph(parseFullCanvasMarkdown(updatedMd), 'tree-lr', { preserveView: true });
    const afterCam = document.querySelector('.tg-world').style.transform;
    const selectedId = document.querySelector('.node-card.selected')?.getAttribute('data-node-id');
    const i6Text = document.querySelector('.node-card[data-node-id="i6"] .node-text')?.textContent;
    return { beforeCam, afterCam, selectedId, i6Text };
  }, sampleMarkdown);

  assert.equal(syncResult.beforeCam, syncResult.afterCam, 'external edit preserves camera pan/zoom');
  assert.equal(syncResult.selectedId, 'i6', 'external edit preserves selected node ID');
  assert.ok(syncResult.i6Text.includes('Updated from split Markdown pane'));

  assert.deepEqual(consoleErrors, [], `unexpected console errors: ${consoleErrors.join('; ')}`);
  assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('; ')}`);

  await browser.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('Playwright Phase 2 verification passed (0 console/page errors).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
