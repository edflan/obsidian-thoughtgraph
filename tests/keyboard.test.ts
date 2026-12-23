import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleCanvasKeydown,
  matchHintKey,
  type CanvasMode,
  type KeyEventLike,
  type KeyboardHost,
} from '../src/view/keyboard';

function key(
  k: string,
  mods: Partial<Omit<KeyEventLike, 'key'>> = {}
): KeyEventLike {
  return {
    key: k,
    ctrlKey: mods.ctrlKey ?? false,
    metaKey: mods.metaKey ?? false,
    altKey: mods.altKey ?? false,
    shiftKey: mods.shiftKey ?? false,
    isTextInput: mods.isTextInput ?? false,
  };
}

function createMockHost(overrides: {
  mode?: CanvasMode;
  selectedNodeId?: string | null;
  selectedBadgeRootId?: string | null;
  selectedEdgeId?: string | null;
  connectTargetId?: string | null;
  shortcutsOpen?: boolean;
  negatedNodes?: Set<string>;
} = {}) {
  const calls: string[] = [];
  let mode: CanvasMode = overrides.mode ?? 'NORMAL';
  let pendingKey: string | null = null;
  let shortcutsOpen = overrides.shortcutsOpen ?? false;
  const negatedNodes = overrides.negatedNodes ?? new Set<string>();

  const host: KeyboardHost = {
    getMode: () => mode,
    getPendingKey: () => pendingKey,
    setPendingKey: (k) => {
      pendingKey = k;
      calls.push(`pending:${k ?? 'null'}`);
    },
    getSelectedNodeId: () => overrides.selectedNodeId ?? 'q1',
    getSelectedBadgeRootId: () => overrides.selectedBadgeRootId ?? null,
    getSelectedEdgeId: () => overrides.selectedEdgeId ?? null,
    getConnectTargetId: () => overrides.connectTargetId ?? null,
    getSearchMatchCount: () => 2,
    getSearchActiveIndex: () => 0,
    isShortcutsOpen: () => shortcutsOpen,
    isNodeNegated: (id) => negatedNodes.has(id),
    getNegationRootForNode: (id) => (negatedNodes.has(id) ? id : null),

    undo: () => calls.push('undo'),
    redo: () => calls.push('redo'),
    openSearchMode: () => {
      mode = 'SEARCH';
      calls.push('openSearch');
    },
    closeSearchMode: (commit) => {
      mode = 'NORMAL';
      calls.push(`closeSearch:${commit}`);
    },
    focusSearchMatch: (idx) => calls.push(`searchMatch:${idx}`),
    handleJumpKey: (k) => calls.push(`jump:${k}`),
    handleDeleteLinkKey: (k) => calls.push(`deleteLink:${k}`),
    handleDeleteRangeKey: (k) => calls.push(`deleteRange:${k}`),
    handleLinkHintKey: (k) => calls.push(`linkHint:${k}`),
    cancelConnectMode: () => {
      mode = 'NORMAL';
      calls.push('cancelConnect');
    },
    commitConnectMode: () => {
      mode = 'NORMAL';
      calls.push('commitConnect');
    },
    startJumpMode: (ret) => {
      mode = 'JUMP';
      calls.push(`startJump:${ret}`);
    },
    startConnectMode: (src, type) => {
      mode = 'CONNECT';
      calls.push(`startConnect:${src}:${type}`);
    },
    startDeleteLinkMode: () => calls.push('startDeleteLink'),
    startDeleteRangeMode: (inc) => calls.push(`startDeleteRange:${inc}`),
    startLinkHintMode: (act) => calls.push(`startLinkHint:${act}`),

    moveSpatialFocus: (dir) => calls.push(`spatial:${dir}`),
    moveChainFocus: (dir) => calls.push(`chain:${dir}`),
    moveSiblingFocus: (step) => calls.push(`sibling:${step}`),
    focusOriginalQuestions: () => calls.push('focusRoots'),
    centerOnSelected: () => calls.push('center'),
    panBy: (dx, dy) => calls.push(`pan:${dx},${dy}`),
    zoomBy: (f) => calls.push(`zoom:${f}`),
    fitToView: () => calls.push('fit'),
    setViewMode: (m) => calls.push(`view:${m}`),
    cycleViewMode: () => calls.push('cycleView'),
    togglePhysics: () => calls.push('togglePhysics'),

    startEditingNode: (id, vimMode) => calls.push(`edit:${id}:${vimMode}`),
    spawnChildNode: (pid, type) => calls.push(`spawnChild:${pid}:${type}`),
    spawnStandaloneQuestion: () => calls.push('spawnRoot'),
    toggleNodeType: (id) => calls.push(`toggleType:${id}`),
    nudgeNodeWidth: (id, delta) => calls.push(`nudgeWidth:${id}:${delta}`),
    deleteNode: (id) => calls.push(`deleteNode:${id}`),
    deleteBranch: (id) => calls.push(`deleteBranch:${id}`),
    deleteEdge: (id) => calls.push(`deleteEdge:${id}`),
    toggleBadgeExpand: (id) => calls.push(`toggleBadge:${id}`),
    setShowAllNegated: (show) => calls.push(`showAllNeg:${show}`),

    toggleShortcutsDrawer: () => {
      shortcutsOpen = !shortcutsOpen;
      calls.push('toggleShortcuts');
    },
    closeShortcutsDrawer: () => {
      shortcutsOpen = false;
      calls.push('closeShortcuts');
    },
    clearSelectedEdge: () => calls.push('clearEdge'),
    hasSearchQuery: () => false,
    clearSearchHighlights: () => calls.push('clearSearch'),
  };

  return { host, calls, setMode: (m: CanvasMode) => { mode = m; } };
}

test('Obsidian Vim coexistence: passes workspace Mod/Ctrl chords through, captures Undo/Redo & Mod+F, unbinds t', () => {
  const { host, calls } = createMockHost();

  // Obsidian global/Vim chords MUST return false so Obsidian handles them
  assert.equal(handleCanvasKeydown(key('p', { metaKey: true }), host), false);
  assert.equal(handleCanvasKeydown(key('o', { ctrlKey: true }), host), false);
  assert.equal(handleCanvasKeydown(key('w', { ctrlKey: true }), host), false);
  assert.equal(handleCanvasKeydown(key('r', { metaKey: true }), host), false);
  assert.equal(handleCanvasKeydown(key('t'), host), false, 'standalone theme key t must be unbound');

  // Captured chords: Mod+Z, Mod+Shift+Z, Ctrl+R, Mod+F
  assert.equal(handleCanvasKeydown(key('z', { ctrlKey: true }), host), true);
  assert.equal(handleCanvasKeydown(key('z', { metaKey: true, shiftKey: true }), host), true);
  assert.equal(handleCanvasKeydown(key('r', { ctrlKey: true }), host), true);
  assert.equal(handleCanvasKeydown(key('f', { ctrlKey: true }), host), true);

  assert.deepEqual(calls, ['undo', 'redo', 'redo', 'openSearch']);
});

test('Card edit entry modes: i / F2 -> insert, Enter -> normal, INSERT mode yields keys to embedded editor', () => {
  const { host, calls, setMode } = createMockHost();
  assert.equal(handleCanvasKeydown(key('i'), host), true);
  assert.equal(handleCanvasKeydown(key('F2'), host), true);
  assert.equal(handleCanvasKeydown(key('Enter'), host), true);
  assert.deepEqual(calls, ['edit:q1:insert', 'edit:q1:insert', 'edit:q1:normal']);

  // In INSERT mode (embedded CodeMirror editor active), canvas dispatcher must NOT steal keys
  setMode('INSERT');
  assert.equal(handleCanvasKeydown(key('j', { isTextInput: true }), host), false);
  assert.equal(handleCanvasKeydown(key('Escape', { isTextInput: true }), host), false);
  assert.equal(handleCanvasKeydown(key('z', { ctrlKey: true, isTextInput: true }), host), false);
});

test('2-key Vim sequences: dd, d$, dt, df, de, dl, gu/[[, gd/]], gn/gp, gg, ct, zz, za, zR, zM', () => {
  const { host, calls } = createMockHost({ negatedNodes: new Set(['q1']) });

  const sequences: Array<[string, string]> = [
    ['d', 'd'],
    ['d', '$'],
    ['d', 't'],
    ['d', 'f'],
    ['d', 'e'],
    ['d', 'l'],
    ['g', 'u'],
    ['[', '['],
    ['g', 'd'],
    [']', ']'],
    ['g', 'n'],
    ['g', 'p'],
    ['g', 'g'],
    ['c', 't'],
    ['z', 'z'],
    ['z', 'a'],
    ['z', 'R'],
    ['z', 'M'],
  ];

  for (const [k1, k2] of sequences) {
    assert.equal(handleCanvasKeydown(key(k1), host), true);
    assert.equal(handleCanvasKeydown(key(k2), host), true);
  }

  const actions = calls.filter((c) => !c.startsWith('pending:'));
  assert.deepEqual(actions, [
    'deleteNode:q1',
    'deleteBranch:q1',
    'startDeleteRange:false',
    'startDeleteRange:true',
    'startDeleteLink',
    'startLinkHint:delete',
    'chain:up',
    'chain:up',
    'chain:down',
    'chain:down',
    'sibling:1',
    'sibling:-1',
    'focusRoots',
    'toggleType:q1',
    'center',
    'toggleBadge:q1',
    'showAllNeg:true',
    'showAllNeg:false',
  ]);
});

test('matchHintKey handles prefix, exact, backspace, cancel, and optional def<letter> prefix', () => {
  const entries = [
    { hint: 'a', id: '1' },
    { hint: 'sa', id: '2' },
    { hint: 'sd', id: '3' },
  ];

  // Leading 'f' ignored when allowLeadingFPrefix is enabled (def<a>)
  assert.deepEqual(matchHintKey('f', '', entries, { allowLeadingFPrefix: true }), {
    status: 'ignore',
    nextBuffer: '',
  });
  const exactA = matchHintKey('a', '', entries, { allowLeadingFPrefix: true });
  assert.equal(exactA.status, 'exact');
  assert.equal(exactA.matched?.id, '1');

  const prefixS = matchHintKey('s', '', entries);
  assert.equal(prefixS.status, 'prefix');
  assert.equal(prefixS.nextBuffer, 's');

  const exactSd = matchHintKey('d', 's', entries);
  assert.equal(exactSd.status, 'exact');
  assert.equal(exactSd.matched?.id, '3');

  assert.equal(matchHintKey('Backspace', 's', entries).nextBuffer, '');
  assert.equal(matchHintKey('Escape', 's', entries).status, 'cancel');
});

test('bare Shift keydown does not clear pending leader key (zR, zM, d$)', () => {
  const { host, calls } = createMockHost();

  // z -> Shift -> R
  assert.equal(handleCanvasKeydown(key('z'), host), true);
  assert.equal(handleCanvasKeydown(key('Shift', { shiftKey: true }), host), false);
  assert.equal(host.getPendingKey(), 'z');
  assert.equal(handleCanvasKeydown(key('R', { shiftKey: true }), host), true);

  // z -> Shift -> M
  assert.equal(handleCanvasKeydown(key('z'), host), true);
  assert.equal(handleCanvasKeydown(key('Shift', { shiftKey: true }), host), false);
  assert.equal(handleCanvasKeydown(key('M', { shiftKey: true }), host), true);

  // d -> Shift -> $
  assert.equal(handleCanvasKeydown(key('d'), host), true);
  assert.equal(handleCanvasKeydown(key('Shift', { shiftKey: true }), host), false);
  assert.equal(host.getPendingKey(), 'd');
  assert.equal(handleCanvasKeydown(key('$', { shiftKey: true }), host), true);

  const actions = calls.filter((c) => !c.startsWith('pending:'));
  assert.deepEqual(actions, ['showAllNeg:true', 'showAllNeg:false', 'deleteBranch:q1']);
});
