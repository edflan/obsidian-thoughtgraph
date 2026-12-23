import type { App, TFile } from 'obsidian';
import type { EditorEntryVimMode } from './keyboard';

export interface InlineCardEditorOptions {
  app?: App | null;
  file?: TFile | null;
  containerEl: HTMLElement;
  initialValue: string;
  placeholder: string;
  initialVimMode: EditorEntryVimMode;
  onChange: (value: string) => void;
  onCommit: () => void;
}

export interface InlineCardEditorHandle {
  getValue(): string;
  focus(): void;
  destroy(): void;
  readonly isNativeCodeMirror: boolean;
}

interface Cm5VimInputState {
  operator?: unknown;
  keyBuffer?: unknown[];
}

interface Cm5VimState {
  insertMode?: boolean;
  visualMode?: boolean;
  mode?: string;
  inputState?: Cm5VimInputState;
}

interface Cm5AdapterLike {
  state?: {
    vim?: Cm5VimState;
  };
  setCursor?: (pos: { line: number; ch: number }) => void;
  lastLine?: () => number;
  getLine?: (line: number) => string;
}

interface Cm6EditorViewLike {
  cm?: Cm5AdapterLike;
  contentDOM?: HTMLElement;
  dom?: HTMLElement;
  focus?: () => void;
  state?: {
    doc?: {
      length: number;
      toString(): string;
    };
  };
  dispatch?: (tr: { selection?: { anchor: number } }) => void;
}

interface InternalScrollableEditor {
  cm?: Cm6EditorViewLike;
  editor?: {
    getValue?: () => string;
    setValue?: (value: string) => void;
    focus?: () => void;
    cm?: Cm6EditorViewLike;
  };
  set?: (value: string, clear?: boolean) => void;
  get?: () => string;
  destroy?: () => void;
  unload?: () => void;
  onUpdate?: (update: { docChanged?: boolean }, changed?: boolean) => void;
}

type ScrollableEditorCtor = new (
  app: App,
  containerEl: HTMLElement,
  options: Record<string, unknown>
) => InternalScrollableEditor;

interface InternalEmbedWidget {
  editable?: boolean;
  editMode?: InternalScrollableEditor;
  showEditor?: () => void;
  unload?: () => void;
}

interface InternalAppWithEmbedRegistry {
  embedRegistry?: {
    embedByExtension?: {
      md?: (
        ctx: { app: App; containerEl: HTMLElement },
        file: TFile | null,
        subpath: string
      ) => InternalEmbedWidget;
    };
  };
  vault?: {
    getConfig?: (key: string) => unknown;
  };
}

interface WindowWithCodeMirrorAdapter {
  CodeMirrorAdapter?: {
    Vim?: {
      enterInsertMode?: (cm: Cm5AdapterLike) => void;
      handleKey?: (cm: Cm5AdapterLike, key: string, origin?: string) => void;
    };
  };
}

const editorCtorCache = new WeakMap<App, ScrollableEditorCtor | null>();

function resolveScrollableEditorCtor(app: App): ScrollableEditorCtor | null {
  if (editorCtorCache.has(app)) {
    return editorCtorCache.get(app) ?? null;
  }

  try {
    const internalApp = app as unknown as InternalAppWithEmbedRegistry;
    const mdFactory = internalApp.embedRegistry?.embedByExtension?.md;
    if (typeof mdFactory !== 'function') {
      editorCtorCache.set(app, null);
      return null;
    }

    const tempContainer = document.createElement('div');
    const widget = mdFactory({ app, containerEl: tempContainer }, null, '');
    if (!widget || typeof widget.showEditor !== 'function') {
      widget?.unload?.();
      editorCtorCache.set(app, null);
      return null;
    }

    widget.editable = true;
    widget.showEditor();

    const editMode = widget.editMode;
    let resolvedCtor: ScrollableEditorCtor | null = null;
    if (editMode) {
      const proto1 = Object.getPrototypeOf(editMode);
      const proto2 = proto1 ? Object.getPrototypeOf(proto1) : null;
      const candidate = (proto2?.constructor ?? proto1?.constructor) as
        | ScrollableEditorCtor
        | undefined;
      if (typeof candidate === 'function' && candidate !== Object) {
        resolvedCtor = candidate;
      }
    }

    widget.unload?.();
    editorCtorCache.set(app, resolvedCtor);
    return resolvedCtor;
  } catch {
    editorCtorCache.set(app, null);
    return null;
  }
}

function getCm6View(instance: InternalScrollableEditor): Cm6EditorViewLike | null {
  return instance.cm ?? instance.editor?.cm ?? null;
}

function getCm5Adapter(cm6: Cm6EditorViewLike | null): Cm5AdapterLike | null {
  return cm6?.cm ?? null;
}

function getEditorText(instance: InternalScrollableEditor, fallback: string): string {
  if (typeof instance.get === 'function') return instance.get();
  if (typeof instance.editor?.getValue === 'function') return instance.editor.getValue();
  const cm6 = getCm6View(instance);
  if (cm6?.state?.doc) return cm6.state.doc.toString();
  return fallback;
}

function isVimEnabledInEditor(app: App, cm6: Cm6EditorViewLike | null): boolean {
  const cm5 = getCm5Adapter(cm6);
  if (cm5?.state?.vim) return true;
  const internalApp = app as unknown as InternalAppWithEmbedRegistry;
  return Boolean(internalApp.vault?.getConfig?.('vimMode'));
}

function isVimInCleanNormalMode(cm6: Cm6EditorViewLike | null): boolean {
  const vim = getCm5Adapter(cm6)?.state?.vim;
  if (!vim) return true;
  const inInsert = Boolean(vim.insertMode);
  const inVisual = Boolean(vim.visualMode);
  const hasOperator = Boolean(vim.inputState?.operator);
  const hasKeyBuf = Array.isArray(vim.inputState?.keyBuffer) && vim.inputState.keyBuffer.length > 0;
  return !inInsert && !inVisual && !hasOperator && !hasKeyBuf;
}

function moveCursorToEnd(cm6: Cm6EditorViewLike | null): void {
  if (!cm6?.state?.doc || typeof cm6.dispatch !== 'function') return;
  const end = cm6.state.doc.length;
  try {
    cm6.dispatch({ selection: { anchor: end } });
  } catch {
    // Ignore selection dispatch failures on partially initialized editors
  }
}

function enterVimInsertAtEnd(cm6: Cm6EditorViewLike | null): void {
  moveCursorToEnd(cm6);
  const cm5 = getCm5Adapter(cm6);
  if (!cm5?.state?.vim || cm5.state.vim.insertMode) return;

  const adapter = (window as unknown as WindowWithCodeMirrorAdapter).CodeMirrorAdapter;
  if (typeof adapter?.Vim?.handleKey === 'function') {
    try {
      adapter.Vim.handleKey(cm5, 'A', 'user');
      return;
    } catch {
      // Fall through to enterInsertMode
    }
  }
  if (typeof adapter?.Vim?.enterInsertMode === 'function') {
    try {
      adapter.Vim.enterInsertMode(cm5);
      return;
    } catch {
      // Fall through to synthetic key fallback
    }
  }
  // Last-resort: move via contentDOM key event if adapter global isn't exposed
  if (cm6?.contentDOM) {
    cm6.contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'A', shiftKey: true, bubbles: true, cancelable: true })
    );
  }
}

function mountObsidianMarkdownEditor(
  app: App,
  options: InlineCardEditorOptions
): InlineCardEditorHandle | null {
  const EditorCtor = resolveScrollableEditorCtor(app);
  if (!EditorCtor) return null;

  const hostEl = document.createElement('div');
  hostEl.className = 'node-editor-cm';
  options.containerEl.appendChild(hostEl);

  let currentValue = options.initialValue;
  let committed = false;
  let destroyed = false;

  const commitOnce = (): void => {
    if (committed || destroyed) return;
    committed = true;
    options.onCommit();
  };

  let instance: InternalScrollableEditor;
  try {
    const ownerBridge = {
      app,
      file: options.file ?? null,
      editMode: null as InternalScrollableEditor | null,
      getMode: () => 'source',
    };

    instance = new EditorCtor(app, hostEl, {
      app,
      containerEl: hostEl,
      owner: ownerBridge,
      getEditor: () => instance.editor,
    });
    ownerBridge.editMode = instance;

    if (typeof instance.set === 'function') {
      instance.set(options.initialValue, true);
    } else if (typeof instance.editor?.setValue === 'function') {
      instance.editor.setValue(options.initialValue);
    } else {
      throw new Error('Embedded editor lacks set/setValue');
    }

    const origOnUpdate = instance.onUpdate?.bind(instance);
    instance.onUpdate = (update: { docChanged?: boolean }, changed?: boolean) => {
      origOnUpdate?.(update, changed);
      if (destroyed) return;
      if (update?.docChanged || changed) {
        const nextVal = getEditorText(instance, currentValue);
        if (nextVal !== currentValue) {
          currentValue = nextVal;
          options.onChange(currentValue);
        }
      }
    };
  } catch {
    hostEl.remove();
    return null;
  }

  // Fallback input listener in case onUpdate isn't called by an Obsidian version
  const onDomInput = (): void => {
    if (destroyed) return;
    const nextVal = getEditorText(instance, currentValue);
    if (nextVal !== currentValue) {
      currentValue = nextVal;
      options.onChange(currentValue);
    }
  };
  hostEl.addEventListener('input', onDomInput);

  // Stop canvas pointer handlers from starting a drag when selecting text inside editor
  const stopPointer = (e: PointerEvent): void => {
    e.stopPropagation();
  };
  hostEl.addEventListener('pointerdown', stopPointer);

  // Capture-phase keydown for Mod+Enter commit and Vim-aware Escape commit
  const onKeydownCapture = (e: KeyboardEvent): void => {
    if (destroyed) return;
    const cm6 = getCm6View(instance);

    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      currentValue = getEditorText(instance, currentValue);
      options.onChange(currentValue);
      commitOnce();
      return;
    }

    if (e.key === 'Escape') {
      // If an Obsidian wikilink/tag autocomplete popover is open, let Esc dismiss the popover first
      if (document.querySelector('.suggestion-container')) {
        return;
      }

      const vimActive = isVimEnabledInEditor(app, cm6);
      if (!vimActive || isVimInCleanNormalMode(cm6)) {
        e.preventDefault();
        e.stopPropagation();
        currentValue = getEditorText(instance, currentValue);
        options.onChange(currentValue);
        commitOnce();
      }
      // Otherwise let CodeMirror Vim handle Esc to drop from Insert/Visual -> Normal mode
    }
  };
  hostEl.addEventListener('keydown', onKeydownCapture, true);

  // Commit on focusout unless focus moved into an Obsidian suggestion popup or stays inside hostEl
  const onFocusOut = (e: FocusEvent): void => {
    if (destroyed) return;
    const nextTarget = e.relatedTarget as HTMLElement | null;
    if (nextTarget && hostEl.contains(nextTarget)) return;
    if (nextTarget && nextTarget.closest('.suggestion-container')) return;
    window.setTimeout(() => {
      if (destroyed || committed) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && (hostEl.contains(active) || active.closest('.suggestion-container'))) {
        return;
      }
      currentValue = getEditorText(instance, currentValue);
      options.onChange(currentValue);
      commitOnce();
    }, 0);
  };
  hostEl.addEventListener('focusout', onFocusOut);

  const focusEditor = (): void => {
    if (destroyed) return;
    const cm6 = getCm6View(instance);
    if (typeof instance.editor?.focus === 'function') {
      instance.editor.focus();
    } else if (typeof cm6?.focus === 'function') {
      cm6.focus();
    } else {
      cm6?.contentDOM?.focus();
    }

    if (options.initialVimMode === 'insert') {
      if (isVimEnabledInEditor(app, cm6)) {
        enterVimInsertAtEnd(cm6);
      } else {
        moveCursorToEnd(cm6);
      }
    }
  };

  // Focus & set initial Vim mode on the next animation frame after DOM attachment
  requestAnimationFrame(() => {
    focusEditor();
  });

  return {
    isNativeCodeMirror: true,
    getValue: () => getEditorText(instance, currentValue),
    focus: focusEditor,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      hostEl.removeEventListener('input', onDomInput);
      hostEl.removeEventListener('pointerdown', stopPointer);
      hostEl.removeEventListener('keydown', onKeydownCapture, true);
      hostEl.removeEventListener('focusout', onFocusOut);
      try {
        instance.destroy?.();
        instance.unload?.();
      } catch {
        // Ignore teardown errors from internal editor
      }
      hostEl.remove();
    },
  };
}

function mountTextareaFallbackEditor(
  options: InlineCardEditorOptions
): InlineCardEditorHandle {
  const ta = document.createElement('textarea');
  ta.className = 'node-editor';
  ta.value = options.initialValue;
  ta.placeholder = options.placeholder;
  ta.rows = 2;

  let committed = false;
  let destroyed = false;

  const commitOnce = (): void => {
    if (committed || destroyed) return;
    committed = true;
    options.onCommit();
  };

  const autoResize = (): void => {
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(52, ta.scrollHeight)}px`;
  };

  const stopPointer = (e: PointerEvent): void => e.stopPropagation();
  const onInput = (): void => {
    if (destroyed) return;
    autoResize();
    options.onChange(ta.value);
  };
  const onKeydown = (e: KeyboardEvent): void => {
    if (destroyed) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      commitOnce();
    } else if (e.key === 'Enter' && (!e.shiftKey || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      commitOnce();
    }
  };
  const onBlur = (): void => {
    commitOnce();
  };

  ta.addEventListener('pointerdown', stopPointer);
  ta.addEventListener('input', onInput);
  ta.addEventListener('keydown', onKeydown);
  ta.addEventListener('blur', onBlur);
  options.containerEl.appendChild(ta);

  const focusEditor = (): void => {
    if (destroyed) return;
    autoResize();
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  };

  requestAnimationFrame(() => {
    focusEditor();
  });

  return {
    isNativeCodeMirror: false,
    getValue: () => ta.value,
    focus: focusEditor,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      ta.removeEventListener('pointerdown', stopPointer);
      ta.removeEventListener('input', onInput);
      ta.removeEventListener('keydown', onKeydown);
      ta.removeEventListener('blur', onBlur);
      ta.remove();
    },
  };
}

/**
 * Mounts an inline card editor using Obsidian's native `EmbeddableMarkdownEditor`
 * (Live Preview, `[[wikilink]]` autocomplete, Obsidian Vim mode / `.obsidian.vimrc`),
 * automatically falling back to a lightweight `<textarea>` if unavailable.
 */
export function mountInlineCardEditor(
  options: InlineCardEditorOptions
): InlineCardEditorHandle {
  if (options.app) {
    const nativeHandle = mountObsidianMarkdownEditor(options.app, options);
    if (nativeHandle) {
      return nativeHandle;
    }
  }
  return mountTextareaFallbackEditor(options);
}
