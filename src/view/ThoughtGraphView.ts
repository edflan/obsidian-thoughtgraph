import { TextFileView, WorkspaceLeaf } from 'obsidian';
import type ThoughtGraphPlugin from '../main';
import { THOUGHTGRAPH_VIEW_TYPE } from '../types';

export class ThoughtGraphView extends TextFileView {
  private plugin: ThoughtGraphPlugin;
  private rawContent = '';
  private statusEl: HTMLElement | null = null;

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
    this.addAction('file-text', 'Open as Markdown', () => {
      void this.plugin.switchLeafToMarkdown(this.leaf);
    });

    this.contentEl.empty();
    this.contentEl.addClass('thoughtgraph-view');

    const placeholder = this.contentEl.createDiv({ cls: 'tg-shell-placeholder' });
    placeholder.createEl('h3', { text: 'ThoughtGraph Canvas (Phase 0 Scaffold)' });
    this.statusEl = placeholder.createEl('p', {
      text: 'Canvas engine will be mounted here in Phase 2.',
    });
  }

  async onClose(): Promise<void> {
    this.statusEl = null;
    this.contentEl.empty();
  }

  getViewData(): string {
    return this.rawContent;
  }

  setViewData(data: string, _clear: boolean): void {
    this.rawContent = data;
    if (this.statusEl) {
      const lineCount = data ? data.split(/\r?\n/).length : 0;
      this.statusEl.setText(
        `Loaded "${this.getDisplayText()}" (${lineCount} Markdown lines).`
      );
    }
  }

  clear(): void {
    this.rawContent = '';
    if (this.statusEl) {
      this.statusEl.setText('');
    }
  }
}
