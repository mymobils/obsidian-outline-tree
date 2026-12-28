import {
  ItemView, Menu, Keymap, setIcon, Platform, TFile, WorkspaceLeaf, ViewStateResult,
} from 'obsidian';
import type {
  CalendarBranch, CalendarKind, CalendarView, DailyConfig, Tree, TreeNode, ViewMode,
} from './types';
import { VIEW_TYPE, SORT_MODES } from './constants';
import type { DropPos } from './constants';
import { LANG, t } from './i18n';
import {
  cleanHeading, displayName, idOf, isNote, nodeName, setCssVar,
} from './utils';
import { dayKey, formatTime, setCalendarPenIcon, pad2, isoWeek, monthGridWeeks, dayInWeek } from './calendar';
import type OutlineTreePlugin from './plugin';

export class OutlineTreeView extends ItemView {
  plugin: OutlineTreePlugin;
  tree: Tree | null = null;
  visible: TreeNode[] = [];
  selectedId: string | null = null;
  activeId: string | null = null;
  dragId: string | null = null;
  dropTarget: { id: string; pos: DropPos } | null = null;
  zoomId: string | null = null;   // узел, в который «погрузились»
  base: TreeNode | null = null;     // фактический корень отображения
  mode: ViewMode = 'tree';   // tree — папки и заметки, tags — дерево тегов, calendar — год › месяц › день
  calKind: CalendarKind = 'ctime'; // календарь по дате создания (ctime) или изменения (mtime)
  calView: CalendarView = 'list';  // календарь списком (list) или плиткой — сеткой месяца (grid)
  calDay: string | null = null;     // выбранный в сетке день 'YYYY-MM-DD'
  calWeek: string | null = null;    // ISO-неделя: ключ понедельника 'YYYY-MM-DD'
  calMonth: string | null = null;   // показанный в сетке месяц 'YYYY-MM'
  zooms: Partial<Record<ViewMode, string | null>> = {};      // погружение запоминается отдельно для каждого режима
  modeButtons: Record<string, HTMLElement> = {};
  listEl!: HTMLElement;
  zoomEl!: HTMLElement;
  calGridEl!: HTMLElement;
  calSwitch!: HTMLElement;
  calViewButtons: Record<string, HTMLElement> = {};
  createButtons: HTMLElement[] = [];
  sortButton!: HTMLElement;
  autoRevealButton!: HTMLElement;
  dailyCfg?: DailyConfig;
  treeCache: { key: string; revision: number; tree: Tree } | null = null;
  renderedRevision = -1;
  renderedKey = '';
  scrollMemory = new Map<string, number>();
  contextMotion?: Animation;
  dropMarkedRow: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: OutlineTreePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  get tagMode() { return this.mode === 'tags'; }
  get calMode() { return this.mode === 'calendar'; }
  // теги и календарь — «сгруппированные» виды: строки нельзя перетаскивать и переставлять
  get groupMode() { return this.mode !== 'tree'; }

  setMode(mode: ViewMode): void {
    if (mode === this.mode && mode !== 'calendar') return;
    this.rememberScroll();
    if (mode === this.mode) {
      // повторное нажатие на календарь: созданные ⇄ изменённые
      this.calKind = this.calKind === 'mtime' ? 'ctime' : 'mtime';
      this.zoomId = null;
    } else {
      this.zooms[this.mode] = this.zoomId;
      this.mode = mode;
      this.zoomId = this.zooms[mode] || null;
    }
    this.selectedId = null;
    this.updateModeButton();
    this.render();
    this.restoreScroll();
    this.animateContext();
    this.app.workspace.requestSaveLayout();
  }

  setCalView(view: CalendarView): void {
    if (this.calView === view) return;
    this.rememberScroll();
    this.calView = view;
    this.selectedId = null;
    this.updateModeButton();
    this.render();
    this.restoreScroll();
    this.animateContext();
    this.app.workspace.requestSaveLayout();
  }

  updateModeButton(): void {
    for (const b of this.createButtons || []) b.toggleClass('ot-hidden', this.groupMode);
    if (this.calSwitch) {
      this.calSwitch.toggleClass('ot-hidden', !this.calMode);
      for (const [v, btn] of Object.entries(this.calViewButtons)) {
        const active = v === (this.calView === 'grid' ? 'grid' : 'list');
        btn.toggleClass('is-active', active);
        btn.setAttr('aria-pressed', String(active));
      }
    }
    const bs = this.modeButtons;
    if (!bs || !bs.tree) return;
    for (const [m, btn] of Object.entries(bs)) {
      btn.toggleClass('is-active', m === this.mode);
      btn.setAttr('aria-pressed', String(m === this.mode));
    }
    const cal = bs.calendar;
    if (!cal) return;
    const kind = this.calKind === 'mtime' ? 'mtime' : 'ctime';
    if (cal.dataset.kind !== kind) {
      cal.dataset.kind = kind;
      if (kind === 'mtime') setCalendarPenIcon(cal); else setIcon(cal, 'calendar');
    }
    cal.setAttr('aria-label', kind === 'mtime' ? t('modeCalModified') : t('modeCalCreated'));
  }

  modelKey(): string {
    return this.calMode ? 'calendar:' + this.calKind : this.mode;
  }

  currentTree(): Tree {
    const revision = this.plugin.modelRevision || 0;
    const key = this.modelKey();
    if (this.treeCache && this.treeCache.key === key && this.treeCache.revision === revision) return this.treeCache.tree;
    const tree = this.tagMode
      ? this.plugin.buildTagTree()
      : this.calMode ? this.plugin.buildCalendarTree(this.calKind) : this.plugin.buildTree();
    this.treeCache = { key, revision, tree };
    return tree;
  }

  scrollKey(): string {
    return this.modelKey() + ':' + (this.calMode ? this.calView : '') + ':' + (this.zoomId || '');
  }

  rememberScroll(): void {
    if (!this.listEl) return;
    const key = this.scrollKey();
    this.scrollMemory.delete(key);
    this.scrollMemory.set(key, this.listEl.scrollTop);
    if (this.scrollMemory.size > 60) {
      const first = this.scrollMemory.keys().next().value;
      if (first !== undefined) this.scrollMemory.delete(first);
    }
  }

  restoreScroll(): void {
    if (this.listEl) this.listEl.scrollTop = this.scrollMemory.get(this.scrollKey()) ?? 0;
  }

  animateContext(): void {
    const el = this.listEl;
    if (!otMotionAllowed(el)) return;
    if (this.contextMotion) this.contextMotion.cancel();
    this.contextMotion = el.animate(
      [{ opacity: 0.84, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }],
      { duration: 130, easing: 'cubic-bezier(.2,.8,.2,1)' },
    );
  }

  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return t('viewTitle'); }
  getIcon(): string { return 'list-tree'; }

  // зум сохраняется в раскладке Obsidian и переживает перезапуск
  getState(): Record<string, unknown> {
    const s = super.getState();
    s.zoom = this.zoomId;
    s.mode = this.mode;
    s.cal = this.calKind;
    s.calView = this.calView;
    return s;
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const s = state && typeof state === 'object' ? state as Record<string, unknown> : null;
    if (s && (s.mode === 'tags' || s.mode === 'calendar')) this.mode = s.mode;
    if (s && s.cal === 'mtime') this.calKind = 'mtime';
    if (s && s.calView === 'grid') this.calView = 'grid';
    this.updateModeButton();
    if (s && 'zoom' in s) this.zoomId = typeof s.zoom === 'string' ? s.zoom : null;
    await super.setState(state, result);
    this.render();
  }

  zoomTo(node: TreeNode | null): void {
    const next = node && node.parent ? node.id : null;
    if (next === this.zoomId) { this.listEl?.focus(); return; }
    this.rememberScroll();
    this.zoomId = next;
    this.selectedId = null;
    if (node && node.parent && this.plugin.fold[node.id] !== true) {
      this.plugin.fold[node.id] = true;
      this.plugin.requestSave();
    }
    this.render();
    this.restoreScroll();
    this.animateContext();
    this.app.workspace.requestSaveLayout();
    if (this.listEl) this.listEl.focus();
  }

  zoomOut(): void {
    if (this.base && this.base.parent) {
      const from = this.base;
      this.zoomTo(this.base.parent);
      this.select(from.id, true);
      return;
    }
    // без погружения стрелка ведёт на уровень выше от ветки открытой заметки
    if (!this.groupMode && this.plugin.settings.pinBranch) {
      const branch = this.activeBranch();
      if (branch && branch.parent) {
        const from = branch;
        if (branch.parent === this.tree?.root) {
          // выше — всё хранилище: показываем его с начала, оставляя ветку выделенной
          this.zoomTo(null);
          this.select(from.id, false);
          if (this.listEl) this.listEl.scrollTop = 0;
        } else {
          this.zoomTo(branch.parent);
          this.select(from.id, true);
        }
      }
    }
  }

  activeNoteNode(): TreeNode | null {
    if (!this.tree || !this.activeId) return null;
    const direct = this.tree.nodes.get(this.activeId);
    if (direct && !direct.isGroup) return direct;
    for (const n of this.tree.nodes.values()) if (n.fileId === this.activeId) return n;
    return null;
  }

  // ветка, в которой лежит открытая заметка: её родитель в дереве (папка или родительская заметка)
  activeBranch(): TreeNode | null {
    if (this.groupMode || !this.tree || !this.activeId) return null;
    const n = this.activeNoteNode();
    if (!n || !n.parent || n.parent === this.tree.root) return null;
    return n.parent;
  }

  // календарная ветка открытой заметки: год и месяц, в котором она стоит
  activeCalendarBranch(): CalendarBranch | null {
    if (!this.calMode || !this.tree || !this.activeId) return null;
    const note = this.activeNoteNode();
    if (!note) return null;
    let day = null;
    let month = note.parent;
    if (month && month.isCal && month.level === 'day') {
      day = month;
      month = month.parent;
    }
    while (month && !(month.isCal && month.level === 'month')) month = month.parent;
    if (!month) return null;
    let year = month.parent;
    while (year && !(year.isCal && year.level === 'year')) year = year.parent;
    if (!year) return null;
    return { year, month, day };
  }

  async onOpen(): Promise<void> {
    const el = this.contentEl;
    el.empty();
    el.addClass('ot-view');

    const header = el.createDiv('nav-header');
    const btns = header.createDiv('nav-buttons-container');
    // создавать заметки и папки можно только в виде «Заметки» — в тегах и календаре кнопки спрятаны
    this.createButtons = [
      this.headerButton(btns, 'file-plus', t('newNote'), () => this.newNoteFromSelection()),
      this.headerButton(btns, 'folder-plus', t('newFolder'), () => this.newFolderFromSelection()),
    ];
    this.sortButton = this.headerButton(btns, 'arrow-up-narrow-wide', '', (e) => this.showSortMenu(e));
    this.updateSortButton();
    // переключатель, как в проводнике Obsidian: открыл заметку — дерево само к ней прокручивается
    this.autoRevealButton = this.headerButton(btns, 'gallery-vertical', t('autoReveal'), () => this.plugin.toggleAutoReveal());
    this.updateAutoRevealButton();
    this.headerButton(btns, 'chevrons-down-up', t('collapseAll'), () => this.plugin.collapseAll());
    // справа — три вида: заметки, теги, календарь (повторное нажатие на календарь — созданные ⇄ изменённые)
    btns.createDiv('ot-header-sep');
    const mb = this.modeButtons;
    mb.tree = this.headerButton(btns, 'list-tree', t('modeNotes'), () => this.setMode('tree'));
    mb.tags = this.headerButton(btns, 'tags', t('modeTags'), () => this.setMode('tags'));
    mb.calendar = this.headerButton(btns, 'calendar', '', () => this.setMode('calendar'));
    for (const btn of Object.values(mb)) btn.addClass('ot-mode-btn');
    // в календаре справа от его кнопки — выбор вида: список или сетка
    this.calSwitch = btns.createDiv('ot-cal-switch');
    this.calViewButtons = {};
    const viewButtons: [CalendarView, string, string][] = [['list', 'list', t('calList')], ['grid', 'layout-grid', t('calGrid')]];
    for (const [view, icon, label] of viewButtons) {
      const b = this.headerButton(this.calSwitch, icon, label, () => this.setCalView(view));
      b.removeClass('nav-action-button');
      b.addClass('ot-cal-switch-btn');
      this.calViewButtons[view] = b;
    }
    this.updateModeButton();

    this.zoomEl = el.createDiv('ot-zoom');
    // закреплённая сетка календаря: вне прокручиваемого списка заметок дня
    this.calGridEl = el.createDiv('ot-cal-grid-host is-hidden');
    this.listEl = el.createDiv({ cls: 'ot-list', attr: { tabindex: '0' } });
    this.bindEvents();
    this.render();
  }

  headerButton(parent: HTMLElement, icon: string, label: string, cb: (e: MouseEvent) => void): HTMLElement {
    const b = parent.createDiv({ cls: 'clickable-icon nav-action-button', attr: { 'aria-label': label, role: 'button', tabindex: '0' } });
    setIcon(b, icon);
    b.addEventListener('click', cb);
    // In a short native phone viewport, keep keyboard focus fully visible
    // in the horizontally scrolling toolbar without scrolling the tree.
    b.addEventListener('focus', () => {
      const doc = b.ownerDocument;
      if (!doc.body.matches('.has-native-chrome.is-phone') || !doc.defaultView?.matchMedia('(max-height: 430px)').matches) return;
      const row = b.closest<HTMLElement>('.nav-buttons-container');
      if (!row?.closest('.workspace-drawer') || row.scrollWidth <= row.clientWidth) return;
      const bounds = row.getBoundingClientRect();
      const rect = b.getBoundingClientRect();
      if (rect.left < bounds.left) row.scrollLeft += rect.left - bounds.left;
      else if (rect.right > bounds.right) row.scrollLeft += rect.right - bounds.right;
    });
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      const view = b.ownerDocument.defaultView;
      if (!view) return;
      const rect = b.getBoundingClientRect();
      b.dispatchEvent(new view.MouseEvent('click', { bubbles: true, clientX: rect.left, clientY: rect.bottom }));
    });
    return b;
  }

  updateAutoRevealButton(): void {
    if (!this.autoRevealButton) return;
    const active = !!this.plugin.settings.autoReveal;
    this.autoRevealButton.toggleClass('is-active', active);
    this.autoRevealButton.setAttr('aria-pressed', String(active));
  }

  updateSortButton(): void {
    const b = this.sortButton;
    if (!b) return;
    const mode = this.plugin.settings.sortMode;
    b.setAttr('aria-label', t('sortBy', { mode: t('sort-' + mode) }));
    b.toggleClass('is-active', mode !== 'manual');
  }

  showSortMenu(e: MouseEvent): void {
    const menu = new Menu();
    const current = this.plugin.settings.sortMode;
    SORT_MODES.forEach((group, gi) => {
      if (gi) menu.addSeparator();
      for (const mode of group) {
        menu.addItem((i) => {
          i.setTitle(t('sort-' + mode)).setChecked(mode === current).onClick(() => this.plugin.setSortMode(mode));
        });
      }
    });
    menu.showAtMouseEvent(e);
  }

  // In a short mobile webview the pinned grid could leave no room for
  // notes (especially under native bottom chrome). Temporarily scroll the
  // grid with the list, without changing the saved sticky-grid preference.
  compactCalendarViewport(): boolean {
    return !!(Platform?.isMobile && this.contentEl.ownerDocument.defaultView?.matchMedia('(max-height: 480px)').matches);
  }

  stickyCalendarGrid(): boolean {
    return this.calMode && this.calView === 'grid' &&
      this.plugin.settings.calGridSticky !== false && !this.compactCalendarViewport();
  }

  onResize(): void {
    if (!this.listEl || !this.calGridEl || !this.calMode || this.calView !== 'grid') return;
    if (this.stickyCalendarGrid() === this.calGridEl.classList.contains('is-hidden')) {
      this.render();
      this.listEl.scrollTop = 0;
    }
  }

  /* ---------- отрисовка ---------- */

  render(): void {
    if (!this.listEl) return;
    // настройки ежедневных заметок — один раз на отрисовку: по ним метка становится квадратом
    this.dailyCfg = this.plugin.dailyConfig();
    const tree = this.currentTree();
    this.tree = tree;
    this.renderedRevision = this.plugin.modelRevision || 0;
    this.renderedKey = this.modelKey();
    this.listEl.toggleClass('ot-tags-mode', this.tagMode);
    this.listEl.toggleClass('ot-cal-mode', this.calMode);
    const scroll = this.listEl.scrollTop;
    this.clearDropMarks();
    this.listEl.empty();
    this.visible = [];
    const active = this.app.workspace.getActiveFile();
    this.activeId = active ? idOf(active) : null;
    const gridMode = this.calMode && this.calView === 'grid';
    const stickyGrid = this.stickyCalendarGrid();
    this.listEl.toggleClass('ot-cal-grid-mode', gridMode);
    if (this.calGridEl) {
      this.calGridEl.empty();
      this.calGridEl.toggleClass('is-hidden', !stickyGrid);
    }
    if (gridMode) {
      this.zoomId = null;
      this.base = tree.root;
      this.renderZoomHeader();
      this.renderMonthGrid(tree, stickyGrid ? this.calGridEl : this.listEl);
      this.listEl.scrollTop = scroll;
      this.markActivePath();
      return;
    }

    let base = this.zoomId ? tree.nodes.get(this.zoomId) : null;
    if (!base) { base = tree.root; this.zoomId = null; }
    this.base = base;
    this.renderZoomHeader();

    const showHeadings = base !== tree.root && this.plugin.showHeadingsFor(base, this.activeId);
    if (showHeadings && base.af instanceof TFile) this.renderHeadings(base.af, this.listEl);
    if (!base.children.length && !showHeadings) {
      this.listEl.createDiv({
        cls: 'ot-empty',
        text: base === tree.root ? (this.tagMode ? t('noTags') : this.calMode ? t('noNotes') : t('emptyVault')) : t('emptyBranch'),
      });
    }
    if (base.isGroup) this.renderGroupChildren(base, this.listEl);
    else for (const n of base.children) this.renderNode(n, this.listEl);
    this.listEl.scrollTop = scroll;
    this.markActivePath();
  }

  // классы для подсветки ветки открытой заметки без тяжёлых CSS-селекторов :has
  markActivePath(): void {
    const list = this.listEl;
    if (!list) return;
    list.querySelectorAll('.has-active, .is-active-item, .is-before-active')
      .forEach((el) => el.removeClass('has-active', 'is-active-item', 'is-before-active'));
    const activeRows = Array.from(list.querySelectorAll<HTMLElement>('.ot-row.is-active'));
    for (const row of activeRows) {
      if (row.closest('.ot-fold-out')) continue;
      const owner = row.parentElement;
      if (owner && owner.classList.contains('ot-item')) owner.addClass('is-active-item');
      let el: Element | null = row;
      while (el && el !== list) {
        if (el.classList.contains('ot-item') || el.classList.contains('ot-day')) el.addClass('has-active');
        const parent: HTMLElement | null = el.parentElement;
        if (parent && (parent.classList.contains('ot-children') || parent.classList.contains('ot-day-notes'))) {
          let sib = el.previousElementSibling;
          while (sib) {
            sib.addClass('is-before-active');
            sib = sib.previousElementSibling;
          }
        }
        el = parent;
      }
    }
  }

  renderZoomHeader(): void {
    const el = this.zoomEl;
    const tree = this.tree;
    if (!el || !tree) return;
    // в виде «Сетка» строка с веткой не нужна и только занимает место
    if (this.calMode && this.calView === 'grid') {
      el.empty();
      el.toggleClass('is-hidden', true);
      return;
    }
    el.empty();
    const base = this.base;
    if (!base) return;
    const root = tree.root;
    // без погружения сверху закреплён путь к ветке открытой заметки: ⌂ › HOME › NOTES или 2026 › Декабрь
    if (base === root) {
      if (!this.plugin.settings.pinBranch) {
        el.toggleClass('is-hidden', true);
        return;
      }
      if (this.calMode) {
        const branch = this.activeCalendarBranch();
        el.toggleClass('is-hidden', !branch);
        if (branch) this.renderPinnedCalendar(branch);
        return;
      }
      const branch = !this.groupMode ? this.activeBranch() : null;
      el.toggleClass('is-hidden', !branch);
      if (branch) this.renderPinnedBranch(branch, root);
      return;
    }
    el.toggleClass('is-hidden', false);

    // одна строка: ⌂ › родитель › Текущая ветка   [+] [↖]
    const line = el.createDiv('ot-zoom-line');
    const chain = [];
    for (let p = base.parent; p; p = p.parent) chain.unshift(p);
    for (const n of chain) {
      const c = line.createSpan({
        cls: 'ot-crumb',
        attr: n === root ? { 'aria-label': this.tagMode ? t('allTags') : this.calMode ? t('calAll') : t('wholeVault') } : {},
      });
      if (n === root && this.calMode && this.calKind === 'mtime') setCalendarPenIcon(c);
      else if (n === root) setIcon(c, this.tagMode ? 'tags' : this.calMode ? 'calendar' : 'home');
      else c.setText(nodeName(n));
      c.addEventListener('click', () => this.zoomTo(n));
      line.createSpan({ cls: 'ot-crumb-sep', text: '›' });
    }
    const title = line.createSpan({ cls: 'ot-zoom-title', text: base.isTag ? '#' + base.name : nodeName(base) });
    if (base.weekday) title.createSpan({ cls: 'ot-weekday', text: base.weekday });
    if ((base.fileId || base.id) === this.activeId) title.addClass('is-active');
    const baseFile = base.af;
    if (isNote(baseFile)) {
      title.addEventListener('click', (e) => { void this.app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(baseFile); });
    }
    const actions = line.createSpan('ot-zoom-actions');
    if (!this.groupMode && (base.isFolder || isNote(base.af))) {
      const add = actions.createSpan({
        cls: 'clickable-icon ot-zoom-add',
        attr: { 'aria-label': base.isFolder ? t('newNoteInFolder') : t('newSubNote') },
      });
      setIcon(add, 'plus');
      add.addEventListener('click', () => { void this.plugin.createNote(base); });
    }
    const up = actions.createSpan({ cls: 'clickable-icon', attr: { 'aria-label': t('upLevelKey') } });
    setIcon(up, 'arrow-up-left');
    up.addEventListener('click', () => this.zoomOut());
  }

  // закреплённая строка пути к ветке открытой заметки (когда дерево не погружено)
  renderPinnedBranch(branch: TreeNode, root: TreeNode): void {
    const line = this.zoomEl.createDiv('ot-zoom-line');
    const chain: TreeNode[] = [];
    for (let p: TreeNode | null = branch; p && p !== root; p = p.parent) chain.unshift(p);

    const home = line.createSpan({ cls: 'ot-crumb', attr: { 'aria-label': t('wholeVault') } });
    setIcon(home, 'home');
    home.addEventListener('click', () => {
      this.zoomTo(null);
      if (this.listEl) this.listEl.scrollTop = 0;
    });
    line.createSpan({ cls: 'ot-crumb-sep', text: '›' });

    chain.forEach((n, i) => {
      const current = i === chain.length - 1;
      const name = nodeName(n);
      const c = line.createSpan({
        cls: current ? 'ot-crumb ot-branch-title' : 'ot-crumb',
        text: name,
        attr: current ? { 'aria-label': t('openBranch', { name }) } : {},
      });
      c.addEventListener('click', () => {
        this.zoomTo(n);
        if (this.listEl) this.listEl.scrollTop = 0;
      });
      if (!current) line.createSpan({ cls: 'ot-crumb-sep', text: '›' });
    });
  }

  // закреплённый путь к ветке открытой заметки в календаре: [календарь] › 2026 › Декабрь
  renderPinnedCalendar({ year, month, day }: CalendarBranch): void {
    const line = this.zoomEl.createDiv('ot-zoom-line');
    const rootCrumb = line.createSpan({ cls: 'ot-crumb', attr: { 'aria-label': t('calAll') } });
    if (this.calKind === 'mtime') setCalendarPenIcon(rootCrumb);
    else setIcon(rootCrumb, 'calendar');
    rootCrumb.addEventListener('click', () => {
      this.zoomTo(null);
      if (this.listEl) this.listEl.scrollTop = 0;
    });
    line.createSpan({ cls: 'ot-crumb-sep', text: '›' });

    const yearCrumb = line.createSpan({ cls: 'ot-crumb', text: year.name });
    yearCrumb.addEventListener('click', () => this.openCalendarBranch(year, { year, month, day }));
    line.createSpan({ cls: 'ot-crumb-sep', text: '›' });

    const monthTitle = line.createSpan({
      cls: 'ot-crumb ot-branch-title',
      text: month.name,
      attr: { 'aria-label': t('openBranch', { name: month.name }) },
    });
    monthTitle.addEventListener('click', () => this.openCalendarBranch(month, { year, month, day }));
  }

  // переход к календарной ветке: в списке — погружение, в плитке — показ её месяца
  openCalendarBranch(node: TreeNode, branch: CalendarBranch | null): void {
    if (this.calMode && this.calView === 'grid') {
      const monthNode = node.level === 'month' ? node : branch && branch.month;
      if (!monthNode) return;
      this.calWeek = null;
      this.calMonth = monthNode.id.replace(/^cal:/, '');
      if (branch && branch.day) this.calDay = branch.day.id.replace(/^cal:/, '');
      else if (!this.calDay || !this.calDay.startsWith(this.calMonth + '-')) this.calDay = this.calMonth + '-01';
      this.selectedId = null;
      this.render();
      if (this.listEl) this.listEl.scrollTop = 0;
      return;
    }
    this.zoomTo(node);
    if (this.listEl) this.listEl.scrollTop = 0;
  }

  // заголовки заметки — «засечки», по клику переход к месту в основном окне
  renderHeadings(file: TFile, parentEl: HTMLElement): void {
    const hs = this.plugin.headingsOf(file);
    if (!hs.length) return;
    this.plugin.headingSigs.set(file.path, this.plugin.headingSig(file));
    const box = parentEl.createDiv('ot-headings');
    const min = Math.min.apply(null, hs.map((h) => h.level));
    hs.forEach((h, i) => {
      const row = box.createDiv({ cls: 'ot-heading', attr: { 'aria-label': h.heading } });
      row.dataset.file = file.path;
      row.dataset.index = String(i);
      row.addClass('ot-h-depth-' + Math.min(h.level - min, 5));
      row.createDiv('ot-heading-mark');
      row.createDiv({ cls: 'ot-title', text: cleanHeading(h.heading) });
    });
  }

  renderNode(node: TreeNode, parentEl: HTMLElement): void {
    if (node.isCal && node.level === 'day') return this.renderDay(node, parentEl);
    const item = parentEl.createDiv('ot-item');
    const row = item.createDiv('ot-row');
    // в дереве тегов одна заметка может стоять под несколькими тегами:
    // id строки уникален, а fid — это id самой заметки
    const fid = node.fileId || node.id;
    row.dataset.id = node.id;
    row.dataset.fid = fid;
    // на мобильных строки не делаем draggable: на iOS долгое нажатие
    // запускает drag и отменяет контекстное меню вместо его показа
    row.draggable = !this.groupMode && !(Platform && Platform.isMobile);
    if (node.isFolder) row.addClass('ot-folder');
    if (node.isGroup) row.addClass('ot-tag-row');
    if (node.isCal) row.addClass('ot-cal-row', 'ot-cal-' + node.level);
    if (fid === this.activeId) row.addClass('is-active');
    if (node.id === this.selectedId) row.addClass('is-selected');

    if (node.isGroup) return this.renderTagNode(node, item, row);

    const showHeadings = !this.groupMode && this.plugin.showHeadingsFor(node, this.activeId);
    const hasKids = node.children.length > 0 || showHeadings;
    const open = hasKids && this.plugin.isExpanded(node);

    const toggle = row.createDiv('ot-toggle');
    this.paintDisclosure(toggle, hasKids, open);

    const icon = row.createDiv('ot-icon');
    if (node.isFolder || isNote(node.af)) icon.setAttr('aria-label', t('zoomIn'));
    // иконка и цвет из плагинов иконок (Iconic, Iconize), если они назначены
    const custom = this.plugin.iconFor(node.af);
    if (custom && custom.color) {
      icon.addClass('ot-colored');
      setCssVar(icon, '--ot-icon-color', this.plugin.cssColor(custom.color));
    }
    if (custom && custom.icon && this.plugin.renderPluginIcon(icon, custom)) {
      icon.addClass('ot-custom-icon');
      if (hasKids && !open) icon.addClass('has-hidden');
    } else if (node.isFolder) {
      if (this.plugin.settings.pureOutliner) {
        icon.addClass('ot-bullet', 'ot-folder-bullet');
        if (hasKids && !open) icon.addClass('has-hidden');
        // пустая папка — контур ромба
        else if (!hasKids) icon.addClass('is-empty');
      } else {
        setIcon(icon, open ? 'folder-open' : 'folder');
      }
    } else if (isNote(node.af)) {
      icon.addClass('ot-bullet');
      // ежедневная заметка везде помечена квадратом, остальные — кругом
      if (node.isDaily || this.plugin.dailyDate(node.af, this.dailyCfg || undefined)) icon.addClass('is-daily');
      if (hasKids && !open) icon.addClass('has-hidden');
    } else {
      setIcon(icon, 'file');
    }
    if (icon.classList.contains('ot-bullet')) row.addClass('has-bullet');

    const text = row.createDiv('ot-text');
    const titleLine = text.createDiv('ot-title-line');
    titleLine.createDiv({ cls: 'ot-title', text: displayName(node.af) });
    // в календаре справа — время создания или изменения
    if (node.time) titleLine.createSpan({ cls: 'ot-time', text: formatTime(node.time) });
    if (isNote(node.af) && this.plugin.hasSubtitle()) {
      const sub = text.createDiv('ot-sub');
      sub.dataset.path = node.af.path;
      this.plugin.fillSubtitle(sub, node.af);
    }

    if (!this.groupMode && (node.isFolder || isNote(node.af))) {
      // кнопки висят поверх строки на уровне названия и не сужают подписи под ним
      const actions = row.createDiv('ot-actions');
      row.dataset.actions = isNote(node.af) ? '2' : '1';
      if (isNote(node.af)) {
        const pinned = this.plugin.isPinned(node.id);
        const pin = actions.createDiv({
          cls: 'ot-pin clickable-icon' + (pinned ? ' is-pinned' : ''),
          attr: { 'aria-label': pinned ? t('unpin') : t('pin') },
        });
        setIcon(pin, 'pin');
        if (pinned) row.addClass('is-pinned');
      }
      const add = actions.createDiv({
        cls: 'ot-add clickable-icon',
        attr: { 'aria-label': node.isFolder ? t('newNoteInFolder') : t('newSubNote') },
      });
      setIcon(add, 'plus');
    }

    this.visible.push(node);
    if (open) {
      const kids = item.createDiv('ot-children');
      item.addClass('has-children');
      if (showHeadings && node.af instanceof TFile) this.renderHeadings(node.af, kids);
      for (const c of node.children) this.renderNode(c, kids);
      if (kids.querySelector(':scope > .ot-item')) item.addClass('has-child-items');
    }
  }

  // строка тега или дня календаря: раскрывается как папка,
  // внутри — вложенные теги (месяцы, дни) и заметки
  renderTagNode(node: TreeNode, item: HTMLElement, row: HTMLElement): void {
    const hasKids = node.children.length > 0;
    const open = hasKids && this.plugin.isExpanded(node);
    const toggle = row.createDiv('ot-toggle');
    this.paintDisclosure(toggle, hasKids, open);
    const icon = row.createDiv('ot-icon ot-tag-icon');
    icon.setAttr('aria-label', t('zoomIn'));
    // иконка и цвет тега из Iconic, если назначены
    const custom = node.isTag ? this.plugin.tagIconFor(node.tag || '') : null;
    if (custom && custom.color) {
      row.addClass('ot-tag-colored');
      setCssVar(row, '--ot-icon-color', this.plugin.cssColor(custom.color));
    }
    // тег с подтегами — двойной значок, обычный тег — одинарный
    const fallback = node.icon || (node.children.some((c) => c.isTag) ? 'tags' : 'tag');
    if (!(custom && custom.icon && this.plugin.renderPluginIcon(icon, custom))) setIcon(icon, fallback);
    const text = row.createDiv('ot-text');
    const line = text.createDiv('ot-title-line');
    line.createDiv({ cls: 'ot-title', text: node.name });
    if (node.weekday) line.createSpan({ cls: 'ot-weekday', text: node.weekday });
    line.createSpan('ot-leader');
    line.createSpan({ cls: 'ot-count', text: String(node.count) });
    this.visible.push(node);
    if (open) {
      const kids = item.createDiv('ot-children');
      item.addClass('has-children');
      this.renderGroupChildren(node, kids);
      if (kids.querySelector(':scope > .ot-item')) item.addClass('has-child-items');
    }
  }

  renderGroupChildren(node: TreeNode, el: HTMLElement): void {
    // в месяце заметки без числа собираются под плашку «—» после дней
    const noDay: TreeNode[] = [];
    for (const c of node.children) {
      if (node.level === 'month' && !c.isCal) noDay.push(c);
      else this.renderNode(c, el);
    }
    if (noDay.length) this.renderDay({ id: node.id + '-', children: noDay, noDay: true, parent: node }, el);
  }

  // день в календаре — ветка месяца: слева плашка «13 вс», справа заметки дня;
  // первая заметка (ежедневная, если есть) стоит на одной строке с плашкой
  renderDay(node: TreeNode, parentEl: HTMLElement): void {
    const day = parentEl.createDiv('ot-day');
    day.dataset.id = node.id;
    const notes = day.createDiv('ot-day-notes');
    for (const c of node.children) this.renderNode(c, notes);
    let row = notes.querySelector(':scope > .ot-item > .ot-row');
    if (!row) {
      row = notes.createDiv('ot-day-empty');
      row.createSpan({ text: t('noNotes') });
    }
    const key = node.noDay ? '' : node.id.slice(4);
    const pill = row.createDiv('ot-day-pill');
    if (key && key === dayKey(new Date())) pill.addClass('is-today');
    if (node.noDay) {
      pill.setAttr('aria-label', t('calNoDay'));
      pill.createSpan({ cls: 'ot-day-num', text: '—' });
    } else {
      pill.createSpan({ cls: 'ot-day-num', text: String(Number(key.slice(8, 10))) });
      if (node.weekday) pill.createSpan({ cls: 'ot-weekday', text: node.weekday });
    }
  }

  // Компактная сетка: 4–6 ISO-недель, выбор дня или всей недели.
  renderMonthGrid(tree: Tree, gridHost: HTMLElement | null): void {
    const todayKey = dayKey(new Date());
    if (!this.calDay) this.calDay = todayKey;
    if (!this.calMonth) this.calMonth = this.calDay.slice(0, 7);
    const [y = new Date().getFullYear(), m = 1] = this.calMonth.split('-').map(Number);
    const lang = LANG === 'ru' ? 'ru' : 'en';
    const cap = (x: string): string => x.charAt(0).toUpperCase() + x.slice(1);
    const kidsOf = (key: string): TreeNode[] => tree.nodes.get('cal:' + key)?.children ?? [];
    const goMonth = (d: Date): void => { this.calMonth = d.getFullYear() + '-' + pad2(d.getMonth() + 1); };
    const weeks = monthGridWeeks(y, m);
    const fullDate = new Intl.DateTimeFormat(lang, { dateStyle: 'full' });
    const shortDate = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short' });
    const groupDate = new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short' });
    const rangeOf = (days: Date[]): string => {
      const first = days[0]!, last = days[6]!;
      // Keep year-crossing ranges short; the month header already supplies the year.
      if (first.getFullYear() === last.getFullYear() && typeof shortDate.formatRange === 'function')
        return shortDate.formatRange(first, last);
      return shortDate.format(first) + ' – ' + shortDate.format(last);
    };
    const weekName = (days: Date[]): string => {
      const w = isoWeek(days[0]!);
      return t('calWeek', { number: String(w.number), range: rangeOf(days) });
    };

    const host = gridHost || this.listEl;
    const wrap = host.createDiv('ot-cal-grid-wrap');
    const head = wrap.createDiv('ot-cal-head');
    const first = new Date(y, m - 1, 1);
    head.createDiv({ cls: 'ot-cal-title', text: cap(new Intl.DateTimeFormat(lang, { month: 'short' }).format(first)) + ' ' + y });
    const navBox = head.createDiv('ot-cal-navbox');
    // Native buttons support Enter/Space; after a keyboard-triggered render keep focus.
    const action = (parent: HTMLElement, cls: string, token: string, label: string,
      run: () => void, pressed?: boolean): HTMLButtonElement => {
      const b = parent.createEl('button', { cls, attr: { type: 'button', 'aria-label': label } });
      b.dataset.calControl = token;
      if (pressed !== undefined) b.setAttr('aria-pressed', String(pressed));
      b.addEventListener('click', (e) => {
        run();
        this.render();
        this.listEl.scrollTop = 0;
        if (e.detail !== 0 && this.compactCalendarViewport() &&
            (token.startsWith('day-') || token.startsWith('week-'))) {
          const notes = this.listEl.querySelector<HTMLElement>('.ot-cal-day-list');
          if (notes) this.listEl.scrollTop = notes.getBoundingClientRect().top - this.listEl.getBoundingClientRect().top;
        }
        if (e.detail === 0) {
          host.querySelector<HTMLElement>(`[data-cal-control="${token}"]`)?.focus({ preventScroll: true });
        }
      });
      return b;
    };
    const nav = (icon: string, label: string, delta: number): void => {
      const b = action(navBox, 'ot-cal-nav', icon, label, () => {
        goMonth(new Date(y, m - 1 + delta, 1));
        this.selectedId = null;
      });
      setIcon(b, icon);
    };
    nav('chevron-left', t('calPrev'), -1);
    action(navBox, 'ot-cal-today', 'today', t('calToday'), () => {
      this.calWeek = null;
      this.calDay = todayKey;
      this.calMonth = todayKey.slice(0, 7);
      this.selectedId = null;
    }).setText(t('calTodayShort'));
    nav('chevron-right', t('calNext'), 1);

    const grid = wrap.createDiv('ot-cal-grid');
    grid.createDiv({ cls: 'ot-cal-wd ot-cal-week-head', text: t('calWeekShort') });
    const wd = new Intl.DateTimeFormat(lang, { weekday: 'short' });
    for (const d of weeks[0]!) {
      grid.createDiv({ cls: 'ot-cal-wd', text: wd.format(d).replace('.', '').toUpperCase() });
    }

    for (const days of weeks) {
      const monday = dayKey(days[0]!);
      const selectedWeek = this.calWeek === monday;
      const count = days.reduce((sum, d) => sum + kidsOf(dayKey(d)).length, 0);
      const week = action(grid, 'ot-cal-week', 'week-' + monday,
        t('calWeekLabel', { week: weekName(days), count: String(count) }), () => {
          this.calWeek = monday;
          this.selectedId = null;
        }, selectedWeek);
      week.setText(String(isoWeek(days[0]!).number));
      week.toggleClass('is-selected', selectedWeek);
      for (const d of days) {
        const key = dayKey(d);
        const kids = kidsOf(key);
        const selectedDay = !this.calWeek && key === this.calDay && key.slice(0, 7) === this.calMonth;
        const cell = action(grid, 'ot-cal-cell', 'day-' + key,
          t('calDayLabel', { date: fullDate.format(d), count: String(kids.length) }), () => {
            this.calWeek = null;
            this.calDay = key;
            if (d.getMonth() !== m - 1) goMonth(d);
            this.selectedId = null;
          }, selectedDay);
        cell.createSpan({ cls: 'ot-cal-num', text: String(d.getDate()) });
        const dots = cell.createSpan('ot-cal-dots');
        if (kids.some((k) => k.isDaily)) dots.createSpan('ot-cal-dot is-daily');
        if (kids.some((k) => !k.isDaily)) dots.createSpan('ot-cal-dot is-other');
        cell.toggleClass('is-outside', d.getMonth() !== m - 1);
        cell.toggleClass('is-today', key === todayKey);
        cell.toggleClass('is-selected', selectedDay);
        cell.toggleClass('is-week-selected', selectedWeek);
      }
    }

    if (this.calWeek) {
      const days = weeks.find((row) => dayKey(row[0]!) === this.calWeek);
      if (!days) return;
      const count = days.reduce((sum, d) => sum + kidsOf(dayKey(d)).length, 0);
      const list = this.listEl.createDiv('ot-cal-day-list ot-cal-week-list');
      list.createDiv({ cls: 'ot-cal-week-summary', text: t('calWeekLabel', { week: weekName(days), count: String(count) }) });
      // Follow the existing calendar date-order setting. Within each day keep the
      // exact same order as day view (including the daily note first).
      const sort = this.plugin.settings.sortMode || 'manual';
      const ordered = /^(ctime|mtime)-asc$/.test(sort) ? days : [...days].reverse();
      for (const d of ordered) {
        const kids = kidsOf(dayKey(d));
        if (!kids.length) continue;
        list.createDiv({ cls: 'ot-cal-week-day', text: cap(groupDate.format(d)) });
        for (const c of kids) this.renderNode(c, list);
      }
      if (!count) list.createDiv({ cls: 'ot-empty', text: t('noNotes') });
      return;
    }
    const selectedDay = this.calDay || todayKey;
    if (selectedDay.slice(0, 7) !== this.calMonth) return;
    const kids = kidsOf(selectedDay);
    const list = this.listEl.createDiv('ot-cal-day-list');
    for (const c of kids) this.renderNode(c, list);
    if (!kids.length) list.createDiv({ cls: 'ot-empty', text: t('noNotes') });
  }

  rowEl(id: string): HTMLElement | null {
    const row = this.listEl ? this.listEl.querySelector<HTMLElement>(`.ot-row[data-id="${CSS.escape(id)}"]`) : null;
    return row && !row.closest('.ot-fold-out') ? row : null;
  }

  select(id: string | null, scroll: boolean | 'center' = false): void {
    this.selectedId = id;
    if (this.listEl) this.listEl.querySelectorAll<HTMLElement>('.ot-row.is-selected').forEach((r) => r.removeClass('is-selected'));
    if (id) {
      const r = this.rowEl(id);
      if (!r) return;
      r.addClass('is-selected');
      if (scroll) r.scrollIntoView({ block: scroll === 'center' ? 'center' : 'nearest' });
    }
  }

  highlightActive(): void {
    if (!this.listEl) return;
    const f = this.app.workspace.getActiveFile();
    this.activeId = f ? idOf(f) : null;
    this.listEl.querySelectorAll('.ot-row.is-active').forEach((r) => r.removeClass('is-active'));
    if (this.activeId) {
      this.listEl.querySelectorAll(`.ot-row[data-fid="${CSS.escape(this.activeId)}"]`).forEach((r) => r.addClass('is-active'));
    }
    this.markActivePath();
    this.renderZoomHeader();
  }

  // auto — вызов при открытии заметки: если её строка уже видна на экране, только выделяем, ничего не двигая
  reveal(file: TFile, auto = false): void {
    if (auto && this.listEl) {
      const fid = idOf(file);
      const box = this.listEl.getBoundingClientRect();
      const shown = Array.from(this.listEl.querySelectorAll<HTMLElement>(`.ot-row[data-fid="${CSS.escape(fid)}"]`)).find((r) => {
        const b = r.getBoundingClientRect();
        return !r.closest('.ot-fold-out') && b.height > 0 && b.top >= box.top && b.bottom <= box.bottom;
      });
      if (shown) { this.select(shown.dataset.id || null); return; }
    }
    const tree = this.currentTree();
    let n = tree.nodes.get(idOf(file));
    if (this.groupMode) {
      // первое место, где заметка стоит под тегом или днём (внутри погружения, если можно)
      const all = Array.from(tree.nodes.values()).filter((x) => x.fileId === idOf(file));
      const inZoom = (x: TreeNode): boolean => { for (let p: TreeNode | null = x; p; p = p.parent) if (p.id === this.zoomId) return true; return false; };
      n = all.find(inZoom) || all[0];
    }
    if (!n) return;
    if (this.calMode && this.calView === 'grid') {
      // плитка: переходим к месяцу и дню заметки
      const day = n.parent && n.parent.level === 'day' ? n.parent.id.slice(4) : null;
      if (!day) return;
      // Keep the selected week when revealing any of its visible notes.
      if (!this.calWeek || !dayInWeek(day, this.calWeek) ||
          !this.calMonth || !monthGridWeeks(Number(this.calMonth.slice(0, 4)), Number(this.calMonth.slice(5, 7)))
            .some((row) => dayKey(row[0]!) === this.calWeek)) {
        this.calWeek = null;
        this.calDay = day;
        this.calMonth = day.slice(0, 7);
      }
      this.render();
      this.select(n.id, 'center');
      return;
    }
    // если заметка вне текущего погружения — выходим на верх
    if (this.zoomId) {
      let inside = false;
      for (let p: TreeNode | null = n; p; p = p.parent) if (p.id === this.zoomId) { inside = true; break; }
      if (!inside) this.zoomId = null;
    }
    for (let p = n.parent; p && p.parent; p = p.parent) this.plugin.fold[p.id] = true;
    this.plugin.requestSave();
    this.render();
    this.select(n.id, 'center');
    // превью строк выше могут догрузиться и сдвинуть заметку вниз — докручиваем ещё раз
    const id = n.id;
    void this.plugin.previewsReady().then(() => {
      if (this.selectedId === id) this.select(id, 'center');
    });
  }

  selectedNode(): TreeNode | null {
    return this.selectedId && this.tree ? this.tree.nodes.get(this.selectedId) || null : null;
  }

  newNoteFromSelection(): void {
    if (this.groupMode) { void this.plugin.createNote(this.plugin.buildTree().root); return; }
    const n = this.selectedNode();
    if (!n) { void this.plugin.createNote(this.base || this.tree?.root); return; }
    if (n.isFolder) { void this.plugin.createNote(n); return; }
    void this.plugin.createNote(n.parent, n);
  }

  newFolderFromSelection(): void {
    if (this.groupMode) { void this.plugin.createFolder(this.plugin.buildTree().root); return; }
    const n = this.selectedNode();
    void this.plugin.createFolder(n || this.base || this.tree?.root);
  }

  /* ---------- события ---------- */

  bindEvents(): void {
    const list = this.listEl;
    const asElement = (target: EventTarget | null): Element | null =>
      target && typeof target === 'object' && 'closest' in target ? target as Element : null;
    const rowOf = (e: MouseEvent | DragEvent): HTMLElement | null => {
      const row = asElement(e.target)?.closest<HTMLElement>('.ot-row') || null;
      return row && !row.closest('.ot-fold-out') ? row : null;
    };
    const nodeOf = (row: HTMLElement | null): TreeNode | null =>
      (row && this.tree ? this.tree.nodes.get(row.dataset.id || '') || null : null);

    this.registerDomEvent(list, 'click', (e) => {
      const heading = asElement(e.target)?.closest<HTMLElement>('.ot-heading') || null;
      if (heading) {
        const file = this.app.vault.getAbstractFileByPath(heading.dataset.file || '');
        if (file instanceof TFile) void this.plugin.openHeading(file, Number(heading.dataset.index), Keymap.isModEvent(e));
        return;
      }
      const node = nodeOf(rowOf(e));
      if (!node) return;
      this.select(node.id);
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (t.closest('.ot-pin')) {
        e.stopPropagation();
        this.plugin.togglePin(node);
        return;
      }
      if (t.closest('.ot-add')) {
        e.stopPropagation();
        void this.plugin.createNote(node);
        return;
      }
      if (t.closest('.ot-toggle.ot-has-toggle')) {
        this.plugin.toggle(node);
        return;
      }
      // клик по маркеру (точке или значку папки) — погрузиться в эту ветку
      if (t.closest('.ot-icon') && (node.isFolder || node.isGroup || isNote(node.af))) {
        this.zoomTo(node);
        return;
      }
      if (node.isFolder || node.isGroup) {
        this.plugin.toggle(node);
        return;
      }
      if (node.af instanceof TFile) void this.app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(node.af);
    });

    this.registerDomEvent(list, 'contextmenu', (e) => {
      e.preventDefault();
      const node = nodeOf(rowOf(e));
      const menu = new Menu();
      if (node && this.groupMode) {
        this.select(node.id);
        this.fillTagModeMenu(menu, node, e);
      } else if (node) {
        this.select(node.id);
        this.plugin.fillMenu(menu, node, this, e);
      } else if (this.groupMode) {
        if (this.base && this.base.parent) {
          menu.addItem((i) => i.setTitle(t('upLevel')).setIcon('arrow-up-left').onClick(() => this.zoomOut()));
        }
        menu.addItem((i) => i.setTitle(t('showNotes')).setIcon('list-tree').onClick(() => this.setMode('tree')));
      } else {
        menu.addItem((i) => i.setTitle(t('newNote')).setIcon('file-plus')
          .onClick(() => this.plugin.createNote(this.base || this.tree?.root)));
        menu.addItem((i) => i.setTitle(t('newFolder')).setIcon('folder-plus')
          .onClick(() => this.plugin.createFolder(this.base || this.tree?.root)));
        if (this.base && this.base.parent) {
          menu.addItem((i) => i.setTitle(t('upLevel')).setIcon('arrow-up-left').onClick(() => this.zoomOut()));
        }
      }
      menu.showAtMouseEvent(e);
    });

    // перетаскивание (в дереве тегов строки не перетаскиваются)
    this.registerDomEvent(list, 'dragstart', (e) => {
      if (this.groupMode) return;
      const row = rowOf(e);
      const node = nodeOf(row);
      const dt = e.dataTransfer;
      if (!node || !row || !dt) return;
      this.dragId = node.id;
      row.addClass('is-dragging');
      dt.effectAllowed = 'copyMove';
      const af = node.af;
      if (!af) return;
      const text = af instanceof TFile ? this.app.fileManager.generateMarkdownLink(af, '') : af.path;
      dt.setData('text/plain', text);
    });

    this.registerDomEvent(list, 'dragover', (e) => {
      if (!this.dragId || !this.tree) return;
      const src = this.tree.nodes.get(this.dragId);
      if (!src) return;
      const row = rowOf(e);
      if (!row) {
        const base = this.base || this.tree.root;
        if (this.plugin.canMoveInto(src, base)) {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
          this.paintDropTarget(null, base.id, 'inside');
        } else this.clearDropMarks();
        return;
      }
      const target = nodeOf(row);
      const pos = this.dropPosition(e, row, src, target);
      if (!pos || !target) { this.clearDropMarks(); return; }
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      this.paintDropTarget(row, target.id, pos);
    });

    this.registerDomEvent(list, 'dragleave', (e) => {
      if (!e.relatedTarget || !list.contains(e.relatedTarget as Node)) {
        this.clearDropMarks();
        this.dropTarget = null;
      }
    });

    this.registerDomEvent(list, 'drop', async (e) => {
      if (!this.dragId) return;
      e.preventDefault();
      const srcId = this.dragId;
      const dt = this.dropTarget;
      this.endDrag();
      if (dt) await this.plugin.moveItem(srcId, dt.id, dt.pos);
    });

    this.registerDomEvent(list, 'dragend', () => this.endDrag());

    // клавиатура (когда фокус в дереве)
    this.registerDomEvent(list, 'keydown', (e) => {
      // Calendar controls in the non-sticky grid own their keyboard events.
      if (asElement(e.target)?.closest('.ot-cal-grid-wrap button')) return;
      const p = this.plugin;
      const node = this.selectedNode();
      if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); this.zoomOut(); return; }
      if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        if (node && (node.isFolder || node.isGroup || isNote(node.af))) this.zoomTo(node);
        return;
      }
      if (!node) {
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && this.visible.length) {
          e.preventDefault();
          const firstVisible = this.visible[0];
          if (firstVisible) this.select(firstVisible.id, true);
        }
        return;
      }
      // перестановки и переименование — только в обычном дереве
      if (this.groupMode && (e.key === 'Tab' || e.key === 'F2' || (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')))) {
        e.preventDefault();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        if (e.shiftKey) void p.outdent(node); else void p.indent(node);
        return;
      }
      if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); void p.shift(node, -1); return; }
      if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); void p.shift(node, 1); return; }

      const i = this.visible.indexOf(node);
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          if (i >= 0 && i < this.visible.length - 1) this.select(this.visible[i + 1]!.id, true);
          break;
        case 'ArrowUp':
          e.preventDefault();
          if (i > 0) this.select(this.visible[i - 1]!.id, true);
          break;
        case 'ArrowRight': {
          e.preventDefault();
          const nextVisible = this.visible[i + 1];
          if (node.children.length && !p.isExpanded(node)) p.setExpanded(node, true);
          else if (node.children.length && nextVisible) this.select(nextVisible.id, true);
          break;
        }
        case 'ArrowLeft':
          e.preventDefault();
          if (node.children.length && p.isExpanded(node)) p.setExpanded(node, false);
          else {
            let up = node.parent;
            if (up && up.isCal && up.level === 'day' && up !== this.base) up = up.parent; // день — перегородка, не строка
            if (up && up.parent && up !== this.base) this.select(up.id, true);
          }
          break;
        case 'Enter':
          e.preventDefault();
          if (node.isFolder || node.isGroup) p.toggle(node);
          else if (node.af instanceof TFile) void this.app.workspace.getLeaf(false).openFile(node.af);
          break;
        case 'F2':
          e.preventDefault();
          void p.rename(node);
          break;
      }
    });
  }

  // меню в дереве тегов: у заметки — обычное меню файла Obsidian (с пунктами других плагинов)
  fillTagModeMenu(menu: Menu, node: TreeNode, anchorEvent: MouseEvent): void {
    if (node.isGroup) {
      menu.addItem((i) => i.setTitle(t('zoomIn')).setIcon('zoom-in').onClick(() => this.zoomTo(node)));
      return;
    }
    menu.addItem((i) => i.setTitle(t('zoomIn')).setIcon('zoom-in').setSection('tree').onClick(() => this.zoomTo(node)));
    // полное файловое меню; flat — не трогаем «соседей» по дню календаря
    this.plugin.fillFileMenu(menu, node, this, { flat: true });
  }

  dropPosition(e: DragEvent, row: HTMLElement, src: TreeNode, target: TreeNode | null): DropPos | null {
    if (!target || target === src) return null;
    const r = row.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    const canInside = this.plugin.canMoveInto(src, target);
    const canSibling = !!target.parent && this.plugin.canMoveInto(src, target.parent);
    if (canInside && y >= 0.25 && y <= 0.75) return 'inside';
    if (y < 0.5) return canSibling ? 'before' : canInside ? 'inside' : null;
    // ниже раскрытого узла с детьми — значит «первым ребёнком»
    if (canInside && target.children.length && this.plugin.isExpanded(target)) return 'first';
    return canSibling ? 'after' : canInside ? 'inside' : null;
  }

  paintDropTarget(row: HTMLElement | null, id: string, pos: DropPos): void {
    if (this.dropTarget?.id === id && this.dropTarget?.pos === pos && this.dropMarkedRow === row) return;
    this.clearDropMarks();
    this.dropTarget = { id, pos };
    this.dropMarkedRow = row;
    if (row) row.addClass(pos === 'inside' ? 'drop-inside' : pos === 'before' ? 'drop-before' : 'drop-after');
    else this.listEl?.addClass('drop-root');
  }

  clearDropMarks(): void {
    this.listEl?.removeClass('drop-root');
    this.dropMarkedRow?.removeClass('drop-before', 'drop-after', 'drop-inside');
    this.dropMarkedRow = null;
    this.dropTarget = null;
  }

  endDrag(): void {
    this.dragId = null;
    this.dropTarget = null;
    this.clearDropMarks();
    if (this.listEl) this.listEl.querySelectorAll('.is-dragging').forEach((r) => r.removeClass('is-dragging'));
  }

  /* ---------- точечные обновления дерева ---------- */

  paintDisclosure(toggle: HTMLElement | null, hasKids: boolean, open: boolean): void {
    if (!toggle) return;
    if (hasKids) {
      if (!toggle.classList.contains('ot-has-toggle')) setIcon(toggle, 'chevron-right');
      toggle.addClass('ot-has-toggle');
      toggle.toggleClass('is-open', !!open);
      toggle.setAttr('aria-label', t(open ? 'otCollapseBranch' : 'otExpandBranch'));
      toggle.setAttr('aria-expanded', String(!!open));
    } else {
      toggle.empty();
      toggle.removeClass('ot-has-toggle', 'is-open');
      toggle.removeAttribute('aria-label');
      toggle.removeAttribute('aria-expanded');
    }
  }

  displayIsCurrent(): boolean {
    return !!this.tree
      && this.renderedRevision === (this.plugin.modelRevision || 0)
      && this.renderedKey === this.modelKey();
  }

  branchParts(node: TreeNode): { row: HTMLElement; item: HTMLElement; headings: boolean; open: boolean; kids: HTMLElement | null } | null {
    const row = this.rowEl(node.id);
    const item = row?.parentElement;
    if (!row || !item || !item.classList.contains('ot-item')) return null;
    const headings = !this.groupMode && this.plugin.showHeadingsFor(node, this.activeId);
    const hasKids = node.children.length > 0 || headings;
    const open = hasKids && this.plugin.isExpanded(node);
    const toggle = row.querySelector<HTMLElement>(':scope > .ot-toggle');
    const icon = row.querySelector<HTMLElement>(':scope > .ot-icon');
    this.paintDisclosure(toggle, hasKids, open);
    if (icon) {
      const hiding = !!(hasKids && !open && (icon.classList.contains('ot-bullet') || icon.classList.contains('ot-custom-icon')));
      icon.toggleClass('has-hidden', hiding);
      if (node.isFolder && icon.classList.contains('ot-folder-bullet')) {
        icon.toggleClass('is-empty', !hasKids);
      } else if (node.isFolder && !icon.classList.contains('ot-custom-icon')) {
        setIcon(icon, open ? 'folder-open' : 'folder');
      }
    }
    return { row, item, headings, open, kids: item.querySelector<HTMLElement>(':scope > .ot-children') };
  }

  updateFold(id: string): void {
    if (!this.listEl) return;
    if (!this.displayIsCurrent()) { this.render(); return; }
    const tree = this.tree;
    if (!tree) return;
    const node = tree.nodes.get(id);
    if (!node || !this.rowEl(id)) return;
    const parts = this.branchParts(node);
    if (!parts) return;
    const { item, headings, open } = parts;
    let kids = parts.kids;
    const index = this.visible.indexOf(node);
    if (index < 0) { this.render(); return; }
    if (kids?.classList.contains('ot-fold-out')) {
      if (!open) return;
      (kids as FoldableEl)._otMotion?.cancel();
      kids.remove();
      kids = null;
    }
    if (open) {
      if (kids) return;
      const box = item.createDiv('ot-children');
      item.addClass('has-children');
      const previous = this.visible;
      this.visible = [];
      try {
        if (headings && node.af instanceof TFile) this.renderHeadings(node.af, box);
        if (node.isGroup) this.renderGroupChildren(node, box);
        else for (const c of node.children) this.renderNode(c, box);
      } catch (err) {
        this.visible = previous;
        console.error('[outline-tree] branch render', err);
        this.render();
        return;
      }
      const inserted = this.visible;
      this.visible = previous.slice(0, index + 1).concat(inserted, previous.slice(index + 1));
      item.toggleClass('has-child-items', !!box.querySelector(':scope > .ot-item'));
      if (inserted.length <= 22) otFoldMotion(box, true);
    } else if (kids) {
      // Скрытые потомки сразу исключаются из клавиатурной навигации, даже пока идёт анимация.
      const box = kids;
      let end = index + 1;
      while (end < this.visible.length) {
        let parent = this.visible[end]!.parent;
        while (parent && parent !== node) parent = parent.parent;
        if (parent !== node) break;
        end++;
      }
      const selectedHidden = this.visible.slice(index + 1, end).some((n) => n.id === this.selectedId);
      this.visible.splice(index + 1, end - index - 1);
      item.removeClass('has-children', 'has-child-items');
      if (selectedHidden) this.select(id);
      if (end - index - 1 <= 22) {
        box.addClass('ot-fold-out');
        box.setAttr('aria-hidden', 'true');
        box.inert = true;
        otFoldMotion(box, false, () => { if (box.classList.contains('ot-fold-out')) box.remove(); });
      } else {
        (box as FoldableEl)._otMotion?.cancel();
        box.remove();
      }
    }
    this.markActivePath();
  }

  updateHeadingFor(id: string): void {
    if (!this.listEl || this.groupMode || !id) return;
    if (!this.displayIsCurrent()) { this.render(); return; }
    const tree = this.tree;
    if (!tree) return;
    const node = tree.nodes.get(id);
    if (!node) return;
    if (this.base === node) { this.render(); return; }
    const parts = this.branchParts(node);
    if (!parts) return;
    const { item, headings, open } = parts;
    let kids = parts.kids;
    if (kids?.classList.contains('ot-fold-out')) return;
    if (!open) {
      if (kids && node.children.length === 0) {
        (kids as FoldableEl)._otMotion?.cancel();
        kids.remove();
        item.removeClass('has-children', 'has-child-items');
      }
      return;
    }
    if (!kids) {
      kids = item.createDiv('ot-children');
      item.addClass('has-children');
    }
    const box = kids;
    box.querySelector(':scope > .ot-headings')?.remove();
    if (headings && node.af instanceof TFile) {
      this.renderHeadings(node.af, box);
      const headingsEl = box.querySelector(':scope > .ot-headings');
      if (headingsEl && box.firstChild !== headingsEl) box.insertBefore(headingsEl, box.firstChild);
    }
    if (!box.children.length) {
      box.remove();
      item.removeClass('has-children', 'has-child-items');
    }
  }

  activeFileChanged(_file: TFile | null): void {
    if (!this.listEl) return;
    if (!this.displayIsCurrent()) { this.render(); return; }
    const tree = this.tree;
    if (!tree) return;
    const previous = this.activeId;
    this.highlightActive();
    if (!this.groupMode && this.plugin.settings.headings === 'active' && previous !== this.activeId) {
      if (this.base && this.base !== tree.root && (this.base.id === previous || this.base.id === this.activeId)) {
        this.render();
        return;
      }
      if (previous) this.updateHeadingFor(previous);
      if (this.activeId) this.updateHeadingFor(this.activeId);
    }
  }
}

type FoldableEl = HTMLElement & { _otMotion?: Animation | null };

function otMotionAllowed(el: Element | null): el is HTMLElement {
  if (!el || typeof (el as HTMLElement).animate !== 'function') return false;
  const win = el.ownerDocument?.defaultView;
  return !win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
}

function otFoldMotion(box: HTMLElement, opening: boolean, onEnd?: () => void): void {
  const el = box as FoldableEl;
  const height = box.getBoundingClientRect().height;
  if (el._otMotion) { el._otMotion.cancel(); el._otMotion = null; }
  // Не анимируем большие ветки, скрытые панели и при включённом уменьшении движения.
  if (!otMotionAllowed(box) || height < 1 || height > 480) {
    box.removeClass('ot-fold-animating');
    onEnd?.();
    return;
  }
  box.addClass('ot-fold-animating');
  let animation: Animation;
  try {
    animation = box.animate(
      opening
        ? [{ height: '0px', opacity: 0.65 }, { height: height + 'px', opacity: 1 }]
        : [{ height: height + 'px', opacity: 1 }, { height: '0px', opacity: 0.55 }],
      { duration: opening ? 150 : 115, easing: 'cubic-bezier(.22,.75,.22,1)' },
    );
  } catch {
    box.removeClass('ot-fold-animating');
    onEnd?.();
    return;
  }
  el._otMotion = animation;
  animation.onfinish = () => {
    if (el._otMotion !== animation) return;
    el._otMotion = null;
    box.removeClass('ot-fold-animating');
    onEnd?.();
  };
  animation.oncancel = () => {
    if (el._otMotion !== animation) return;
    el._otMotion = null;
    box.removeClass('ot-fold-animating');
  };
}
