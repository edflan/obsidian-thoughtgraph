import {
  MarkdownView,
  Notice,
  Plugin,
  TFile,
  TFolder,
  WorkspaceLeaf,
  normalizePath,
} from 'obsidian';
import {
  createInitialThoughtGraphMarkdown,
  hasThoughtGraphFrontmatter,
} from './markdown/frontmatter';
import { DEFAULT_SETTINGS, ThoughtGraphSettingTab } from './settings';
import {
  THOUGHTGRAPH_FORMAT,
  THOUGHTGRAPH_VIEW_TYPE,
  type ThoughtGraphSettings,
} from './types';
import { ThoughtGraphView } from './view/ThoughtGraphView';

export default class ThoughtGraphPlugin extends Plugin {
  settings: ThoughtGraphSettings = DEFAULT_SETTINGS;
  /** Leaves where the user explicitly chose Markdown view for a specific file path. */
  private markdownOverrideByLeaf = new WeakMap<WorkspaceLeaf, string>();

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(
      THOUGHTGRAPH_VIEW_TYPE,
      (leaf) => new ThoughtGraphView(leaf, this)
    );

    // Register with Obsidian's Page Preview core plugin so hovering [[wikilinks]] works
    this.registerHoverLinkSource(THOUGHTGRAPH_VIEW_TYPE, {
      display: 'ThoughtGraph',
      defaultMod: false,
    });

    this.addSettingTab(new ThoughtGraphSettingTab(this.app, this));

    this.addRibbonIcon('git-branch', 'Create new ThoughtGraph', () => {
      void this.createNewThoughtGraph();
    });

    this.addCommand({
      id: 'create-new-thoughtgraph',
      name: 'Create new ThoughtGraph',
      callback: () => {
        void this.createNewThoughtGraph();
      },
    });

    this.addCommand({
      id: 'toggle-thoughtgraph-markdown-view',
      name: 'Toggle ThoughtGraph / Markdown view',
      checkCallback: (checking: boolean) => {
        const leaf = this.app.workspace.getMostRecentLeaf();
        if (!leaf) return false;
        const view = leaf.view;
        const isTg = view instanceof ThoughtGraphView;
        const isMd = view instanceof MarkdownView && !!view.file;
        if (!isTg && !isMd) return false;
        if (!checking) {
          if (isTg) {
            void this.switchLeafToMarkdown(leaf);
          } else {
            void this.switchLeafToThoughtGraph(leaf);
          }
        }
        return true;
      },
    });

    // Scoped ThoughtGraph canvas commands (available in Command Palette & Obsidian Hotkeys)
    const addCanvasCommand = (
      id: string,
      name: string,
      run: (view: ThoughtGraphView) => void
    ): void => {
      this.addCommand({
        id,
        name,
        checkCallback: (checking: boolean) => {
          const view = this.app.workspace.getActiveViewOfType(ThoughtGraphView);
          if (!view) return false;
          if (!checking) run(view);
          return true;
        },
      });
    };

    addCanvasCommand('export-active-outline-note', 'Export Active Outline to Note', (view) => {
      void view.exportActiveOutlineToNote();
    });
    addCanvasCommand('copy-active-outline', 'Copy Active Outline to Clipboard', (view) => {
      void view.copyActiveOutlineToClipboard();
    });
    addCanvasCommand('view-freeform', 'Switch View: Freeform', (view) => {
      view.setViewMode('freeform');
    });
    addCanvasCommand('view-tree-lr', 'Switch View: Left → Right', (view) => {
      view.setViewMode('tree-lr');
    });
    addCanvasCommand('view-tree-td', 'Switch View: Top → Down', (view) => {
      view.setViewMode('tree-td');
    });
    addCanvasCommand('view-force', 'Switch View: Force Graph', (view) => {
      view.setViewMode('force');
    });
    addCanvasCommand('view-cycle', 'Cycle Layout View', (view) => {
      view.cycleViewMode();
    });
    addCanvasCommand('fit-to-view', 'Fit All to Screen', (view) => {
      view.fitToView();
    });
    addCanvasCommand('focus-original-questions', 'Focus Original Questions', (view) => {
      view.focusOriginalQuestions();
    });
    addCanvasCommand('toggle-negated-branches', 'Toggle Show / Hide Negated Branches', (view) => {
      view.toggleShowAllNegated();
    });

    // Folder context menu: "New ThoughtGraph"
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (file instanceof TFolder) {
          menu.addItem((item) => {
            item
              .setTitle('New ThoughtGraph')
              .setIcon('git-branch')
              .onClick(() => {
                void this.createNewThoughtGraph(file);
              });
          });
        } else if (file instanceof TFile && file.extension === 'md') {
          const cache = this.app.metadataCache.getFileCache(file);
          if (cache?.frontmatter?.format === THOUGHTGRAPH_FORMAT) {
            menu.addItem((item) => {
              item
                .setTitle('Open as ThoughtGraph')
                .setIcon('git-branch')
                .onClick(() => {
                  const leaf = this.app.workspace.getLeaf(false);
                  void this.openFileInThoughtGraph(file, leaf);
                });
            });
          }
        }
      })
    );

    // Auto-open .md files containing `format: brainstorm-canvas-v1` in ThoughtGraphView
    this.registerEvent(
      this.app.workspace.on('file-open', (file) => {
        if (!file || !this.settings.autoOpenFrontmatter) return;
        const leaf = this.app.workspace.getMostRecentLeaf();
        if (leaf) {
          void this.maybeUpgradeMarkdownLeaf(leaf, file);
        }
      })
    );

    this.registerEvent(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        if (!leaf || !this.settings.autoOpenFrontmatter) return;
        if (leaf.view instanceof MarkdownView && leaf.view.file) {
          void this.maybeUpgradeMarkdownLeaf(leaf, leaf.view.file);
        }
      })
    );
  }

  onunload(): void {
    // Obsidian detaches registered views automatically on plugin unload
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async isThoughtGraphFile(file: TFile): Promise<boolean> {
    if (file.extension !== 'md') return false;
    const cache = this.app.metadataCache.getFileCache(file);
    if (cache?.frontmatter) {
      return cache.frontmatter.format === THOUGHTGRAPH_FORMAT;
    }
    // Fallback when metadataCache hasn't indexed a newly created file yet
    const content = await this.app.vault.cachedRead(file);
    return hasThoughtGraphFrontmatter(content);
  }

  async maybeUpgradeMarkdownLeaf(leaf: WorkspaceLeaf, file: TFile): Promise<void> {
    if (!(leaf.view instanceof MarkdownView)) return;
    if (leaf.view.file?.path !== file.path) return;
    if (this.markdownOverrideByLeaf.get(leaf) === file.path) return;

    if (await this.isThoughtGraphFile(file)) {
      await this.switchLeafToThoughtGraph(leaf);
    }
  }

  async switchLeafToMarkdown(leaf: WorkspaceLeaf): Promise<void> {
    const view = leaf.view;
    const file = view instanceof ThoughtGraphView ? view.file : null;
    if (!file) return;
    this.markdownOverrideByLeaf.set(leaf, file.path);
    await leaf.setViewState({
      type: 'markdown',
      state: { file: file.path },
    });
  }

  async switchLeafToThoughtGraph(leaf: WorkspaceLeaf): Promise<void> {
    const view = leaf.view;
    const file = view instanceof MarkdownView ? view.file : null;
    if (!file) return;
    this.markdownOverrideByLeaf.delete(leaf);
    await leaf.setViewState({
      type: THOUGHTGRAPH_VIEW_TYPE,
      state: { file: file.path },
    });
  }

  async openFileInThoughtGraph(file: TFile, leaf: WorkspaceLeaf): Promise<void> {
    this.markdownOverrideByLeaf.delete(leaf);
    await leaf.setViewState({
      type: THOUGHTGRAPH_VIEW_TYPE,
      state: { file: file.path },
    });
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
  }

  async createNewThoughtGraph(targetFolder?: TFolder): Promise<TFile | null> {
    let folderPath = '';
    if (targetFolder) {
      folderPath = targetFolder.isRoot() ? '' : targetFolder.path;
    } else if (this.settings.newFileFolder) {
      folderPath = normalizePath(this.settings.newFileFolder);
      if (!(await this.app.vault.adapter.exists(folderPath))) {
        await this.app.vault.createFolder(folderPath);
      }
    } else {
      const activeFile = this.app.workspace.getActiveFile();
      if (activeFile?.parent && !activeFile.parent.isRoot()) {
        folderPath = activeFile.parent.path;
      }
    }

    const baseName = 'Untitled Brainstorm';
    let candidateName = baseName;
    let suffix = 1;
    let filePath = normalizePath(
      folderPath ? `${folderPath}/${candidateName}.md` : `${candidateName}.md`
    );

    while (await this.app.vault.adapter.exists(filePath)) {
      suffix++;
      candidateName = `${baseName} ${suffix}`;
      filePath = normalizePath(
        folderPath ? `${folderPath}/${candidateName}.md` : `${candidateName}.md`
      );
    }

    const content = createInitialThoughtGraphMarkdown(
      candidateName,
      this.settings.defaultViewMode
    );
    const file = await this.app.vault.create(filePath, content);
    const leaf = this.app.workspace.getLeaf(false);
    await this.openFileInThoughtGraph(file, leaf);
    new Notice(`Created ThoughtGraph "${file.basename}"`);
    return file;
  }
}
