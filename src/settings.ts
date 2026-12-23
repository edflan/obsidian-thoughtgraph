import { App, PluginSettingTab, Setting } from 'obsidian';
import type ThoughtGraphPlugin from './main';
import type { ThoughtGraphSettings, ViewMode } from './types';

export const DEFAULT_SETTINGS: ThoughtGraphSettings = {
  defaultViewMode: 'tree-lr',
  autoOpenFrontmatter: true,
  newFileFolder: '',
};

export class ThoughtGraphSettingTab extends PluginSettingTab {
  plugin: ThoughtGraphPlugin;

  constructor(app: App, plugin: ThoughtGraphPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('Default layout view')
      .setDesc('Initial layout used for newly created ThoughtGraph notes.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('tree-lr', 'Left → Right')
          .addOption('tree-td', 'Top → Down')
          .addOption('freeform', 'Freeform')
          .addOption('force', 'Force Graph')
          .setValue(this.plugin.settings.defaultViewMode)
          .onChange(async (value) => {
            this.plugin.settings.defaultViewMode = value as ViewMode;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Auto-open ThoughtGraph notes')
      .setDesc(
        'Automatically open Markdown files with "format: brainstorm-canvas-v1" in ThoughtGraph view.'
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoOpenFrontmatter)
          .onChange(async (value) => {
            this.plugin.settings.autoOpenFrontmatter = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Default folder for new brainstorms')
      .setDesc('Leave empty to create new ThoughtGraph notes in the current or root folder.')
      .addText((text) =>
        text
          .setPlaceholder('e.g. Brainstorms')
          .setValue(this.plugin.settings.newFileFolder)
          .onChange(async (value) => {
            this.plugin.settings.newFileFolder = value.trim().replace(/^\/+|\/+$/g, '');
            await this.plugin.saveSettings();
          })
      );
  }
}
