import type { NegationState, ThoughtGraphData } from '../types';
import { getVisibleBodies } from '../model/navigation';

export type IncomingSyncDecision = 'ignore-echo' | 'initial-load' | 'external-edit';

/**
 * Distinguishes our own `TextFileView.requestSave()` echo from a fresh file load
 * or a genuine external edit (e.g., split Markdown pane or Sync).
 */
export function classifyIncomingFileData(
  incomingData: string,
  clear: boolean,
  lastSavedMarkdown: string | null,
  hasLoadedOnce: boolean
): IncomingSyncDecision {
  if (!clear && lastSavedMarkdown !== null && incomingData === lastSavedMarkdown) {
    return 'ignore-echo';
  }
  if (clear || !hasLoadedOnce) {
    return 'initial-load';
  }
  return 'external-edit';
}

export interface SelectionSnapshot {
  selectedNodeId: string | null;
  selectedBadgeRootId: string | null;
  selectedEdgeId: string | null;
}

/**
 * Reconciles canvas selection after an external edit so the user keeps focus on the
 * same node/badge/edge whenever it still exists in the updated graph.
 */
export function reconcileSelectionAfterExternalEdit(
  graph: ThoughtGraphData,
  negation: NegationState,
  prev: SelectionSnapshot
): SelectionSnapshot {
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const edgeIds = new Set(graph.edges.map((e) => e.id));
  const badgeRootIds = new Set(negation.collapsedBadges.map((b) => b.rootId));

  if (prev.selectedNodeId && nodeIds.has(prev.selectedNodeId)) {
    if (!negation.hiddenNodes.has(prev.selectedNodeId)) {
      return {
        selectedNodeId: prev.selectedNodeId,
        selectedBadgeRootId: null,
        selectedEdgeId: null,
      };
    }
    const badgeRoot = negation.hiddenNodeToBadgeRoot.get(prev.selectedNodeId);
    if (badgeRoot && badgeRootIds.has(badgeRoot)) {
      return {
        selectedNodeId: null,
        selectedBadgeRootId: badgeRoot,
        selectedEdgeId: null,
      };
    }
  }

  if (prev.selectedBadgeRootId && badgeRootIds.has(prev.selectedBadgeRootId)) {
    return {
      selectedNodeId: null,
      selectedBadgeRootId: prev.selectedBadgeRootId,
      selectedEdgeId: null,
    };
  }
  if (
    prev.selectedBadgeRootId &&
    nodeIds.has(prev.selectedBadgeRootId) &&
    !negation.hiddenNodes.has(prev.selectedBadgeRootId)
  ) {
    return {
      selectedNodeId: prev.selectedBadgeRootId,
      selectedBadgeRootId: null,
      selectedEdgeId: null,
    };
  }

  if (prev.selectedEdgeId && edgeIds.has(prev.selectedEdgeId)) {
    return {
      selectedNodeId: null,
      selectedBadgeRootId: null,
      selectedEdgeId: prev.selectedEdgeId,
    };
  }

  const bodies = getVisibleBodies(graph, negation);
  const first = bodies[0];
  if (!first) {
    return { selectedNodeId: null, selectedBadgeRootId: null, selectedEdgeId: null };
  }
  return first.kind === 'node'
    ? { selectedNodeId: first.id, selectedBadgeRootId: null, selectedEdgeId: null }
    : { selectedNodeId: null, selectedBadgeRootId: first.id, selectedEdgeId: null };
}
