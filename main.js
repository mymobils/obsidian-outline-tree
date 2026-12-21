'use strict';

const {
  Plugin, ItemView, TFile, TFolder, Menu, Modal, Notice, Setting, PluginSettingTab,
  FuzzySuggestModal, Keymap, setIcon, normalizePath, debounce, getAllTags, getLanguage, moment, Platform,
} = require('obsidian');

const VIEW_TYPE = 'outline-tree-view';

const DEFAULT_SETTINGS = {
  language: 'auto',         // язык интерфейса: 'auto' (как в Obsidian), 'en', 'ru'
  parentKey: 'parent',      // свойство во frontmatter, где хранится ссылка на родителя
  syncChildren: true,       // вести у родителя список подзаметок
  childrenKey: 'children',  // свойство со списком подзаметок
  keepWithParent: true,     // держать подзаметки в той же папке, что и родитель
  addLinkInParent: false,   // дописывать ссылку на подзаметку в текст родителя
  // какие файлы не показывать: расширения (png, .pdf), шаблоны имён (_*, *.excalidraw.md), пути
  hiddenFiles: 'png, jpg, jpeg, gif, webp, svg, bmp, heic, pdf, mp3, m4a, wav, ogg, mp4, mov, webm',
  headings: 'active',       // заголовки-засечки: 'active' — у открытой заметки, 'all' — у всех, 'none'
  noteBreadcrumbs: true,    // цепочка родителей над открытой заметкой
  pinBranch: true,          // ветка открытой заметки закреплена сверху деревом
  subDescription: false,    // под названием: описание из свойства
  subTags: false,           // под названием: теги
  subPreview: false,        // под названием: начало текста
  previewIfNoDescription: false, // начало текста — только если нет описания
  descriptionKey: 'description', // свойство с описанием заметки
  previewLength: 120,       // сколько символов текста показывать в превью
  sortMode: 'manual',      // manual | name-asc | name-desc | mtime-desc | mtime-asc | ctime-desc | ctime-asc
  pureOutliner: false, // чистый аутлайнер: только метки, значки из Iconic/Iconize не показываются
  calCreatedKey: 'created',  // календарь: свойство с датой создания (пусто — дата файла)
  calModifiedKey: 'modified', // календарь: свойство с датой изменения
  calFileDates: true,       // заметки без свойства ставить по дате файла
  calGridSticky: true,      // сетка календаря закреплена сверху при прокрутке заметок дня
  autoReveal: false,        // дерево само показывает открытую заметку
};

// разбор списка «Скрывать файлы»: через запятую или с новой строки
// правила только для файлов, папки всегда видны:
//   png, .png, *.png — расширение;  с * или ? — шаблон: со «/» — по пути, без — по имени;
//   иначе — путь файла (Входящие/черновик.md, .md можно не писать)
function compileHidden(text) {
  const glob = (p) => new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
  const rules = [];
  for (let p of String(text || '').split(/[,\n]/)) {
    p = p.trim();
    if (!p) continue;
    let m;
    if ((m = p.match(/^(?:\*?\.)?([\p{L}\d_-]+)$/u))) {
      const ext = m[1].toLowerCase();
      rules.push((af) => af.extension.toLowerCase() === ext);
    } else if (p.endsWith('/')) {
      continue; // папки не скрываем
    } else if (/[*?]/.test(p)) {
      const re = glob(p.replace(/^\/+/, ''));
      rules.push(p.includes('/') ? (af) => re.test(af.path) : (af) => re.test(af.name));
    } else {
      const path = p.replace(/^\/+/, '').toLowerCase();
      rules.push((af) => af.path.toLowerCase() === path || af.extension === 'md' && af.path.toLowerCase() === path + '.md');
    }
  }
  return rules;
}

// тег под курсором в заметке: в режиме чтения — ссылка .tag, в редакторе — token .cm-hashtag
// папка в хлебных крошках заголовка вкладки Obsidian: DAILY › 2026 › декабрь
function clickedFolderCrumb(target) {
  if (!(target instanceof Element)) return null;
  const crumb = target.closest('.view-header-breadcrumb');
  if (!crumb) return null;
  const box = crumb.closest('.view-header-title-parent') || crumb.parentElement;
  if (!box) return null;
  const crumbs = Array.from(box.querySelectorAll('.view-header-breadcrumb'));
  const idx = crumbs.indexOf(crumb);
  if (idx < 0) return null;
  const parts = crumbs.slice(0, idx + 1).map((c) => c.textContent.trim()).filter(Boolean);
  return parts.length ? parts.join('/') : null;
}

function clickedTag(target) {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest('a.tag');
  if (anchor) return anchor.textContent.replace(/^#+/, '').trim();
  // теги в свойствах заметки (frontmatter)
  if (target.closest('.multi-select-pill-remove-button')) return null;
  const pill = target.closest('.metadata-property-value[data-property-type="tags"] .multi-select-pill');
  if (pill) {
    const content = pill.querySelector('.multi-select-pill-content') || pill;
    return content.textContent.replace(/^#+/, '').trim();
  }
  const part = target.closest('.cm-hashtag');
  if (!part) return null;
  let first = part;
  while (first.previousElementSibling && first.previousElementSibling.classList.contains('cm-hashtag')) {
    first = first.previousElementSibling;
  }
  let text = '';
  for (let el = first; el && el.classList.contains('cm-hashtag'); el = el.nextElementSibling) {
    text += el.textContent;
  }
  return text.replace(/^#+/, '').trim();
}

const idOf = (af) => (af instanceof TFolder ? 'folder:' : 'file:') + af.path;
const isNote = (af) => af instanceof TFile && af.extension === 'md';
const displayName = (af) => (af instanceof TFolder ? af.name : af.extension === 'md' ? af.basename : af.name);
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// убираем разметку из текста заголовка: [[a|b]] -> b, **x** -> x
function cleanHeading(text) {
  return text
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~=]{1,3}/g, '')
    .trim();
}

function sanitizeName(name) {
  return name.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------ */
/* Модальные окна                                                      */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Перевод интерфейса                                                  */
/* ------------------------------------------------------------------ */

const STRINGS = {
  en: {
    cancel: 'Cancel',
    done: 'Done',
    confirm: 'Confirm',
    delete: 'Delete',
    pickParent: 'Choose a parent note…',
    pickFolder: 'Choose a folder…',
    viewTitle: 'Outline tree',
    newNote: 'New note',
    sortBy: 'Sort: {mode}',
    showTags: 'Show tags',
    showNotes: 'Show notes and folders',
    modeNotes: 'Notes and folders',
    modeTags: 'Tags',
    modeCalCreated: 'Calendar: by creation date (click again — by modification)',
    modeCalModified: 'Calendar: by modification date (click again — by creation)',
    calAll: 'Whole calendar',
    calNoDay: 'No day',
    calList: 'List',
    calGrid: 'Grid',
    calPrev: 'Previous month',
    calNext: 'Next month',
    calToday: 'Go to today',
    calTodayShort: 'Today',
    noNotes: 'No notes',
    noTags: 'No tags in the vault',
    allTags: 'All tags',
    openFileMenu: 'Open in new tab',
    'sort-manual': 'Manual (drag and drop)',
    'sort-name-asc': 'Name (A to Z)',
    'sort-name-desc': 'Name (Z to A)',
    'sort-mtime-desc': 'Modified: newest first',
    'sort-mtime-asc': 'Modified: oldest first',
    'sort-ctime-desc': 'Created: newest first',
    'sort-ctime-asc': 'Created: oldest first',
    sortManualOnly: 'Order can be changed only with manual sorting. Your manual order is kept.',
    newFolder: 'New folder',
    revealActive: 'Show current note',
    autoReveal: 'Automatically show the current note',
    collapseAll: 'Collapse all',
    emptyVault: 'Nothing here yet. Click “New note”.',
    emptyBranch: 'Empty. Click “+” to add a note.',
    wholeVault: 'Whole vault',
    newNoteInFolder: 'New note in folder',
    newSubNote: 'Add sub-note',
    upLevelKey: 'Up one level (Alt+←)',
    upLevel: 'Up one level',
    openBranch: 'Open branch “{name}”',

    setLang: 'Language',
    setLangDesc: 'Interface language. Command names change after Obsidian restarts.',
    langAuto: 'Same as Obsidian',
    setParentKey: 'Parent property',
    setParentKeyDesc: 'The property where a sub-note stores a link to its parent, for example parent: "[[Note taking]]".',
    setSync: 'Sub-note list on the parent',
    setSyncDesc: 'Keep a property on the parent note with links to all its sub-notes in tree order: added, updated on moves and removed when no sub-notes are left.',
    setChildrenKey: 'Sub-note list property',
    setChildrenKeyDesc: 'If you rename it, the old property stays in your notes; you can remove it by hand.',
    setHeadings: 'Headings in the tree',
    setHeadingsDesc: 'A note’s headings appear under it as ticks; clicking one jumps to it in the main pane.',
    optActive: 'Only for the open note',
    optAll: 'For all notes',
    optNone: 'Don’t show',
    setCrumbs: 'Parent chain above the note',
    setCrumbsDesc: 'An open sub-note shows a “Parent › Sub-note” line above its text; click a parent to open it.',
    setPinBranch: 'Pin the open note’s branch at the top',
    setPinBranchDesc: 'A fixed path like “⌂ › HOME › NOTES” above the tree (or “[calendar] › 2026 › December” in the calendar) shows which folder or branch the open note belongs to. Click the branch name (or any level) to open that branch.',
    setKeep: 'Keep sub-notes with their parent',
    setKeepDesc: 'When a note moves to another folder, its sub-notes move with it.',
    setAddLink: 'Add a link in the parent note',
    setAddLinkDesc: 'When a note becomes a sub-note, a “- [[Sub-note]]” line is appended to the parent.',
    hSubtitle: 'Under the note title',
    subDesc: 'Description',
    subDescDesc: 'Text from the note’s description property.',
    subPreview: 'Beginning of text',
    subPreviewDesc: 'The note’s first words, without properties, headings and formatting.',
    subPreviewIfNo: 'Beginning of text only when there is no description',
    subPreviewIfNoDesc: 'So that a note with a description doesn’t get two lines of text.',
    subTags: 'Tags',
    subTagsDesc: 'The note’s tags as small pills.',
    hCalendar: 'Calendar',
    setCalCreatedKey: 'Created date property',
    setCalCreatedKeyDesc: 'The calendar of created notes takes the date from this property, for example created: 2026-12-12. Leave empty to use the file’s date.',
    setCalModifiedKey: 'Modified date property',
    setCalModifiedKeyDesc: 'The same for modified notes, for example modified: 2026-12-12.',
    setCalFileDates: 'Notes without the property',
    setCalFileDatesDesc: 'Place them by the file’s date. When off, such notes are not shown in the calendar.',
    setCalGridSticky: 'Keep the month grid in place',
    setCalGridStickyDesc: 'In Grid view, keep the month grid at the top while scrolling the selected day’s notes.',
    setDescKey: 'Description property',
    setDescKeyDesc: 'Which property holds the note’s description.',
    setPreviewLen: 'Preview length',
    setPreviewLenDesc: 'How many characters of text to show (at most two lines are visible).',
    setPure: 'Pure outliner',
    setPureDesc: 'Only outline markers: a diamond for a folder, a dot for a note, a square for a daily note. Icons from Iconic or Iconize are not shown in the tree; they stay in those plugins and come back when you turn this off.',
    cmdTogglePure: 'Turn the pure outliner on or off',
    hSlots: 'Hotkeys for branches',
    slotsDesc: 'Right-click a folder or note in the tree → “Assign hotkey…”. The settings window opens on its command: set a key combination, and it will zoom the tree straight into that branch (a note also opens). There is no limit on the number of branches.',
    folder: 'Folder',
    note: 'Note',
    remove: 'Remove',
    setHidden: 'Hide files',
    setHiddenDesc: 'Which files not to show in the tree, tags and calendar; comma-separated or one per line. An extension (png, pdf), a name pattern with * (_*, *.excalidraw.md) or a note path (Inbox/draft.md). Leave empty to show every file. Folders are always shown, as in Obsidian.',

    cmdOpen: 'Open outline tree',
    cmdReveal: 'Reveal current note in tree',
    cmdShowNotes: 'Show notes and folders',
    cmdShowTags: 'Show tags',
    cmdShowCalendar: 'Show calendar',
    cmdZoomIn: 'Zoom into current note',
    cmdZoomOut: 'Tree: up one level',
    cmdZoomHome: 'Tree: show whole vault',
    cmdNewSub: 'New sub-note for current note',
    cmdNewSibling: 'New note next to current note',
    cmdSetParent: 'Make current note a sub-note of…',
    cmdDetach: 'Move current note up one level',
    cmdIndent: 'Indent current note (under the previous one)',
    cmdMoveUp: 'Move current note up',
    cmdMoveDown: 'Move current note down',

    slotGone: 'This branch no longer exists',
    cmdJump: 'Go to: {name}',
    pin: 'Pin',
    unpin: 'Unpin',
    cmdTogglePin: 'Pin or unpin current note',
    cmdAssignHotkey: 'Assign a hotkey to current note…',
    hotkeyAssign: 'Assign hotkey…',
    hotkeyChange: 'Change hotkey ({key})…',
    hotkeyRemove: 'Remove hotkey',
    hotkeyHint: 'Click ⊕ next to “{name}” and press the key combination.',
    hotkeyManual: 'Open Settings → Hotkeys, find “{name}” and set a key combination.',
    hotkeyNone: 'no hotkey yet',
    cantMoveHere: 'Can’t move here',
    moveFailed: 'Couldn’t move: {err}',
    existsIn: '“{name}” already exists in folder “{folder}”',
    skippedExists: 'Skipped: “{name}” already exists in the target folder',
    cantIndent: 'Nothing to indent under',
    alreadyTop: 'Already at the top level',
    newSubFor: 'New sub-note for “{name}”',
    create: 'Create',
    badName: 'Invalid name',
    createNoteFailed: 'Couldn’t create note: {err}',
    createFolderFailed: 'Couldn’t create folder: {err}',
    rename: 'Rename',
    nameTaken: 'This name is already taken',
    renameFailed: 'Couldn’t rename: {err}',
    delFolder: 'Delete folder “{name}” and everything in it?',
    delNote: 'Delete “{name}”?',
    delKeepsSubs: 'Sub-notes won’t be deleted; they move up to the folder level.',
    zoomIn: 'Zoom in',
    newNoteNext: 'New note next to it',
    makeSubOf: 'Make sub-note of…',
    moveUpLevel: 'Move up one level',
    openNewTab: 'Open in new tab',

    // файловый менеджер
    fileNewNote: 'New note here',
    fileNewFolder: 'New folder here',
    fileRename: 'Rename',
    fileDelete: 'Delete',
    fileDuplicate: 'Duplicate',
    fileCopy: 'Copy',
    fileCut: 'Cut',
    filePaste: 'Paste here',
    filePasteFolder: 'Paste into folder…',
    fileCopyPath: 'Copy path',
    fileCopyLink: 'Copy wiki link',
    fileMoveToFolder: 'Move to folder…',
    fileMoveRoot: 'Move to vault root',
    filePasteName: 'Name in the new place',
    fileCopied: 'Copied: {name}',
    fileCutDone: 'Cut: {name}. Paste into a folder or next to a note.',
    filePasted: 'Pasted: {name}',
    filePasteFailed: 'Couldn’t paste: {err}',
    fileCopyFailed: 'Couldn’t copy: {err}',
    fileCopyNameFailed: 'A file with this name already exists',
    fileNothingToPaste: 'Nothing to paste',
    fileSourceGone: 'The source file no longer exists',
    fileCantPasteIntoSelf: 'Can’t paste a folder into itself',
    filePasteConfirm: 'Paste {count} item(s) here?',
    fileMoveRootConfirm: 'Move “{name}” to the vault root?',
    openRight: 'Open to the right',
    addTag: 'Add tag…',
    tagAdded: 'Tag added: {name}',
    setProperty: 'Set property…',
    propName: 'Property name',
    propValue: 'Value',
    propSet: 'Property set: {name}',
    add: 'Add',
    next: 'Next',
    bookmarkAdd: 'Add to bookmarks…',
    bookmarkAdded: 'Added to bookmarks',
    mergeWith: 'Merge entire file with…',
    mergePick: 'Which note should be merged into this one?',
    mergeDone: 'Merged: {name}',
    openDefaultFailed: 'Couldn’t open: {err}',
    cmdCopyFile: 'Copy current file/folder',
    cmdCutFile: 'Cut current file/folder',
    cmdPasteFile: 'Paste into folder…',
    cmdDuplicateFile: 'Duplicate current file/folder',
    cmdCopyPath: 'Copy path of current file',
  },
  ru: {
    cancel: 'Отмена',
    done: 'Готово',
    confirm: 'Подтверждение',
    delete: 'Удалить',
    pickParent: 'Под какую заметку поместить?',
    pickFolder: 'Выберите папку…',
    viewTitle: 'Дерево заметок',
    newNote: 'Новая заметка',
    sortBy: 'Сортировка: {mode}',
    showTags: 'Показать теги',
    showNotes: 'Показать заметки и папки',
    modeNotes: 'Заметки и папки',
    modeTags: 'Теги',
    modeCalCreated: 'Календарь: по дате создания (ещё раз — по изменению)',
    modeCalModified: 'Календарь: по дате изменения (ещё раз — по созданию)',
    calAll: 'Весь календарь',
    calNoDay: 'Без числа',
    calList: 'Список',
    calGrid: 'Сетка',
    calPrev: 'Предыдущий месяц',
    calNext: 'Следующий месяц',
    calToday: 'К сегодняшнему дню',
    calTodayShort: 'Сегодня',
    noNotes: 'Нет заметок',
    noTags: 'В хранилище нет тегов',
    allTags: 'Все теги',
    openFileMenu: 'Открыть в новой вкладке',
    'sort-manual': 'Вручную (перетаскиванием)',
    'sort-name-asc': 'По имени (А → Я)',
    'sort-name-desc': 'По имени (Я → А)',
    'sort-mtime-desc': 'Изменены: сначала новые',
    'sort-mtime-asc': 'Изменены: сначала старые',
    'sort-ctime-desc': 'Созданы: сначала новые',
    'sort-ctime-asc': 'Созданы: сначала старые',
    sortManualOnly: 'Менять порядок можно только при ручной сортировке. Ручной порядок сохранён.',
    newFolder: 'Новая папка',
    revealActive: 'Показать текущую заметку',
    autoReveal: 'Автоматически показывать текущую заметку',
    collapseAll: 'Свернуть всё',
    emptyVault: 'Здесь пока пусто. Нажмите «Новая заметка».',
    emptyBranch: 'Пока пусто. Нажмите «+», чтобы добавить.',
    wholeVault: 'Всё хранилище',
    newNoteInFolder: 'Новая заметка в папке',
    newSubNote: 'Добавить подзаметку',
    upLevelKey: 'На уровень выше (Alt+←)',
    upLevel: 'На уровень выше',
    openBranch: 'Открыть ветку «{name}»',

    setLang: 'Язык',
    setLangDesc: 'Язык интерфейса. Названия команд поменяются после перезапуска Obsidian.',
    langAuto: 'Как в Obsidian',
    setParentKey: 'Свойство для связи с родителем',
    setParentKeyDesc: 'В это свойство подзаметки записывается ссылка на родительскую заметку, например parent: "[[Ведение заметок]]".',
    setSync: 'Список подзаметок у родителя',
    setSyncDesc: 'Плагин сам ведёт у родительской заметки свойство со ссылками на все её подзаметки в порядке дерева: создаёт, обновляет при перемещении и убирает, когда подзаметок не осталось.',
    setChildrenKey: 'Свойство со списком подзаметок',
    setChildrenKeyDesc: 'Если поменять имя, старое свойство в заметках останется — его можно удалить вручную.',
    setHeadings: 'Заголовки в дереве',
    setHeadingsDesc: 'Заголовки заметки показываются под ней как засечки; клик переносит к заголовку в основном окне.',
    optActive: 'Только у открытой заметки',
    optAll: 'У всех заметок',
    optNone: 'Не показывать',
    setCrumbs: 'Цепочка родителей над заметкой',
    setCrumbsDesc: 'Над открытой подзаметкой видна строка «Родитель › Подзаметка»; по родителю можно кликнуть.',
    setPinBranch: 'Закрепить ветку открытой заметки сверху',
    setPinBranchDesc: 'Над деревом постоянно виден путь вида «⌂ › HOME › NOTES» (а в календаре — «[календарь] › 2026 › Декабрь») — к какой папке или ветке относится открытая заметка. Клик по названию ветки (или по любому уровню) открывает эту ветку.',
    setKeep: 'Держать подзаметки рядом с родителем',
    setKeepDesc: 'При перемещении заметки в другую папку её подзаметки переезжают вместе с ней.',
    setAddLink: 'Добавлять ссылку в родительскую заметку',
    setAddLinkDesc: 'Когда заметка становится подзаметкой, в конец родителя дописывается строка «- [[Подзаметка]]».',
    hSubtitle: 'Под названием заметки',
    subDesc: 'Описание',
    subDescDesc: 'Текст из свойства с описанием заметки.',
    subPreview: 'Начало текста',
    subPreviewDesc: 'Первые слова заметки без свойств, заголовков и разметки.',
    subPreviewIfNo: 'Начало текста — только если нет описания',
    subPreviewIfNoDesc: 'Чтобы под заметкой с описанием не было двух строк текста.',
    subTags: 'Теги',
    subTagsDesc: 'Теги заметки маленькими плашками.',
    hCalendar: 'Календарь',
    setCalCreatedKey: 'Свойство с датой создания',
    setCalCreatedKeyDesc: 'Календарь созданных заметок берёт дату из этого свойства, например created: 2026-12-12. Пусто — дата файла.',
    setCalModifiedKey: 'Свойство с датой изменения',
    setCalModifiedKeyDesc: 'То же для изменённых заметок, например modified: 2026-12-12.',
    setCalFileDates: 'Заметки без свойства',
    setCalFileDatesDesc: 'Ставить их по дате файла. Если выключено, такие заметки в календаре не показываются.',
    setCalGridSticky: 'Фиксировать календарь-сетку',
    setCalGridStickyDesc: 'В виде «Сетка» календарь месяца остаётся сверху, пока листаешь заметки выбранного дня.',
    setDescKey: 'Свойство с описанием',
    setDescKeyDesc: 'Из какого свойства брать описание заметки.',
    setPreviewLen: 'Длина превью',
    setPreviewLenDesc: 'Сколько символов текста показывать (видно не больше двух строк).',
    setPure: 'Чистый аутлайнер',
    setPureDesc: 'Только метки аутлайна: ромб — папка, точка — заметка, квадрат — ежедневная заметка. Значки из Iconic или Iconize в дереве не показываются; они остаются в этих плагинах и вернутся, когда выключишь режим.',
    cmdTogglePure: 'Включить или выключить чистый аутлайнер',
    hSlots: 'Горячие клавиши для веток',
    slotsDesc: 'Правой кнопкой на папке или заметке в дереве → «Назначить горячую клавишу…». Откроется окно горячих клавиш на нужной команде: задайте сочетание, и по нему дерево сразу погрузится в эту ветку (заметка ещё и откроется). Веток с клавишами может быть сколько угодно.',
    folder: 'Папка',
    note: 'Заметка',
    remove: 'Убрать',
    setHidden: 'Скрывать файлы',
    setHiddenDesc: 'Какие файлы не показывать в дереве, тегах и календаре; через запятую или с новой строки. Расширение (png, pdf), шаблон имени со звёздочкой (_*, *.excalidraw.md) или путь заметки (Входящие/черновик.md). Пусто — показывать все файлы. Папки всегда видны, как в Obsidian.',

    cmdOpen: 'Открыть дерево заметок',
    cmdReveal: 'Показать текущую заметку в дереве',
    cmdShowNotes: 'Показать заметки и папки',
    cmdShowTags: 'Показать теги',
    cmdShowCalendar: 'Показать календарь',
    cmdZoomIn: 'Погрузиться в текущую заметку',
    cmdZoomOut: 'Дерево: на уровень выше',
    cmdZoomHome: 'Дерево: показать всё хранилище',
    cmdNewSub: 'Новая подзаметка для текущей заметки',
    cmdNewSibling: 'Новая заметка рядом с текущей',
    cmdSetParent: 'Сделать текущую заметку подзаметкой…',
    cmdDetach: 'Вынести текущую заметку на уровень выше',
    cmdIndent: 'Сдвинуть текущую заметку вправо (под предыдущую)',
    cmdMoveUp: 'Переместить текущую заметку вверх',
    cmdMoveDown: 'Переместить текущую заметку вниз',

    slotGone: 'Эта ветка больше не существует',
    cmdJump: 'Перейти: {name}',
    pin: 'Закрепить',
    unpin: 'Открепить',
    cmdTogglePin: 'Закрепить или открепить текущую заметку',
    cmdAssignHotkey: 'Назначить горячую клавишу текущей заметке…',
    hotkeyAssign: 'Назначить горячую клавишу…',
    hotkeyChange: 'Изменить горячую клавишу ({key})…',
    hotkeyRemove: 'Убрать горячую клавишу',
    hotkeyHint: 'Кликните ⊕ рядом с «{name}» и нажмите нужное сочетание клавиш.',
    hotkeyManual: 'Откройте «Настройки → Горячие клавиши», найдите «{name}» и задайте сочетание.',
    hotkeyNone: 'клавиша ещё не задана',
    cantMoveHere: 'Сюда переместить нельзя',
    moveFailed: 'Не удалось переместить: {err}',
    existsIn: '«{name}» уже есть в папке «{folder}»',
    skippedExists: 'Пропущено: «{name}» уже есть в целевой папке',
    cantIndent: 'Сдвинуть вправо некуда',
    alreadyTop: 'Уже на верхнем уровне',
    newSubFor: 'Новая подзаметка для «{name}»',
    create: 'Создать',
    badName: 'Недопустимое имя',
    createNoteFailed: 'Не удалось создать заметку: {err}',
    createFolderFailed: 'Не удалось создать папку: {err}',
    rename: 'Переименовать',
    nameTaken: 'Такое имя уже занято',
    renameFailed: 'Не удалось переименовать: {err}',
    delFolder: 'Удалить папку «{name}» со всем содержимым?',
    delNote: 'Удалить «{name}»?',
    delKeepsSubs: 'Подзаметки не удалятся — они поднимутся на уровень папки.',
    zoomIn: 'Погрузиться',
    newNoteNext: 'Новая заметка рядом',
    makeSubOf: 'Сделать подзаметкой…',
    moveUpLevel: 'Вынести на уровень выше',
    openNewTab: 'Открыть в новой вкладке',

    // файловый менеджер
    fileNewNote: 'Новая заметка здесь',
    fileNewFolder: 'Новая папка здесь',
    fileRename: 'Переименовать',
    fileDelete: 'Удалить',
    fileDuplicate: 'Дублировать',
    fileCopy: 'Копировать',
    fileCut: 'Вырезать',
    filePaste: 'Вставить здесь',
    filePasteFolder: 'Вставить в папку…',
    fileCopyPath: 'Копировать путь',
    fileCopyLink: 'Копировать wiki-ссылку',
    fileMoveToFolder: 'Переместить в папку…',
    fileMoveRoot: 'Переместить в корень хранилища',
    filePasteName: 'Имя на новом месте',
    fileCopied: 'Скопировано: {name}',
    fileCutDone: 'Вырезано: {name}. Вставьте в папку или рядом с заметкой.',
    filePasted: 'Вставлено: {name}',
    filePasteFailed: 'Не удалось вставить: {err}',
    fileCopyFailed: 'Не удалось скопировать: {err}',
    fileCopyNameFailed: 'Файл с таким именем уже существует',
    fileNothingToPaste: 'Нечего вставлять',
    fileSourceGone: 'Исходный файл больше не существует',
    fileCantPasteIntoSelf: 'Нельзя вставить папку в саму себя',
    filePasteConfirm: 'Вставить сюда элементов: {count}?',
    fileMoveRootConfirm: 'Переместить «{name}» в корень хранилища?',
    openRight: 'Открыть в области справа',
    addTag: 'Добавить тег…',
    tagAdded: 'Тег добавлен: {name}',
    setProperty: 'Задать свойство…',
    propName: 'Имя свойства',
    propValue: 'Значение',
    propSet: 'Свойство задано: {name}',
    add: 'Добавить',
    next: 'Далее',
    bookmarkAdd: 'Добавить в закладки…',
    bookmarkAdded: 'Добавлено в закладки',
    mergeWith: 'Объединить весь файл с…',
    mergePick: 'Какую заметку объединить с этой?',
    mergeDone: 'Объединено: {name}',
    openDefaultFailed: 'Не удалось открыть: {err}',
    cmdCopyFile: 'Копировать текущий файл/папку',
    cmdCutFile: 'Вырезать текущий файл/папку',
    cmdPasteFile: 'Вставить в папку…',
    cmdDuplicateFile: 'Дублировать текущий файл/папку',
    cmdCopyPath: 'Копировать путь текущего файла',
  },
};

let LANG = 'en';

// 'auto' — язык интерфейса Obsidian; всё, что не русский, показываем по-английски
function resolveLanguage(choice) {
  if (choice === 'en' || choice === 'ru') return choice;
  let lang = '';
  try {
    // getLanguage() есть в новых версиях Obsidian; в старых язык интерфейса совпадает с локалью moment
    lang = typeof getLanguage === 'function' ? getLanguage() : moment && moment.locale();
  } catch (e) {
    lang = '';
  }
  return String(lang || 'en').toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

// {modifiers: ['Mod', 'Shift'], key: '1'} -> «⌘⇧1» на Mac, «Ctrl+Shift+1» на остальных
function formatHotkey(hk) {
  if (!hk) return '';
  const mac = Platform && Platform.isMacOS;
  const names = mac
    ? { Mod: '⌘', Meta: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' }
    : { Mod: 'Ctrl', Meta: 'Win', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift' };
  const arrows = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
  const mods = (hk.modifiers || []).map((m) => names[m] || m);
  let key = arrows[hk.key] || hk.key || '';
  if (key.length === 1) key = key.toUpperCase();
  return mac ? mods.join('') + key : mods.concat(key).join('+');
}

// CSS-переменная на элементе: через setCssProps, где он есть, без прямого el.style.color
// название узла: у тега — последняя часть, у файла и папки — имя без расширения
function nodeName(n) {
  return n.isGroup ? n.name : displayName(n.af);
}

const pad2 = (n) => (n < 10 ? '0' : '') + n;
const dayKey = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());

// дата из свойства: 2026-12-12, 2026-12-12T14:30, 2026-12 (только месяц), [[2026-12-12]], 12.12.2026
function parseDateProp(v) {
  if (Array.isArray(v)) v = v[0];
  if (v instanceof Date && !isNaN(v)) v = v.toISOString();
  if (typeof v === 'number' && v > 1e11) {
    const x = new Date(v);
    return { y: x.getFullYear(), m: x.getMonth() + 1, d: x.getDate(), hasTime: true, ts: v };
  }
  if (typeof v !== 'string') return null;
  const str = v.replace(/\|[^\]]*\]\]/, ']]');
  let y, m, d = null, h = null, mi = null, r;
  if ((r = str.match(/(\d{4})-(\d{1,2})(?:-(\d{1,2}))?(?:[T ](\d{1,2}):(\d{2}))?/))) {
    y = +r[1]; m = +r[2]; if (r[3]) d = +r[3]; if (r[4]) { h = +r[4]; mi = +r[5]; }
  } else if ((r = str.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ ,]+(\d{1,2}):(\d{2}))?/))) {
    y = +r[3]; m = +r[2]; d = +r[1]; if (r[4]) { h = +r[4]; mi = +r[5]; }
  } else return null;
  if (m < 1 || m > 12 || (d !== null && (d < 1 || d > 31)) || (h !== null && (h > 23 || mi > 59))) return null;
  return { y, m, d, hasTime: h !== null, ts: new Date(y, m - 1, d || 1, h || 0, mi || 0).getTime() };
}

function formatTime(ts) {
  const d = new Date(ts);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

// значок «календарь с карандашом» (в наборе Lucide у Obsidian такого нет) — в том же стиле, что и остальные
function setCalendarPenIcon(el) {
  el.empty();
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const attrs = {
    xmlns: NS, width: '24', height: '24', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    class: 'svg-icon lucide-calendar-pen',
  };
  for (const k in attrs) svg.setAttribute(k, attrs[k]);
  for (const d of [
    'M10 21H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4',
    'M16 2v4', 'M8 2v4', 'M3 10h18',
    'M21.878 15.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z',
  ]) {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  el.appendChild(svg);
}

function setCssVar(el, name, value) {
  if (typeof el.setCssProps === 'function') el.setCssProps({ [name]: value });
  else el.style.setProperty(name, value);
}

function t(key, vars) {
  const s = (STRINGS[LANG] && STRINGS[LANG][key]) || STRINGS.en[key] || key;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
}

const SORT_MODES = [['manual'], ['name-asc', 'name-desc'], ['mtime-desc', 'mtime-asc'], ['ctime-desc', 'ctime-asc']];

class TextPromptModal extends Modal {
  constructor(app, title, value, cta, resolve) {
    super(app);
    this.title = title;
    this.value = value;
    this.cta = cta;
    this.resolve = resolve;
    this.done = false;
  }
  onOpen() {
    this.titleEl.setText(this.title);
    const input = this.contentEl.createEl('input', { type: 'text', cls: 'ot-prompt-input' });
    input.value = this.value;
    const submit = () => {
      const v = input.value.trim();
      if (!v) return;
      this.done = true;
      this.resolve(v);
      this.close();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
    });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText(this.cta).setCta().onClick(submit))
      .addButton((b) => b.setButtonText(t('cancel')).onClick(() => this.close()));
    window.setTimeout(() => { input.focus(); input.select(); }, 0);
  }
  onClose() {
    this.contentEl.empty();
    if (!this.done) this.resolve(null);
  }
}

const promptText = (app, title, value = '', cta = t('done')) =>
  new Promise((resolve) => new TextPromptModal(app, title, value, cta, resolve).open());

class ConfirmModal extends Modal {
  constructor(app, message, resolve) {
    super(app);
    this.message = message;
    this.resolve = resolve;
    this.done = false;
  }
  onOpen() {
    this.titleEl.setText(t('confirm'));
    this.contentEl.createEl('p', { text: this.message });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText(t('delete')).setWarning().onClick(() => {
        this.done = true; this.resolve(true); this.close();
      }))
      .addButton((b) => b.setButtonText(t('cancel')).onClick(() => this.close()));
  }
  onClose() {
    this.contentEl.empty();
    if (!this.done) this.resolve(false);
  }
}

const confirmAction = (app, message) =>
  new Promise((resolve) => new ConfirmModal(app, message, resolve).open());

class NoteSuggestModal extends FuzzySuggestModal {
  constructor(app, files, onChoose, placeholder) {
    super(app);
    this.files = files;
    this.onChoose = onChoose;
    this.setPlaceholder(placeholder || t('pickParent'));
  }
  getItems() { return this.files; }
  getItemText(f) { return f.path.replace(/\.md$/, ''); }
  onChooseItem(f) { this.onChoose(f); }
}

// выбор папки хранилища (для «Переместить в папку…» и «Вставить в папку…»)
class FolderSuggestModal extends FuzzySuggestModal {
  constructor(app, folders, onChoose, placeholder) {
    super(app);
    this.folders = folders;
    this.onChoose = onChoose;
    this.setPlaceholder(placeholder || t('pickFolder'));
  }
  getItems() { return this.folders; }
  getItemText(f) { return f.isRoot() ? '/' : f.path; }
  onChooseItem(f) { this.onChoose(f); }
}

// простой ввод текста с подтверждением (имя копии, имя при вставке)
class NamePromptModal extends TextPromptModal {
  constructor(app, title, value, resolve) {
    super(app, title, value, t('done'), resolve);
  }
}
const promptName = (app, title, value = '') =>
  new Promise((resolve) => new NamePromptModal(app, title, value, resolve).open());

/* ------------------------------------------------------------------ */
/* Панель-дерево                                                       */
/* ------------------------------------------------------------------ */

class OutlineTreeView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.tree = null;
    this.visible = [];
    this.selectedId = null;
    this.activeId = null;
    this.dragId = null;
    this.dropTarget = null;
    this.zoomId = null;   // узел, в который «погрузились»
    this.base = null;     // фактический корень отображения
    this.mode = 'tree';   // tree — папки и заметки, tags — дерево тегов, calendar — год › месяц › день
    this.calKind = 'ctime'; // календарь по дате создания (ctime) или изменения (mtime)
    this.calView = 'list';  // календарь списком (list) или плиткой — сеткой месяца (grid)
    this.calDay = null;     // выбранный в сетке день 'YYYY-MM-DD'
    this.calMonth = null;   // показанный в сетке месяц 'YYYY-MM'
    this.zooms = {};      // погружение запоминается отдельно для каждого режима
    this.modeButtons = {};
  }

  get tagMode() { return this.mode === 'tags'; }
  get calMode() { return this.mode === 'calendar'; }
  // теги и календарь — «сгруппированные» виды: строки нельзя перетаскивать и переставлять
  get groupMode() { return this.mode !== 'tree'; }

  setMode(mode) {
    if (mode === this.mode) {
      // повторное нажатие на календарь: созданные ⇄ изменённые
      if (mode !== 'calendar') return;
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
    this.app.workspace.requestSaveLayout();
  }

  setCalView(view) {
    if (this.calView === view) return;
    this.calView = view;
    this.selectedId = null;
    this.updateModeButton();
    this.render();
    this.app.workspace.requestSaveLayout();
  }

  updateModeButton() {
    for (const b of this.createButtons || []) b.toggleClass('ot-hidden', this.groupMode);
    if (this.calSwitch) {
      this.calSwitch.toggleClass('ot-hidden', !this.calMode);
      for (const v in this.calViewButtons) this.calViewButtons[v].toggleClass('is-active', v === (this.calView === 'grid' ? 'grid' : 'list'));
    }
    const bs = this.modeButtons;
    if (!bs || !bs.tree) return;
    for (const m in bs) bs[m].toggleClass('is-active', m === this.mode);
    const cal = bs.calendar;
    const kind = this.calKind === 'mtime' ? 'mtime' : 'ctime';
    if (cal.dataset.kind !== kind) {
      cal.dataset.kind = kind;
      if (kind === 'mtime') setCalendarPenIcon(cal); else setIcon(cal, 'calendar');
    }
    cal.setAttr('aria-label', kind === 'mtime' ? t('modeCalModified') : t('modeCalCreated'));
  }

  currentTree() {
    if (this.tagMode) return this.plugin.buildTagTree();
    if (this.calMode) return this.plugin.buildCalendarTree(this.calKind);
    return this.plugin.buildTree();
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t('viewTitle'); }
  getIcon() { return 'list-tree'; }

  // зум сохраняется в раскладке Obsidian и переживает перезапуск
  getState() {
    const s = super.getState();
    s.zoom = this.zoomId;
    s.mode = this.mode;
    s.cal = this.calKind;
    s.calView = this.calView;
    return s;
  }

  async setState(state, result) {
    if (state && (state.mode === 'tags' || state.mode === 'calendar')) this.mode = state.mode;
    if (state && state.cal === 'mtime') this.calKind = 'mtime';
    if (state && state.calView === 'grid') this.calView = 'grid';
    this.updateModeButton();
    if (state && 'zoom' in state) this.zoomId = typeof state.zoom === 'string' ? state.zoom : null;
    await super.setState(state, result);
    this.render();
  }

  zoomTo(node) {
    this.zoomId = node && node.parent ? node.id : null;
    this.selectedId = null;
    if (node && node.parent) this.plugin.fold[node.id] = true;
    this.render();
    this.app.workspace.requestSaveLayout();
    if (this.listEl) this.listEl.focus();
  }

  zoomOut() {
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
        if (branch.parent === this.tree.root) {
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

  activeNoteNode() {
    if (!this.tree || !this.activeId) return null;
    const direct = this.tree.nodes.get(this.activeId);
    if (direct && !direct.isGroup) return direct;
    for (const n of this.tree.nodes.values()) if (n.fileId === this.activeId) return n;
    return null;
  }

  // ветка, в которой лежит открытая заметка: её родитель в дереве (папка или родительская заметка)
  activeBranch() {
    if (this.groupMode || !this.tree || !this.activeId) return null;
    const n = this.activeNoteNode();
    if (!n || !n.parent || n.parent === this.tree.root) return null;
    return n.parent;
  }

  // календарная ветка открытой заметки: год и месяц, в котором она стоит
  activeCalendarBranch() {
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

  async onOpen() {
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
    for (const m in mb) mb[m].addClass('ot-mode-btn');
    // в календаре справа от его кнопки — выбор вида: список или сетка
    this.calSwitch = btns.createDiv('ot-cal-switch');
    this.calViewButtons = {};
    for (const [view, icon, label] of [['list', 'list', t('calList')], ['grid', 'layout-grid', t('calGrid')]]) {
      const b = this.calSwitch.createDiv({ cls: 'clickable-icon ot-cal-switch-btn', attr: { 'aria-label': label } });
      setIcon(b, icon);
      b.addEventListener('click', () => this.setCalView(view));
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

  headerButton(parent, icon, label, cb) {
    const b = parent.createDiv({ cls: 'clickable-icon nav-action-button', attr: { 'aria-label': label } });
    setIcon(b, icon);
    b.addEventListener('click', cb);
    return b;
  }

  updateAutoRevealButton() {
    if (this.autoRevealButton) this.autoRevealButton.toggleClass('is-active', !!this.plugin.settings.autoReveal);
  }

  updateSortButton() {
    const b = this.sortButton;
    if (!b) return;
    const mode = this.plugin.settings.sortMode;
    b.setAttr('aria-label', t('sortBy', { mode: t('sort-' + mode) }));
    b.toggleClass('is-active', mode !== 'manual');
  }

  showSortMenu(e) {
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

  /* ---------- отрисовка ---------- */

  render() {
    if (!this.listEl) return;
    // настройки ежедневных заметок — один раз на отрисовку: по ним метка становится квадратом
    this.dailyCfg = this.plugin.dailyConfig();
    const tree = this.currentTree();
    this.tree = tree;
    this.listEl.toggleClass('ot-tags-mode', this.tagMode);
    this.listEl.toggleClass('ot-cal-mode', this.calMode);
    const scroll = this.listEl.scrollTop;
    this.listEl.empty();
    this.visible = [];
    const active = this.app.workspace.getActiveFile();
    this.activeId = active ? idOf(active) : null;
    const gridMode = this.calMode && this.calView === 'grid';
    const stickyGrid = gridMode && this.plugin.settings.calGridSticky !== false;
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
      return;
    }

    let base = this.zoomId ? tree.nodes.get(this.zoomId) : null;
    if (!base) { base = tree.root; this.zoomId = null; }
    this.base = base;
    this.renderZoomHeader();

    const showHeadings = base !== tree.root && this.plugin.showHeadingsFor(base, this.activeId);
    if (showHeadings) this.renderHeadings(base.af, this.listEl);
    if (!base.children.length && !showHeadings) {
      this.listEl.createDiv({
        cls: 'ot-empty',
        text: base === tree.root ? (this.tagMode ? t('noTags') : this.calMode ? t('noNotes') : t('emptyVault')) : t('emptyBranch'),
      });
    }
    if (base.isGroup) this.renderGroupChildren(base, this.listEl);
    else for (const n of base.children) this.renderNode(n, this.listEl);
    this.listEl.scrollTop = scroll;
  }

  renderZoomHeader() {
    const el = this.zoomEl;
    if (!el || !this.tree) return;
    // в виде «Сетка» строка с веткой не нужна и только занимает место
    if (this.calMode && this.calView === 'grid') {
      el.empty();
      el.toggleClass('is-hidden', true);
      return;
    }
    el.empty();
    const base = this.base;
    const root = this.tree.root;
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
    if (isNote(base.af)) {
      title.addEventListener('click', (e) => this.app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(base.af));
    }
    const actions = line.createSpan('ot-zoom-actions');
    if (!this.groupMode && (base.isFolder || isNote(base.af))) {
      const add = actions.createSpan({
        cls: 'clickable-icon ot-zoom-add',
        attr: { 'aria-label': base.isFolder ? t('newNoteInFolder') : t('newSubNote') },
      });
      setIcon(add, 'plus');
      add.addEventListener('click', () => this.plugin.createNote(base));
    }
    const up = actions.createSpan({ cls: 'clickable-icon', attr: { 'aria-label': t('upLevelKey') } });
    setIcon(up, 'arrow-up-left');
    up.addEventListener('click', () => this.zoomOut());
  }

  // закреплённая строка пути к ветке открытой заметки (когда дерево не погружено)
  renderPinnedBranch(branch, root) {
    const line = this.zoomEl.createDiv('ot-zoom-line');
    const chain = [];
    for (let p = branch; p && p !== root; p = p.parent) chain.unshift(p);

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
  renderPinnedCalendar({ year, month, day }) {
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
  openCalendarBranch(node, branch) {
    if (this.calMode && this.calView === 'grid') {
      const monthNode = node.level === 'month' ? node : branch && branch.month;
      if (!monthNode) return;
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
  renderHeadings(file, parentEl) {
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

  renderNode(node, parentEl) {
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
    if (hasKids) {
      setIcon(toggle, 'chevron-right');
      if (open) toggle.addClass('is-open');
    }

    const icon = row.createDiv('ot-icon');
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
      if (showHeadings) this.renderHeadings(node.af, kids);
      for (const c of node.children) this.renderNode(c, kids);
    }
  }

  // строка тега или дня календаря: раскрывается как папка,
  // внутри — вложенные теги (месяцы, дни) и заметки
  renderTagNode(node, item, row) {
    const hasKids = node.children.length > 0;
    const open = hasKids && this.plugin.isExpanded(node);
    const toggle = row.createDiv('ot-toggle');
    if (hasKids) {
      setIcon(toggle, 'chevron-right');
      if (open) toggle.addClass('is-open');
    }
    const icon = row.createDiv('ot-icon ot-tag-icon');
    // иконка и цвет тега из Iconic, если назначены
    const custom = node.isTag ? this.plugin.tagIconFor(node.tag) : null;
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
      this.renderGroupChildren(node, kids);
    }
  }

  renderGroupChildren(node, el) {
    // в месяце заметки без числа собираются под плашку «—» после дней
    const noDay = node.level === 'month' ? node.children.filter((c) => !c.isCal) : [];
    for (const c of node.children) if (!noDay.includes(c)) this.renderNode(c, el);
    if (noDay.length) this.renderDay({ id: node.id + '-', children: noDay, noDay: true }, el);
  }

  // день в календаре — ветка месяца: слева плашка «13 вс», справа заметки дня;
  // первая заметка (ежедневная, если есть) стоит на одной строке с плашкой
  renderDay(node, parentEl) {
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

  // сетка: месяц (всегда 6 недель); под числом закрашенная точка — ежедневная заметка,
  // колечко — другие заметки этого дня; ниже сетки — заметки выбранного дня
  renderMonthGrid(tree, gridHost) {
    const plugin = this.plugin;
    const keyOf = dayKey;
    const todayKey = keyOf(new Date());
    if (!this.calDay) this.calDay = todayKey;
    if (!this.calMonth) this.calMonth = this.calDay.slice(0, 7);
    const [y, m] = this.calMonth.split('-').map(Number);
    const lang = LANG === 'ru' ? 'ru' : 'en';
    const weekStart = lang === 'ru' ? 1 : 0; // по-русски неделя с понедельника
    const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);

    // в дне сначала ежедневная заметка (isDaily), потом остальные
    const kidsOf = (key) => { const n = tree.nodes.get('cal:' + key); return n ? n.children : []; };
    const goMonth = (d) => { this.calMonth = d.getFullYear() + '-' + pad2(d.getMonth() + 1); };

    const wrap = (gridHost || this.listEl).createDiv('ot-cal-grid-wrap');
    const head = wrap.createDiv('ot-cal-head');
    const first = new Date(y, m - 1, 1);
    head.createDiv({ cls: 'ot-cal-title', text: cap(new Intl.DateTimeFormat(lang, { month: 'short' }).format(first)) + ' ' + y });
    const navBox = head.createDiv('ot-cal-navbox');
    const nav = (icon, label, delta) => {
      const b = navBox.createDiv({ cls: 'clickable-icon ot-cal-nav', attr: { 'aria-label': label } });
      setIcon(b, icon);
      b.addEventListener('click', () => { goMonth(new Date(y, m - 1 + delta, 1)); this.render(); });
    };
    nav('chevron-left', t('calPrev'), -1);
    const today = navBox.createDiv({ cls: 'ot-cal-today', text: t('calTodayShort'), attr: { 'aria-label': t('calToday') } });
    today.addEventListener('click', () => {
      this.calDay = todayKey;
      this.calMonth = todayKey.slice(0, 7);
      this.render();
    });
    nav('chevron-right', t('calNext'), 1);

    const grid = wrap.createDiv('ot-cal-grid');
    const wd = new Intl.DateTimeFormat(lang, { weekday: 'short' });
    for (let i = 0; i < 7; i++) {
      const d = new Date(2024, 0, 7 + weekStart + i); // 7 января 2024 — воскресенье
      grid.createDiv({ cls: 'ot-cal-wd', text: wd.format(d).replace('.', '').toUpperCase() });
    }
    const lead = (first.getDay() - weekStart + 7) % 7;
    for (let i = 0; i < 42; i++) {
      const d = new Date(y, m - 1, 1 - lead + i);
      const key = keyOf(d);
      const kids = kidsOf(key);
      const daily = kids.filter((k) => k.isDaily), others = kids.filter((k) => !k.isDaily);
      const cell = grid.createDiv('ot-cal-cell');
      cell.createDiv({ cls: 'ot-cal-num', text: String(d.getDate()) });
      const dots = cell.createDiv('ot-cal-dots');
      if (daily.length) dots.createSpan('ot-cal-dot is-daily');
      if (others.length) dots.createSpan('ot-cal-dot is-other');
      if (d.getMonth() !== m - 1) cell.addClass('is-outside');
      if (key === todayKey) cell.addClass('is-today');
      if (key === this.calDay) cell.addClass('is-selected');
      if (kids.length) cell.setAttr('aria-label', String(kids.length));
      cell.addEventListener('click', () => {
        this.calDay = key;
        if (d.getMonth() !== m - 1) goMonth(d);
        this.selectedId = null;
        this.render();
      });
    }

    // заметки выбранного дня простым списком, без плашки и линий (день виден в сетке):
    // сначала ежедневная, потом остальные
    if (this.calDay.slice(0, 7) !== this.calMonth) return;
    const kids = kidsOf(this.calDay);
    const list = this.listEl.createDiv('ot-cal-day-list');
    for (const c of kids) this.renderNode(c, list);
    if (!kids.length) list.createDiv({ cls: 'ot-empty', text: t('noNotes') });
  }

  rowEl(id) {
    return this.listEl ? this.listEl.querySelector(`.ot-row[data-id="${CSS.escape(id)}"]`) : null;
  }

  select(id, scroll = false) {
    this.selectedId = id;
    this.listEl.querySelectorAll('.ot-row.is-selected').forEach((r) => r.removeClass('is-selected'));
    const r = this.rowEl(id);
    if (r) {
      r.addClass('is-selected');
      if (scroll) r.scrollIntoView({ block: scroll === 'center' ? 'center' : 'nearest' });
    }
  }

  highlightActive() {
    if (!this.listEl) return;
    const f = this.app.workspace.getActiveFile();
    this.activeId = f ? idOf(f) : null;
    this.listEl.querySelectorAll('.ot-row.is-active').forEach((r) => r.removeClass('is-active'));
    if (this.activeId) {
      this.listEl.querySelectorAll(`.ot-row[data-fid="${CSS.escape(this.activeId)}"]`).forEach((r) => r.addClass('is-active'));
    }
    this.renderZoomHeader();
  }

  // auto — вызов при открытии заметки: если её строка уже видна на экране, только выделяем, ничего не двигая
  reveal(file, auto = false) {
    if (auto && this.listEl) {
      const fid = idOf(file);
      const box = this.listEl.getBoundingClientRect();
      const shown = Array.from(this.listEl.querySelectorAll(`.ot-row[data-fid="${CSS.escape(fid)}"]`)).find((r) => {
        const b = r.getBoundingClientRect();
        return b.height > 0 && b.top >= box.top && b.bottom <= box.bottom;
      });
      if (shown) { this.select(shown.dataset.id); return; }
    }
    const tree = this.currentTree();
    let n = tree.nodes.get(idOf(file));
    if (this.groupMode) {
      // первое место, где заметка стоит под тегом или днём (внутри погружения, если можно)
      const all = Array.from(tree.nodes.values()).filter((x) => x.fileId === idOf(file));
      const inZoom = (x) => { for (let p = x; p; p = p.parent) if (p.id === this.zoomId) return true; return false; };
      n = all.find(inZoom) || all[0];
    }
    if (!n) return;
    if (this.calMode && this.calView === 'grid') {
      // плитка: переходим к месяцу и дню заметки
      const day = n.parent && n.parent.level === 'day' ? n.parent.id.slice(4) : null;
      if (!day) return;
      this.calDay = day;
      this.calMonth = day.slice(0, 7);
      this.render();
      this.select(n.id, 'center');
      return;
    }
    // если заметка вне текущего погружения — выходим на верх
    if (this.zoomId) {
      let inside = false;
      for (let p = n; p; p = p.parent) if (p.id === this.zoomId) { inside = true; break; }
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

  selectedNode() {
    return this.selectedId && this.tree ? this.tree.nodes.get(this.selectedId) : null;
  }

  newNoteFromSelection() {
    if (this.groupMode) return this.plugin.createNote(this.plugin.buildTree().root);
    const n = this.selectedNode();
    if (!n) return this.plugin.createNote(this.base || this.tree.root);
    if (n.isFolder) return this.plugin.createNote(n);
    return this.plugin.createNote(n.parent, n);
  }

  newFolderFromSelection() {
    if (this.groupMode) return this.plugin.createFolder(this.plugin.buildTree().root);
    const n = this.selectedNode();
    return this.plugin.createFolder(n || this.base || this.tree.root);
  }

  /* ---------- события ---------- */

  bindEvents() {
    const list = this.listEl;
    const rowOf = (e) => (e.target instanceof Element ? e.target.closest('.ot-row') : null);
    const nodeOf = (row) => (row && this.tree ? this.tree.nodes.get(row.dataset.id) : null);

    this.registerDomEvent(list, 'click', (e) => {
      const heading = e.target instanceof Element ? e.target.closest('.ot-heading') : null;
      if (heading) {
        const file = this.app.vault.getAbstractFileByPath(heading.dataset.file);
        if (file instanceof TFile) this.plugin.openHeading(file, Number(heading.dataset.index), Keymap.isModEvent(e));
        return;
      }
      const node = nodeOf(rowOf(e));
      if (!node) return;
      this.select(node.id);
      const t = e.target;
      if (t.closest('.ot-pin')) {
        e.stopPropagation();
        this.plugin.togglePin(node);
        return;
      }
      if (t.closest('.ot-add')) {
        e.stopPropagation();
        this.plugin.createNote(node);
        return;
      }
      if (t.closest('.ot-toggle')) {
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
      this.app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(node.af);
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
          .onClick(() => this.plugin.createNote(this.base || this.tree.root)));
        menu.addItem((i) => i.setTitle(t('newFolder')).setIcon('folder-plus')
          .onClick(() => this.plugin.createFolder(this.base || this.tree.root)));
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
      if (!node) return;
      this.dragId = node.id;
      row.addClass('is-dragging');
      e.dataTransfer.effectAllowed = 'copyMove';
      const text = node.isFolder ? node.af.path : this.app.fileManager.generateMarkdownLink(node.af, '');
      e.dataTransfer.setData('text/plain', text);
    });

    this.registerDomEvent(list, 'dragover', (e) => {
      if (!this.dragId || !this.tree) return;
      const src = this.tree.nodes.get(this.dragId);
      if (!src) return;
      this.clearDropMarks();
      this.dropTarget = null;
      const row = rowOf(e);
      if (!row) {
        const base = this.base || this.tree.root;
        if (this.plugin.canMoveInto(src, base)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          list.addClass('drop-root');
          this.dropTarget = { id: base.id, pos: 'inside' };
        }
        return;
      }
      const target = nodeOf(row);
      const pos = this.dropPosition(e, row, src, target);
      if (!pos) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      row.addClass(pos === 'inside' ? 'drop-inside' : pos === 'before' ? 'drop-before' : 'drop-after');
      this.dropTarget = { id: target.id, pos };
    });

    this.registerDomEvent(list, 'dragleave', (e) => {
      if (!e.relatedTarget || !list.contains(e.relatedTarget)) this.clearDropMarks();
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
          this.select(this.visible[0].id, true);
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
        if (e.shiftKey) p.outdent(node); else p.indent(node);
        return;
      }
      if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); p.shift(node, -1); return; }
      if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); p.shift(node, 1); return; }

      const i = this.visible.indexOf(node);
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          if (i >= 0 && i < this.visible.length - 1) this.select(this.visible[i + 1].id, true);
          break;
        case 'ArrowUp':
          e.preventDefault();
          if (i > 0) this.select(this.visible[i - 1].id, true);
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (node.children.length && !p.isExpanded(node)) p.setExpanded(node, true);
          else if (node.children.length && this.visible[i + 1]) this.select(this.visible[i + 1].id, true);
          break;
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
          else this.app.workspace.getLeaf(false).openFile(node.af);
          break;
        case 'F2':
          e.preventDefault();
          p.rename(node);
          break;
      }
    });
  }

  // меню в дереве тегов: у заметки — обычное меню файла Obsidian (с пунктами других плагинов)
  fillTagModeMenu(menu, node, anchorEvent) {
    if (node.isGroup) {
      menu.addItem((i) => i.setTitle(t('zoomIn')).setIcon('zoom-in').onClick(() => this.zoomTo(node)));
      return;
    }
    menu.addItem((i) => i.setTitle(t('zoomIn')).setIcon('zoom-in').setSection('tree').onClick(() => this.zoomTo(node)));
    // полное файловое меню; flat — не трогаем «соседей» по дню календаря
    this.plugin.fillFileMenu(menu, node, this, { flat: true });
  }

  dropPosition(e, row, src, target) {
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

  clearDropMarks() {
    if (!this.listEl) return;
    this.listEl.removeClass('drop-root');
    this.listEl.querySelectorAll('.drop-before, .drop-after, .drop-inside')
      .forEach((r) => r.removeClass('drop-before', 'drop-after', 'drop-inside'));
  }

  endDrag() {
    this.dragId = null;
    this.dropTarget = null;
    this.clearDropMarks();
    if (this.listEl) this.listEl.querySelectorAll('.is-dragging').forEach((r) => r.removeClass('is-dragging'));
  }
}

/* ------------------------------------------------------------------ */
/* Настройки                                                           */
/* ------------------------------------------------------------------ */

class OutlineTreeSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    const s = this.plugin.settings;
    containerEl.empty();

    new Setting(containerEl)
      .setName(t('setLang'))
      .setDesc(t('setLangDesc'))
      .addDropdown((d) => d
        .addOption('auto', t('langAuto'))
        .addOption('en', 'English')
        .addOption('ru', 'Русский')
        .setValue(s.language)
        .onChange((v) => {
          s.language = v;
          LANG = resolveLanguage(v);
          this.plugin.saveSettings();
          this.display();
        }));

    new Setting(containerEl)
      .setName(t('setParentKey'))
      .setDesc(t('setParentKeyDesc'))
      .addText((t) => t.setPlaceholder('parent').setValue(s.parentKey).onChange((v) => {
        s.parentKey = v.trim() || 'parent';
        this.plugin.saveSettings();
      }));

    new Setting(containerEl)
      .setName(t('setSync'))
      .setDesc(t('setSyncDesc'))
      .addToggle((t) => t.setValue(s.syncChildren).onChange((v) => {
        s.syncChildren = v;
        this.plugin.saveSettings();
      }));

    new Setting(containerEl)
      .setName(t('setChildrenKey'))
      .setDesc(t('setChildrenKeyDesc'))
      .addText((t) => t.setPlaceholder('children').setValue(s.childrenKey).onChange((v) => {
        s.childrenKey = v.trim() || 'children';
        this.plugin.saveSettings();
      }));

    new Setting(containerEl)
      .setName(t('setHeadings'))
      .setDesc(t('setHeadingsDesc'))
      .addDropdown((d) => d
        .addOption('active', t('optActive'))
        .addOption('all', t('optAll'))
        .addOption('none', t('optNone'))
        .setValue(s.headings)
        .onChange((v) => {
          s.headings = v;
          this.plugin.headingSigs.clear();
          this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName(t('setCrumbs'))
      .setDesc(t('setCrumbsDesc'))
      .addToggle((t) => t.setValue(s.noteBreadcrumbs).onChange((v) => {
        s.noteBreadcrumbs = v;
        this.plugin.saveSettings();
      }));

    new Setting(containerEl)
      .setName(t('setPinBranch'))
      .setDesc(t('setPinBranchDesc'))
      .addToggle((t) => t.setValue(s.pinBranch).onChange((v) => {
        s.pinBranch = v;
        this.plugin.saveSettings();
      }));

    new Setting(containerEl)
      .setName(t('setKeep'))
      .setDesc(t('setKeepDesc'))
      .addToggle((t) => t.setValue(s.keepWithParent).onChange((v) => {
        s.keepWithParent = v;
        this.plugin.saveSettings();
      }));

    new Setting(containerEl)
      .setName(t('setAddLink'))
      .setDesc(t('setAddLinkDesc'))
      .addToggle((t) => t.setValue(s.addLinkInParent).onChange((v) => {
        s.addLinkInParent = v;
        this.plugin.saveSettings();
      }));

    new Setting(containerEl).setName(t('hSubtitle')).setHeading();
    const tog = (name, desc, key, redraw) => new Setting(containerEl).setName(name).setDesc(desc)
      .addToggle((t) => t.setValue(!!s[key]).onChange((v) => {
        s[key] = v;
        this.plugin.saveSettings();
        if (redraw) this.display();
      }));
    tog(t('subDesc'), t('subDescDesc'), 'subDescription', true);
    tog(t('subPreview'), t('subPreviewDesc'), 'subPreview', true);
    if (s.subPreview && s.subDescription) {
      tog(t('subPreviewIfNo'), t('subPreviewIfNoDesc'), 'previewIfNoDescription', false);
    }
    tog(t('subTags'), t('subTagsDesc'), 'subTags', false);

    if (s.subDescription) {
      new Setting(containerEl)
        .setName(t('setDescKey'))
        .setDesc(t('setDescKeyDesc'))
        .addText((t) => t.setPlaceholder('description').setValue(s.descriptionKey).onChange((v) => {
          s.descriptionKey = v.trim() || 'description';
          this.plugin.saveSettings();
        }));
    }

    if (s.subPreview) {
      new Setting(containerEl)
        .setName(t('setPreviewLen'))
        .setDesc(t('setPreviewLenDesc'))
        .addSlider((sl) => sl.setLimits(40, 300, 20).setValue(s.previewLength).setDynamicTooltip().onChange((v) => {
          s.previewLength = v;
          if (this.plugin.previews) this.plugin.previews.clear();
          this.plugin.saveSettings();
        }));
    }

    new Setting(containerEl)
      .setName(t('setPure'))
      .setDesc(t('setPureDesc'))
      .addToggle((x) => x.setValue(!!s.pureOutliner).onChange((v) => {
        s.pureOutliner = v;
        this.plugin.saveSettings();
        this.display();
      }));

    new Setting(containerEl).setName(t('hCalendar')).setHeading();
    const keySetting = (name, desc, key, ph) => new Setting(containerEl).setName(t(name)).setDesc(t(desc))
      .addText((x) => x.setPlaceholder(ph).setValue(s[key]).onChange((v) => {
        s[key] = v.trim();
        this.plugin.saveSettings();
      }));
    keySetting('setCalCreatedKey', 'setCalCreatedKeyDesc', 'calCreatedKey', 'created');
    keySetting('setCalModifiedKey', 'setCalModifiedKeyDesc', 'calModifiedKey', 'modified');
    new Setting(containerEl)
      .setName(t('setCalFileDates'))
      .setDesc(t('setCalFileDatesDesc'))
      .addToggle((x) => x.setValue(s.calFileDates !== false).onChange((v) => {
        s.calFileDates = v;
        this.plugin.saveSettings();
      }));
    new Setting(containerEl)
      .setName(t('setCalGridSticky'))
      .setDesc(t('setCalGridStickyDesc'))
      .addToggle((x) => x.setValue(s.calGridSticky !== false).onChange((v) => {
        s.calGridSticky = v;
        this.plugin.saveSettings();
      }));

    new Setting(containerEl).setName(t('hSlots')).setHeading();
    new Setting(containerEl).setDesc(t('slotsDesc'));
    for (const j of this.plugin.jumps) {
      const key = this.plugin.hotkeyText(j.cmd);
      new Setting(containerEl)
        .setName(this.plugin.slotLabel(j.id))
        .setDesc((j.id.startsWith('folder:') ? t('folder') : t('note')) + ' · ' + (key || t('hotkeyNone')))
        .addExtraButton((b) => b.setIcon('keyboard').setTooltip(t('hotkeyAssign')).onClick(() => this.plugin.openHotkeySettings(j)))
        .addExtraButton((b) => b.setIcon('x').setTooltip(t('hotkeyRemove')).onClick(() => this.plugin.removeJump(j.id)));
    }

    new Setting(containerEl)
      .setName(t('setHidden'))
      .setDesc(t('setHiddenDesc'))
      .addTextArea((x) => {
        x.setValue(s.hiddenFiles).onChange((v) => {
          s.hiddenFiles = v;
          this.plugin.hiddenRules = null;
          this.plugin.saveSettings();
        });
        x.inputEl.rows = 3;
        x.inputEl.addClass('ot-hidden-files');
      });
  }
}

/* ------------------------------------------------------------------ */
/* Плагин                                                              */
/* ------------------------------------------------------------------ */

module.exports = class OutlineTreePlugin extends Plugin {
  async onload() {
    const data = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings);
    LANG = resolveLanguage(this.settings.language);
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
    this.jumps = Array.isArray(data.jumps) ? data.jumps.filter((j) => j && j.cmd && j.id) : [];
    if (!Array.isArray(data.jumps) && Array.isArray(data.slots)) {
      // версия 1.1: девять пронумерованных «быстрых веток» — сохраняем их команды, чтобы клавиши не слетели
      data.slots.forEach((id, i) => { if (id) this.jumps.push({ cmd: `slot-${i + 1}`, id }); });
    }
    this.parentSig = new Map();      // путь файла -> сырое значение parent (чтобы не перерисовывать на каждый символ)
    this.headingSigs = new Map();    // путь файла -> отпечаток показанных заголовков

    this.requestSave = debounce(() => this.persist(), 400, true);
    this.ready = false;              // true после того, как Obsidian проиндексировал хранилище
    this.requestSync = debounce(() => this.syncChildren(), 800, true);
    this.refresh = debounce(() => {
      this.getViews().forEach((v) => v.render());
      this.updateNoteCrumbs();
      if (this.ready && this.settings.syncChildren) this.requestSync();
    }, 120, true);

    this.registerView(VIEW_TYPE, (leaf) => new OutlineTreeView(leaf, this));
    this.addRibbonIcon('list-tree', t('viewTitle'), () => this.activateView());
    this.settingTab = new OutlineTreeSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.registerCommands();
    // клик по тегу в заметке открывает режим тегов плагина на этом теге
    this.registerDomEvent(window, 'click', (evt) => {
      if (evt.button !== 0 || evt.metaKey || evt.ctrlKey || evt.shiftKey || evt.altKey) return;
      if (!(evt.target instanceof Element)) return;
      // теги в самой панели плагина не перехватываем
      if (evt.target.closest('.ot-view')) return;
      const folder = clickedFolderCrumb(evt.target);
      if (folder) {
        evt.preventDefault();
        evt.stopPropagation();
        evt.stopImmediatePropagation();
        this.openFolderView(folder);
        return;
      }
      const tag = clickedTag(evt.target);
      if (!tag) return;
      evt.preventDefault();
      evt.stopPropagation();
      evt.stopImmediatePropagation();
      this.openTagView(tag);
    }, true);

    this.app.workspace.onLayoutReady(() => {
      const { vault, metadataCache, workspace } = this.app;
      this.registerEvent(vault.on('create', () => this.refresh()));
      // Iconic и Iconize сохраняют иконки в своих data.json — перерисовываем дерево
      this.registerEvent(vault.on('raw', (path) => {
        if (/\/plugins\/(iconic|obsidian-icon-folder)\/data\.json$/.test(path)) this.refresh();
      }));
      this.registerEvent(vault.on('delete', (af) => {
        this.remapIds(this.idMapper(af, af.path, null));
        this.refresh();
      }));
      this.registerEvent(vault.on('rename', (af, oldPath) => {
        this.remapIds(this.idMapper(af, oldPath, af.path));
        if (this.parentSig.has(oldPath)) {
          this.parentSig.set(af.path, this.parentSig.get(oldPath));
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
        if (a || b || byTime || c || d) this.refresh();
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
        if (this.settings.headings === 'active') this.refresh();
        else this.getViews().forEach((v) => v.highlightActive());
        this.updateNoteCrumbs();
        if (this.settings.autoReveal && file) this.getViews().forEach((v) => v.reveal(file, true));
      }));
      this.registerEvent(workspace.on('layout-change', () => this.updateNoteCrumbs()));
      this.updateNoteCrumbs();

      if (!this.opened) {
        this.opened = true;
        this.requestSave();
        this.activateView();
      }
    });
  }

  persist() {
    return this.saveData({ settings: this.settings, order: this.order, fold: this.fold, opened: this.opened, jumps: this.jumps, pinned: Array.from(this.pinned) });
  }

  saveSettings() {
    this.requestSave();
    this.parentSig.clear();
    this.getViews().forEach((v) => v.render());
    this.updateNoteCrumbs();
    // синхронизацию после правки настроек откладываем, чтобы не переписывать заметки на каждую набранную букву
    this.requestSyncAfterSettings();
  }

  requestSyncAfterSettings() {
    if (!this.syncAfterSettings) {
      this.syncAfterSettings = debounce(() => {
        if (this.ready && this.settings.syncChildren) this.syncChildren();
      }, 3000, true);
    }
    this.syncAfterSettings();
  }

  getViews() {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE)
      .map((l) => l.view)
      .filter((v) => v instanceof OutlineTreeView);
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeftLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
    return leaf;
  }

  // открыть вид «Теги» и погрузиться в нажатый тег
  async openTagView(rawTag) {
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
  async openFolderView(rawPath) {
    const path = normalizePath(String(rawPath || '').trim());
    if (!path) return;
    const leaf = await this.activateView();
    const view = leaf && leaf.view;
    if (!(view instanceof OutlineTreeView)) return;
    view.setMode('tree');
    const node = this.buildTree().nodes.get('folder:' + path);
    if (node) view.zoomTo(node);
  }

  registerCommands() {
    const onActive = (fn) => (checking) => {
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
        this.getViews().forEach((v) => v.render());
      },
    });
    for (const [id, mode, name] of [['show-notes', 'tree', 'cmdShowNotes'], ['show-tags', 'tags', 'cmdShowTags'], ['show-calendar', 'calendar', 'cmdShowCalendar']]) {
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
        if (leaf.view instanceof OutlineTreeView) leaf.view.reveal(n.af);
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

  rawParent(file) {
    const cache = this.app.metadataCache.getFileCache(file);
    const fm = cache && cache.frontmatter;
    let v = fm ? fm[this.settings.parentKey] : undefined;
    if (Array.isArray(v)) v = v[0];
    return typeof v === 'string' ? v : '';
  }

  parentChanged(file) {
    if (!isNote(file)) return false;
    const now = this.rawParent(file);
    const before = this.parentSig.get(file.path);
    this.parentSig.set(file.path, now);
    return before === undefined ? now !== '' : before !== now;
  }

  resolveParent(file) {
    let s = this.rawParent(file).trim();
    if (!s) return null;
    const m = s.match(/^\[\[(.+?)\]\]$/);
    if (m) s = m[1];
    s = s.split('|')[0].split('#')[0].trim();
    if (!s) return null;
    const dest = this.app.metadataCache.getFirstLinkpathDest(s, file.path);
    return dest instanceof TFile && dest.extension === 'md' && dest !== file ? dest : null;
  }

  async setParent(file, parentFile) {
    const key = this.settings.parentKey;
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      if (parentFile) fm[key] = '[[' + this.app.metadataCache.fileToLinktext(parentFile, file.path, true) + ']]';
      else delete fm[key];
    });
    if (parentFile && this.settings.addLinkInParent) await this.appendChildLink(parentFile, file);
  }

  async appendChildLink(parentFile, child) {
    const link = '[[' + this.app.metadataCache.fileToLinktext(child, parentFile.path, true) + ']]';
    await this.app.vault.process(parentFile, (data) => {
      if (data.includes(link)) return data;
      const body = data.replace(/\s+$/, '');
      return (body ? body + '\n' : '') + '- ' + link + '\n';
    });
  }

  // Приводит свойство children у каждой заметки к фактическому списку её подзаметок (в порядке дерева).
  // Чужое свойство с тем же именем не трогаем: удаляем его, только если там одни вики-ссылки.
  async syncChildren() {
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
        const want = node.children
          .filter((c) => isNote(c.af))
          .map((c) => '[[' + this.app.metadataCache.fileToLinktext(c.af, file.path, true) + ']]');
        const cache = this.app.metadataCache.getFileCache(file);
        const fm = cache && cache.frontmatter;
        const has = !!fm && Object.prototype.hasOwnProperty.call(fm, key);
        const cur = has ? fm[key] : undefined;
        const curList = Array.isArray(cur) ? cur : typeof cur === 'string' && cur ? [cur] : [];
        const onlyLinks = curList.every((v) => typeof v === 'string' && /^\s*\[\[[^\]]+\]\]\s*$/.test(v));

        if (!want.length) {
          if (!has || !onlyLinks) continue;
        } else if (Array.isArray(cur) && cur.length === want.length && cur.every((v, i) => v === want[i])) {
          continue;
        } else if (has && !onlyLinks) {
          continue; // там что-то своё — не затираем
        }
        try {
          await this.app.fileManager.processFrontMatter(file, (f) => {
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

  slotLabel(id) {
    const af = this.app.vault.getAbstractFileByPath(id.replace(/^(folder|file):/, ''));
    return af ? displayName(af) : id.replace(/^(folder|file):/, '');
  }

  toggleAutoReveal() {
    this.settings.autoReveal = !this.settings.autoReveal;
    this.requestSave();
    this.getViews().forEach((v) => v.updateAutoRevealButton());
    const f = this.app.workspace.getActiveFile();
    if (this.settings.autoReveal && f) this.getViews().forEach((v) => v.reveal(f));
  }

  setSortMode(mode) {
    this.settings.sortMode = mode;
    this.requestSave();
    this.getViews().forEach((v) => v.updateSortButton());
    this.refresh();
  }

  isPinned(id) {
    return this.pinned.has(id);
  }

  togglePin(node) {
    if (!node || !isNote(node.af)) return;
    if (this.pinned.has(node.id)) this.pinned.delete(node.id);
    else this.pinned.add(node.id);
    this.requestSave();
    this.refresh();
  }

  jumpFor(id) {
    return this.jumps.find((j) => j.id === id) || null;
  }

  jumpName(j) {
    return t('cmdJump', { name: this.slotLabel(j.id) });
  }

  // команда «Перейти: …» для ветки; повторный вызов обновляет название (после переименования)
  registerJumpCommand(j) {
    this.addCommand({ id: j.cmd, name: this.jumpName(j), callback: () => this.goJump(j.cmd) });
  }

  unregisterJumpCommand(j) {
    if (typeof this.removeCommand === 'function') this.removeCommand(j.cmd);
    else if (this.app.commands && typeof this.app.commands.removeCommand === 'function') {
      this.app.commands.removeCommand(this.manifest.id + ':' + j.cmd);
    }
  }

  // текущее сочетание клавиш команды, если оно задано
  hotkeyText(cmd) {
    const hm = this.app.hotkeyManager;
    if (!hm) return '';
    const full = this.manifest.id + ':' + cmd;
    let keys = typeof hm.getHotkeys === 'function' ? hm.getHotkeys(full) : null;
    if (!keys || !keys.length) keys = typeof hm.getDefaultHotkeys === 'function' ? hm.getDefaultHotkeys(full) : null;
    return keys && keys.length ? formatHotkey(keys[0]) : '';
  }

  assignHotkey(node) {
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

  removeJump(id) {
    const j = this.jumpFor(id);
    if (!j) return;
    this.jumps = this.jumps.filter((x) => x !== j);
    this.unregisterJumpCommand(j);
    this.requestSave();
    this.refresh();
    this.redrawSettings();
  }

  // открывает «Настройки → Горячие клавиши» сразу с поиском по команде ветки
  openHotkeySettings(j) {
    const name = this.jumpName(j);
    const setting = this.app.setting;
    try {
      setting.open();
      setting.openTabById('hotkeys');
      const tab = setting.activeTab;
      if (!tab || !tab.searchComponent) throw new Error('no hotkeys tab');
      tab.searchComponent.setValue(name);
      if (typeof tab.updateHotkeyVisibility === 'function') tab.updateHotkeyVisibility();
      new Notice(t('hotkeyHint', { name }), 8000);
    } catch (err) {
      new Notice(t('hotkeyManual', { name }), 10000);
    }
  }

  redrawSettings() {
    const tab = this.settingTab;
    if (tab && tab.containerEl && tab.containerEl.isConnected) tab.display();
  }

  async goJump(cmd) {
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

  descriptionOf(file) {
    const cache = this.app.metadataCache.getFileCache(file);
    const fm = cache && cache.frontmatter;
    let v = fm ? fm[this.settings.descriptionKey] : undefined;
    if (Array.isArray(v)) v = v.join(', ');
    return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
  }

  tagsOf(file) {
    const cache = this.app.metadataCache.getFileCache(file);
    if (!cache) return [];
    return Array.from(new Set(getAllTags(cache) || []));
  }

  // первые строки текста без свойств, заголовков и разметки
  // превью из кэша без ожидания; undefined — ещё не читали или файл изменился
  cachedPreview(file) {
    const hit = this.previews && this.previews.get(file.path);
    return hit && file.stat && hit.mtime === file.stat.mtime ? hit.text : undefined;
  }

  // дождаться превью, которые сейчас читаются (их появление меняет высоту строк)
  previewsReady() {
    return Promise.all(Array.from(this.previewJobs));
  }

  async previewOf(file) {
    if (!this.previews) this.previews = new Map();
    const hit = this.previews.get(file.path);
    if (hit && hit.mtime === file.stat.mtime) return hit.text;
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
    const max = Math.max(20, Number(this.settings.previewLength) || 120);
    const out = clean.length > max ? clean.slice(0, max).replace(/\s+\S*$/, '') + '…' : clean;
    this.previews.set(file.path, { mtime: file.stat.mtime, text: out });
    return out;
  }

  hasSubtitle() {
    const st = this.settings;
    return st.subDescription || st.subTags || st.subPreview;
  }

  // под названием может быть сразу несколько строк: описание, начало текста, теги
  fillSubtitle(el, file) {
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
            pe.setText(t || '');
            pe.toggleClass('is-empty', !t);
            sync();
          } catch (err) {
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
  updateSubtitles(file) {
    if (!this.hasSubtitle()) return;
    for (const v of this.getViews()) {
      if (!v.listEl) continue;
      v.listEl.querySelectorAll('.ot-sub').forEach((el) => {
        if (el.dataset.path === file.path) this.fillSubtitle(el, file);
      });
    }
  }

  /* ---------- иконки из других плагинов ---------- */

  // Иконку назначают в Iconic или Iconize (пункт «Change icon» в меню правой кнопки);
  // дерево только читает их данные. Возвращает { icon, color, source } или null.
  iconFor(af) {
    // в чистом аутлайнере значки из других плагинов не берём (их настройки не трогаем)
    if (this.settings.pureOutliner) return null;
    const plugins = this.app.plugins && this.app.plugins.plugins;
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
      } catch (err) {
        // у Iconic поменялось устройство — просто не показываем его иконки
      }
    }
    const iconize = plugins['obsidian-icon-folder'];
    if (iconize && typeof iconize.getData === 'function') {
      try {
        const v = iconize.getData()[af.path];
        const name = typeof v === 'string' ? v : v && typeof v === 'object' ? v.iconName : null;
        const color = v && typeof v === 'object' ? v.iconColor || null : null;
        if (name || color) return { icon: name || null, color, source: 'iconize' };
      } catch (err) {
        // то же для Iconize
      }
    }
    return null;
  }

  // иконка тега из Iconic (ключ — имя тега без #)
  tagIconFor(tag) {
    if (this.settings.pureOutliner) return null;
    const iconic = this.app.plugins && this.app.plugins.plugins && this.app.plugins.plugins.iconic;
    const map = iconic && iconic.settings && iconic.settings.tagIcons;
    if (!map || !tag) return null;
    let v = map[tag];
    if (!v) {
      const low = tag.toLowerCase();
      const key = Object.keys(map).find((k) => k.toLowerCase() === low);
      v = key ? map[key] : null;
    }
    return v && (v.icon || v.color) ? { icon: v.icon || null, color: v.color || null, source: 'iconic' } : null;
  }

  // Iconize хранит lucide-иконки как «LiFolderOpen» -> «lucide-folder-open»
  iconName(spec) {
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
  cssColor(color) {
    const named = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'];
    if (named.includes(color)) return `var(--color-${color})`;
    if (color === 'gray' || color === 'grey') return 'var(--text-muted)';
    return color;
  }

  renderPluginIcon(el, spec) {
    el.empty();
    setIcon(el, this.iconName(spec));
    if (el.querySelector('svg')) return true;
    // Iconize: иконка из другого набора — берём её SVG через его API
    const iconize = this.app.plugins && this.app.plugins.plugins['obsidian-icon-folder'];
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
      } catch (err) {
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

  headingsOf(file) {
    const cache = this.app.metadataCache.getFileCache(file);
    return (cache && cache.headings) || [];
  }

  headingSig(file) {
    return this.headingsOf(file).map((h) => h.level + ':' + h.heading).join('\n');
  }

  showHeadingsFor(node, activeId) {
    if (!node || !isNote(node.af)) return false;
    const mode = this.settings.headings;
    if (mode === 'none') return false;
    if (mode === 'active' && node.id !== activeId) return false;
    return this.headingsOf(node.af).length > 0;
  }

  // набор тегов заметки поменялся — дерево тегов нужно перестроить (если оно где-то открыто)
  tagsChanged(file) {
    if (!this.tagSigs) this.tagSigs = new Map();
    const sig = this.tagsOf(file).join('|');
    const before = this.tagSigs.has(file.path) ? this.tagSigs.get(file.path) : '';
    this.tagSigs.set(file.path, sig);
    if (before === sig) return false;
    return this.getViews().some((v) => v.tagMode);
  }

  // перерисовываем дерево, только если у показанной заметки поменялся набор заголовков
  headingsChanged(file) {
    if (!isNote(file) || this.settings.headings === 'none') return false;
    if (this.settings.headings === 'active' && this.app.workspace.getActiveFile() !== file) return false;
    const sig = this.headingSig(file);
    const before = this.headingSigs.get(file.path);
    this.headingSigs.set(file.path, sig);
    return before === undefined ? sig !== '' : before !== sig;
  }

  async openHeading(file, index, newLeaf) {
    const h = this.headingsOf(file)[index];
    if (!h) return;
    const line = h.position.start.line;
    const { workspace } = this.app;
    let leaf = null;
    if (!newLeaf) {
      const recent = workspace.getMostRecentLeaf && workspace.getMostRecentLeaf();
      if (recent && recent.view && recent.view.file === file) leaf = recent;
      else leaf = workspace.getLeavesOfType('markdown').find((l) => l.view && l.view.file === file) || null;
    }
    if (!leaf) leaf = workspace.getLeaf(newLeaf || false);
    if (!leaf.view || leaf.view.file !== file) await leaf.openFile(file);
    workspace.setActiveLeaf(leaf, { focus: true });
    const view = leaf.view;
    if (view && typeof view.setEphemeralState === 'function') view.setEphemeralState({ line });
    if (view && view.editor && typeof view.getMode === 'function' && view.getMode() === 'source') {
      const pos = { line, ch: 0 };
      view.editor.setCursor(pos);
      view.editor.scrollIntoView({ from: pos, to: pos }, true);
    }
  }

  /* ---------- цепочка родителей над заметкой ---------- */

  ancestorsOf(file) {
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

  updateNoteCrumbs() {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (!view || !view.containerEl || !view.contentEl || view.contentEl.parentElement !== view.containerEl) continue;
      let bar = null;
      for (const c of Array.from(view.containerEl.children)) if (c.classList.contains('ot-note-crumbs')) bar = c;
      const file = view.file;
      const chain = this.settings.noteBreadcrumbs && file ? this.ancestorsOf(file) : [];
      if (!chain.length) {
        if (bar) bar.remove();
        continue;
      }
      const sig = chain.map((f) => f.path).join('|') + '>' + file.path;
      if (bar && bar.dataset.sig === sig) continue;
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'ot-note-crumbs';
        view.containerEl.insertBefore(bar, view.contentEl);
      }
      bar.empty();
      bar.dataset.sig = sig;
      const icon = bar.createSpan('ot-note-crumbs-icon');
      setIcon(icon, 'list-tree');
      for (const f of chain) {
        const a = bar.createSpan({ cls: 'ot-note-crumb', text: f.basename });
        a.addEventListener('click', (e) => {
          if (Keymap.isModEvent(e)) this.app.workspace.getLeaf(Keymap.isModEvent(e)).openFile(f);
          else leaf.openFile(f);
        });
        bar.createSpan({ cls: 'ot-crumb-sep', text: '›' });
      }
      bar.createSpan({ cls: 'ot-note-crumb is-current', text: file.basename });
    }
  }

  onunload() {
    document.querySelectorAll('.ot-note-crumbs').forEach((el) => el.remove());
  }

  /* ---------- модель дерева ---------- */

  // файл скрыт настройкой «Скрывать файлы»; папки всегда видны
  isHidden(af) {
    if (!(af instanceof TFile)) return false;
    if (!this.hiddenRules) this.hiddenRules = compileHidden(this.settings.hiddenFiles);
    return this.hiddenRules.some((r) => r(af));
  }

  // Дерево тегов: вложенные теги (#проект/книга) — ветки, под тегом — заметки с ним.
  // Если родитель заметки (свойство parent) тоже с этим тегом, заметка стоит под ним.
  buildTagTree() {
    const root = { id: 'tags:/', isTag: true, isGroup: true, tag: '', name: '', children: [], parent: null, files: [] };
    const nodes = new Map([[root.id, root]]);
    const tagNode = (tag) => {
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
        tagNode(tag).files.push(f);
      }
    }
    const main = this.buildTree(true);
    const tagList = Array.from(nodes.values());
    for (const tn of tagList) {
      if (!tn.files.length) continue;
      const own = new Map();
      for (const f of tn.files) {
        const n = { id: tn.id + '|' + idOf(f), fileId: idOf(f), af: f, children: [], parent: null };
        own.set(f.path, n);
        nodes.set(n.id, n);
      }
      for (const f of tn.files) {
        const n = own.get(f.path);
        let up = main.nodes.get(idOf(f));
        up = up && up.parent;
        while (up && !up.isFolder && !(up.af && own.has(up.af.path))) up = up.parent;
        const host = up && !up.isFolder ? own.get(up.af.path) : tn;
        n.parent = host;
        host.children.push(n);
      }
    }
    // число заметок под тегом вместе с вложенными тегами
    const countOf = (tn) => {
      const set = new Set(tn.files.map((f) => f.path));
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
  buildCalendarTree(kind = 'ctime', daily = false) {
    const key = kind === 'mtime' ? 'mtime' : 'ctime';
    const root = { id: 'cal:/', isGroup: true, isCal: true, level: 'root', name: '', children: [], parent: null };
    const nodes = new Map([[root.id, root]]);
    const lang = LANG === 'ru' ? 'ru' : 'en';
    const monthFmt = new Intl.DateTimeFormat(lang, { month: 'long' });
    const dayFmt = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long' });
    const wdFmt = new Intl.DateTimeFormat(lang, { weekday: 'short' });
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const group = (id, parent, level, name, icon, extra) => {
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
      const n = { id: host.id + '|' + idOf(f), fileId: idOf(f), af: f, children: [], parent: host, sortTs: nd.ts };
      if (nd.hasTime) n.time = nd.ts;
      if (dd) n.isDaily = true;
      host.children.push(n);
      nodes.set(n.id, n);
      yn.count++; mn.count++; if (dn) dn.count++; root.count = (root.count || 0) + 1;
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
        if (a.isCal) return sign * (a.sortKey - b.sortKey);
        if (!!a.isDaily !== !!b.isDaily) return a.isDaily ? -1 : 1; // ежедневная заметка — первой в дне
        const byName = collator.compare(displayName(a.af), displayName(b.af));
        if (kindS === 'name') return (dir === 'desc' ? -1 : 1) * byName;
        return sign * (a.sortTs - b.sortTs) || byName;
      });
    }
    // самые свежие год, месяц и день раскрыты, пока их не свернули
    let p = root;
    const latest = (n) => (sign < 0 ? n.children[0] : n.children[n.children.length - 1]);
    while (p && p.level !== 'day' && p.children.length && latest(p).isCal) {
      p = latest(p);
      p.recent = true;
    }
    return { root, nodes };
  }

  // настройки ежедневных заметок: из Periodic Notes, если он включён, иначе — из встроенного плагина Obsidian
  dailyConfig() {
    let src = null;
    const pn = this.app.plugins && this.app.plugins.plugins && this.app.plugins.plugins['periodic-notes'];
    if (pn && pn.settings && pn.settings.daily && pn.settings.daily.enabled) src = pn.settings.daily;
    if (!src) {
      const ip = this.app.internalPlugins;
      const dn = ip && typeof ip.getPluginById === 'function' ? ip.getPluginById('daily-notes') : null;
      src = (dn && dn.instance && dn.instance.options) || {};
    }
    const folder = String(src.folder || '').trim().replace(/^\/+|\/+$/g, '');
    return { folder, format: String(src.format || '').trim() || 'YYYY-MM-DD' };
  }

  // дата ежедневной заметки по её имени (формат — последняя часть шаблона, например YYYY-MM-DD)
  dailyDate(f, cfg) {
    if (f.extension !== 'md' || typeof moment !== 'function') return null;
    const { folder, format } = cfg || this.dailyConfig();
    if (folder && !f.path.startsWith(folder + '/')) return null;
    const m = moment(f.basename, format.split('/').pop(), true);
    if (!m.isValid()) return null;
    return { y: m.year(), m: m.month() + 1, d: m.date(), hasTime: false, ts: m.valueOf() };
  }

  // дата заметки для календаря: из свойства (created / modified), иначе — дата файла
  noteDate(f, kind) {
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

  sortTagChildren(n) {
    const mode = this.settings.sortMode || 'manual';
    const [kind, dir] = mode === 'manual' ? ['name', 'asc'] : mode.split('-');
    const sign = dir === 'desc' ? -1 : 1;
    n.children.sort((a, b) => {
      if (a.isTag !== b.isTag) return a.isTag ? -1 : 1;
      if (a.isTag) return collator.compare(a.name, b.name);
      const pa = this.pinned.has(a.fileId), pb = this.pinned.has(b.fileId);
      if (pa !== pb) return pa ? -1 : 1;
      const byName = collator.compare(displayName(a.af), displayName(b.af));
      if (kind === 'name') return sign * byName;
      return sign * ((a.af.stat ? a.af.stat[kind] : 0) - (b.af.stat ? b.af.stat[kind] : 0)) || byName;
    });
  }

  // manual = true — порядок как в ручной сортировке, что бы ни было выбрано на экране;
  // по нему считаются перестановки, чтобы ручная последовательность не портилась
  buildTree(manual = false) {
    const vault = this.app.vault;
    const rootFolder = vault.getRoot();
    const nodes = new Map();
    const make = (af) => {
      const n = { id: idOf(af), af, isFolder: af instanceof TFolder, children: [], parent: null };
      nodes.set(n.id, n);
      return n;
    };
    const root = make(rootFolder);
    const files = [];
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
    const parentOf = new Map();
    for (const f of files) {
      if (f.extension !== 'md') continue;
      this.parentSig.set(f.path, this.rawParent(f));
      const p = this.resolveParent(f);
      if (p && nodes.has(idOf(p))) parentOf.set(f, p);
    }
    // разрываем циклы (A под B, B под A)
    for (const f of Array.from(parentOf.keys())) {
      const seen = new Set([f]);
      let cur = parentOf.get(f);
      while (cur) {
        if (cur === f) { parentOf.delete(f); break; }
        if (seen.has(cur)) break;
        seen.add(cur);
        cur = parentOf.get(cur);
      }
    }

    for (const n of nodes.values()) {
      if (n === root) continue;
      let pn = null;
      if (!n.isFolder) {
        const p = parentOf.get(n.af);
        if (p) pn = nodes.get(idOf(p));
      }
      if (!pn) pn = (n.af.parent && nodes.get(idOf(n.af.parent))) || root;
      n.parent = pn;
      pn.children.push(n);
    }
    for (const n of nodes.values()) if (n.children.length > 1) this.sortChildren(n, manual);
    return { root, nodes };
  }

  sortChildren(n, manual) {
    const mode = manual ? 'manual' : this.settings.sortMode || 'manual';
    if (mode !== 'manual') {
      const [kind, dir] = mode.split('-');
      const sign = dir === 'desc' ? -1 : 1;
      const time = (x) => (x.af instanceof TFile && x.af.stat ? x.af.stat[kind] || 0 : 0);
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
    const rank = new Map();
    const order = this.order[n.id];
    if (order) order.forEach((id, i) => rank.set(id, i));
    n.children.sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id) : Infinity;
      const rb = rank.has(b.id) ? rank.get(b.id) : Infinity;
      const pa = this.pinned.has(a.id), pb = this.pinned.has(b.id);
      if (pa !== pb) return pa ? -1 : 1;
      if (ra !== rb) return ra < rb ? -1 : 1;
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return collator.compare(displayName(a.af), displayName(b.af));
    });
  }

  isExpanded(node) {
    const v = this.fold[node.id];
    // папки, теги и дни календаря по умолчанию свёрнуты (кроме самых свежих дней), заметки раскрыты
    if (v === undefined) return node.isGroup ? !!node.recent : !node.isFolder;
    return v;
  }

  setExpanded(node, value) {
    this.fold[node.id] = value;
    this.requestSave();
    this.refresh();
  }

  toggle(node) {
    this.setExpanded(node, !this.isExpanded(node));
  }

  collapseAll() {
    for (const n of this.buildTree().nodes.values()) if (n.children.length) this.fold[n.id] = false;
    for (const n of this.buildTagTree().nodes.values()) if (n.parent && n.children.length) this.fold[n.id] = false;
    // календарь: свёрнуто всё, что раскрыто по умолчанию или вручную
    for (const id of Object.keys(this.fold)) if (id.startsWith('cal:')) delete this.fold[id];
    for (const kind of ['ctime', 'mtime']) {
      for (const n of this.buildCalendarTree(kind).nodes.values()) if (n.recent) this.fold[n.id] = false;
    }
    this.requestSave();
    this.refresh();
  }

  idMapper(af, oldPath, newPath) {
    const isFolder = af instanceof TFolder;
    const prefix = isFolder ? 'folder:' : 'file:';
    const own = prefix + oldPath;
    return (id) => {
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

  remapIds(fn) {
    const order = {};
    for (const [k, arr] of Object.entries(this.order)) {
      const nk = fn(k);
      if (nk) order[nk] = arr.map(fn).filter(Boolean);
    }
    this.order = order;
    const fold = {};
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
      const next = new Set();
      for (const id of this.pinned) { const nid = fn(id); if (nid) next.add(nid); }
      this.pinned = next;
    }
    if (this.jumps) {
      const kept = [];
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

  canMoveInto(src, container) {
    if (!src || !container || src === container) return false;
    for (let c = container; c; c = c.parent) if (c === src) return false;
    if (container.isFolder) return true;
    return !src.isFolder && isNote(src.af) && isNote(container.af);
  }

  // pos: 'before' | 'after' — рядом с target; 'inside' — последним ребёнком; 'first' — первым ребёнком
  async moveItem(srcId, targetId, pos) {
    const tree = this.buildTree(true);
    const src = tree.nodes.get(srcId);
    const target = tree.nodes.get(targetId);
    if (!src || !target) return;
    const container = pos === 'inside' || pos === 'first' ? target : target.parent;
    if (!this.canMoveInto(src, container)) {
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

    let destFolder = null;
    let newParent = null;
    if (container.isFolder) {
      destFolder = container.af;
    } else {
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
      new Notice(t('moveFailed', { err: err.message }));
      return;
    }

    const newId = idOf(src.af);
    for (const k of Object.keys(this.order)) {
      if (k !== container.id) this.order[k] = this.order[k].filter((id) => id !== newId && id !== srcId);
    }
    siblings.splice(index, 0, newId);
    this.order[container.id] = siblings;
    if (container.parent) this.fold[container.id] = true;
    this.requestSave();
    this.refresh();
  }

  assertFree(af, folder) {
    const p = normalizePath(folder.isRoot() ? af.name : folder.path + '/' + af.name);
    if (this.app.vault.getAbstractFileByPath(p)) {
      throw new Error(t('existsIn', { name: af.name, folder: folder.isRoot() ? '/' : folder.path }));
    }
  }

  async moveNodeToFolder(node, folder) {
    const list = [node];
    if (!node.isFolder && this.settings.keepWithParent) {
      const walk = (n) => n.children.forEach((c) => { list.push(c); walk(c); });
      walk(node);
    }
    for (const n of list) {
      const af = n.af;
      if (af.parent === folder) continue;
      const newPath = normalizePath(folder.isRoot() ? af.name : folder.path + '/' + af.name);
      if (this.app.vault.getAbstractFileByPath(newPath)) {
        new Notice(t('skippedExists', { name: af.name }));
        continue;
      }
      await this.app.fileManager.renameFile(af, newPath);
    }
  }

  siblingsOf(node) {
    return node.parent ? node.parent.children : [];
  }

  async indent(node) {
    const sib = this.siblingsOf(node);
    const i = sib.indexOf(node);
    const prev = i > 0 ? sib[i - 1] : null;
    if (!prev || !this.canMoveInto(node, prev)) {
      new Notice(t('cantIndent'));
      return;
    }
    await this.moveItem(node.id, prev.id, 'inside');
  }

  async outdent(node) {
    const c = node.parent;
    if (!c || !c.parent) {
      new Notice(t('alreadyTop'));
      return;
    }
    await this.moveItem(node.id, c.id, 'after');
  }

  async shift(node, dir) {
    const sib = this.siblingsOf(node);
    const j = sib.indexOf(node) + dir;
    if (j < 0 || j >= sib.length) return;
    await this.moveItem(node.id, sib[j].id, dir < 0 ? 'before' : 'after');
  }

  pickParent(node) {
    if (!isNote(node.af)) return;
    const tree = this.buildTree();
    const src = tree.nodes.get(node.id);
    const candidates = this.app.vault.getMarkdownFiles().filter((f) => {
      const n = tree.nodes.get(idOf(f));
      return n && n !== src.parent && this.canMoveInto(src, n);
    });
    new NoteSuggestModal(this.app, candidates, (p) => this.moveItem(src.id, idOf(p), 'inside')).open();
  }

  /* ---------- создание, переименование, удаление ---------- */

  uniquePath(folder, base, ext) {
    const dir = folder.isRoot() ? '' : folder.path + '/';
    let p = normalizePath(dir + base + ext);
    let i = 1;
    while (this.app.vault.getAbstractFileByPath(p)) p = normalizePath(`${dir}${base} ${i++}${ext}`);
    return p;
  }

  insertIntoOrder(containerId, id, afterId) {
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

  async createNote(container, after = null) {
    if (!container) return;
    let folder;
    let parentFile = null;
    if (container.isFolder) folder = container.af;
    else if (isNote(container.af)) { parentFile = container.af; folder = parentFile.parent; }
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
      new Notice(t('createNoteFailed', { err: err.message }));
    }
  }

  async createFolder(node) {
    const tree = this.buildTree();
    let container = node && node.isFolder ? node : null;
    if (!container && node) container = tree.nodes.get(idOf(node.af.parent));
    if (!container) container = tree.root;
    const name = await promptText(this.app, t('newFolder'), '', t('create'));
    if (!name) return;
    const clean = sanitizeName(name);
    if (!clean) { new Notice(t('badName')); return; }
    try {
      const path = this.uniquePath(container.af, clean, '');
      await this.app.vault.createFolder(path);
      this.insertIntoOrder(container.id, 'folder:' + path, null);
      if (container.parent) this.fold[container.id] = true;
      this.requestSave();
      this.refresh();
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('createFolderFailed', { err: err.message }));
    }
  }

  async rename(node) {
    const af = node.af;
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
      new Notice(t('renameFailed', { err: err.message }));
    }
  }

  async remove(node) {
    const af = node.af;
    let msg = node.isFolder
      ? t('delFolder', { name: af.name })
      : t('delNote', { name: displayName(af) });
    if (!node.isFolder && node.children.length) msg += ' ' + t('delKeepsSubs');
    if (!(await confirmAction(this.app, msg))) return;
    if (this.app.fileManager.trashFile) await this.app.fileManager.trashFile(af);
    else await this.app.vault.trash(af, true);
  }

  /* ---------- файловый менеджер ---------- */

  // все папки хранилища, включая корень (для выбора цели перемещения/вставки)
  allFolders() {
    const out = [this.app.vault.getRoot()];
    for (const af of this.app.vault.getAllLoadedFiles()) if (af instanceof TFolder) out.push(af);
    out.sort((a, b) => collator.compare(a.isRoot() ? '/' : a.path, b.isRoot() ? '/' : b.path));
    return out;
  }

  folderOf(node) {
    if (node.isFolder) return node.af;
    if (node.af && node.af.parent) return node.af.parent;
    return this.app.vault.getRoot();
  }

  setClipboard(mode, af) {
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
  targetPath(folder, name) {
    return normalizePath(folder.isRoot() ? name : folder.path + '/' + name);
  }

  // копирует один файл/папку в целевую папку. newName — опционально.
  // Возвращает путь созданного файла/папки.
  async copyTo(src, folder, newName = null) {
    const vault = this.app.vault;
    const name = newName || src.name;
    if (name !== src.name && (/[\\/:*?"<>|#^[\]]/.test(name) || !name.trim())) {
      throw new Error(t('badName'));
    }
    const dest = this.targetPath(folder, name);
    if (vault.getAbstractFileByPath(dest)) throw new Error(t('fileCopyNameFailed'));

    if (src instanceof TFolder) {
      await vault.createFolder(dest);
      // рекурсивно копируем содержимое папки
      for (const child of src.children) await this.copyTo(child, vault.getAbstractFileByPath(dest));
      return dest;
    }
    // Vault.copy копирует и обычные, и бинарные файлы, сохраняя данные
    if (typeof vault.copy === 'function') {
      await vault.copy(src.path, dest);
    } else if (src instanceof TFile && typeof vault.read === 'function') {
      const data = src.extension === 'md' ? await vault.read(src) : await vault.readBinary(src);
      if (src.extension === 'md') await vault.create(dest, data);
      else await vault.createBinary(dest, data);
    } else {
      throw new Error('Copy is not supported by this Obsidian version');
    }
    return dest;
  }

  // «Дублировать»: копия рядом с оригиналом с уникальным именем «Name 1».
  async duplicate(node) {
    const af = node.af;
    const folder = af.parent || this.app.vault.getRoot();
    const base = af instanceof TFile ? af.basename : af.name;
    const ext = af instanceof TFile ? '.' + af.extension : '';
    const name = this.uniquePath(folder, base, ext).split('/').pop();
    try {
      const path = await this.copyTo(af, folder, name);
      this.insertIntoOrder(node.parent ? node.parent.id : this.buildTree().root.id, idOf(this.app.vault.getAbstractFileByPath(path)), node.id);
      this.requestSave();
      this.refresh();
      const copied = this.app.vault.getAbstractFileByPath(path);
      if (copied instanceof TFile) await this.app.workspace.getLeaf(false).openFile(copied);
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('fileCopyFailed', { err: err.message }));
    }
  }

  // «Копировать» / «Вырезать» — кладём файл в буфер обмена плагина.
  copyNode(node) { this.setClipboard('copy', node.af); }
  cutNode(node) { this.setClipboard('cut', node.af); }

  // «Вставить здесь»: если цель — папка, вставляем в неё; если заметка — рядом в её папке.
  // Для файла можно задать новое имя (появляется диалог).
  async pasteInto(node) {
    const clip = this.fileClipboard;
    if (!clip) { new Notice(t('fileNothingToPaste')); return; }
    const src = this.app.vault.getAbstractFileByPath(clip.path);
    if (!src) { this.fileClipboard = null; new Notice(t('fileSourceGone')); return; }
    const folder = this.folderOf(node);
    if (clip.isFolder && clip.path === folder.path) { new Notice(t('fileCantPasteIntoSelf')); return; }
    if (clip.isFolder && folder.path.startsWith(clip.path + '/')) { new Notice(t('fileCantPasteIntoSelf')); return; }

    let newName = null;
    if (!clip.isFolder) {
      newName = await promptName(this.app, t('filePasteName'), clip.name);
      if (newName === null) return;
      newName = sanitizeName(newName) || clip.name;
    }

    const confirmCount = clip.isFolder ? src.children.length + 1 : 1;
    if (!(await confirmAction(this.app, t('filePasteConfirm', { count: confirmCount })))) return;

    try {
      const path = await this.copyTo(src, folder, newName);
      if (clip.mode === 'cut') {
        if (this.app.fileManager.trashFile) await this.app.fileManager.trashFile(src);
        else await this.app.vault.trash(src, true);
        this.fileClipboard = null;
      }
      this.requestSave();
      this.refresh();
      new Notice(t('filePasted', { name: displayName(this.app.vault.getAbstractFileByPath(path)) }));
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('filePasteFailed', { err: err.message }));
    }
  }

  // «Вставить в папку…» — выбор папки через поиск.
  async pasteIntoFolder() {
    const clip = this.fileClipboard;
    if (!clip) { new Notice(t('fileNothingToPaste')); return; }
    const folders = this.allFolders().filter((f) => !(clip.isFolder && (f.path === clip.path || f.path.startsWith(clip.path + '/'))));
    new FolderSuggestModal(this.app, folders, (folder) => this.pasteInto({ af: folder, isFolder: true })).open();
  }

  // «Переместить в папку…» — через fileManager.renameFile, чтобы Обсидиан обновил ссылки.
  // Подзаметки едут вместе с родителем, как и при перетаскивании.
  async moveToFolder(node, opts = {}) {
    const af = node.af;
    const folders = this.allFolders().filter((f) => f !== af && !(af instanceof TFolder && f.path.startsWith(af.path + '/')));
    new FolderSuggestModal(this.app, folders, (folder) => this.moveToFolderPath(node, folder, opts)).open();
  }

  async moveToRoot(node, opts = {}) {
    const af = node.af;
    if (!(await confirmAction(this.app, t('fileMoveRootConfirm', { name: displayName(af) })))) return;
    await this.moveToFolderPath(node, this.app.vault.getRoot(), opts);
  }

  async moveToFolderPath(node, folder, opts = {}) {
    const list = [node];
    if (!opts.flat && !node.isFolder && this.settings.keepWithParent) {
      const walk = (n) => n.children.forEach((c) => { list.push(c); walk(c); });
      walk(node);
    }
    try {
      for (const n of list) {
        const a = n.af;
        if (a.parent === folder) continue;
        const newPath = this.targetPath(folder, a.name);
        if (this.app.vault.getAbstractFileByPath(newPath)) { new Notice(t('skippedExists', { name: a.name })); continue; }
        await this.app.fileManager.renameFile(a, newPath);
      }
      this.requestSave();
      this.refresh();
    } catch (err) {
      console.error('[outline-tree]', err);
      new Notice(t('moveFailed', { err: err.message }));
    }
  }

  async copyPath(node) {
    const text = node.af.path;
    try { await navigator.clipboard.writeText(text); new Notice(t('fileCopied', { name: text })); }
    catch (err) { new Notice(t('fileCopyFailed', { err: err.message })); }
  }

  async copyLink(node) {
    if (!(node.af instanceof TFile)) return;
    const text = this.app.fileManager.generateMarkdownLink(node.af, '');
    try { await navigator.clipboard.writeText(text); new Notice(t('fileCopied', { name: text })); }
    catch (err) { new Notice(t('fileCopyFailed', { err: err.message })); }
  }

  /* ---------- операции файлового меню ---------- */

  async openFileIn(af, where) {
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
      new Notice(t('openDefaultFailed', { err: err.message }));
    }
  }

  // закладки Obsidian (встроенный плагин); если его нет — пункт не показываем
  bookmarkFile(af) {
    const ip = this.app.internalPlugins;
    const plugin = ip && typeof ip.getPluginById === 'function' ? ip.getPluginById('bookmarks') : null;
    const inst = plugin && (plugin.instance || plugin);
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

  async addTag(node) {
    const af = node.af;
    if (!isNote(af)) return;
    const input = await promptText(this.app, t('addTag'), '', t('add'));
    if (!input) return;
    const tags = input.split(/[,\s]+/).map((x) => x.replace(/^#/, '').trim()).filter(Boolean);
    if (!tags.length) return;
    await this.app.fileManager.processFrontMatter(af, (fm) => {
      const cur = fm.tags;
      const list = Array.isArray(cur) ? cur.slice() : typeof cur === 'string' && cur ? [cur] : [];
      for (const tag of tags) if (!list.includes(tag)) list.push(tag);
      fm.tags = list;
    });
    new Notice(t('tagAdded', { name: tags.map((x) => '#' + x).join(', ') }));
  }

  async setProperty(node) {
    const af = node.af;
    if (!isNote(af)) return;
    const name = await promptText(this.app, t('propName'), '', t('next'));
    if (!name) return;
    const value = await promptText(this.app, t('propValue'), '', t('done'));
    if (value === null) return;
    const key = name.trim();
    await this.app.fileManager.processFrontMatter(af, (fm) => { fm[key] = value; });
    new Notice(t('propSet', { name: key }));
  }

  // «Объединить весь файл с…»: выбранная заметка дописывается в эту и удаляется
  mergeWith(node) {
    const af = node.af;
    if (!isNote(af)) return;
    const files = this.app.vault.getMarkdownFiles().filter((f) => f !== af);
    new NoteSuggestModal(this.app, files, async (src) => {
      try {
        const data = await this.app.vault.read(src);
        await this.app.vault.process(af, (d) => (d ? d.replace(/\s+$/, '') + '\n\n' : '') + data);
        if (this.app.fileManager.trashFile) await this.app.fileManager.trashFile(src);
        else await this.app.vault.trash(src, true);
        new Notice(t('mergeDone', { name: src.basename }));
        this.refresh();
      } catch (err) {
        console.error('[outline-tree]', err);
        new Notice(t('filePasteFailed', { err: err.message }));
      }
    }, t('mergePick')).open();
  }

  // Файловое меню как во встроенном проводнике Obsidian (те же разделы и порядок),
  // плюс пункты дерева в первой группе.
  fillFileMenu(menu, node, view, opts = {}) {
    const af = node.af;
    const isFile = af instanceof TFile;
    const add = (title, icon, cb, section, extra) => menu.addItem((i) => {
      i.setTitle(title).setIcon(icon).onClick(cb);
      if (section) i.setSection(section);
      if (extra === 'warning') i.setWarning(true);
      if (extra === 'disabled') i.setDisabled(true);
    });

    // на мобильных встроенное нативное меню не открывает подменю из секций
    // (например «Копировать путь») — показываем DOM-меню, как на десктопе
    if (Platform && Platform.isMobile && typeof menu.setUseNativeMenu === 'function') {
      menu.setUseNativeMenu(false);
    }

    // порядок разделов меню проводника Obsidian (первый — группа дерева)
    if (typeof menu.addSections === 'function') {
      menu.addSections(['tree', 'title', 'open', 'action-primary', 'action', 'info', 'info.copy', 'view', 'system', '', 'danger']);
    }

    // открыть (открытие в новом окне добавляет встроенное меню)
    if (isFile) {
      add(t('openNewTab'), 'file-plus', () => this.openFileIn(af, 'tab'), 'open');
      add(t('openRight'), 'layout-sidebar-right', () => this.openFileIn(af, 'right'), 'open');
    }

    // дублировать, переименовать и удалить (как в проводнике Obsidian)
    add(t('fileDuplicate'), 'copy', () => this.duplicate(node), 'action');
    add(t('rename'), 'pencil', () => this.rename(node), 'danger');
    add(t('delete'), 'trash-2', () => this.remove(node), 'danger', 'warning');

    // встроенное меню Obsidian и плагинов: переместить файл, закладки, объединение,
    // копировать путь, открыть в приложении, показать в Finder, значки, Dataview и т. п.
    this.app.workspace.trigger('file-menu', menu, af, 'file-explorer-context-menu', view && view.leaf);

    // убираем пункты встроенного меню, которые не нужны в дереве:
    // «Открыть структуру», «Открыть локальный граф», обратные/исходящие ссылки,
    // свойства файла, «Показать в файловом менеджере»
    this.pruneFileMenu(menu, /^(открыть структуру|open outline|open structure|открыть локальный граф|open local graph|показать обратные ссылки|открыть исходящие ссылки|открыть свойства файла|показать в файловом менеджере|show backlinks|open backlinks|open outgoing links|show outgoing links|open file properties|show file properties|reveal file in navigation)$/i);

    // на мобильных подменю-секции открываются ненадёжно — заменяем их
    // обычным пунктом, который открывает своё меню по нажатию
    if (Platform && Platform.isMobile) this.mobileSubmenus(menu);
  }

  // Заменяет подменю из submenuConfigs (например «Копировать путь») на обычный пункт,
  // открывающий отдельное меню по нажатию — надёжно работает на телефонах и планшетах.
  mobileSubmenus(menu) {
    const configs = menu && menu.submenuConfigs;
    if (!configs || !Array.isArray(menu.items)) return;
    for (const key of Object.keys(configs)) {
      const cfg = configs[key];
      const subItems = menu.items.filter((it) => it && it.section === key && typeof it.setTitle === 'function');
      if (!cfg || subItems.length === 0) continue;
      menu.items = menu.items.filter((it) => !(it && it.section === key));
      delete configs[key];
      menu.addItem((i) => {
        i.setTitle(cfg.title || '').setIcon(cfg.icon || 'clipboard').setSection(key);
        i.onClick((evt) => {
          const sub = new Menu();
          if (typeof sub.setUseNativeMenu === 'function') sub.setUseNativeMenu(false);
          for (const src of subItems) {
            const title = (src.titleEl && src.titleEl.textContent) || src.title || '';
            let icon = '';
            try {
              const svg = src.iconEl && src.iconEl.querySelector && src.iconEl.querySelector('svg');
              const m = svg && (svg.getAttribute('class') || '').match(/(?:^|\s)lucide-([a-z0-9-]+)/);
              if (m) icon = m[1];
            } catch (err) { /* без значка */ }
            sub.addItem((j) => {
              j.setTitle(title).onClick((e) => { if (typeof src.callback === 'function') src.callback(e); });
              if (icon) j.setIcon(icon);
              if (src.disabled) j.setDisabled(true);
            });
          }
          const x = evt && typeof evt.clientX === 'number' ? evt.clientX : window.innerWidth / 2;
          const y = evt && typeof evt.clientY === 'number' ? evt.clientY : window.innerHeight / 2;
          const doc = (evt && evt.doc) || document;
          setTimeout(() => sub.showAtPosition({ x, y }, doc), 0);
        });
      });
    }
  }

  // Удаляет пункты меню по названию (regexp) и лишние разделители.
  pruneFileMenu(menu, re) {
    const items = menu && menu.items;
    if (!Array.isArray(items)) return;
    const isItem = (it) => !!it && typeof it.setTitle === 'function';
    const titleOf = (it) => {
      if (!isItem(it)) return '';
      if (typeof it.title === 'string' && it.title) return it.title;
      if (it.titleEl && it.titleEl.textContent) return it.titleEl.textContent;
      const dom = it.dom && it.dom.querySelector && it.dom.querySelector('.menu-item-title');
      return (dom && dom.textContent) || '';
    };
    let removed = false;
    for (let i = items.length - 1; i >= 0; i--) {
      if (isItem(items[i]) && re.test(titleOf(items[i]).trim())) {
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

  fillMenu(menu, node, view, anchorEvent) {
    const add = (title, icon, cb, section) => menu.addItem((i) => {
      i.setTitle(title).setIcon(icon).onClick(cb);
      if (section) i.setSection(section);
    });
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
