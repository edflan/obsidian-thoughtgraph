import {
  Component,
  HoverParent,
  HoverPopover,
  MarkdownRenderer,
  MarkdownView,
  Menu,
  Notice,
  Scope,
  TFile,
  TextFileView,
  WorkspaceLeaf,
  normalizePath,
  setIcon,
} from 'obsidian';
import type ThoughtGraphPlugin from '../main';
import { THOUGHTGRAPH_VIEW_TYPE, type ThoughtGraphData, type ViewMode } from '../types';
import { createFreshGraph } from '../model/graph';
import { parseFullCanvasMarkdown } from '../markdown/parser';
import {
  getOutlineNotePath,
  serializeActiveOutlineMarkdown,
  serializeFullCanvasMarkdown,
} from '../markdown/serializer';
import { CanvasController } from './CanvasController';
import { classifyIncomingFileData } from './sync';

export class ThoughtGraphView extends TextFileView implements HoverParent {
  hoverPopover: HoverPopover | null = null;
  private readonly plugin: ThoughtGraphPlugin;
  private controller: CanvasController | null = null;
  private renderComponent: Component | null = null;

  private lastSavedMarkdown: string | null = null;
  private hasLoadedOnce = false;
  private currentFilePath: string | null = null;

  private negatedActionEl: HTMLElement | null = null;
  private shortcutsActionEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ThoughtGraphPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return THOUGHTGRAPH_VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.file?.basename ?? 'ThoughtGraph';
  }

  getIcon(): string {
    return 'git-branch';
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass('thoughtgraph-view');

    // View-scoped Obsidian Keymap override so F2 edits the selected card instead of Obsidian's global "Rename file"
    this.scope = new Scope(this.app.scope);
    this.scope.register([], 'F2', () => {
      if (this.controller?.editSelectedFromKey()) {
        return false;
      }
      return true;
    });

    // Native Obsidian pane header actions
    this.addAction('layout-dashboard', 'Layout & View options', (evt) => {
      this.openViewMenu(evt);
    });

    this.negatedActionEl = this.addAction('eye-off', 'Show / Hide negated branches (zR / zM)', () => {
      this.controller?.toggleShowAllNegated();
    });

    this.shortcutsActionEl = this.addAction('keyboard', 'Keyboard shortcuts (?)', () => {
      this.controller?.toggleShortcutsDrawer();
    });

    this.addAction('file-text', 'Open as Markdown', () => {
      void this.plugin.switchLeafToMarkdown(this.leaf);
    });

    this.controller = new CanvasController(this.contentEl, {
      app: this.app,
      getFile: () => this.file,
      notify: (msg) => {
        new Notice(msg, 2600);
      },
      onDirty: () => {
        this.requestSave();
      },
      onHeaderStateChange: ({ showAllNegated, negatedCount, shortcutsOpen }) => {
        this.updateHeaderActionStates(showAllNegated, negatedCount, shortcutsOpen);
      },
      beforeRenderCards: () => {
        this.resetRenderComponent();
      },
      renderMarkdown: (markdown, targetEl) => {
        const comp = this.ensureRenderComponent();
        const sourcePath = this.file?.path ?? '';
        void MarkdownRenderer.render(this.app, markdown, targetEl, sourcePath, comp).then(() => {
          this.controller?.scheduleRemeasure();
        });
      },
      onWikilinkModClick: (linkText, event) => {
        const sourcePath = this.file?.path ?? '';
        const newLeaf = event.metaKey || event.ctrlKey;
        void this.app.workspace.openLinkText(linkText, sourcePath, newLeaf ? 'tab' : false);
      },
      onWikilinkHover: (linkText, targetEl, event) => {
        this.app.workspace.trigger('hover-link', {
          event,
          source: THOUGHTGRAPH_VIEW_TYPE,
          hoverParent: this,
          targetEl,
          linktext: linkText,
          sourcePath: this.file?.path ?? '',
        });
      },
    });

    // Keep graph.title synced when the user renames the note in Obsidian
    this.registerEvent(
      this.app.vault.on('rename', (file) => {
        if (this.file && file instanceof TFile && file.path === this.file.path && this.controller) {
          const graph = this.controller.getGraph();
          if (graph.title !== file.basename) {
            graph.title = file.basename;
            this.requestSave();
          }
        }
      })
    );
  }

  async onClose(): Promise<void> {
    if (this.renderComponent) {
      this.removeChild(this.renderComponent);
      this.renderComponent = null;
    }
    if (this.controller) {
      this.controller.destroy();
      this.controller = null;
    }
    this.negatedActionEl = null;
    this.shortcutsActionEl = null;
    this.lastSavedMarkdown = null;
    this.hasLoadedOnce = false;
    this.currentFilePath = null;
    this.contentEl.empty();
  }

  getViewData(): string {
    if (!this.controller) {
      return this.lastSavedMarkdown ?? '';
    }
    const graph = this.controller.getGraph();
    if (this.file) {
      graph.title = this.file.basename;
    }
    const serialized = serializeFullCanvasMarkdown(graph, {
      viewMode: this.controller.getViewMode(),
    });
    this.lastSavedMarkdown = serialized;
    return serialized;
  }

  setViewData(data: string, clear: boolean): void {
    const fileChanged = this.file?.path !== this.currentFilePath;
    this.currentFilePath = this.file?.path ?? null;

    const decision = classifyIncomingFileData(
      data,
      clear || fileChanged,
      this.lastSavedMarkdown,
      this.hasLoadedOnce
    );
    if (decision === 'ignore-echo') {
      return;
    }

    let parsed: ThoughtGraphData;
    try {
      parsed = parseFullCanvasMarkdown(data);
    } catch {
      parsed = createFreshGraph(
        this.file?.basename ?? 'Untitled Brainstorm',
        new Date().toISOString(),
        this.plugin.settings.defaultViewMode
      );
      if (data.trim().length > 0) {
        new Notice(
          'Could not parse ThoughtGraph sections — showing a fresh canvas. Switch to Markdown view to inspect raw text.',
          4500
        );
      }
    }

    // Filename (file.basename) is always the source of truth for brainstorm title
    if (this.file) {
      parsed.title = this.file.basename;
    }

    this.hasLoadedOnce = true;
    this.lastSavedMarkdown = data;
    this.controller?.loadGraph(parsed, this.plugin.settings.defaultViewMode, {
      preserveView: decision === 'external-edit',
    });
  }

  clear(): void {
    this.lastSavedMarkdown = null;
    this.hasLoadedOnce = false;
    this.resetRenderComponent();
  }

  onPaneMenu(menu: Menu, source: 'more-options' | 'tab-header' | string): void {
    menu.addItem((item) => {
      item
        .setTitle('Export Active Outline to Note')
        .setIcon('file-output')
        .onClick(() => {
          void this.exportActiveOutlineToNote();
        });
    });

    menu.addItem((item) => {
      item
        .setTitle('Copy Active Outline to Clipboard')
        .setIcon('clipboard-copy')
        .onClick(() => {
          void this.copyActiveOutlineToClipboard();
        });
    });

    menu.addSeparator();
    super.onPaneMenu(menu, source);
  }

  // Public command hooks used by Command Palette & pane menus
  setViewMode(mode: ViewMode): void {
    this.controller?.setViewMode(mode);
  }

  cycleViewMode(): void {
    this.controller?.cycleViewMode();
  }

  fitToView(): void {
    this.controller?.fitToView();
  }

  focusOriginalQuestions(): void {
    this.controller?.focusOriginalQuestions();
  }

  toggleShowAllNegated(): void {
    this.controller?.toggleShowAllNegated();
  }

  async exportActiveOutlineToNote(): Promise<TFile | null> {
    if (!this.controller || !this.file) return null;
    const graph = this.controller.getGraph();
    graph.title = this.file.basename;

    const { markdown, activeCount, excludedCount } = serializeActiveOutlineMarkdown(graph, {
      nowIso: new Date().toISOString(),
      sourceNoteName: this.file.basename,
      indentUnit: this.getVaultIndentUnit(),
    });

    const outlinePath = normalizePath(getOutlineNotePath(this.file.path));
    const existing = this.app.vault.getAbstractFileByPath(outlinePath);
    let targetFile: TFile;

    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, markdown);
      targetFile = existing;
    } else {
      targetFile = await this.app.vault.create(outlinePath, markdown);
    }

    // Reuse an already-open Markdown pane for this outline note, or open in a split pane
    const openLeaf = this.app.workspace
      .getLeavesOfType('markdown')
      .find((leaf) => leaf.view instanceof MarkdownView && leaf.view.file?.path === targetFile.path);

    if (openLeaf) {
      this.app.workspace.setActiveLeaf(openLeaf, { focus: true });
    } else {
      const splitLeaf = this.app.workspace.getLeaf('split');
      await splitLeaf.openFile(targetFile);
    }

    const excludedNote = excludedCount > 0 ? `, ${excludedCount} negated excluded` : '';
    new Notice(
      `Exported active outline to "${targetFile.basename}" (${activeCount} active card${activeCount === 1 ? '' : 's'}${excludedNote})`,
      3200
    );
    return targetFile;
  }

  async copyActiveOutlineToClipboard(): Promise<void> {
    if (!this.controller) return;
    const graph = this.controller.getGraph();
    if (this.file) {
      graph.title = this.file.basename;
    }

    const { markdown, activeCount } = serializeActiveOutlineMarkdown(graph, {
      nowIso: new Date().toISOString(),
      sourceNoteName: this.file?.basename,
      indentUnit: this.getVaultIndentUnit(),
    });

    try {
      await navigator.clipboard.writeText(markdown);
      new Notice(
        `Copied active outline to clipboard (${activeCount} active card${activeCount === 1 ? '' : 's'})`,
        2600
      );
    } catch {
      new Notice('Could not copy active outline to clipboard.', 3200);
    }
  }

  private getVaultIndentUnit(): string {
    const vault = this.app.vault as unknown as { getConfig?: (key: string) => unknown };
    const useTab = vault.getConfig?.('useTab');
    if (useTab === false) {
      const tabSize = Number(vault.getConfig?.('tabSize'));
      return ' '.repeat(Number.isFinite(tabSize) && tabSize > 0 ? tabSize : 4);
    }
    return '\t';
  }

  private ensureRenderComponent(): Component {
    if (!this.renderComponent) {
      this.renderComponent = new Component();
      this.addChild(this.renderComponent);
    }
    return this.renderComponent;
  }

  private resetRenderComponent(): void {
    if (this.renderComponent) {
      this.removeChild(this.renderComponent);
      this.renderComponent = null;
    }
  }

  private updateHeaderActionStates(
    showAllNegated: boolean,
    negatedCount: number,
    shortcutsOpen: boolean
  ): void {
    if (this.negatedActionEl) {
      setIcon(this.negatedActionEl, showAllNegated ? 'eye' : 'eye-off');
      const label = showAllNegated
        ? `Hide negated branches (${negatedCount} negated · zM)`
        : negatedCount > 0
          ? `Show negated branches (${negatedCount} hidden · zR)`
          : 'No negated branches';
      this.negatedActionEl.setAttribute('aria-label', label);
      this.negatedActionEl.toggleClass('is-active', showAllNegated);
    }
    if (this.shortcutsActionEl) {
      this.shortcutsActionEl.toggleClass('is-active', shortcutsOpen);
    }
  }

  private openViewMenu(evt: MouseEvent): void {
    if (!this.controller) return;
    const currentView = this.controller.getViewMode();
    const menu = new Menu();

    const views: Array<{ mode: ViewMode; label: string; icon: string }> = [
      { mode: 'freeform', label: 'Freeform (1)', icon: 'layout-grid' },
      { mode: 'tree-lr', label: 'Left → Right (2)', icon: 'git-fork' },
      { mode: 'tree-td', label: 'Top → Down (3)', icon: 'git-branch' },
      { mode: 'force', label: 'Force Graph (4)', icon: 'orbit' },
    ];

    for (const v of views) {
      menu.addItem((item) => {
        item
          .setTitle(v.label)
          .setIcon(v.icon)
          .setChecked(currentView === v.mode)
          .onClick(() => {
            this.controller?.setViewMode(v.mode);
          });
      });
    }

    menu.addSeparator();

    menu.addItem((item) => {
      item
        .setTitle('Fit All to Screen (0)')
        .setIcon('maximize-2')
        .onClick(() => this.controller?.fitToView());
    });

    menu.addItem((item) => {
      item
        .setTitle('Focus Original Questions (gg)')
        .setIcon('crosshair')
        .onClick(() => this.controller?.focusOriginalQuestions());
    });

    menu.addItem((item) => {
      item
        .setTitle('Reset Zoom (100%)')
        .setIcon('search')
        .onClick(() => this.controller?.resetZoom100());
    });

    menu.showAtMouseEvent(evt);
  }
}
