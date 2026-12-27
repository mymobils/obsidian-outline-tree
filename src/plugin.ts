import {
  Plugin, Notice, TFile, TFolder, TAbstractFile, WorkspaceLeaf, MarkdownView, Menu,
  PaneType, EventRef, Platform, setIcon, normalizePath, debounce, getAllTags, Keymap,
} from 'obsidian';
import type {
  CalendarKind, DateParts, DailyConfig, FileClipboard, Heading, HiddenRule, MenuInternals, MenuItemInternals,
  IconSpec, Jump, OutlineTreeSettings, PeriodicDailyConfig, PersistedData, PreviewEntry, PreviewInFlight, SortMode, Tree, TreeNode, ViewMode,
} from './types';
import { VIEW_TYPE, appOf } from './constants';
import type { DropPos, MoveOpts } from './constants';
import { t, resolveLanguage, setLanguage, LANG } from './i18n';
import {
  compileHidden, clickedFolderCrumb, clickedTag, idOf, isNote, displayName, collator, sanitizeName, cleanHeading,
  formatHotkey, errorText,
} from './utils';
import { pad2, parseDateProp, makeMoment } from './calendar';
import { promptText, confirmAction, promptName, NoteSuggestModal, FolderSuggestModal } from './modals';
import { DEFAULT_SETTINGS, OutlineTreeSettingTab } from './settings';
import { OutlineTreeView } from './view';

export default class OutlineTreePlugin extends Plugin {
  settings!: OutlineTreeSettings;
  order: Record<string, string[]> = {};
  fold: Record<string, boolean> = {};
  previewJobs = new Set<Promise<unknown>>();
  pinned = new Set<string>();
  opened = false;
  fileClipboard: FileClipboard | null = null;
  jumps: Jump[] = [];
  parentSig = new Map<string, string | null>();
  headingSigs = new Map<string, string>();
  requestSave!: () => void;
  ready = false;
  requestSync!: (() => void) & { cancel?: () => void };
  refresh!: (sync?: boolean) => void;
  cancelRefresh?: () => void;
  settingTab!: OutlineTreeSettingTab;
  syncAfterSettings?: (() => void) & { cancel?: () => void };
  syncing = false;
  syncAgain = false;
  hiddenRules: HiddenRule[] | null = null;
  modelRevision = 0;
  previews?: Map<string, PreviewEntry>;
  previewInFlight = new Map<string, PreviewInFlight>();
  tagSigs?: Map<string, string>;

  async onload() {
    const raw = (await this.loadData()) as unknown;
    const data: PersistedData = raw && typeof raw === 'object' ? raw : {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings);
    setLanguage(resolveLanguage(this.settings.language));
    // настройки «Папки как ветки» больше нет: ромбы у папок — в чистом аутлайнере
    delete this.settings.foldersAsBranches;
    // «Показывать все файлы» заменён списком «Скрывать файлы»
    if ('showAllFiles' in this.settings) {
      if (this.settings.showAllFiles && !(data.settings && 'hiddenFiles' in data.settings)) this.settings.hiddenFiles = '';
      delete this.settings.showAllFiles;
    }
    const old = this.settings.subtitle; // формат 1.0: одна строка на выбор
    if (old) {
      if (old === 'description' || old === 'auto') this.settings.subDescription = true;
      if (old === 'tags') this.settings.subTags = true;
      if (old === 'preview' || old === 'auto') this.settings.subPreview = true;
      if (old === 'auto') this.settings.previewIfNoDescription = true;
      delete this.settings.subtitle;
    }
    this.order = data.order || {};   // id контейнера -> упорядоченный список id детей
    this.fold = data.fold || {};     // id -> раскрыт ли узел
    this.previewJobs = new Set();    // превью, которые читаются прямо сейчас
    this.pinned = new Set(Array.isArray(data.pinned) ? data.pinned : []); // закреплённые заметки — вверху своей папки
    this.opened = !!data.opened;
    this.fileClipboard = null; // { mode: 'copy'|'cut', path, isFolder, name }
    // ветки с горячими клавишами: { cmd: id команды, id: узел дерева }
    this.jumps = Array.isArray(data.jumps) ? data.jumps.filter((j: Jump) => j && j.cmd && j.id) : [];
    if (!Array.isArray(data.jumps) && Array.isArray(data.slots)) {
      // версия 1.1: девять пронумерованных «быстрых веток» — сохраняем их команды, чтобы клавиши не слетели
      data.slots.forEach((id: string, i: number) => { if (id) this.jumps.push({ cmd: `slot-${i + 1}`, id }); });
    }
    this.parentSig = new Map();      // путь файла -> сырое значение parent (чтобы не перерисовывать на каждый символ)
    this.headingSigs = new Map();    // путь файла -> отпечаток показанных заголовков

    this.requestSave = debounce(() => this.persist(), 400, true);
    this.ready = false;              // true после того, как Obsidian проиндексировал хранилище
    this.requestSync = debounce(() => this.syncChildren(), 800, true);
    // Структурное обновление сразу инвалидирует модель, а DOM-отрисовку объединяет.
    // Визуальные действия больше не запускают полный перескан хранилища и синхронизацию children.
    let syncPending = false;
    const flush = debounce(() => {
      this.getViews().forEach((v) => v.render());
      this.updateNoteCrumbs();
      const needSync = syncPending;
      syncPending = false;
      if (needSync && this.ready && this.settings.syncChildren) this.requestSync();
    }, 80, true);
    this.refresh = (sync = true) => { this.modelRevision++; syncPending ||= sync; flush(); };
    const flushDebouncer = flush as unknown as { cancel?: () => void };
    this.cancelRefresh = () => { if (typeof flushDebouncer.cancel === 'function') flushDebouncer.cancel(); };

    this.registerView(VIEW_TYPE, (leaf) => new OutlineTreeView(leaf, this));
    this.addRibbonIcon('list-tree', t('viewTitle'), () => this.activateView());
    this.settingTab = new OutlineTreeSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.registerCommands();
    // клик по тегу в заметке открывает режим тегов плагина на этом теге
    type TagOrCrumb = { folder?: string; tag?: string };
    const matchTagOrCrumb = (target: EventTarget | null): TagOrCrumb | null => {
      if (!(target instanceof Element)) return null;
      // теги в самой панели плагина не перехватываем
      if (target.closest('.ot-view')) return null;
      const folder = clickedFolderCrumb(target);
      if (folder) return { folder };
      const tag = clickedTag(target);
      return tag ? { tag } : null;
    };
    const openTagOrCrumb = (m: TagOrCrumb): void => {
      if (m.folder) void this.openFolderView(m.folder);
      else if (m.tag) void this.openTagView(m.tag);
    };
    const stopEvent = (evt: Event): void => {
      evt.preventDefault();
      evt.stopPropagation();
      evt.stopImmediatePropagation();
    };
    const hasModifier = (evt: MouseEvent): boolean => evt.button !== 0 || evt.metaKey || evt.ctrlKey || evt.shiftKey || evt.altKey;

    // на мобильных Obsidian открывает поиск по touchend/mousedown ещё до click,
    // поэтому перехватываем само касание и гасим его до обработчиков Obsidian
    let touchHit: { id: number; x: number; y: number; at: number; match: TagOrCrumb } | null = null;
    let touchHandledAt = 0;
    this.registerDomEvent(window, 'touchstart', (evt) => {
      touchHit = null;
      if (evt.touches.length !== 1) return;
      const touch = evt.touches[0];
      const match = matchTagOrCrumb(evt.target);
      if (!touch || !match) return;
      touchHit = { id: touch.identifier, x: touch.clientX, y: touch.clientY, at: Date.now(), match };
    }, { capture: true, passive: true });
    this.registerDomEvent(window, 'touchmove', (evt) => {
      if (!touchHit) return;
      const id = touchHit.id;
      const t = Array.from(evt.changedTouches).find((x) => x.identifier === id)
        || Array.from(evt.touches).find((x) => x.identifier === id);
      if (!t) return;
      if (Math.hypot(t.clientX - touchHit.x, t.clientY - touchHit.y) > 10) touchHit = null;
    }, { capture: true, passive: true });
    this.registerDomEvent(window, 'touchcancel', (evt) => {
      if (!touchHit) return;
      if (Array.from(evt.changedTouches).some((t) => t.identifier === touchHit!.id)) touchHit = null;
    }, { capture: true, passive: true });
    this.registerDomEvent(window, 'touchend', (evt) => {
      const hit = touchHit;
      touchHit = null;
      if (!hit) return;
      const t = Array.from(evt.changedTouches).find((x) => x.identifier === hit.id);
      if (!t) return;
      if (Date.now() - hit.at > 600 || Math.hypot(t.clientX - hit.x, t.clientY - hit.y) > 10) return;
      stopEvent(evt);
      touchHandledAt = Date.now();
      openTagOrCrumb(hit.match);
    }, { capture: true, passive: false });

    this.registerDomEvent(window, 'click', (evt) => {
      if (hasModifier(evt)) return;
      const match = matchTagOrCrumb(evt.target);
      if (!match) return;
      stopEvent(evt);
      // синтетический click после уже обработанного касания не открываем повторно
      if (Date.now() - touchHandledAt < 700) return;
      openTagOrCrumb(match);
    }, true);

    // на Android редактор обрабатывает тег на mousedown (совместимость с touch)
    if (Platform && Platform.isMobile) {
      this.registerDomEvent(window, 'mousedown', (evt) => {
        if (hasModifier(evt)) return;
        const match = matchTagOrCrumb(evt.target);
        if (!match) return;
        stopEvent(evt);
        if (Date.now() - touchHandledAt < 700) return;
        openTagOrCrumb(match);
      }, true);
    }

    this.app.workspace.onLayoutReady(() => {
      const { vault, metadataCache, workspace } = this.app;
      this.registerEvent(vault.on('create', () => this.refresh()));
      // Iconic и Iconize сохраняют иконки в своих data.json — перерисовываем дерево
      this.registerEvent((vault as unknown as { on(name: 'raw', cb: (path: string) => void): EventRef }).on('raw', (path) => {
        if (/\/plugins\/(iconic|obsidian-icon-folder)\/data\.json$/.test(path)) this.getViews().forEach((v) => v.render());
      }));
      this.registerEvent(vault.on('delete', (af) => {
        this.remapIds(this.idMapper(af, af.path, null));
        this.clearFileCaches(af.path, af instanceof TFolder);
        this.refresh();
      }));
      this.registerEvent(vault.on('rename', (af, oldPath) => {
        this.remapIds(this.idMapper(af, oldPath, af.path));
        this.clearFileCaches(oldPath, af instanceof TFolder);
        if (this.parentSig.has(oldPath)) {
          this.parentSig.set(af.path, this.parentSig.get(oldPath) ?? null);
          this.parentSig.delete(oldPath);
        }
        this.refresh();
      }));
      this.registerEvent(metadataCache.on('changed', (file) => {
        this.updateSubtitles(file);
        const a = this.parentChanged(file);
        const b = this.headingsChanged(file);
        const byTime = /^mtime-/.test(this.settings.sortMode || '');
        const c = this.tagsChanged(file);
        // календарь: поменялась дата в свойстве или заметку изменили — она может переехать в другой день
        const d = this.getViews().some((v) => v.calMode);
        if (a || byTime || c || d) this.refresh(a);
        else if (b) this.getViews().forEach((v) => v.updateHeadingFor(idOf(file)));
      }));
      const onResolved = metadataCache.on('resolved', () => {
        metadataCache.offref(onResolved);
        this.ready = true;
        this.refresh();
      });
      this.registerEvent(onResolved);
      // на случай, если индексация закончилась раньше, чем мы подписались
      this.registerInterval(window.setTimeout(() => {
        if (!this.ready && Object.keys(metadataCache.resolvedLinks || {}).length) {
          this.ready = true;
          this.refresh();
        }
      }, 10000));
      this.registerEvent(workspace.on('file-open', (file) => {
        for (const v of this.getViews()) v.activeFileChanged(file);
        this.updateNoteCrumbs();
        if (this.settings.autoReveal && file) this.getViews().forEach((v) => v.reveal(file, true));
      }));
      this.registerEvent(workspace.on('layout-change', () => this.updateNoteCrumbs()));
      this.updateNoteCrumbs();

      if (!this.opened) {
        this.opened = true;
        this.requestSave();
        void this.activateView();
      }
    });
  }

  persist(): Promise<void> {
    return this.saveData({ settings: this.settings, order: this.order, fold: this.fold, opened: this.opened, jumps: this.jumps, pinned: Array.from(this.pinned) });
  }

  frontMatterOf(file: TFile): Record<string, unknown> | undefined {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter as unknown;
    return fm && typeof fm === 'object' ? fm as Record<string, unknown> : undefined;
  }

  frontMatterValue(file: TFile, key: string): unknown {
    const fm = this.frontMatterOf(file);
    return fm ? fm[key] : undefined;
  }

  saveSettings(): void {
    this.requestSave();
    this.parentSig.clear();
    this.modelRevision++;
    this.getViews().forEach((v) => v.render());
    this.updateNoteCrumbs();
    // синхронизацию после правки настроек откладываем, чтобы не переписывать заметки на каждую набранную букву
    this.requestSyncAfterSettings();
  }

  requestSyncAfterSettings(): void {
    if (!this.syncAfterSettings) {
      this.syncAfterSettings = debounce(() => {
        if (this.ready && this.settings.syncChildren) void this.syncChildren();
      }, 3000, true);
    }
    this.syncAfterSettings();
  }

  getViews(): OutlineTreeView[] {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE)
      .map((l) => l.view)
      .filter((v): v is OutlineTreeView => v instanceof OutlineTreeView);
  }

  async activateView(): Promise<WorkspaceLeaf> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | undefined = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      const left = workspace.getLeftLeaf(false);
      if (!left) throw new Error('No sidebar leaf available');
      await left.setViewState({ type: VIEW_TYPE, active: true });
      leaf = left;
    }
    void workspace.revealLeaf(leaf);
    return leaf;
  }

  // открыть вид «Теги» и погрузиться в нажатый тег
  async openTagView(rawTag: string): Promise<void> {
    const tag = String(rawTag || '').replace(/^#+/, '').replace(/\/+$/, '').trim();
    if (!tag) return;
    const leaf = await this.activateView();
    const view = leaf && leaf.view;
    if (!(view instanceof OutlineTreeView)) return;
    view.setMode('tags');
    const node = this.buildTagTree().nodes.get('tag:' + tag.toLowerCase());
    if (node) view.zoomTo(node);
    else view.zoomTo(null);
  }

  // открыть вид «Заметки» и погрузиться в выбранную папку
  async openFolderView(rawPath: string): Promise<void> {
    const path = normalizePath(String(rawPath || '').trim());
    if (!path) return;
    const leaf = await this.activateView();
    const view = leaf && leaf.view;
    if (!(view instanceof OutlineTreeView)) return;
    view.setMode('tree');
    const node = this.buildTree().nodes.get('folder:' + path);
    if (node) view.zoomTo(node);
  }

  registerCommands(): void {
    const onActive = (fn: (n: TreeNode) => unknown) => (checking: boolean) => {
      const f = this.app.workspace.getActiveFile();
      if (!f) return false;
      if (checking) return true;
      const n = this.buildTree().nodes.get(idOf(f));
      if (n) fn(n);
      return true;
    };
    this.addCommand({ id: 'open', name: t('cmdOpen'), callback: () => this.activateView() });
    // переключение вида, как кнопки в шапке; календарь второй раз — созданные ⇄ изменённые
    this.addCommand({
      id: 'toggle-pure-outliner', name: t('cmdTogglePure'),
      callback: () => {
        this.settings.pureOutliner = !this.settings.pureOutliner;
        this.requestSave();
        this.modelRevision++;
        this.getViews().forEach((v) => v.render());
      },
    });
    const modeCommands: [string, ViewMode, string][] = [['show-notes', 'tree', 'cmdShowNotes'], ['show-tags', 'tags', 'cmdShowTags'], ['show-calendar', 'calendar', 'cmdShowCalendar']];
    for (const [id, mode, name] of modeCommands) {
      this.addCommand({
        id, name: t(name),
        callback: async () => {
          const leaf = await this.activateView();
          if (leaf.view instanceof OutlineTreeView) leaf.view.setMode(mode);
        },
      });
    }
    for (const j of this.jumps) this.registerJumpCommand(j);
    this.addCommand({
      id: 'toggle-pin', name: t('cmdTogglePin'),
      checkCallback: onActive((n) => this.togglePin(n)),
    });
    this.addCommand({
      id: 'assign-hotkey', name: t('cmdAssignHotkey'),
      checkCallback: onActive((n) => this.assignHotkey(n)),
    });
    this.addCommand({
      id: 'reveal', name: t('cmdReveal'),
      checkCallback: onActive(async (n) => {
        const leaf = await this.activateView();
        if (leaf.view instanceof OutlineTreeView && n.af instanceof TFile) leaf.view.reveal(n.af);
      }),
    });
    this.addCommand({
      id: 'zoom-in', name: t('cmdZoomIn'),
      checkCallback: onActive(async (n) => {
        const leaf = await this.activateView();
        if (leaf.view instanceof OutlineTreeView) leaf.view.zoomTo(n);
      }),
    });
    this.addCommand({
      id: 'zoom-out', name: t('cmdZoomOut'),
      callback: () => this.getViews().forEach((v) => v.zoomOut()),
    });
    this.addCommand({
      id: 'zoom-home', name: t('cmdZoomHome'),
      callback: () => this.getViews().forEach((v) => v.zoomTo(null)),
    });
    this.addCommand({ id: 'new-sub-note', name: t('cmdNewSub'), checkCallback: onActive((n) => this.createNote(n)) });
    this.addCommand({ id: 'new-sibling-note', name: t('cmdNewSibling'), checkCallback: onActive((n) => this.createNote(n.parent, n)) });
    this.addCommand({ id: 'set-parent', name: t('cmdSetParent'), checkCallback: onActive((n) => this.pickParent(n)) });
    this.addCommand({ id: 'detach', name: t('cmdDetach'), checkCallback: onActive((n) => this.outdent(n)) });
    this.addCommand({ id: 'indent', name: t('cmdIndent'), checkCallback: onActive((n) => this.indent(n)) });
    this.addCommand({ id: 'move-up', name: t('cmdMoveUp'), checkCallback: onActive((n) => this.shift(n, -1)) });
    this.addCommand({ id: 'move-down', name: t('cmdMoveDown'), checkCallback: onActive((n) => this.shift(n, 1)) });
    // файловый менеджер: команды для активной заметки/папки
    this.addCommand({ id: 'file-copy', name: t('cmdCopyFile'), checkCallback: onActive((n) => this.copyNode(n)) });
    this.addCommand({ id: 'file-cut', name: t('cmdCutFile'), checkCallback: onActive((n) => this.cutNode(n)) });
    this.addCommand({ id: 'file-duplicate', name: t('cmdDuplicateFile'), checkCallback: onActive((n) => this.duplicate(n)) });
    this.addCommand({ id: 'file-copy-path', name: t('cmdCopyPath'), checkCallback: onActive((n) => this.copyPath(n)) });
    this.addCommand({ id: 'file-paste', name: t('cmdPasteFile'), callback: () => this.pasteIntoFolder() });
  }

  /* ---------- связь с родителем ---------- */

  rawParent(file: TFile): string {
    let v = this.frontMatterValue(file, this.settings.parentKey);
    if (Array.isArray(v)) v = (v as unknown[])[0];
    return typeof v === 'string' ? v : '';
  }

  parentChanged(file: TAbstractFile): boolean {
    if (!isNote(file)) return false;
    const now = this.rawParent(file);
    const before = this.parentSig.get(file.path);
    this.parentSig.set(file.path, now);
    return before === undefined ? now !== '' : before !== now;
  }

  resolveParent(file: TFile, raw = this.rawParent(file)): TFile | null {
    let s = raw.trim();
    if (!s) return null;
    const m = s.match(/^\[\[(.+?)\]\]$/);
    if (m) s = m[1]!;
    s = (s.split('|')[0] || '').split('#')[0]!.trim();
    if (!s) return null;
    const dest = this.app.metadataCache.getFirstLinkpathDest(s, file.path);
    return dest instanceof TFile && dest.extension === 'md' && dest !== file ? dest : null;
  }

  async setParent(file: TFile, parentFile: TFile | null): Promise<void> {
    const key = this.settings.parentKey;
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      if (parentFile) fm[key] = '[[' + this.app.metadataCache.fileToLinktext(parentFile, file.path, true) + ']]';
      else delete fm[key];
    });
    if (parentFile && this.settings.addLinkInParent) await this.appendChildLink(parentFile, file);
  }

  async appendChildLink(parentFile: TFile, child: TFile): Promise<void> {
    const link = '[[' + this.app.metadataCache.fileToLinktext(child, parentFile.path, true) + ']]';
    await this.app.vault.process(parentFile, (data) => {
      if (data.includes(link)) return data;
      const body = data.replace(/\s+$/, '');
      return (body ? body + '\n' : '') + '- ' + link + '\n';
    });
  }

  // Приводит свойство children у каждой заметки к фактическому списку её подзаметок (в порядке дерева).
  // Чужое свойство с тем же именем не трогаем: удаляем его, только если там одни вики-ссылки.
  async syncChildren(): Promise<void> {
    const key = this.settings.childrenKey;
    if (!this.settings.syncChildren || !key || key === this.settings.parentKey) return;
    if (this.syncing) { this.syncAgain = true; return; }
    this.syncing = true;
    try {
      // свойство children всегда в ручном порядке — смена сортировки на экране не переписывает заметки
      const tree = this.buildTree(true);
      for (const node of tree.nodes.values()) {
        if (!isNote(node.af)) continue;
        const file = node.af;
        const want: string[] = [];
        for (const c of node.children) {
          if (!isNote(c.af)) continue;
          want.push('[[' + this.app.metadataCache.fileToLinktext(c.af, file.path, true) + ']]');
        }
        const fm = this.frontMatterOf(file);
        const has = !!fm && Object.prototype.hasOwnProperty.call(fm, key);
        const cur = fm ? fm[key] : undefined;
        const curList: unknown[] = Array.isArray(cur) ? cur as unknown[] : typeof cur === 'string' && cur ? [cur] : [];
        const onlyLinks = (!has || cur == null || typeof cur === 'string' || Array.isArray(cur))
          && curList.every((v) => typeof v === 'string' && /^\s*\[\[[^\]]+\]\]\s*$/.test(v));

        if (!want.length) {
          if (!has || !onlyLinks) continue;
        } else if (curList.length === want.length && curList.every((v, i) => v === want[i])) {
          continue;
        } else if (has && !onlyLinks) {
          continue; // там что-то своё — не затираем
        }
        try {
          const expected = JSON.stringify(cur);
          await this.app.fileManager.processFrontMatter(file, (f: Record<string, unknown>) => {
            if (Object.prototype.hasOwnProperty.call(f, key) !== has || JSON.stringify(f[key]) !== expected) return;
            if (want.length) f[key] = want;
            else delete f[key];
          });
        } catch (err) {
          console.error('[outline-tree] children sync', file.path, err);
        }
      }
    } finally {
      this.syncing = false;
      if (this.syncAgain) { this.syncAgain = false; this.requestSync(); }
    }
  }

  /* ---------- быстрые ветки (горячие клавиши) ---------- */

  slotLabel(id: string): string {
    const af = this.app.vault.getAbstractFileByPath(id.replace(/^(folder|file):/, ''));
    return af ? displayName(af) : id.replace(/^(folder|file):/, '');
  }

  toggleAutoReveal(): void {
    this.settings.autoReveal = !this.settings.autoReveal;
    this.requestSave();
    this.getViews().forEach((v) => v.updateAutoRevealButton());
    const f = this.app.workspace.getActiveFile();
    if (this.settings.autoReveal && f) this.getViews().forEach((v) => v.reveal(f));
  }

  setSortMode(mode: SortMode): void {
    this.settings.sortMode = mode;
    this.requestSave();
    this.getViews().forEach((v) => v.updateSortButton());
    this.refresh(false);
  }

  isPinned(id: string): boolean {
    return this.pinned.has(id);
  }

  togglePin(node: TreeNode): void {
    if (!node || !isNote(node.af)) return;
    if (this.pinned.has(node.id)) this.pinned.delete(node.id);
    else this.pinned.add(node.id);
    this.requestSave();
    this.refresh();
  }

  jumpFor(id: string): Jump | null {
    return this.jumps.find((j) => j.id === id) || null;
  }

  jumpName(j: Jump): string {
    return t('cmdJump', { name: this.slotLabel(j.id) });
  }

  // команда «Перейти: …» для ветки; повторный вызов обновляет название (после переименования)
  registerJumpCommand(j: Jump): void {
    this.addCommand({ id: j.cmd, name: this.jumpName(j), callback: () => this.goJump(j.cmd) });
  }

  unregisterJumpCommand(j: Jump): void {
    if (typeof this.removeCommand === 'function') this.removeCommand(j.cmd);
    else if (appOf(this.app).commands && typeof appOf(this.app).commands!.removeCommand === 'function') {
      appOf(this.app).commands!.removeCommand!(this.manifest.id + ':' + j.cmd);
    }
  }

  // текущее сочетание клавиш команды, если оно задано
  hotkeyText(cmd: string): string {
    const hm = appOf(this.app).hotkeyManager;
    if (!hm) return '';
    const full = this.manifest.id + ':' + cmd;
    let keys = typeof hm.getHotkeys === 'function' ? hm.getHotkeys(full) : null;
    if (!keys || !keys.length) keys = typeof hm.getDefaultHotkeys === 'function' ? hm.getDefaultHotkeys(full) : null;
    return keys && keys.length ? formatHotkey(keys[0]) : '';
  }

  assignHotkey(node: TreeNode): void {
    if (!node || !(node.isFolder || isNote(node.af))) return;
    let j = this.jumpFor(node.id);
    if (!j) {
      j = { cmd: 'jump-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), id: node.id };
      this.jumps.push(j);
      this.registerJumpCommand(j);
      this.requestSave();
      this.refresh();
      this.redrawSettings();
    }
    this.openHotkeySettings(j);
  }

  removeJump(id: string): void {
    const j = this.jumpFor(id);
    if (!j) return;
    this.jumps = this.jumps.filter((x) => x !== j);
    this.unregisterJumpCommand(j);
    this.requestSave();
    this.refresh();
    this.redrawSettings();
  }

  // открывает «Настройки → Горячие клавиши» сразу с поиском по команде ветки
  openHotkeySettings(j: Jump): void {
    const name = this.jumpName(j);
    const setting = appOf(this.app).setting!;
    try {
      setting.open();
      setting.openTabById('hotkeys');
      const tab = setting.activeTab;
      if (!tab || !tab.searchComponent) throw new Error('no hotkeys tab');
      tab.searchComponent.setValue(name);
      if (typeof tab.updateHotkeyVisibility === 'function') tab.updateHotkeyVisibility();
      new Notice(t('hotkeyHint', { name }), 8000);
    } catch {
      new Notice(t('hotkeyManual', { name }), 10000);
    }
  }

  redrawSettings(): void {
    const tab = this.settingTab;
    if (tab && tab.containerEl && tab.containerEl.isConnected) tab.redraw();
  }

  async goJump(cmd: string): Promise<void> {
    const j = this.jumps.find((x) => x.cmd === cmd);
    if (!j) return;
    const node = this.buildTree().nodes.get(j.id);
    if (!node) { new Notice(t('slotGone')); return; }
    const leaf = await this.activateView();
    if (leaf.view instanceof OutlineTreeView) {
      leaf.view.setMode('tree');
      leaf.view.zoomTo(node);
    }
    if (isNote(node.af)) await this.app.workspace.getLeaf(false).openFile(node.af);
  }

  /* ---------- строка под названием: описание, теги, превью ---------- */

  descriptionOf(file: TFile): string {
    let v = this.frontMatterValue(file, this.settings.descriptionKey);
    if (Array.isArray(v)) v = (v as unknown[]).join(', ');
    return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
  }

  tagsOf(file: TFile): string[] {
    const cache = this.app.metadataCache.getFileCache(file);
    if (!cache) return [];
    return Array.from(new Set(getAllTags(cache) || []));
  }

  // первые строки текста без свойств, заголовков и разметки
  // превью из кэша без ожидания; undefined — ещё не читали или файл изменился
  cachedPreview(file: TFile): string | undefined {
    const hit = this.previews && this.previews.get(file.path);
    const max = Math.max(20, Number(this.settings.previewLength) || 120);
    return hit && file.stat && hit.mtime === file.stat.mtime && hit.max === max ? hit.text : undefined;
  }

  // дождаться превью, которые сейчас читаются (их появление меняет высоту строк)
  previewsReady(): Promise<unknown[]> {
    return Promise.all(Array.from(this.previewJobs));
  }

  async previewOf(file: TFile): Promise<string> {
    if (!this.previews) this.previews = new Map();
    if (!this.previewInFlight) this.previewInFlight = new Map();
    const path = file.path;
    const mtime = file.stat.mtime;
    const max = Math.max(20, Number(this.settings.previewLength) || 120);
    const hit = this.previews.get(path);
    if (hit && hit.mtime === mtime && hit.max === max) return hit.text;
    const pending = this.previewInFlight.get(path);
    if (pending && pending.mtime === mtime && pending.max === max) return pending.promise;
    const task = (async () => {
      let data = await this.app.vault.cachedRead(file);
      const cache = this.app.metadataCache.getFileCache(file);
      if (cache && cache.frontmatterPosition) data = data.split('\n').slice(cache.frontmatterPosition.end.line + 1).join('\n');
      else data = data.replace(/^---\n[\s\S]*?\n---\n?/, '');
      const text = data
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/%%[\s\S]*?%%/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/!\[\[[^\]]*\]\]/g, ' ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/^\s*#{1,6}\s+.*$/gm, ' ')
        .replace(/^\s*>\s?\[![^\]]*\][+-]?/gm, ' ')
        .replace(/^\s*([-*+]|\d+\.)\s+(\[.\]\s+)?/gm, '')
        .replace(/^\s*>\s?/gm, '');
      const clean = cleanHeading(text).replace(/\s+/g, ' ').replace(/\s+([.,;:!?…])/g, '$1').trim();
      const out = clean.length > max ? clean.slice(0, max).replace(/\s+\S*$/, '') + '…' : clean;
      if (file.path === path && file.stat.mtime === mtime && (Math.max(20, Number(this.settings.previewLength) || 120) === max)) {
        this.previews!.set(path, { mtime, max, text: out });
      }
      return out;
    })();
    const entry: PreviewInFlight = { mtime, max, promise: task };
    this.previewInFlight.set(path, entry);
    try {
      return await task;
    } finally {
      if (this.previewInFlight.get(path) === entry) this.previewInFlight.delete(path);
    }
  }

  hasSubtitle(): boolean {
    const st = this.settings;
    return st.subDescription || st.subTags || st.subPreview;
  }

  // под названием может быть сразу несколько строк: описание, начало текста, теги
  fillSubtitle(el: HTMLElement, file: TFile): void {
    const st = this.settings;
    // класс has-sub на строке вместо селектора-родителя в CSS: так дешевле для перерисовки
    const sync = () => {
      const empty = !el.querySelector(':scope > :not(.is-empty)');
      el.toggleClass('is-empty', empty);
      const row = el.closest('.ot-row');
      if (row) row.toggleClass('has-sub', !empty);
    };
    el.empty();
    const desc = st.subDescription ? this.descriptionOf(file) : '';
    if (desc) el.createDiv({ cls: 'ot-subtitle ot-desc', text: desc });
    if (st.subPreview && !(st.previewIfNoDescription && this.descriptionOf(file))) {
      const pe = el.createDiv('ot-subtitle ot-preview is-empty');
      const known = this.cachedPreview(file);
      if (known !== undefined) {
        // уже читали — ставим сразу, чтобы высота строк не менялась после отрисовки
        pe.setText(known);
        pe.toggleClass('is-empty', !known);
      } else {
        const job = (async () => {
          try {
            const t = await this.previewOf(file);
            if (pe.parentElement !== el || !el.isConnected) return;
            pe.setText(t || '');
            pe.toggleClass('is-empty', !t);
            sync();
          } catch {
            // файл могли удалить, пока читали — просто не показываем превью
          }
        })();
        this.previewJobs.add(job);
        void job.then(() => this.previewJobs.delete(job));
      }
    }
    if (st.subTags) {
      const tags = this.tagsOf(file);
      if (tags.length) {
        const te = el.createDiv('ot-tags');
        for (const t of tags) te.createSpan({ cls: 'ot-tag', text: t });
      }
    }
    sync();
  }

  // после правки заметки обновляем только её строку, без перерисовки дерева
  updateSubtitles(file: TFile): void {
    if (!this.hasSubtitle()) return;
    for (const v of this.getViews()) {
      if (!v.listEl) continue;
      v.listEl.querySelectorAll<HTMLElement>(`.ot-sub[data-path="${CSS.escape(file.path)}"]`).forEach((el) => {
        if (!el.closest('.ot-fold-out')) this.fillSubtitle(el, file);
      });
    }
  }

  /* ---------- иконки из других плагинов ---------- */

  // Иконку назначают в Iconic или Iconize (пункт «Change icon» в меню правой кнопки);
  // дерево только читает их данные. Возвращает { icon, color, source } или null.
  iconFor(af: TAbstractFile | undefined): IconSpec | null {
    // в чистом аутлайнере значки из других плагинов не берём (их настройки не трогаем)
    if (this.settings.pureOutliner) return null;
    const plugins = appOf(this.app).plugins?.plugins;
    if (!plugins || !af) return null;
    const iconic = plugins.iconic;
    if (iconic && typeof iconic.getFileItem === 'function') {
      try {
        const item = iconic.getFileItem(af.path);
        const rules = iconic.ruleManager;
        const ruled = rules && typeof rules.checkRuling === 'function'
          ? rules.checkRuling(af instanceof TFolder ? 'folder' : 'file', af.path)
          : null;
        const r = ruled || item;
        if (r && (r.icon || r.color)) return { icon: r.icon || null, color: r.color || null, source: 'iconic' };
      } catch {
        // у Iconic поменялось устройство — просто не показываем его иконки
      }
    }
    const iconize = plugins['obsidian-icon-folder'];
    if (iconize && typeof iconize.getData === 'function') {
      try {
        const v = iconize.getData()[af.path];
        const name = typeof v === 'string' ? v : v?.iconName || null;
        const color = v && typeof v === 'object' ? v.iconColor || null : null;
        if (name || color) return { icon: name || null, color, source: 'iconize' };
      } catch {
        // то же для Iconize
      }
    }
    return null;
  }

  // иконка тега из Iconic (ключ — имя тега без #)
  tagIconFor(tag: string): IconSpec | null {
    if (this.settings.pureOutliner) return null;
    const iconic = appOf(this.app).plugins?.plugins?.iconic;
    const map = iconic && iconic.settings && iconic.settings.tagIcons;
    if (!map || !tag) return null;
    let v = map[tag];
    if (!v) {
      const low = tag.toLowerCase();
      const key = Object.keys(map).find((k) => k.toLowerCase() === low);
      v = key ? map[key] : undefined;
    }
    return v && (v.icon || v.color) ? { icon: v.icon || null, color: v.color || null, source: 'iconic' } : null;
  }

  // Iconize хранит lucide-иконки как «LiFolderOpen» -> «lucide-folder-open»
  iconName(spec: IconSpec): string {
    const name = spec.icon || '';
    if (spec.source === 'iconize' && /^Li[A-Z0-9]/.test(name)) {
      return 'lucide-' + name.slice(2)
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
        .replace(/([a-zA-Z])([0-9])/g, '$1-$2')
        .toLowerCase();
    }
    return name;
  }

  // цвета палитры Obsidian («red», «blue»…) берём из темы, остальное (hex, rgb) — как есть
  cssColor(color: string): string {
    const named = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'];
    if (named.includes(color)) return `var(--color-${color})`;
    if (color === 'gray' || color === 'grey') return 'var(--text-muted)';
    return color;
  }

  renderPluginIcon(el: HTMLElement, spec: IconSpec): boolean {
    el.empty();
    setIcon(el, this.iconName(spec));
    if (el.querySelector('svg')) return true;
    // Iconize: иконка из другого набора — берём её SVG через его API
    const iconize = appOf(this.app).plugins?.plugins?.['obsidian-icon-folder'];
    if (spec.source === 'iconize' && iconize && iconize.api && typeof iconize.api.getIconByName === 'function') {
      try {
        const found = iconize.api.getIconByName(spec.icon);
        const svgText = found && (found.svgElement || found.svgContent);
        if (typeof svgText === 'string') {
          const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
          const svg = doc.documentElement;
          if (svg && svg.nodeName.toLowerCase() === 'svg') {
            el.appendChild(el.ownerDocument.importNode(svg, true));
            return true;
          }
        }
      } catch {
        // не получилось — покажем обычный маркер
      }
    }
    // эмодзи вместо иконки
    if (spec.icon && Array.from(spec.icon).length <= 4 && !/^[\w-]+$/.test(spec.icon)) {
      el.setText(spec.icon);
      el.addClass('ot-emoji');
      return true;
    }
    return false;
  }

  /* ---------- заголовки-засечки ---------- */

  headingsOf(file: TFile): Heading[] {
    const cache = this.app.metadataCache.getFileCache(file);
    return (cache && cache.headings) || [];
  }

  headingSig(file: TFile): string {
    return this.headingsOf(file).map((h) => h.level + ':' + h.heading).join('\n');
  }

  showHeadingsFor(node: TreeNode, activeId: string | null): boolean {
    if (!node || !isNote(node.af)) return false;
    const mode = this.settings.headings;
    if (mode === 'none') return false;
    if (mode === 'active' && node.id !== activeId) return false;
    return this.headingsOf(node.af).length > 0;
  }

  // набор тегов заметки поменялся — дерево тегов нужно перестроить (если оно где-то открыто)
  tagsChanged(file: TFile): boolean {
    if (!this.tagSigs) this.tagSigs = new Map();
    const sig = this.tagsOf(file).join('|');
    const before = this.tagSigs.has(file.path) ? this.tagSigs.get(file.path) : '';
    this.tagSigs.set(file.path, sig);
    if (before === sig) return false;
    return this.getViews().some((v) => v.tagMode);
  }

  // перерисовываем дерево, только если у показанной заметки поменялся набор заголовков
  headingsChanged(file: TFile): boolean {
    if (!isNote(file) || this.settings.headings === 'none') return false;
    if (this.settings.headings === 'active' && this.app.workspace.getActiveFile() !== file) return false;
    const sig = this.headingSig(file);
    const before = this.headingSigs.get(file.path);
    this.headingSigs.set(file.path, sig);
    return before === undefined ? sig !== '' : before !== sig;
  }

  async openHeading(file: TFile, index: number, newLeaf: PaneType | boolean): Promise<void> {
    const h = this.headingsOf(file)[index];
    if (!h) return;
    const line = h.position.start.line;
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = null;
    if (!newLeaf) {
      const recent = workspace.getMostRecentLeaf && workspace.getMostRecentLeaf();
      if (recent && recent.view instanceof MarkdownView && recent.view.file === file) leaf = recent;
      else leaf = workspace.getLeavesOfType('markdown').find((l) => l.view instanceof MarkdownView && l.view.file === file) || null;
    }
    if (!leaf) leaf = workspace.getLeaf(newLeaf || false);
    if (!(leaf.view instanceof MarkdownView) || leaf.view.file !== file) await leaf.openFile(file);
    workspace.setActiveLeaf(leaf, { focus: true });
    const view = leaf.view;
    if (view instanceof MarkdownView) {
      view.setEphemeralState({ line });
      if (view.getMode() === 'source') {
        const pos = { line, ch: 0 };
        view.editor.setCursor(pos);
        view.editor.scrollIntoView({ from: pos, to: pos }, true);
      }
    }
  }

  /* ---------- цепочка родителей над заметкой ---------- */

  ancestorsOf(file: TFile): TFile[] {
    const chain = [];
    const seen = new Set([file]);
    let p = this.resolveParent(file);
    while (p && !seen.has(p)) {
      chain.unshift(p);
      seen.add(p);
      p = this.resolveParent(p);
    }
    return chain;
  }

  updateNoteCrumbs(): void {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      if (view.contentEl.parentElement !== view.containerEl) continue;
      let bar: HTMLElement | null = null;
      for (const c of Array.from(view.containerEl.children)) if (c.classList.contains('ot-note-crumbs')) bar = c as HTMLElement;
      const file = view.file;
      if (!file) continue;
      const chain = this.settings.noteBreadcrumbs ? this.ancestorsOf(file) : [];
      if (!chain.length) {
        if (bar) bar.remove();
        continue;
      }
      const sig = chain.map((f) => f.path).join('|') + '>' + file.path;
      if (bar && bar.dataset.sig === sig) continue;
      if (!bar) {
        bar = view.containerEl.createDiv('ot-note-crumbs');
        view.containerEl.insertBefore(bar, view.contentEl);
      }
      bar.empty();
      bar.dataset.sig = sig;
      const icon = bar.createSpan('ot-note-crumbs-icon');
      setIcon(icon, 'list-tree');
      for (const f of chain) {
        const a = bar.createSpan({ cls: 'ot-note-crumb', text: f.basename });
        a.addEventListener('click', (e) => {
          if (Keymap.isModEvent(e)) void this.app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(f);
          else void leaf.openFile(f);
        });
        bar.createSpan({ cls: 'ot-crumb-sep', text: '›' });
      }
      bar.createSpan({ cls: 'ot-note-crumb is-current', text: file.basename });
    }
  }

  onunload(): void {
    this.cancelRefresh?.();
    if (typeof this.requestSync?.cancel === 'function') this.requestSync.cancel();
    if (typeof this.syncAfterSettings?.cancel === 'function') this.syncAfterSettings.cancel();
    activeDocument.querySelectorAll('.ot-note-crumbs').forEach((el) => el.remove());
  }

  clearFileCaches(path: string, isFolder: boolean): void {
    const match = (key: string): boolean => key === path || (isFolder && key.startsWith(path + '/'));
    for (const map of [this.previews, this.previewInFlight, this.headingSigs, this.tagSigs]) {
      if (!map) continue;
      if (!isFolder) map.delete(path);
      else for (const key of map.keys()) if (match(key)) map.delete(key);
    }
  }

  /* ---------- модель дерева ---------- */

  // файл скрыт настройкой «Скрывать файлы»; папки всегда видны
  isHidden(af: TAbstractFile): boolean {
    if (!(af instanceof TFile)) return false;
    if (!this.hiddenRules) this.hiddenRules = compileHidden(this.settings.hiddenFiles);
    return this.hiddenRules.some((r) => r(af));
  }

  // Дерево тегов: вложенные теги (#проект/книга) — ветки, под тегом — заметки с ним.
  // Если родитель заметки (свойство parent) тоже с этим тегом, заметка стоит под ним.
  buildTagTree(mainTree: Tree | null = null): Tree {
    const root: TreeNode = { id: 'tags:/', isTag: true, isGroup: true, tag: '', name: '', children: [], parent: null, files: [] };
    const nodes = new Map<string, TreeNode>([[root.id, root]]);
    const tagNode = (tag: string): TreeNode => {
      const id = 'tag:' + tag.toLowerCase();
      let n = nodes.get(id);
      if (n) return n;
      const cut = tag.lastIndexOf('/');
      const parent = cut > 0 ? tagNode(tag.slice(0, cut)) : root;
      n = { id, isTag: true, isGroup: true, tag, name: cut > 0 ? tag.slice(cut + 1) : tag, children: [], parent, files: [] };
      parent.children.push(n);
      nodes.set(id, n);
      return n;
    };
    if (!this.tagSigs) this.tagSigs = new Map();
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (this.isHidden(f)) continue;
      const seen = new Set();
      const raws = this.tagsOf(f);
      this.tagSigs.set(f.path, raws.join('|'));
      for (const raw of raws) {
        const tag = raw.replace(/^#/, '').replace(/\/+$/, '');
        if (!tag || seen.has(tag.toLowerCase())) continue;
        seen.add(tag.toLowerCase());
        tagNode(tag).files!.push(f);
      }
    }
    const main = mainTree || this.buildTree(true);
    const tagList = Array.from(nodes.values());
    for (const tn of tagList) {
      if (!tn.files || !tn.files.length) continue;
      const own = new Map<string, TreeNode>();
      for (const f of tn.files) {
        const n: TreeNode = { id: tn.id + '|' + idOf(f), fileId: idOf(f), af: f, children: [], parent: null };
        own.set(f.path, n);
        nodes.set(n.id, n);
      }
      for (const f of tn.files) {
        const n = own.get(f.path);
        if (!n) continue;
        let up: TreeNode | null | undefined = main.nodes.get(idOf(f));
        up = up && up.parent;
        while (up && !up.isFolder && !(up.af && own.has(up.af.path))) up = up.parent;
        const host = up && !up.isFolder && up.af ? own.get(up.af.path) || tn : tn;
        n.parent = host;
        host.children.push(n);
      }
    }
    // число заметок под тегом вместе с вложенными тегами
    const countOf = (tn: TreeNode): Set<string> => {
      const set = new Set((tn.files || []).map((f) => f.path));
      for (const c of tn.children) if (c.isTag) countOf(c).forEach((p) => set.add(p));
      tn.count = set.size;
      return set;
    };
    countOf(root);
    for (const n of nodes.values()) if (n.children.length > 1) this.sortTagChildren(n);
    return { root, nodes };
  }

  // Календарь: год › месяц › день, в дне — заметки, созданные (ctime) или изменённые (mtime) в этот день
  // daily = true — только ежедневные заметки, по дате из их имени
  buildCalendarTree(kind: CalendarKind = 'ctime', daily = false): Tree {
    const key = kind === 'mtime' ? 'mtime' : 'ctime';
    const root: TreeNode = { id: 'cal:/', isGroup: true, isCal: true, level: 'root', name: '', children: [], parent: null };
    const nodes = new Map<string, TreeNode>([[root.id, root]]);
    const lang = LANG === 'ru' ? 'ru' : 'en';
    const monthFmt = new Intl.DateTimeFormat(lang, { month: 'long' });
    const dayFmt = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long' });
    const wdFmt = new Intl.DateTimeFormat(lang, { weekday: 'short' });
    const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
    const group = (id: string, parent: TreeNode, level: TreeNode['level'], name: string, icon: string, extra?: Partial<TreeNode>): TreeNode => {
      let n = nodes.get(id);
      if (n) return n;
      n = Object.assign({ id, isGroup: true, isCal: true, level, name, icon, children: [], parent, count: 0 }, extra);
      parent.children.push(n);
      nodes.set(id, n);
      return n;
    };
    const cfg = this.dailyConfig();
    for (const f of this.app.vault.getFiles()) {
      if (this.isHidden(f)) continue;
      // ежедневная заметка в календаре созданных стоит в дне из своего имени
      const dd = this.dailyDate(f, cfg);
      const nd = daily ? dd : (dd && key === 'ctime' ? dd : this.noteDate(f, key));
      if (!nd) continue;
      const d = new Date(nd.ts);
      const yn = group('cal:' + nd.y, root, 'year', String(nd.y), 'calendar', { sortKey: nd.y });
      const mn = group(yn.id + '-' + pad2(nd.m), yn, 'month', cap(monthFmt.format(d)), 'calendar-range', { sortKey: nd.m });
      // в свойстве только месяц (2026-12) — заметка стоит прямо в месяце, после дней
      const dn = nd.d === null ? null : group(mn.id + '-' + pad2(nd.d), mn, 'day', dayFmt.format(d), 'calendar-days',
        { sortKey: nd.d, weekday: lang === 'ru' ? wdFmt.format(d).toLowerCase() : wdFmt.format(d) });
      const host = dn || mn;
      const n: TreeNode = { id: host.id + '|' + idOf(f), fileId: idOf(f), af: f, children: [], parent: host, sortTs: nd.ts };
      if (nd.hasTime) n.time = nd.ts;
      if (dd) n.isDaily = true;
      host.children.push(n);
      nodes.set(n.id, n);
      yn.count = (yn.count || 0) + 1; mn.count = (mn.count || 0) + 1; if (dn) dn.count = (dn.count || 0) + 1; root.count = (root.count || 0) + 1;
    }
    // порядок: новые сверху; «по возрастанию» в выборе сортировки — старые сверху;
    // сортировка по имени упорядочивает заметки внутри дня
    const mode = this.settings.sortMode || 'manual';
    const [kindS, dir] = mode === 'manual' ? ['time', 'desc'] : mode.split('-');
    const sign = kindS !== 'name' && dir === 'asc' ? 1 : -1;
    for (const n of nodes.values()) {
      if (!n.isCal || !n.children.length) continue;
      n.children.sort((a, b) => {
        if (a.isCal !== b.isCal) return a.isCal ? -1 : 1;
        if (a.isCal) return sign * ((a.sortKey || 0) - (b.sortKey || 0));
        if (!!a.isDaily !== !!b.isDaily) return a.isDaily ? -1 : 1; // ежедневная заметка — первой в дне
        const byName = collator.compare(displayName(a.af), displayName(b.af));
        if (kindS === 'name') return (dir === 'desc' ? -1 : 1) * byName;
        return sign * ((a.sortTs || 0) - (b.sortTs || 0)) || byName;
      });
    }
    // самые свежие год, месяц и день раскрыты, пока их не свернули
    let p: TreeNode | null = root;
    const latest = (n: TreeNode): TreeNode => (sign < 0 ? n.children[0] : n.children[n.children.length - 1])!;
    while (p && p.level !== 'day' && p.children.length) {
      const next = latest(p);
      if (!next || !next.isCal) break;
      p = next;
      p.recent = true;
    }
    return { root, nodes };
  }

  // настройки ежедневных заметок: из Periodic Notes, если он включён, иначе — из встроенного плагина Obsidian
  dailyConfig(): DailyConfig {
    let src: PeriodicDailyConfig | undefined;
    const pn = appOf(this.app).plugins?.plugins?.['periodic-notes'];
    const pd = pn?.settings?.daily;
    if (pd && pd.enabled) src = pd;
    if (!src) {
      const ip = appOf(this.app).internalPlugins;
      const dn = ip && typeof ip.getPluginById === 'function' ? ip.getPluginById('daily-notes') : null;
      src = dn?.instance?.options;
    }
    const folder = String(src?.folder || '').trim().replace(/^\/+|\/+$/g, '');
    return { folder, format: String(src?.format || '').trim() || 'YYYY-MM-DD' };
  }

  // дата ежедневной заметки по её имени (формат — последняя часть шаблона, например YYYY-MM-DD)
  dailyDate(f: TFile, cfg?: DailyConfig): DateParts | null {
    if (f.extension !== 'md') return null;
    const { folder, format } = cfg || this.dailyConfig();
    if (folder && !f.path.startsWith(folder + '/')) return null;
    const m = makeMoment(f.basename, format.split('/').pop() || '', true);
    if (!m.isValid()) return null;
    return { y: m.year(), m: m.month() + 1, d: m.date(), hasTime: false, ts: m.valueOf() };
  }

  // дата заметки для календаря: из свойства (created / modified), иначе — дата файла
  noteDate(f: TFile, kind: CalendarKind): DateParts | null {
    const s = this.settings;
    const stat = f.stat && f.stat[kind];
    const key = String((kind === 'mtime' ? s.calModifiedKey : s.calCreatedKey) || '').trim();
    if (key && f.extension === 'md') {
      const cache = this.app.metadataCache.getFileCache(f);
      const fm = cache && cache.frontmatter;
      const d = fm ? parseDateProp(fm[key]) : null;
      if (d) {
        // время в свойстве не указано, а файл того же дня — берём время файла
        if (!d.hasTime && d.d !== null && stat) {
          const x = new Date(stat);
          if (x.getFullYear() === d.y && x.getMonth() + 1 === d.m && x.getDate() === d.d) {
            return { y: d.y, m: d.m, d: d.d, hasTime: true, ts: stat };
          }
        }
        return d;
      }
      if (s.calFileDates === false) return null;
    }
    if (!stat) return null;
    const x = new Date(stat);
    return { y: x.getFullYear(), m: x.getMonth() + 1, d: x.getDate(), hasTime: true, ts: stat };
  }

  sortTagChildren(n: TreeNode): void {
    const mode = this.settings.sortMode || 'manual';
    const [kind = '', dir = ''] = mode === 'manual' ? ['name', 'asc'] : mode.split('-');
    const sign = dir === 'desc' ? -1 : 1;
    n.children.sort((a, b) => {
      if (a.isTag !== b.isTag) return a.isTag ? -1 : 1;
      if (a.isTag) return collator.compare(a.name || '', b.name || '');
      const pa = this.pinned.has(a.fileId || a.id), pb = this.pinned.has(b.fileId || b.id);
      if (pa !== pb) return pa ? -1 : 1;
      const byName = collator.compare(displayName(a.af), displayName(b.af));
      if (kind === 'name') return sign * byName;
      const statOf = (x: TreeNode): number => x.af instanceof TFile && x.af.stat ? ((x.af.stat as unknown as Record<string, number>)[kind] || 0) : 0;
      return sign * (statOf(a) - statOf(b)) || byName;
    });
  }

  // manual = true — порядок как в ручной сортировке, что бы ни было выбрано на экране;
  // по нему считаются перестановки, чтобы ручная последовательность не портилась
  buildTree(manual = false): Tree {
    const vault = this.app.vault;
    const rootFolder = vault.getRoot();
    const nodes = new Map<string, TreeNode>();
    const make = (af: TAbstractFile): TreeNode => {
      const n: TreeNode = { id: idOf(af), af, isFolder: af instanceof TFolder, children: [], parent: null };
      nodes.set(n.id, n);
      return n;
    };
    const root = make(rootFolder);
    const files: TFile[] = [];
    for (const af of vault.getAllLoadedFiles()) {
      if (af === rootFolder) continue;
      if (this.isHidden(af)) continue;
      if (af instanceof TFolder) make(af);
      else if (af instanceof TFile) {
        make(af);
        files.push(af);
      }
    }

    // кто чей родитель
    const parentOf = new Map<TFile, TFile>();
    for (const f of files) {
      if (f.extension !== 'md') continue;
      const raw = this.rawParent(f);
      this.parentSig.set(f.path, raw);
      const p = this.resolveParent(f, raw);
      if (p && nodes.has(idOf(p))) parentOf.set(f, p);
    }
    // У отношения parent не больше одного исходящего ребра — обходим каждый узел один раз.
    // Некорректные циклы разрываются только в модели отображения; YAML здесь не переписывается.
    const visited = new Set<TFile>();
    for (const f of parentOf.keys()) {
      if (visited.has(f)) continue;
      const chain = new Set<TFile>();
      let cur: TFile | undefined = f;
      while (cur && !visited.has(cur)) {
        if (chain.has(cur)) { parentOf.delete(cur); break; }
        chain.add(cur);
        cur = parentOf.get(cur);
      }
      for (const file of chain) visited.add(file);
    }

    for (const n of nodes.values()) {
      if (n === root) continue;
      let pn: TreeNode | null = null;
      if (!n.isFolder && n.af instanceof TFile) {
        const p = parentOf.get(n.af);
        if (p) pn = nodes.get(idOf(p)) || null;
      }
      if (!pn) pn = (n.af?.parent && nodes.get(idOf(n.af.parent))) || root;
      n.parent = pn;
      pn.children.push(n);
    }
    for (const n of nodes.values()) if (n.children.length > 1) this.sortChildren(n, manual);
    return { root, nodes };
  }

  sortChildren(n: TreeNode, manual: boolean): void {
    const mode: SortMode = manual ? 'manual' : this.settings.sortMode || 'manual';
    if (mode !== 'manual') {
      const [kind = '', dir = ''] = mode.split('-');
      const sign = dir === 'desc' ? -1 : 1;
      const time = (x: TreeNode): number => (x.af instanceof TFile && x.af.stat ? (x.af.stat as unknown as Record<string, number>)[kind] || 0 : 0);
      n.children.sort((a, b) => {
        const pa = this.pinned.has(a.id), pb = this.pinned.has(b.id);
        if (pa !== pb) return pa ? -1 : 1;
        if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
        const byName = collator.compare(displayName(a.af), displayName(b.af));
        // папки во «временных» режимах — по имени: у папки нет своей даты
        if (kind === 'name' || a.isFolder) return sign * byName || 0;
        return sign * (time(a) - time(b)) || byName;
      });
      return;
    }
    const rank = new Map<string, number>();
    const order = this.order[n.id];
    if (order) order.forEach((id, i) => rank.set(id, i));
    n.children.sort((a, b) => {
      const ra = rank.get(a.id) ?? Infinity;
      const rb = rank.get(b.id) ?? Infinity;
      const pa = this.pinned.has(a.id), pb = this.pinned.has(b.id);
      if (pa !== pb) return pa ? -1 : 1;
      if (ra !== rb) return ra < rb ? -1 : 1;
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return collator.compare(displayName(a.af), displayName(b.af));
    });
  }

  isExpanded(node: TreeNode): boolean {
    const v = this.fold[node.id];
    // папки, теги и дни календаря по умолчанию свёрнуты (кроме самых свежих дней), заметки раскрыты
    if (v === undefined) return node.isGroup ? !!node.recent : !node.isFolder;
    return v;
  }

  setExpanded(node: TreeNode, value: boolean): void {
    if (this.isExpanded(node) === value) return;
    this.fold[node.id] = value;
    this.requestSave();
    for (const v of this.getViews()) v.updateFold(node.id);
  }

  toggle(node: TreeNode): void {
    this.setExpanded(node, !this.isExpanded(node));
  }

  collapseAll(): void {
    const main = this.buildTree(true);
    for (const n of main.nodes.values()) if (n.children.length) this.fold[n.id] = false;
    for (const n of this.buildTagTree(main).nodes.values()) if (n.parent && n.children.length) this.fold[n.id] = false;
    // календарь: свёрнуто всё, что раскрыто по умолчанию или вручную
    for (const id of Object.keys(this.fold)) if (id.startsWith('cal:')) delete this.fold[id];
    const calendarKinds: CalendarKind[] = ['ctime', 'mtime'];
    for (const kind of calendarKinds) {
      for (const n of this.buildCalendarTree(kind).nodes.values()) if (n.recent) this.fold[n.id] = false;
    }
    this.requestSave();
    this.getViews().forEach((v) => v.render());
  }

  idMapper(af: TAbstractFile, oldPath: string, newPath: string | null): (id: string) => string | null {
    const isFolder = af instanceof TFolder;
    const prefix = isFolder ? 'folder:' : 'file:';
    const own = prefix + oldPath;
    return (id: string): string | null => {
      if (id === own) return newPath === null ? null : prefix + newPath;
      if (isFolder) {
        for (const pre of ['folder:', 'file:']) {
          const p = pre + oldPath + '/';
          if (id.startsWith(p)) return newPath === null ? null : pre + newPath + '/' + id.slice(p.length);
        }
      }
      return id;
    };
  }

  remapIds(fn: (id: string) => string | null): void {
    const order: Record<string, string[]> = {};
    for (const [k, arr] of Object.entries(this.order)) {
      const nk = fn(k);
      if (nk) order[nk] = arr.map(fn).filter((x): x is string => !!x);
    }
    this.order = order;
    const fold: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(this.fold)) {
      const nk = fn(k);
      if (nk) fold[nk] = v;
    }
    this.fold = fold;
    for (const v of this.getViews()) {
      if (v.selectedId) v.selectedId = fn(v.selectedId);
      if (v.zoomId) v.zoomId = fn(v.zoomId);
    }
    if (this.pinned && this.pinned.size) {
      const next = new Set<string>();
      for (const id of this.pinned) { const nid = fn(id); if (nid) next.add(nid); }
      this.pinned = next;
    }
    if (this.jumps) {
      const kept: Jump[] = [];
      for (const j of this.jumps) {
        const nid = fn(j.id);
        if (!nid) { this.unregisterJumpCommand(j); continue; }
        if (nid !== j.id) { j.id = nid; this.registerJumpCommand(j); }
        kept.push(j);
      }
      this.jumps = kept;
    }
    this.requestSave();
  }

  /* ---------- перемещение ---------- */

  canMoveInto(src: TreeNode | null | undefined, container: TreeNode | null | undefined): boolean {
    if (!src || !container || src === container) return false;
    for (let c: TreeNode | null = container; c; c = c.parent) if (c === src) return false;
    if (container.isFolder) return true;
    return !src.isFolder && isNote(src.af) && isNote(container.af);
  }

  // pos: 'before' | 'after' — рядом с target; 'inside' — последним ребёнком; 'first' — первым ребёнком
  async moveItem(srcId: string, targetId: string, pos: DropPos): Promise<void> {
    const tree = this.buildTree(true);
    const src = tree.nodes.get(srcId);
    const target = tree.nodes.get(targetId);
    if (!src || !target || !src.af) return;
    const container = pos === 'inside' || pos === 'first' ? target : target.parent;
    if (!container || !this.canMoveInto(src, container)) {
      new Notice(t('cantMoveHere'));
      return;
    }
    const manual = (this.settings.sortMode || 'manual') === 'manual';
    if (!manual && src.parent === container) {
      // при сортировке по имени или дате место внутри той же ветки ничего не значит
      new Notice(t('sortManualOnly'));
      return;
    }
    // в другую ветку без ручной сортировки — просто в конец её ручного порядка
    if (!manual) pos = 'inside';

    const siblings = container.children.filter((n) => n !== src).map((n) => n.id);
    let index = siblings.length;
    if (pos === 'first') index = 0;
    else if (pos === 'before' || pos === 'after') {
      const t = siblings.indexOf(target.id);
      if (t >= 0) index = t + (pos === 'after' ? 1 : 0);
    }

    let destFolder: TFolder | null = null;
    let newParent: TFile | null = null;
    if (container.isFolder && container.af instanceof TFolder) {
      destFolder = container.af;
    } else if (container.af instanceof TFile) {
      newParent = container.af;
      if (this.settings.keepWithParent) destFolder = newParent.parent;
    }

    try {
      if (destFolder && src.af.parent !== destFolder) this.assertFree(src.af, destFolder);
      if (destFolder) await this.moveNodeToFolder(src, destFolder);
      if (isNote(src.af)) {
        if (newParent) {
          if (this.resolveParent(src.af) !== newParent) await this.setParent(src.af, newParent);
        } else if (this.rawParent(src.af)) {
          await this.setParent(src.af, null);
        }
      }
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('moveFailed', { err: errorText(err) }));
      return;
    }

    const newId = idOf(src.af);
    for (const k of Object.keys(this.order)) {
      if (k === container.id) continue;
      const list = this.order[k];
      if (list) this.order[k] = list.filter((id) => id !== newId && id !== srcId);
    }
    siblings.splice(index, 0, newId);
    this.order[container.id] = siblings;
    if (container.parent) this.fold[container.id] = true;
    this.requestSave();
    this.refresh();
  }

  assertFree(af: TAbstractFile, folder: TFolder): void {
    const p = normalizePath(folder.isRoot() ? af.name : folder.path + '/' + af.name);
    if (this.app.vault.getAbstractFileByPath(p)) {
      throw new Error(t('existsIn', { name: af.name, folder: folder.isRoot() ? '/' : folder.path }));
    }
  }

  async moveNodeToFolder(node: TreeNode, folder: TFolder): Promise<void> {
    const list: TreeNode[] = [node];
    if (!node.isFolder && this.settings.keepWithParent) {
      const walk = (n: TreeNode): void => n.children.forEach((c) => { list.push(c); walk(c); });
      walk(node);
    }
    for (const n of list) {
      const af = n.af;
      if (!af) continue;
      if (af.parent === folder) continue;
      const newPath = normalizePath(folder.isRoot() ? af.name : folder.path + '/' + af.name);
      if (this.app.vault.getAbstractFileByPath(newPath)) {
        new Notice(t('skippedExists', { name: af.name }));
        continue;
      }
      await this.app.fileManager.renameFile(af, newPath);
    }
  }

  siblingsOf(node: TreeNode): TreeNode[] {
    return node.parent ? node.parent.children : [];
  }

  async indent(node: TreeNode): Promise<void> {
    const sib = this.siblingsOf(node);
    const i = sib.indexOf(node);
    const prev = i > 0 ? sib[i - 1] : null;
    if (!prev || !this.canMoveInto(node, prev)) {
      new Notice(t('cantIndent'));
      return;
    }
    await this.moveItem(node.id, prev.id, 'inside');
  }

  async outdent(node: TreeNode): Promise<void> {
    const c = node.parent;
    if (!c || !c.parent) {
      new Notice(t('alreadyTop'));
      return;
    }
    await this.moveItem(node.id, c.id, 'after');
  }

  async shift(node: TreeNode, dir: number): Promise<void> {
    const sib = this.siblingsOf(node);
    const j = sib.indexOf(node) + dir;
    const target = sib[j];
    if (!target) return;
    await this.moveItem(node.id, target.id, dir < 0 ? 'before' : 'after');
  }

  pickParent(node: TreeNode): void {
    if (!isNote(node.af)) return;
    const tree = this.buildTree();
    const src = tree.nodes.get(node.id);
    if (!src) return;
    const candidates = this.app.vault.getMarkdownFiles().filter((f) => {
      const n = tree.nodes.get(idOf(f));
      return !!n && n !== src.parent && this.canMoveInto(src, n);
    });
    new NoteSuggestModal(this.app, candidates, (p) => { void this.moveItem(src.id, idOf(p), 'inside'); }).open();
  }

  /* ---------- создание, переименование, удаление ---------- */

  uniquePath(folder: TFolder, base: string, ext: string): string {
    const dir = folder.isRoot() ? '' : folder.path + '/';
    let p = normalizePath(dir + base + ext);
    let i = 1;
    while (this.app.vault.getAbstractFileByPath(p)) p = normalizePath(`${dir}${base} ${i++}${ext}`);
    return p;
  }

  insertIntoOrder(containerId: string, id: string, afterId: string | null): void {
    const c = this.buildTree(true).nodes.get(containerId);
    const ids = (c ? c.children.map((n) => n.id) : this.order[containerId] || []).filter((x) => x !== id);
    let i = ids.length;
    if (afterId) {
      const a = ids.indexOf(afterId);
      if (a >= 0) i = a + 1;
    }
    ids.splice(i, 0, id);
    this.order[containerId] = ids;
  }

  async createNote(container: TreeNode | null | undefined, after: TreeNode | null = null): Promise<TFile | undefined> {
    if (!container) return;
    let folder: TFolder;
    let parentFile: TFile | null = null;
    if (container.isFolder && container.af instanceof TFolder) folder = container.af;
    else if (isNote(container.af)) { parentFile = container.af; folder = parentFile.parent || this.app.vault.getRoot(); }
    else return;

    const name = await promptText(
      this.app,
      parentFile ? t('newSubFor', { name: parentFile.basename }) : t('newNote'),
      '', t('create'),
    );
    if (!name) return;
    const clean = sanitizeName(name);
    if (!clean) { new Notice(t('badName')); return; }

    try {
      const file = await this.app.vault.create(this.uniquePath(folder, clean, '.md'), '');
      if (parentFile) await this.setParent(file, parentFile);
      this.insertIntoOrder(container.id, idOf(file), after ? after.id : null);
      if (container.parent) this.fold[container.id] = true;
      this.requestSave();
      this.refresh();
      await this.app.workspace.getLeaf(false).openFile(file);
      return file;
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('createNoteFailed', { err: errorText(err) }));
    }
  }

  async createFolder(node: TreeNode | null | undefined): Promise<void> {
    const tree = this.buildTree();
    let container: TreeNode | null = node && node.isFolder ? node : null;
    if (!container && node && node.af && node.af.parent) container = tree.nodes.get(idOf(node.af.parent)) || null;
    if (!container) container = tree.root;
    const name = await promptText(this.app, t('newFolder'), '', t('create'));
    if (!name) return;
    const clean = sanitizeName(name);
    if (!clean) { new Notice(t('badName')); return; }
    try {
      const folder = container.af instanceof TFolder ? container.af : this.app.vault.getRoot();
      const path = this.uniquePath(folder, clean, '');
      await this.app.vault.createFolder(path);
      this.insertIntoOrder(container.id, 'folder:' + path, null);
      if (container.parent) this.fold[container.id] = true;
      this.requestSave();
      this.refresh();
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('createFolderFailed', { err: errorText(err) }));
    }
  }

  async rename(node: TreeNode): Promise<void> {
    const af = node.af;
    if (!af) return;
    const current = displayName(af);
    const name = await promptText(this.app, t('rename'), current, t('rename'));
    if (!name || name === current) return;
    const clean = sanitizeName(name);
    if (!clean) { new Notice(t('badName')); return; }
    const ext = isNote(af) ? '.md' : '';
    const dir = af.parent && !af.parent.isRoot() ? af.parent.path + '/' : '';
    const newPath = normalizePath(dir + clean + ext);
    if (this.app.vault.getAbstractFileByPath(newPath)) { new Notice(t('nameTaken')); return; }
    try {
      await this.app.fileManager.renameFile(af, newPath);
    } catch (err) {
      new Notice(t('renameFailed', { err: errorText(err) }));
    }
  }

  async remove(node: TreeNode): Promise<void> {
    const af = node.af;
    if (!af) return;
    let msg = node.isFolder
      ? t('delFolder', { name: af.name })
      : t('delNote', { name: displayName(af) });
    if (!node.isFolder && node.children.length) msg += ' ' + t('delKeepsSubs');
    if (!(await confirmAction(this.app, msg))) return;
    try {
      await this.trashEntry(af);
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('deleteFailed', { err: errorText(err) }));
    }
  }

  // Удаление файла/папки. На iOS в iCloud-хранилище системная корзина иногда
  // зависает внутри нативного вызова и блокирует очередь файловых операций
  // Obsidian (после этого не открываются другие заметки). Перенос в .trash
  // хранилища делает обычный rename и не блокирует приложение.
  async trashEntry(af: TAbstractFile): Promise<void> {
    const vault = this.app.vault;
    const cfg = vault as unknown as { getConfig?: (key: string) => unknown };
    const option = typeof cfg.getConfig === 'function' ? cfg.getConfig('trashOption') : undefined;
    if (Platform.isIosApp && option === 'system') {
      await vault.trash(af, false);
      return;
    }
    await this.app.fileManager.trashFile(af);
  }

  /* ---------- файловый менеджер ---------- */

  // все папки хранилища, включая корень (для выбора цели перемещения/вставки)
  allFolders(): TFolder[] {
    const out = [this.app.vault.getRoot()];
    for (const af of this.app.vault.getAllLoadedFiles()) if (af instanceof TFolder) out.push(af);
    out.sort((a, b) => collator.compare(a.isRoot() ? '/' : a.path, b.isRoot() ? '/' : b.path));
    return out;
  }

  folderOf(node: TreeNode): TFolder {
    if (node.isFolder && node.af instanceof TFolder) return node.af;
    if (node.af && node.af.parent) return node.af.parent;
    return this.app.vault.getRoot();
  }

  setClipboard(mode: 'copy' | 'cut', af: TAbstractFile): void {
    this.fileClipboard = {
      mode,
      path: af.path,
      isFolder: af instanceof TFolder,
      name: af.name,
      basename: af instanceof TFile ? af.basename : af.name,
      extension: af instanceof TFile ? af.extension : '',
    };
    new Notice(t(mode === 'copy' ? 'fileCopied' : 'fileCutDone', { name: displayName(af) }));
  }

  // путь назначения: folder + имя. Для копирования/вставки можно задать новое имя.
  targetPath(folder: TFolder, name: string): string {
    return normalizePath(folder.isRoot() ? name : folder.path + '/' + name);
  }

  // копирует один файл/папку в целевую папку. newName — опционально.
  // Возвращает путь созданного файла/папки.
  async copyTo(src: TFile | TFolder, folder: TFolder, newName: string | null = null): Promise<string> {
    const vault = this.app.vault;
    const name = newName || src.name;
    if (name !== src.name && (/[\\/:*?"<>|#^[\]]/.test(name) || !name.trim())) {
      throw new Error(t('badName'));
    }
    const dest = this.targetPath(folder, name);
    if (vault.getAbstractFileByPath(dest)) throw new Error(t('fileCopyNameFailed'));

    if (src instanceof TFolder) {
      await vault.createFolder(dest);
      const destFolder = vault.getAbstractFileByPath(dest);
      if (!(destFolder instanceof TFolder)) throw new Error(t('fileCopyFailed', { err: dest }));
      // рекурсивно копируем содержимое папки
      for (const child of src.children) {
        if (child instanceof TFile || child instanceof TFolder) await this.copyTo(child, destFolder);
      }
      return dest;
    }
    // Vault.copy копирует и обычные, и бинарные файлы, сохраняя данные
    await vault.copy(src, dest);
    return dest;
  }

  // «Дублировать»: копия рядом с оригиналом с уникальным именем «Name 1».
  async duplicate(node: TreeNode): Promise<void> {
    const af = node.af;
    if (!af || !(af instanceof TFile || af instanceof TFolder)) return;
    const folder = af.parent || this.app.vault.getRoot();
    const base = af instanceof TFile ? af.basename : af.name;
    const ext = af instanceof TFile ? '.' + af.extension : '';
    const name = this.uniquePath(folder, base, ext).split('/').pop() || base + ext;
    try {
      const path = await this.copyTo(af, folder, name);
      const created = this.app.vault.getAbstractFileByPath(path);
      if (created) this.insertIntoOrder(node.parent ? node.parent.id : this.buildTree().root.id, idOf(created), node.id);
      this.requestSave();
      this.refresh();
      if (created instanceof TFile) await this.app.workspace.getLeaf(false).openFile(created);
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('fileCopyFailed', { err: errorText(err) }));
    }
  }

  // «Копировать» / «Вырезать» — кладём файл в буфер обмена плагина.
  copyNode(node: TreeNode): void { this.setClipboard('copy', node.af!); }
  cutNode(node: TreeNode): void { this.setClipboard('cut', node.af!); }

  // «Вставить здесь»: если цель — папка, вставляем в неё; если заметка — рядом в её папке.
  // Для файла можно задать новое имя (появляется диалог).
  async pasteInto(node: TreeNode): Promise<void> {
    const clip = this.fileClipboard;
    if (!clip) { new Notice(t('fileNothingToPaste')); return; }
    const src = this.app.vault.getAbstractFileByPath(clip.path);
    if (!src) { this.fileClipboard = null; new Notice(t('fileSourceGone')); return; }
    if (!(src instanceof TFile || src instanceof TFolder)) { new Notice(t('fileSourceGone')); return; }
    const folder = this.folderOf(node);
    if (clip.isFolder && clip.path === folder.path) { new Notice(t('fileCantPasteIntoSelf')); return; }
    if (clip.isFolder && folder.path.startsWith(clip.path + '/')) { new Notice(t('fileCantPasteIntoSelf')); return; }

    let newName = null;
    if (!clip.isFolder) {
      newName = await promptName(this.app, t('filePasteName'), clip.name);
      if (newName === null) return;
      newName = sanitizeName(newName) || clip.name;
    }

    const confirmCount = clip.isFolder && src instanceof TFolder ? src.children.length + 1 : 1;
    if (!(await confirmAction(this.app, t('filePasteConfirm', { count: confirmCount })))) return;

    try {
      const path = await this.copyTo(src, folder, newName);
      if (clip.mode === 'cut') {
        await this.trashEntry(src);
        this.fileClipboard = null;
      }
      this.requestSave();
      this.refresh();
      new Notice(t('filePasted', { name: displayName(this.app.vault.getAbstractFileByPath(path)) }));
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('filePasteFailed', { err: errorText(err) }));
    }
  }

  // «Вставить в папку…» — выбор папки через поиск.
  async pasteIntoFolder(): Promise<void> {
    const clip = this.fileClipboard;
    if (!clip) { new Notice(t('fileNothingToPaste')); return; }
    const folders = this.allFolders().filter((f) => !(clip.isFolder && (f.path === clip.path || f.path.startsWith(clip.path + '/'))));
    new FolderSuggestModal(this.app, folders, (folder) => {
      void this.pasteInto({ id: 'folder:' + folder.path, af: folder, isFolder: true, children: [], parent: null });
    }).open();
  }

  // «Переместить в папку…» — через fileManager.renameFile, чтобы Обсидиан обновил ссылки.
  // Подзаметки едут вместе с родителем, как и при перетаскивании.
  async moveToFolder(node: TreeNode, opts: MoveOpts = {}): Promise<void> {
    const af = node.af;
    if (!af) return;
    const folders = this.allFolders().filter((f) => f !== af && !(af instanceof TFolder && f.path.startsWith(af.path + '/')));
    new FolderSuggestModal(this.app, folders, (folder) => {
      void this.moveToFolderPath(node, folder, opts);
    }).open();
  }

  async moveToRoot(node: TreeNode, opts: MoveOpts = {}): Promise<void> {
    const af = node.af;
    if (!af) return;
    if (!(await confirmAction(this.app, t('fileMoveRootConfirm', { name: displayName(af) })))) return;
    await this.moveToFolderPath(node, this.app.vault.getRoot(), opts);
  }

  async moveToFolderPath(node: TreeNode, folder: TFolder, opts: MoveOpts = {}): Promise<void> {
    const list: TreeNode[] = [node];
    if (!opts.flat && !node.isFolder && this.settings.keepWithParent) {
      const walk = (n: TreeNode): void => n.children.forEach((c) => { list.push(c); walk(c); });
      walk(node);
    }
    try {
      for (const n of list) {
        const a = n.af;
        if (!a) continue;
        if (a.parent === folder) continue;
        const newPath = this.targetPath(folder, a.name);
        if (this.app.vault.getAbstractFileByPath(newPath)) { new Notice(t('skippedExists', { name: a.name })); continue; }
        await this.app.fileManager.renameFile(a, newPath);
      }
      this.requestSave();
      this.refresh();
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('moveFailed', { err: errorText(err) }));
    }
  }

  async copyPath(node: TreeNode): Promise<void> {
    if (!node.af) return;
    const text = node.af.path;
    try { await navigator.clipboard.writeText(text); new Notice(t('fileCopied', { name: text })); }
    catch (err) { new Notice(t('fileCopyFailed', { err: errorText(err) })); }
  }

  async copyLink(node: TreeNode): Promise<void> {
    if (!(node.af instanceof TFile)) return;
    const text = this.app.fileManager.generateMarkdownLink(node.af, '');
    try { await navigator.clipboard.writeText(text); new Notice(t('fileCopied', { name: text })); }
    catch (err) { new Notice(t('fileCopyFailed', { err: errorText(err) })); }
  }

  /* ---------- операции файлового меню ---------- */

  async openFileIn(af: TAbstractFile, where: 'tab' | 'right' | 'window'): Promise<void> {
    if (!(af instanceof TFile)) return;
    try {
      let leaf;
      if (where === 'right') leaf = this.app.workspace.getLeaf('split', 'vertical');
      else if (where === 'window') {
        if (Platform && Platform.isMobile) return;
        leaf = this.app.workspace.getLeaf('window');
      } else leaf = this.app.workspace.getLeaf('tab');
      if (leaf) await leaf.openFile(af);
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('openDefaultFailed', { err: errorText(err) }));
    }
  }

  // закладки Obsidian (встроенный плагин); если его нет — пункт не показываем
  bookmarkFile(af: TAbstractFile): boolean {
    const ip = appOf(this.app).internalPlugins;
    const plugin = ip && typeof ip.getPluginById === 'function' ? ip.getPluginById('bookmarks') : null;
    const inst = plugin ? (plugin.instance || plugin) : null;
    if (!inst || typeof inst.addItem !== 'function') return false;
    try {
      inst.addItem({ type: af instanceof TFolder ? 'folder' : 'file', ctime: Date.now(), path: af.path });
      new Notice(t('bookmarkAdded'));
      return true;
    } catch (err) {
      console.error('[outline-tree]', err);
      return false;
    }
  }

  async addTag(node: TreeNode): Promise<void> {
    const af = node.af;
    if (!isNote(af)) return;
    const input = await promptText(this.app, t('addTag'), '', t('add'));
    if (!input) return;
    const tags = input.split(/[,\s]+/).map((x) => x.replace(/^#/, '').trim()).filter(Boolean);
    if (!tags.length) return;
    await this.app.fileManager.processFrontMatter(af, (fm: Record<string, unknown>) => {
      const cur = fm.tags;
      const list: string[] = Array.isArray(cur)
        ? (cur as unknown[]).filter((x): x is string => typeof x === 'string')
        : typeof cur === 'string' && cur ? [cur] : [];
      for (const tag of tags) if (!list.includes(tag)) list.push(tag);
      fm.tags = list;
    });
    new Notice(t('tagAdded', { name: tags.map((x) => '#' + x).join(', ') }));
  }

  async setProperty(node: TreeNode): Promise<void> {
    const af = node.af;
    if (!isNote(af)) return;
    const name = await promptText(this.app, t('propName'), '', t('next'));
    if (!name) return;
    const value = await promptText(this.app, t('propValue'), '', t('done'));
    if (value === null) return;
    const key = name.trim();
    await this.app.fileManager.processFrontMatter(af, (fm: Record<string, unknown>) => { fm[key] = value; });
    new Notice(t('propSet', { name: key }));
  }

  // «Объединить весь файл с…»: выбранная заметка дописывается в эту и удаляется
  mergeWith(node: TreeNode): void {
    const af = node.af;
    if (!isNote(af)) return;
    const files = this.app.vault.getMarkdownFiles().filter((f) => f !== af);
    new NoteSuggestModal(this.app, files, (src) => {
      void (async () => {
        try {
          const data = await this.app.vault.read(src);
          await this.app.vault.process(af, (d) => (d ? d.replace(/\s+$/, '') + '\n\n' : '') + data);
          await this.trashEntry(src);
          new Notice(t('mergeDone', { name: src.basename }));
          this.refresh();
        } catch (err) {
          console.error('[outline-tree]', err);
          new Notice(t('filePasteFailed', { err: errorText(err) }));
        }
      })();
    }, t('mergePick')).open();
  }

  // Файловое меню как во встроенном проводнике Obsidian (те же разделы и порядок),
  // плюс пункты дерева в первой группе.
  fillFileMenu(menu: Menu, node: TreeNode, view: OutlineTreeView, opts: MoveOpts = {}): void {
    const m = menu as MenuInternals;
    const af = node.af;
    const isFile = af instanceof TFile;
    const add = (title: string, icon: string, cb: (evt: MouseEvent | KeyboardEvent) => unknown, section?: string, extra?: string): MenuItemInternals | null => {
      const ref: { item: MenuItemInternals | null } = { item: null };
      m.addItem((i) => {
        i.setTitle(title).setIcon(icon).onClick(cb);
        if (section) i.setSection(section);
        if (extra === 'warning') i.setWarning(true);
        if (extra === 'disabled') i.setDisabled(true);
        ref.item = i as MenuItemInternals;
      });
      return ref.item;
    };

    // на мобильных встроенное нативное меню не открывает подменю из секций
    // (например «Копировать путь») — показываем DOM-меню, как на десктопе
    if (Platform && Platform.isMobile && typeof menu.setUseNativeMenu === 'function') {
      menu.setUseNativeMenu(false);
    }

    // порядок разделов меню проводника Obsidian (первый — группа дерева)
    if (typeof m.addSections === 'function') {
      m.addSections(['tree', 'title', 'open', 'action-primary', 'action', 'info', 'info.copy', 'view', 'system', '', 'danger']);
    }

    // открыть (открытие в новом окне добавляет встроенное меню)
    if (isFile) {
      add(t('openNewTab'), 'file-plus', () => this.openFileIn(af, 'tab'), 'open');
      add(t('openRight'), 'layout-sidebar-right', () => this.openFileIn(af, 'right'), 'open');
    }

    // дублировать, переименовать и удалить (как в проводнике Obsidian)
    add(t('fileDuplicate'), 'copy', () => this.duplicate(node), 'action');
    add(t('rename'), 'pencil', () => this.rename(node), 'danger');
    const ourDelete = add(t('delete'), 'trash-2', () => this.remove(node), 'danger', 'warning');

    // встроенное меню Obsidian и плагинов: переместить файл, закладки, объединение,
    // копировать путь, открыть в приложении, показать в Finder, значки, Dataview и т. п.
    if (af) this.app.workspace.trigger('file-menu', menu, af, 'file-explorer-context-menu', view && view.leaf);

    // убираем пункты встроенного меню, которые не нужны в дереве:
    // «Открыть структуру», «Открыть локальный граф», обратные/исходящие ссылки,
    // свойства файла, «Показать в файловом менеджере»
    this.pruneFileMenu(menu, /^(открыть структуру|open outline|open structure|открыть локальный граф|open local graph|показать обратные ссылки|открыть исходящие ссылки|открыть свойства файла|показать в файловом менеджере|show backlinks|open backlinks|open outgoing links|show outgoing links|open file properties|show file properties|reveal file in navigation)$/i);

    // встроенный пункт «Удалить файл» дублирует наш «Удалить» — убираем его,
    // чтобы в меню оставалось только одно удаление
    this.pruneMenuItems(menu, (it) => it !== ourDelete && this.isTrashMenuItem(it));

    // на мобильных подменю-секции открываются ненадёжно — заменяем их
    // обычным пунктом, который открывает своё меню по нажатию
    if (Platform && Platform.isMobile) this.mobileSubmenus(menu);
  }

  // Заменяет подменю из submenuConfigs (например «Копировать путь») на обычный пункт,
  // открывающий отдельное меню по нажатию — надёжно работает на телефонах и планшетах.
  mobileSubmenus(menu: Menu): void {
    const m = menu as MenuInternals;
    const configs = m.submenuConfigs;
    const items = m.items;
    if (!configs || !Array.isArray(items)) return;
    for (const key of Object.keys(configs)) {
      const cfg = configs[key];
      const subItems = items.filter((it) => it && it.section === key && typeof it.setTitle === 'function');
      if (!cfg || subItems.length === 0) continue;
      m.items = items.filter((it) => !(it && it.section === key));
      delete configs[key];
      m.addItem((i) => {
        i.setTitle(cfg.title || '').setIcon(cfg.icon || 'clipboard').setSection(key);
        i.onClick((evt) => {
          const sub = new Menu();
          if (typeof sub.setUseNativeMenu === 'function') sub.setUseNativeMenu(false);
          for (const src of subItems) {
            const title = (src.titleEl && src.titleEl.textContent) || src.title || '';
            let icon = '';
            try {
              const svg = src.iconEl?.find('svg');
              const match = svg && (svg.getAttribute('class') || '').match(/(?:^|\s)lucide-([a-z0-9-]+)/);
              if (match) icon = match[1] || '';
            } catch { /* без значка */ }
            sub.addItem((j) => {
              j.setTitle(title).onClick((e) => { if (typeof src.callback === 'function') void src.callback(e); });
              if (icon) j.setIcon(icon);
              if (src.disabled) j.setDisabled(true);
            });
          }
          const mouse = evt as MouseEvent;
          const x = mouse && typeof mouse.clientX === 'number' ? mouse.clientX : window.innerWidth / 2;
          const y = mouse && typeof mouse.clientY === 'number' ? mouse.clientY : window.innerHeight / 2;
          const doc = (evt as unknown as { doc?: Document }).doc || activeDocument;
          window.setTimeout(() => sub.showAtPosition({ x, y }, doc), 0);
        });
      });
    }
  }

  // Удаляет пункты меню по названию (regexp) и лишние разделители.
  pruneFileMenu(menu: Menu, re: RegExp): void {
    this.pruneMenuItems(menu, (it) => re.test(this.menuItemTitle(it).trim()));
  }

  menuItemTitle(it: MenuItemInternals): string {
    if (typeof it.title === 'string' && it.title) return it.title;
    if (it.titleEl && it.titleEl.textContent) return it.titleEl.textContent;
    const dom = it.dom?.find('.menu-item-title');
    return (dom && dom.textContent) || '';
  }

  // пункт удаления из встроенного меню/других плагинов: опасный раздел и корзина
  isTrashMenuItem(it: MenuItemInternals): boolean {
    if (it.section !== 'danger') return false;
    const svg = it.iconEl?.querySelector('svg');
    const cls = svg ? svg.getAttribute('class') || '' : '';
    return /lucide-trash/.test(cls);
  }

  pruneMenuItems(menu: Menu, match: (it: MenuItemInternals) => boolean): void {
    const items = (menu as MenuInternals).items;
    if (!Array.isArray(items)) return;
    const isItem = (it: MenuItemInternals | undefined): it is MenuItemInternals => !!it && typeof it.setTitle === 'function';
    let removed = false;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (isItem(it) && match(it)) {
        items.splice(i, 1);
        removed = true;
      }
    }
    if (!removed) return;
    // схлопываем разделители в начале, в конце и подряд
    for (let i = items.length - 1; i >= 0; i--) {
      if (isItem(items[i])) continue;
      const first = i === 0;
      const last = i === items.length - 1;
      const prevSep = i > 0 && !isItem(items[i - 1]);
      if (first || last || prevSep) items.splice(i, 1);
    }
  }

  fillMenu(menu: Menu, node: TreeNode, view: OutlineTreeView, anchorEvent: MouseEvent): void {
    const add = (title: string, icon: string, cb: (evt: MouseEvent | KeyboardEvent) => unknown, section?: string): void => {
      menu.addItem((i) => {
        i.setTitle(title).setIcon(icon).onClick(cb);
        if (section) i.setSection(section);
      });
    };
    // пункты дерева — отдельной первой группой
    if (node.isFolder) {
      add(t('newNote'), 'file-plus', () => this.createNote(node), 'tree');
      add(t('newFolder'), 'folder-plus', () => this.createFolder(node), 'tree');
    } else if (isNote(node.af)) {
      add(t('newSubNote'), 'corner-down-right', () => this.createNote(node), 'tree');
      add(t('newNoteNext'), 'file-plus', () => this.createNote(node.parent, node), 'tree');
      add(t('makeSubOf'), 'list-tree', () => this.pickParent(node), 'tree');
      if (node.parent && !node.parent.isFolder) add(t('moveUpLevel'), 'arrow-left', () => this.outdent(node), 'tree');
      const pinned = this.isPinned(node.id);
      add(pinned ? t('unpin') : t('pin'), pinned ? 'pin-off' : 'pin', () => this.togglePin(node), 'tree');
    }
    // файловое меню как в проводнике Obsidian
    this.fillFileMenu(menu, node, view, {});
  }
};
