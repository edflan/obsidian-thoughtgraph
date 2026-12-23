interface ShortcutItem {
  label: string;
  keys: string[];
  /** Optional text separator between keys (default none for chords, `/` for alternatives). */
  sep?: string;
}

interface ShortcutSection {
  title: string;
  items: ShortcutItem[];
}

const SHORTCUT_SECTIONS: ShortcutSection[] = [
  {
    title: 'Navigation & Chain Traversal',
    items: [
      { label: 'Spatial focus', keys: ['h', 'j', 'k', 'l'] },
      { label: 'Move up chain (parent)', keys: ['g', 'u'] },
      { label: 'Move up chain (alt)', keys: ['[', '['] },
      { label: 'Move down chain (child)', keys: ['g', 'd'] },
      { label: 'Move down chain (alt)', keys: [']', ']'] },
      { label: 'Next / prev sibling', keys: ['gn', 'gp'], sep: '/' },
      { label: 'Focus original questions', keys: ['g', 'g'] },
      { label: 'Jump to card (hints)', keys: ['f'] },
      { label: 'Jump to link (hints)', keys: ['F'] },
      { label: 'Search cards', keys: ['/', 'Mod+F'], sep: '/' },
      { label: 'Next / prev search match', keys: ['n', 'N'], sep: '/' },
    ],
  },
  {
    title: 'Cards, Links & Negation',
    items: [
      { label: 'Edit card (Insert / Normal)', keys: ['i', 'F2', 'Enter'], sep: '/' },
      { label: 'Save & exit card editor', keys: ['Esc', 'Mod+↵'], sep: '/' },
      { label: 'Branch Idea / Question', keys: ['o', 'O'], sep: '/' },
      { label: 'New root Question', keys: ['q'] },
      { label: 'Switch Question ↔ Idea', keys: ['~', 'ct'], sep: '/' },
      { label: 'Widen / narrow card width', keys: ['>', '<'], sep: '/' },
      { label: 'Link: branch / relate / negate', keys: ['b', 'r', '!'], sep: '/' },
      { label: 'Mark as duplicate & merge', keys: ['m'] },
      { label: 'Expand / collapse negated', keys: ['z', 'a'] },
      { label: 'Reveal / hide all negated', keys: ['zR', 'zM'], sep: '/' },
    ],
  },
  {
    title: 'Deletion & Undo',
    items: [
      { label: 'Delete card or selected link', keys: ['d', 'd'] },
      { label: 'Delete entire branch (safe DAG)', keys: ['d', '$'] },
      { label: 'Delete till / through hint', keys: ['dt', 'df'], sep: '/' },
      { label: 'Delete link (box / curve hints)', keys: ['de', 'dl'], sep: '/' },
      { label: 'Undo / Redo', keys: ['u', 'Ctrl+r'], sep: '/' },
    ],
  },
  {
    title: 'Views & Camera',
    items: [
      { label: 'Freeform / L→R / T→D / Force', keys: ['1', '2', '3', '4'] },
      { label: 'Cycle view / toggle Force', keys: ['v', 'p'], sep: '/' },
      { label: 'Pan canvas', keys: ['H', 'J', 'K', 'L'] },
      { label: 'Zoom / Fit all / Center', keys: ['+', '-', '0', 'zz'], sep: '/' },
      { label: 'Open [[wikilink]] in card', keys: ['Mod+Click'] },
    ],
  },
];

export interface ShortcutsDrawerHandle {
  rootEl: HTMLElement;
  setOpen(open: boolean): void;
  isOpen(): boolean;
}

export function createShortcutsDrawer(
  container: HTMLElement,
  onClose: () => void
): ShortcutsDrawerHandle {
  const aside = document.createElement('aside');
  aside.className = 'shortcuts-drawer';

  const header = document.createElement('div');
  header.className = 'drawer-header';

  const title = document.createElement('h3');
  title.className = 'drawer-title';
  title.textContent = 'ThoughtGraph Shortcuts';
  header.appendChild(title);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'drawer-close';
  closeBtn.textContent = '✕';
  closeBtn.title = 'Close shortcuts (?)';
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onClose();
  });
  header.appendChild(closeBtn);
  aside.appendChild(header);

  const body = document.createElement('div');
  body.className = 'drawer-body';

  for (const section of SHORTCUT_SECTIONS) {
    const secEl = document.createElement('section');
    const secTitle = document.createElement('h4');
    secTitle.className = 'shortcut-section-title';
    secTitle.textContent = section.title;
    secEl.appendChild(secTitle);

    const listEl = document.createElement('div');
    listEl.className = 'shortcut-list';

    for (const item of section.items) {
      const row = document.createElement('div');
      row.className = 'shortcut-row';

      const labelSpan = document.createElement('span');
      labelSpan.textContent = item.label;
      row.appendChild(labelSpan);

      const keysSpan = document.createElement('span');
      keysSpan.className = 'shortcut-keys';
      item.keys.forEach((k, idx) => {
        if (idx > 0 && item.sep) {
          const sepNode = document.createTextNode(item.sep);
          keysSpan.appendChild(sepNode);
        }
        const kbd = document.createElement('kbd');
        kbd.textContent = k;
        keysSpan.appendChild(kbd);
      });
      row.appendChild(keysSpan);
      listEl.appendChild(row);
    }

    secEl.appendChild(listEl);
    body.appendChild(secEl);
  }

  aside.appendChild(body);
  container.appendChild(aside);

  let openState = false;
  return {
    rootEl: aside,
    setOpen(open: boolean) {
      openState = open;
      aside.classList.toggle('open', open);
    },
    isOpen: () => openState,
  };
}
