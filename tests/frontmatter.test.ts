import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialThoughtGraphMarkdown,
  hasThoughtGraphFrontmatter,
} from '../src/markdown/frontmatter';

test('hasThoughtGraphFrontmatter detects brainstorm-canvas-v1 frontmatter', () => {
  const valid = createInitialThoughtGraphMarkdown('Product Launch', 'tree-lr', '2026-12-23T00:00:00.000Z');
  assert.equal(hasThoughtGraphFrontmatter(valid), true);
  assert.ok(valid.includes('title: "Product Launch"'));
  assert.ok(valid.includes('view: tree-lr'));
  assert.ok(valid.includes('^q1'));
});

test('hasThoughtGraphFrontmatter ignores regular notes or body mentions', () => {
  assert.equal(hasThoughtGraphFrontmatter('# Regular Note\nformat: brainstorm-canvas-v1\n'), false);
  assert.equal(
    hasThoughtGraphFrontmatter('---\ntitle: "Other"\nformat: something-else\n---\n'),
    false
  );
  assert.equal(
    hasThoughtGraphFrontmatter('---\nformat: "brainstorm-canvas-v1"\n---\n'),
    true
  );
});
