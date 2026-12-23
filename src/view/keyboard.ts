import type {
  BodyKind,
  ChainDirection,
  EdgeType,
  NodeType,
  SpatialDirection,
  ViewMode,
} from '../types';
import type { RangeDeleteTarget } from '../model/graph';
import type { Point } from './geometry';

export type CanvasMode =
  | 'NORMAL'
  | 'INSERT'
  | 'CONNECT'
  | 'SEARCH'
  | 'JUMP'
  | 'DELETE_LINK'
  | 'DELETE_RANGE'
  | 'LINK_HINT';

export type ConnectActionType = EdgeType | 'duplicate';
export type EditorEntryVimMode = 'insert' | 'normal';

export interface ConnectState {
  sourceId: string;
  type: ConnectActionType;
  targetId: string | null;
  cursorWorld: Point | null;
}

export interface JumpEntry {
  hint: string;
  kind: BodyKind;
  id: string;
}

export interface JumpState {
  returnMode: 'NORMAL' | 'CONNECT';
  buffer: string;
  entries: JumpEntry[];
}

export interface DeleteLinkEntry {
  hint: string;
  kind: BodyKind;
  id: string;
  edgeIds: string[];
}

export interface DeleteLinkState {
  anchor: { kind: BodyKind; id: string };
  buffer: string;
  entries: DeleteLinkEntry[];
  candidateEdgeIds: Set<string>;
}

export interface DeleteRangeEntry extends RangeDeleteTarget {
  hint: string;
}

export interface DeleteRangeState {
  anchorKey: string;
  inclusive: boolean;
  buffer: string;
  entries: DeleteRangeEntry[];
}

export interface LinkHintEntry {
  hint: string;
  edgeId: string;
  edgeIds: string[];
  midX: number;
  midY: number;
}

export interface LinkHintState {
  action: 'select' | 'delete';
  buffer: string;
  entries: LinkHintEntry[];
}

export interface SearchState {
  query: string;
  includeHidden: boolean;
  matches: string[];
  activeIndex: number;
}

export interface KeyEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  /** True when focus is inside an input, textarea, select, or contentEditable editor. */
  isTextInput: boolean;
}

export interface KeyboardHost {
  getMode(): CanvasMode;
  getPendingKey(): string | null;
  setPendingKey(key: string | null): void;
  getSelectedNodeId(): string | null;
  getSelectedBadgeRootId(): string | null;
  getSelectedEdgeId(): string | null;
  getConnectTargetId(): string | null;
  getSearchMatchCount(): number;
  getSearchActiveIndex(): number;
  isShortcutsOpen(): boolean;
  isNodeNegated(nodeId: string): boolean;
  getNegationRootForNode(nodeId: string): string | null;

  // Actions
  undo(): void;
  redo(): void;
  openSearchMode(): void;
  closeSearchMode(commitMatch: boolean): void;
  focusSearchMatch(index: number): void;
  handleJumpKey(key: string): void;
  handleDeleteLinkKey(key: string): void;
  handleDeleteRangeKey(key: string): void;
  handleLinkHintKey(key: string): void;

  cancelConnectMode(): void;
  commitConnectMode(): void;
  startJumpMode(returnMode: 'NORMAL' | 'CONNECT'): void;
  startConnectMode(sourceId: string, type: ConnectActionType): void;
  startDeleteLinkMode(): void;
  startDeleteRangeMode(inclusive: boolean): void;
  startLinkHintMode(action: 'select' | 'delete'): void;

  moveSpatialFocus(dir: SpatialDirection): void;
  moveChainFocus(dir: ChainDirection): void;
  moveSiblingFocus(step: 1 | -1): void;
  focusOriginalQuestions(): void;
  centerOnSelected(): void;
  panBy(dx: number, dy: number): void;
  zoomBy(factor: number): void;
  fitToView(): void;

  setViewMode(mode: ViewMode): void;
  cycleViewMode(): void;
  togglePhysics(): void;

  startEditingNode(nodeId: string, initialVimMode: EditorEntryVimMode): void;
  spawnChildNode(parentId: string, type: NodeType): void;
  spawnStandaloneQuestion(): void;
  toggleNodeType(nodeId: string): void;
  nudgeNodeWidth(nodeId: string, delta: number): void;
  deleteNode(nodeId: string): void;
  deleteBranch(rootId: string): void;
  deleteEdge(edgeId: string): void;
  toggleBadgeExpand(rootId: string): void;
  setShowAllNegated(show: boolean): void;

  toggleShortcutsDrawer(): void;
  closeShortcutsDrawer(): void;
  clearSelectedEdge(): void;
  hasSearchQuery(): boolean;
  clearSearchHighlights(): void;
}

export interface HintMatchResult<T extends { hint: string }> {
  status: 'cancel' | 'backspace' | 'ignore' | 'prefix' | 'exact';
  nextBuffer: string;
  matched?: T;
}

/**
 * Shared hint key matcher for JUMP (`f`), DELETE_LINK (`de`/`def`), DELETE_RANGE (`dt`/`df`),
 * and LINK_HINT (`F`/`dl`).
 */
export function matchHintKey<T extends { hint: string }>(
  key: string,
  buffer: string,
  entries: readonly T[],
  options: { allowLeadingFPrefix?: boolean } = {}
): HintMatchResult<T> {
  if (key === 'Escape') {
    return { status: 'cancel', nextBuffer: '' };
  }
  if (key === 'Backspace') {
    return { status: 'backspace', nextBuffer: buffer.slice(0, -1) };
  }
  if (key.length !== 1 || !/[a-z]/i.test(key)) {
    return { status: 'ignore', nextBuffer: buffer };
  }

  const ch = key.toLowerCase();
  if (options.allowLeadingFPrefix && ch === 'f' && buffer === '') {
    return { status: 'ignore', nextBuffer: buffer };
  }

  const nextBuf = buffer + ch;
  const matching = entries.filter((e) => e.hint.startsWith(nextBuf));
  if (matching.length === 0) {
    return { status: 'ignore', nextBuffer: buffer };
  }
  const exact = matching.find((e) => e.hint === nextBuf);
  if (exact && matching.length === 1) {
    return { status: 'exact', nextBuffer: nextBuf, matched: exact };
  }
  return { status: 'prefix', nextBuffer: nextBuf };
}

const MODIFIER_ONLY_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'AltGraph',
  'CapsLock',
  'NumLock',
  'ScrollLock',
]);

/**
 * Pane-scoped Vim keyboard dispatcher.
 *
 * Returns `true` when the event was handled by ThoughtGraph (caller should preventDefault/stopPropagation),
 * or `false` to let Obsidian handle it (e.g. `Mod+P`, `Mod+O`, `Ctrl+W`, or editor typing).
 */
export function handleCanvasKeydown(evt: KeyEventLike, host: KeyboardHost): boolean {
  const mode = host.getMode();
  const isMod = evt.ctrlKey || evt.metaKey;
  const lowerKey = evt.key.toLowerCase();

  // 1. In-canvas SEARCH mode (search input has focus)
  if (mode === 'SEARCH') {
    if (evt.key === 'Escape') {
      host.closeSearchMode(false);
      return true;
    }
    if (evt.key === 'Enter') {
      host.closeSearchMode(true);
      return true;
    }
    if (evt.key === 'ArrowDown' || (evt.ctrlKey && !evt.metaKey && !evt.altKey && lowerKey === 'n')) {
      host.focusSearchMatch(host.getSearchActiveIndex() + 1);
      return true;
    }
    if (evt.key === 'ArrowUp' || (evt.ctrlKey && !evt.metaKey && !evt.altKey && lowerKey === 'p')) {
      host.focusSearchMatch(host.getSearchActiveIndex() - 1);
      return true;
    }
    return false;
  }

  // 2. Card editing (INSERT) or any focused text input (e.g., edge label input)
  // Embedded editor / input owns its own keys; do not intercept here.
  if (mode === 'INSERT' || evt.isTextInput) {
    return false;
  }

  // Never let bare modifier presses (Shift, Control, Alt, Meta, etc.) clear a pending leader key
  // so shifted sequences like zR, zM, and d$ work reliably.
  if (MODIFIER_ONLY_KEYS.has(evt.key)) {
    return false;
  }

  // 3. Mod / Ctrl chords: pass everything to Obsidian EXCEPT Undo/Redo and Mod+F Search
  if (isMod || evt.altKey) {
    if (!evt.altKey) {
      // Mod+Z -> undo; Mod+Shift+Z -> redo
      if (lowerKey === 'z') {
        if (evt.shiftKey) host.redo();
        else host.undo();
        return true;
      }
      // Vim Ctrl+R -> redo (strictly Ctrl, never Cmd+R on macOS)
      if (evt.ctrlKey && !evt.metaKey && !evt.shiftKey && lowerKey === 'r') {
        host.redo();
        return true;
      }
      // Mod+F -> open in-canvas search
      if (!evt.shiftKey && lowerKey === 'f') {
        host.openSearchMode();
        return true;
      }
    }
    return false;
  }

  // 4. Hint & sub-modes
  if (mode === 'JUMP') {
    host.handleJumpKey(evt.key);
    return true;
  }
  if (mode === 'DELETE_LINK') {
    host.handleDeleteLinkKey(evt.key);
    return true;
  }
  if (mode === 'DELETE_RANGE') {
    host.handleDeleteRangeKey(evt.key);
    return true;
  }
  if (mode === 'LINK_HINT') {
    host.handleLinkHintKey(evt.key);
    return true;
  }
  if (mode === 'CONNECT') {
    if (evt.key === 'Escape') {
      host.cancelConnectMode();
      return true;
    }
    if (evt.key === 'f') {
      host.startJumpMode('CONNECT');
      return true;
    }
    if (evt.key === 'h' || evt.key === 'ArrowLeft') {
      host.moveSpatialFocus('left');
      return true;
    }
    if (evt.key === 'l' || evt.key === 'ArrowRight') {
      host.moveSpatialFocus('right');
      return true;
    }
    if (evt.key === 'k' || evt.key === 'ArrowUp') {
      host.moveSpatialFocus('up');
      return true;
    }
    if (evt.key === 'j' || evt.key === 'ArrowDown') {
      host.moveSpatialFocus('down');
      return true;
    }
    if (evt.key === 'Enter' && host.getConnectTargetId()) {
      host.commitConnectMode();
      return true;
    }
    return false;
  }

  // 5. NORMAL mode
  if (evt.key === 'Escape') {
    if (host.getPendingKey()) {
      host.setPendingKey(null);
      return true;
    }
    if (host.isShortcutsOpen()) {
      host.closeShortcutsDrawer();
      return true;
    }
    if (host.getSelectedEdgeId()) {
      host.clearSelectedEdge();
      return true;
    }
    if (host.hasSearchQuery()) {
      host.clearSearchHighlights();
      return true;
    }
    return false;
  }

  // 2-key Vim sequences: dd, d$, dt, df, de, dl, zz, za, zR, zM, gg, gu, gd, gn, gp, [[, ]], ct
  const pending = host.getPendingKey();
  if (pending) {
    const seq = pending + evt.key;
    host.setPendingKey(null);
    switch (seq) {
      case 'dd': {
        const nid = host.getSelectedNodeId();
        const eid = host.getSelectedEdgeId();
        if (nid) host.deleteNode(nid);
        else if (eid) host.deleteEdge(eid);
        return true;
      }
      case 'd$': {
        const targetId = host.getSelectedNodeId() ?? host.getSelectedBadgeRootId();
        if (targetId) host.deleteBranch(targetId);
        return true;
      }
      case 'dt':
        host.startDeleteRangeMode(false);
        return true;
      case 'df':
        host.startDeleteRangeMode(true);
        return true;
      case 'de':
        host.startDeleteLinkMode();
        return true;
      case 'dl':
        host.startLinkHintMode('delete');
        return true;
      case 'zz':
        host.centerOnSelected();
        return true;
      case 'za': {
        const badgeId = host.getSelectedBadgeRootId();
        if (badgeId) {
          host.toggleBadgeExpand(badgeId);
        } else {
          const nid = host.getSelectedNodeId();
          if (nid && host.isNodeNegated(nid)) {
            const rootId = host.getNegationRootForNode(nid);
            if (rootId) host.toggleBadgeExpand(rootId);
          }
        }
        return true;
      }
      case 'zR':
        host.setShowAllNegated(true);
        return true;
      case 'zM':
        host.setShowAllNegated(false);
        return true;
      case 'gg':
        host.focusOriginalQuestions();
        return true;
      case 'gu':
      case '[[':
        host.moveChainFocus('up');
        return true;
      case 'gd':
      case ']]':
        host.moveChainFocus('down');
        return true;
      case 'gn':
        host.moveSiblingFocus(1);
        return true;
      case 'gp':
        host.moveSiblingFocus(-1);
        return true;
      case 'ct': {
        const nid = host.getSelectedNodeId();
        if (nid) host.toggleNodeType(nid);
        return true;
      }
      default:
        break;
    }
  }

  // Single keys in NORMAL mode (note: `t` intentionally unbound so Obsidian owns theme)
  switch (evt.key) {
    case 'd':
    case 'z':
    case 'g':
    case 'c':
    case '[':
    case ']':
      host.setPendingKey(evt.key);
      return true;
    case 'h':
    case 'ArrowLeft':
      host.moveSpatialFocus('left');
      return true;
    case 'j':
    case 'ArrowDown':
      host.moveSpatialFocus('down');
      return true;
    case 'k':
    case 'ArrowUp':
      host.moveSpatialFocus('up');
      return true;
    case 'l':
    case 'ArrowRight':
      host.moveSpatialFocus('right');
      return true;
    case 'H':
      host.panBy(120, 0);
      return true;
    case 'L':
      host.panBy(-120, 0);
      return true;
    case 'K':
      host.panBy(0, 120);
      return true;
    case 'J':
      host.panBy(0, -120);
      return true;
    case '+':
    case '=':
      host.zoomBy(1.15);
      return true;
    case '-':
      host.zoomBy(0.87);
      return true;
    case '0':
      host.fitToView();
      return true;
    case '1':
      host.setViewMode('freeform');
      return true;
    case '2':
      host.setViewMode('tree-lr');
      return true;
    case '3':
      host.setViewMode('tree-td');
      return true;
    case '4':
      host.setViewMode('force');
      return true;
    case 'v':
      host.cycleViewMode();
      return true;
    case 'p':
      host.togglePhysics();
      return true;
    case 'i':
    case 'F2': {
      const nid = host.getSelectedNodeId();
      const bid = host.getSelectedBadgeRootId();
      if (nid) host.startEditingNode(nid, 'insert');
      else if (bid) host.toggleBadgeExpand(bid);
      return true;
    }
    case 'Enter': {
      const nid = host.getSelectedNodeId();
      const bid = host.getSelectedBadgeRootId();
      if (nid) host.startEditingNode(nid, 'normal');
      else if (bid) host.toggleBadgeExpand(bid);
      return true;
    }
    case 'o': {
      const nid = host.getSelectedNodeId();
      if (nid) host.spawnChildNode(nid, 'idea');
      else host.spawnStandaloneQuestion();
      return true;
    }
    case 'O': {
      const nid = host.getSelectedNodeId();
      if (nid) host.spawnChildNode(nid, 'question');
      else host.spawnStandaloneQuestion();
      return true;
    }
    case 'q':
      host.spawnStandaloneQuestion();
      return true;
    case '~': {
      const nid = host.getSelectedNodeId();
      if (nid) host.toggleNodeType(nid);
      return true;
    }
    case '>': {
      const nid = host.getSelectedNodeId();
      if (nid) host.nudgeNodeWidth(nid, 40);
      return true;
    }
    case '<': {
      const nid = host.getSelectedNodeId();
      if (nid) host.nudgeNodeWidth(nid, -40);
      return true;
    }
    case 'b': {
      const nid = host.getSelectedNodeId();
      if (nid) host.startConnectMode(nid, 'branch');
      return true;
    }
    case 'r': {
      const nid = host.getSelectedNodeId();
      if (nid) host.startConnectMode(nid, 'relate');
      return true;
    }
    case '!': {
      const nid = host.getSelectedNodeId();
      if (nid) host.startConnectMode(nid, 'negate');
      return true;
    }
    case 'm': {
      const nid = host.getSelectedNodeId();
      if (nid) host.startConnectMode(nid, 'duplicate');
      return true;
    }
    case '/':
      host.openSearchMode();
      return true;
    case 'n':
      if (host.getSearchMatchCount() > 0) {
        host.focusSearchMatch(host.getSearchActiveIndex() + 1);
      }
      return true;
    case 'N':
      if (host.getSearchMatchCount() > 0) {
        host.focusSearchMatch(host.getSearchActiveIndex() - 1);
      }
      return true;
    case 'f':
      host.startJumpMode('NORMAL');
      return true;
    case 'F':
      host.startLinkHintMode('select');
      return true;
    case 'u':
      host.undo();
      return true;
    case '?':
      host.toggleShortcutsDrawer();
      return true;
    case 'Delete':
    case 'Backspace': {
      const nid = host.getSelectedNodeId();
      const eid = host.getSelectedEdgeId();
      if (nid) host.deleteNode(nid);
      else if (eid) host.deleteEdge(eid);
      return true;
    }
    default:
      return false;
  }
}
