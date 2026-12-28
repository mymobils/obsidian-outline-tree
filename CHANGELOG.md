# Changelog

What changed in each version of Outline Tree. Every section has a short Russian summary at the end.

## 1.14.0 — Unreleased

- **Weekly calendar.** Click the ISO week number to the left of the month grid to see all notes for that Monday–Sunday week, grouped by date. Week selection includes dates in neighboring months and years and works in both created and modified modes. The list starts directly with the day groups, with no redundant week summary or note-count row; hover over a week number for its note count.
- **Compact month grid.** Only four to six necessary rows are shown. Smaller gaps, header and note indicators leave more room for notes; phone buttons stay larger. In short mobile viewports the grid temporarily scrolls with the notes instead of staying pinned. Keyboard focus and pressed-state labels support day and week selection.
- **Simpler breadcrumbs.** Removed the redundant up-level button from the branch header; the home and parent breadcrumbs, keyboard shortcut and context menu still navigate upward.
- **Mobile native toolbar.** Keep Outline Tree controls clear of Obsidian’s native phone sidebar toolbar; wrap in portrait and scroll in short viewports. Addresses issue #2 (real-device confirmation pending).
- **Calendar dates and moving files.** Reject impossible calendar dates; use Obsidian’s rename/move API for cut and paste so it can update links according to its settings.

*По-русски:* слева от сетки появились номера ISO-недель. Нажатие показывает все заметки за неделю с понедельника по воскресенье, включая даты соседних месяцев и годов. Заметки сгруппированы по дням без отдельной строки с номером недели и количеством заметок; количество видно в подсказке при наведении на номер недели. Убрана лишняя стрелка вверх из заголовка ветки; переход через хлебные крошки и горячую клавишу сохранён. Сетка компактнее: только нужные 4–6 рядов, меньше отступов и индикаторов, увеличенные клавиши на мобильных. На коротком экране сетка временно прокручивается вместе со списком. Исправлено перекрытие кнопок нативной панелью Obsidian (нужна проверка на реальных устройствах), отклоняются невозможные даты, вырезание и вставка перемещают исходный файл через API Obsidian.

## 1.13.2 — 2026-12-27

- Outline Tree now follows Obsidian’s deletion preference on all platforms. This removes the iOS workaround from 1.13.1. If system trash hangs with an iCloud vault, select “Move to Obsidian trash” in Obsidian’s Files and links settings.
- Removed a redundant TypeScript assertion and updated the README screenshot links.

*По-русски:* удаление на всех платформах теперь учитывает настройки Obsidian. Обход зависания на iOS из версии 1.13.1 убран. Если системная корзина зависает при работе с iCloud, выберите корзину Obsidian в настройках «Файлы и ссылки». Также убрано лишнее приведение типа и обновлены ссылки на снимки в README.

## 1.13.1 — 2026-12-27

- **One Delete item in the menu.** Removed the duplicate built-in “Delete file” entry; the note and folder menu now has a single **Delete** action.
- **Deleting on iOS with an iCloud vault no longer freezes the app.** When “Move to system trash” is selected on iPhone or iPad, files are now moved to the vault’s `.trash` folder instead — the system trash call could hang on iCloud and block all other file operations until Obsidian was restarted (the file disappeared only after the restart, and other notes wouldn’t open). Deletion errors are now reported in a notice instead of failing silently.

*По-русски:* в меню остался один пункт удаления — убрано дублирующее встроенное «Удалить файл». На iPhone и iPad с хранилищем в iCloud удаление больше не подвешивает приложение: если выбрано «Перемещать в системную корзину», файлы переносятся в папку `.trash` хранилища — системная корзина на iCloud иногда зависала и блокировала все файловые операции до перезапуска Obsidian (файл исчезал только после перезапуска, а другие заметки не открывались). Ошибки удаления теперь показываются уведомлением.

## 1.13.0 — 2026-12-26

- **Much smoother tree.** Expanding and collapsing branches, zooming into a folder, switching Notes / Tags / Calendar views and opening notes no longer rebuild the whole panel or rescan the vault every time — only the affected rows are updated. Large vaults feel noticeably lighter.
- **Branch animations and scroll memory.** Branches open and close with a short animation (skipped for huge branches or when reduced motion is on), the list gently fades in when switching views, and the scroll position is remembered for each view and zoomed branch when you go back.
- **Keyboard and screen-reader accessibility.** Panel header buttons and the calendar view switch are focusable and work with Enter/Space, view buttons expose their pressed state, and branch toggles have “Expand branch” / “Collapse branch” labels.
- **Preview fixes.** Note previews are fetched once even when several rows ask for them, refresh correctly when the preview length changes, and disappear when a note is renamed or deleted. Nothing flashes back into a branch that is being collapsed.
- **Reliability.** Sub-note links written to `parent` no longer overwrite changes made while the write was pending, cyclic `parent` links are broken only in the displayed tree without touching the notes, and background timers are cleaned up when the plugin is unloaded.

*По-русски:* дерево стало заметно быстрее: раскрытие и сворачивание веток, погружение в папку, переключение видов «Заметки» / «Теги» / «Календарь» и открытие заметок больше не пересобирают всю панель и не пересканируют хранилище — обновляются только нужные строки. Ветки раскрываются и сворачиваются с короткой анимацией (для больших веток и при уменьшенной анимации она пропускается), при смене вида список плавно появляется, а позиция прокрутки запоминается для каждого вида и ветки. Кнопки шапки и переключатель календаря доступны с клавиатуры (Enter/Пробел), у переключателей видов есть состояние нажатия, у кнопок веток — подписи «Раскрыть ветку» / «Свернуть ветку». Превью заметок загружаются один раз даже при нескольких запросах, обновляются при смене длины превью и пропадают у переименованных и удалённых заметок. Ссылки в `parent` больше не перезаписывают изменения, сделанные во время сохранения, циклические связи разрываются только в отображении без правки заметок, а фоновые таймеры очищаются при выгрузке плагина.

## 1.12.2 — 2026-12-23

- **Settings search and cleaner code.** Internal cleanup to pass the Obsidian review scanner: removed deprecated APIs and `:has` CSS selectors, fixed promise handling and unsafe types, and added declarative settings for Obsidian 1.13+ so plugin settings appear in Obsidian’s settings search (older versions keep the same settings screen). Raised `minAppVersion` to 1.8.7 to match the Obsidian APIs the plugin already uses.

*По-русски:* внутренняя чистка для проверки Obsidian: убраны устаревшие API и CSS-селекторы `:has`, исправлены типы и промисы, добавлены декларативные настройки для Obsidian 1.13+ — настройки плагина теперь находятся через поиск настроек, а на старых версиях экран настроек остаётся прежним. Минимальная версия Obsidian поднята до 1.8.7 — эти API плагин уже использовал.

## 1.12.1 — 2026-12-23

- **Tag taps open the plugin’s Tags view on mobile.** Tapping a tag in a note — in reading view, the editor, or the note’s `tags` property — on iOS and Android now opens Outline Tree in the Tags view, zoomed into that tag, instead of opening Obsidian search. Swiping and long-press are not intercepted.

*По-русски:* на iOS и Android нажатие на тег в заметке — в режиме чтения, в редакторе или в свойстве `tags` — теперь открывает вид плагина «Теги», сразу погружённый в этот тег, вместо поиска Obsidian. Свайп и долгое нажатие не перехватываются.

## 1.12.0 — 2026-12-21

- **Calendar Grid view.** The second calendar view is now called “Grid” instead of “Tiles” (“Сетка” in Russian). A new **Keep the month grid in place** setting (on by default) keeps the month grid at the top while you scroll the selected day’s notes. The pinned branch line (`⌂ › 2026 › Декабрь`) is hidden in Grid view so the calendar gets the space.
- **Tag clicks open the plugin’s Tags view.** Clicking a tag in a note — in reading view, the editor, or the note’s `tags` property — now opens Outline Tree in the Tags view, zoomed into that tag, instead of opening Obsidian search.
- **Folder clicks in the note header open the outline.** Clicking a folder in Obsidian’s breadcrumb path above an open note, such as `DAILY › 2026 › декабрь`, now opens Outline Tree in the Notes view, zoomed into that folder.

*По-русски:* второй вид календаря переименован из «Плитки» в **«Сетку»**. Новая настройка **«Фиксировать календарь-сетку»** (включена по умолчанию) оставляет календарь месяца сверху, пока листаешь заметки выбранного дня; закреплённая строка ветки (`⌂ › 2026 › Декабрь`) в сетке скрыта, чтобы не занимать место. Клик по тегу в заметке — в режиме чтения, в редакторе или в свойстве `tags` — открывает вид плагина «Теги», сразу погружённый в этот тег, вместо поиска Obsidian. Клик по папке в хлебных крошках над заметкой, например `DAILY › 2026 › декабрь`, открывает вид «Заметки», погружённый в эту папку.

## 1.11.0 — 2026-12-20

- **Pinned branch path.** When the tree is not zoomed, a fixed line like `⌂ › HOME › NOTES` now sits above the list and shows which folder or branch the open note belongs to. It stays in place while you open notes from that folder, even if the tree is scrolled elsewhere. In the calendar the same pinned line shows the open note's year and month, e.g. `2026 › Декабрь`; clicking the month (or year) opens that branch, and in the month grid it jumps to the note's month. Click the branch name (`NOTES`, `Декабрь`) or any level to zoom into that branch; the home/calendar icon and upper levels lead back up, and `Alt+←` / “Tree: up one level” go one level up from the open note's branch. Can be turned off with the new “Pin the open note’s branch at the top” setting.

*По-русски:* когда дерево не погружено, над списком закреплена строка вида `⌂ › HOME › NOTES` — видно, к какой папке или ветке относится открытая заметка. Она остаётся на месте, пока открываешь заметки из этой папки, даже если дерево прокручено в другое место. В календаре та же строка показывает год и месяц открытой заметки, например `2026 › Декабрь`: клик по месяцу (или году) открывает эту ветку, а в плитке переводит к месяцу заметки. Клик по названию ветки (`NOTES`, `Декабрь`) или по любому уровню погружает в эту ветку; домик/календарь и верхние уровни ведут обратно наверх, а `Alt+←` и команда «Дерево: на уровень выше» поднимают на уровень выше от ветки открытой заметки. Можно выключить новой настройкой «Закрепить ветку открытой заметки сверху».

## 1.10.1 — 2026-12-18

- **Mobile context menu fixed.** On iOS and Android, touch-and-hold on a tree row now opens the context menu instead of starting a drag (rows are no longer HTML-draggable on touch devices; drag and drop still works on desktop).
- The tree menu on mobile is shown as a DOM menu, so section submenus work reliably with Obsidian's native mobile interface.
- On phones and tablets, **Copy path** now opens as a separate menu on tap with vault path, absolute path and Obsidian URL; on desktop it remains a hover submenu.

*По-русски:* на iOS и Android долгое нажатие на строку дерева снова открывает контекстное меню (перетаскивание осталось на десктопе); меню на мобильных показывается как DOM-меню, а «Копировать путь» открывается отдельным меню по нажатию.

## 1.10.0 — 2026-12-18

- **Context menu like Obsidian's file explorer.** Right-clicking a note, folder or file in the tree opens the same menu as in the file explorer: open in a new tab / to the right / in a new window, change icon (Iconic/Iconize), duplicate, move file to…, add to bookmarks, merge entire file with…, the Copy path submenu, open in default app, show in Finder, plugin items (Dataview, etc.), rename and delete. For notes, a first group adds the outline actions: **Add sub-note**, New note next to it, Make sub-note of…, Move up one level and Pin. The same menu opens on notes in the Tags and Calendar views (with Zoom in at the top). “Open outline”, “Open local graph”, backlinks, outgoing links, file properties and “Reveal file in navigation” are hidden.
- File operations are also available as commands, so hotkeys can be assigned: copy/cut/duplicate the current file, copy its path, paste into a folder chosen by search. Pasted files get a new name prompt, folders with contents ask for confirmation, and cut removes the source only after a successful paste.

*По-русски:* правый клик по заметке, папке или файлу в дереве открывает то же меню, что и в проводнике Obsidian: открыть в новой вкладке / справа / в новом окне, изменить значок (Iconic/Iconize), дублировать, переместить файл в…, добавить в закладки, объединить весь файл с…, подменю «Копировать путь», открыть в приложении по умолчанию, показать в Finder, пункты плагинов (Dataview и др.), переименовать и удалить. У заметок первой группой идут действия дерева: **«Добавить подзаметку»**, «Новая заметка рядом», «Сделать подзаметкой…», «Вынести на уровень выше» и «Закрепить». То же меню открывается у заметок в режимах тегов и календаря (сверху — «Погрузиться»). Пункты «Открыть структуру», «Открыть локальный граф», обратные ссылки, исходящие ссылки, свойства файла и «Показать в файловом менеджере» скрыты. Те же файловые операции доступны командами — на них можно назначить горячие клавиши: при вставке файла спрашивается новое имя, перед копированием папки с содержимым — подтверждение, вырезанный файл удаляется только после успешной вставки.

## 1.9.1 - 2026-12-15
- Fixed mobile portrait layout by enabling horizontal scrolling for the panel header toolbar buttons.

## 1.9.0 — 2026-12-14

- The “Folders as branches” setting is gone: the **Pure outliner** below does the same and more. In it folders have a diamond marker and notes a round one, so they are easy to tell apart; a collapsed folder's diamond has a halo, an empty folder is an outlined diamond. The diamond color can be changed in Style Settings. If you had “Folders as branches” on, turn on the pure outliner to keep the diamonds.
- **Pure outliner** setting and command: only outline markers (diamond for a folder, dot for a note, square for a daily note), icons from Iconic and Iconize are hidden in the tree. Your icons are not touched and come back when you turn it off.
- Daily notes have a square marker everywhere: in the tree, in the tags view and in the calendar. Other notes keep the round dot. The month grid uses the same marks under dates: a square for a daily note, a dot for other notes.
- The open note stands out in every view (notes, tags, calendar): the lines leading to it from the top of the tree and the markers along the way (tag and folder icons, dots, squares) are in the accent color, its own branch has a soft background, and in the calendar its day label is outlined. A selected tag's icon turns the accent color right away. Both colors can be changed in Style Settings.
- Indent guides now connect items: the line comes out of the parent's marker, runs down and curves into the marker of each sub-note, and ends at the last one. A note that has only headings under it gets no line.
- Calendar list: days are small rounded labels like “13 Sun” without the month name, strung on the month's line, so notes keep most of the width. The first note of the day (the daily note, if there is one) sits on the same line to the right of the label, the other notes of the day branch off below it. Today's label is in the accent color, notes with only a month are under “—”. Under the month grid the selected day's notes are a plain list, without a label or lines. The label background can be changed in Style Settings.

- **Hide files** replaces the “Show all files” switch: list the files to leave out of the tree, tags and calendar — extensions (`png`, `pdf`), name patterns (`_*`, `*.excalidraw.md`) or a file path. Folders are always shown, as in Obsidian. By default images, PDFs, audio and video are hidden and every other file is shown, so canvases and other files now appear in the tree. If you had “Show all files” on, the list starts empty and you keep seeing every file.
*По-русски:* настройки «Папки как ветки» больше нет — её заменяет «Чистый аутлайнер»: в нём у папок метка-ромб, у заметок круглая, у свёрнутой папки ромб с ободком, у пустой — только контур; цвет ромба настраивается в Style Settings. Если «Папки как ветки» были включены, включи чистый аутлайнер, чтобы ромбы остались. Вместо переключателя «Показывать все файлы» — настройка «Скрывать файлы»: какие файлы не показывать в дереве, тегах и календаре — расширения (`png`, `pdf`), шаблоны имён (`_*`, `*.excalidraw.md`) или путь файла; папки всегда видны, как в Obsidian. По умолчанию скрыты картинки, PDF, аудио и видео, остальные файлы видны — в дереве теперь появятся канвасы и прочие файлы. У кого «Показывать все файлы» был включён, список пустой и видно всё, как раньше. Режим «Чистый аутлайнер» в настройках и командой: только метки, без значков Iconic и Iconize; сами значки не трогаются и возвращаются, когда режим выключен. Ежедневные заметки везде помечены квадратом — в дереве, в тегах и в календаре, остальные заметки — точкой; в плитке под датой те же значки. Открытая заметка видна во всех видах (заметки, теги, календарь): линии, ведущие к ней от вершины дерева, и значки по пути (теги, папки, точки, квадраты) — акцентным цветом, её ветка — на мягком фоне, а в календаре обведена плашка её дня; у выбранного тега значок сразу становится акцентным; цвета настраиваются в Style Settings. Линии вложенности теперь соединяют метки: линия выходит из метки родителя и плавно заворачивает в метку каждой подзаметки, а на последней кончается; у заметки, под которой одни заголовки, линии нет. В календаре дни — плашки «13 вс» без названия месяца, нанизанные на линию месяца, поэтому заметкам остаётся больше места; первая заметка дня (ежедневная, если есть) стоит справа на той же строке, остальные ответвляются ниже. Сегодняшняя плашка выделена акцентным цветом, заметки только с месяцем — под плашкой «—». Под плиткой заметки выбранного дня — простым списком, без плашки и линий. Фон плашки настраивается в Style Settings.

## 1.8.1 — 2026-12-12

- Commands **Show notes and folders**, **Show tags** and **Show calendar**, so you can switch views with hotkeys (Settings → Hotkeys, search “Outline Tree”). Running “Show calendar” again switches between creation and modification dates, like the calendar button.

*По-русски:* команды «Показать заметки и папки», «Показать теги» и «Показать календарь» — на них можно назначить горячие клавиши. Повторный вызов календаря переключает дату создания и изменения.

## 1.8.0 — 2026-12-12

- The calendar can be shown as a list or as a month grid. When the Calendar view is on, a **List | Month grid** switch appears in the toolbar right next to the calendar button.
- Month grid: “Dec 2026” with ‹ Today › on the right, and six weeks of days, days of the neighbouring months dimmed. Under a date, a filled dot means there is a daily note and a ring means other notes from that day. Today is in the accent color. Click a day to see its notes below the grid.
- Daily notes are recognized using the folder and format of Obsidian's Daily notes plugin, or of Periodic Notes if it is enabled. In the calendar of created notes a daily note sits on the day from its name, and in every day it comes first, both in the list and in the grid.
- “Show current note” and auto-reveal jump to the note's month and day in the grid.
- The dot color can be changed in Style Settings → Outline Tree → Calendar.
- The pin and “+” buttons no longer take a column of their own: they float at the title line, so the description, preview and tags under a note use the full width of the panel.
- Hotkeys assigned to branches are no longer shown next to items in the tree. They are still shown in the context menu and in the plugin settings.

**По-русски:** календарь можно смотреть списком или плиткой — переключатель появляется в шапке справа от кнопки календаря. Плитка — месяц сеткой из шести недель: под датой закрашенная точка — есть ежедневная заметка, колечко — есть другие заметки; сегодня выделено цветом акцента; клик по дню показывает его заметки ниже. Ежедневная заметка всегда стоит в своём дне первой. Описание, превью и теги под заметкой теперь занимают всю ширину панели — кнопки булавки и «+» больше не отнимают у них колонку. Горячие клавиши в дереве больше не показываются.

## 1.7.2 — 2026-12-12

- In the tags view, a tag that has nested tags gets a double tag icon, so parent tags stand out from plain ones. An icon set in Iconic still takes priority.

**По-русски:** в дереве тегов у тега с подтегами теперь двойной значок, у обычного — одинарный. Значок из Iconic по-прежнему важнее.

## 1.7.1 — 2026-12-12

- The calendar takes dates from note properties: `created` for created notes and `modified` for modified ones. Supported values: `2026-12-12`, `2026-12-12T14:30`, `12.12.2026`, a link to a daily note like `[[2026-12-12]]`, and a month only, `2026-12` (such a note sits right in the month).
- If the property has no time and the file was created (or modified) on that same day, the file's time is shown; otherwise no time is shown.
- Notes without the property are placed by the file's date. Turn this off in the settings to show only notes that have the property.
- New settings section “Calendar”: the names of both properties and the fallback to file dates.
- The three view buttons moved to the right end of the toolbar, after the note, folder, sort, reveal and collapse buttons.
- The calendar is now year › month. Inside a month, days are separators with the date and weekday in the middle, and the notes of the day follow right under them, so a month reads as one list. The date is in the main text color and slightly larger; its size and color can be changed in Style Settings → Outline Tree → Calendar. Notes that have only a month in the property come last, under “No day”.
- The New note and New folder buttons are hidden in the Tags and Calendar views.
- “Show current note” in the toolbar is replaced by an “Automatically show the current note” toggle, like in Obsidian's file explorer. When it's on, opening a note expands its folders and scrolls the tree to it; if the note is already visible, the tree doesn't move. Works in all three views. The “Show current note” command is still available.

**По-русски:** календарь берёт даты из свойств `created` и `modified` (поддерживаются `2026-12-12`, `2026-12-12T14:30`, `12.12.2026`, `[[2026-12-12]]` и просто месяц `2026-12`). Заметки без свойства — по дате файла, это можно выключить. Названия свойств задаются в настройках, раздел «Календарь». Кнопки «Заметки», «Теги», «Календарь» переехали в правый конец панели. Календарь теперь год › месяц, дни внутри месяца — перегородки с датой посередине; дата светлая и чуть крупнее, размер и цвет настраиваются в Style Settings. В тегах и календаре нет кнопок создания заметки и папки. Вместо кнопки «Показать текущую заметку» — переключатель «Автоматически показывать текущую заметку», как в проводнике Obsidian.

## 1.7.0 — 2026-12-12

- Three view buttons at the top: **Notes** (folders and notes), **Tags** and **Calendar**. Each button opens its own view; pressing the active one again doesn't switch back.
- New calendar view: year › month › day, and under each day the notes created on that day, with the time on the right. Counts are shown for every year, month and day.
- Press the calendar button again to switch between created and modified notes. The icon shows which one is on: a plain calendar for created, a calendar with a pencil for modified.
- The latest year, month and day are open by default. Days can be zoomed into, and “Show current note” finds the note in the calendar.
- Newest first by default; the ascending date sort shows the oldest first, and name sort orders the notes within a day.
- Each view remembers its own zoom.

**По-русски:** вверху три кнопки — «Заметки», «Теги», «Календарь». Календарь показывает год › месяц › день и заметки, созданные в этот день, со временем справа. Повторное нажатие на календарь переключает на изменённые заметки, значок меняется на календарь с карандашом.

## 1.6.4 — 2026-12-11

- The selected row no longer gets an accent-colored frame. It gets a soft background, the same as on hover, so keyboard navigation stays visible.
- The colored frame is now used only while dragging, to show where an item will land.

**По-русски:** у выбранной строки больше нет цветной рамки, вместо неё мягкий фон. Рамка осталась только при перетаскивании.

## 1.6.3 — 2026-12-11

- Rows start at the left edge of the panel: there is no column for expand arrows anymore.
- The expand arrow appears on hover, or on the row selected with the keyboard, to the left of the bullet. It lines up with the bullet, also on rows with a subtitle.
- Collapsed branches stay recognizable without the arrow: their bullet has a halo.

**По-русски:** слева больше нет колонки под стрелки, строки начинаются от края. Стрелка появляется при наведении слева от точки. Свёрнутую ветку видно по «ореолу» вокруг точки.

## 1.6.2 — 2026-12-11

- More compact nesting: one level is 16 px instead of 25 px.
- The expand arrow no longer takes its own column; the indent guide runs under the parent's bullet.
- Heading ticks follow the new bullet column.
- The step can be changed in Style Settings → Outline Tree → Nesting indent (12–32 px).

**По-русски:** вложенность компактнее, 16 px на уровень вместо 25. Линия вложенности идёт под точкой родителя. Шаг настраивается в Style Settings.

## 1.6.1 — 2026-12-11

- Tag rows show a tag icon and a dotted leader from the tag name to the number of notes.
- Tag icons and colors set in Iconic appear in the tag tree; a colored tag is shown in bold.
- The zoom header fits in one line: home › parent › current branch, with the buttons on the right. It wraps only when there is not enough room.

**По-русски:** строки тегов со значком и пунктиром до числа заметок, иконки и цвета тегов из Iconic. Шапка погружения в одну строку: ⌂ › родитель › ветка.

## 1.6.0 — 2026-12-11

- **Tag tree.** The tag button in the toolbar switches the panel between notes and tags.
- Nested tags (`#project/book`) are branches, with the number of notes next to each tag.
- Under a tag come its nested tags, then the notes that have it. A sub-note whose parent has the same tag stays under its parent. A note with several tags appears under each of them.
- Tags are case-insensitive: `#Project` and `#project` are one branch.
- Tags expand, collapse and zoom like folders. Show current note, sorting and Collapse all work in the tag tree.
- Right-clicking a note in the tag tree opens Obsidian's file menu, with items from other plugins. Drag and drop, pins and the + button are available only in the note tree.
- The mode and the zoom are remembered for each view.

**По-русски:** дерево тегов. Кнопка с тегами вверху переключает панель между заметками и тегами. Вложенные теги — ветки, под тегом его заметки, подзаметка с тем же тегом стоит под родителем. Теги раскрываются и погружаются как папки.

## 1.5.1 — 2026-12-10

- Fixed: Show current note did not scroll to notes further down the list. Previews under note titles loaded after the scroll and pushed the note out of view.
- Previews that were already read appear at once, so the tree no longer jumps when it is redrawn.
- Show current note puts the note in the middle of the list.

**По-русски:** исправлено: «Показать текущую заметку» не прокручивала к заметкам внизу списка. Дерево больше не подпрыгивает при перерисовке.

## 1.5.0 — 2026-12-09

- **Sorting.** The sort button in the toolbar offers manual order, name (A to Z, Z to A), modified date and created date (newest or oldest first).
- The manual order is kept while another sort is selected and comes back when you switch to manual.
- With sorting by name or date, items can still be moved to another branch, but not reordered inside one.
- Pinned notes stay on top in every mode. The `children` property always follows the manual order, so changing the sort does not rewrite notes.

**По-русски:** сортировка вручную, по имени и по дате изменения или создания. Ручной порядок сохраняется, пока выбрана другая сортировка, и возвращается при переключении обратно.

## 1.4.0 — 2026-12-09

- **Pinned notes.** A pin button next to the + button keeps a note at the top of its own folder or parent note; other branches are not affected.
- A pinned note shows an accent-colored pin. The pin follows renames and moves.
- Pin and unpin are also in the context menu and available as a command.

**По-русски:** булавка рядом с «+» закрепляет заметку наверху её папки. Закрепление сохраняется при переименовании и переносе.

## 1.3.0 — 2026-12-09

- **Icons from icon plugins.** Folder and note icons and colors set in Iconic (including its rules) or Iconize appear in the tree. Emoji icons are supported.
- The tree refreshes when the icon plugin saves its icons.
- Icons are assigned with the icon plugin's own “Change icon” item, which shows in the tree's context menu.

**По-русски:** иконки и цвета папок и заметок из Iconic и Iconize видны в дереве. Назначаются через пункт «Change icon» в меню правой кнопки.

## 1.2.0 — 2026-12-09

- **Hotkeys for branches.** Right-click a folder or note → Assign hotkey. A “Go to: …” command is created and the Hotkeys settings open on it; the hotkey zooms the tree into that branch (a note also opens).
- Any number of branches instead of nine numbered quick branches. Existing quick branches keep their hotkeys.
- The assigned hotkey is shown next to the item in the tree and listed in the plugin settings.
- Commands follow renames and are removed when the item is deleted.

**По-русски:** горячие клавиши для любой папки или заметки: правой кнопкой → «Назначить горячую клавишу…». Сочетание видно рядом с названием в дереве.

## 1.1.1 — 2026-12-09

- Changes for the Obsidian community plugin review: no CSS `:has` selectors, the interface language is detected without reading local storage, release files are published with build provenance, and a contributing guide is added.

**По-русски:** доработки по проверке каталога плагинов Obsidian.

## 1.1.0 — 2026-12-09

- **English interface.** All interface text is translated. The language follows Obsidian's, with a setting to force English or Russian.
- Style Settings options have English titles with Russian translations.

**По-русски:** английский интерфейс. Язык берётся из Obsidian, его можно задать в настройках.

## 1.0.1 — 2026-12-09

- Internal: note previews are read with async/await.

**По-русски:** внутренние улучшения чтения превью.

## 1.0.0 — 2026-12-09

- First release: folders and notes as a collapsible outline, with drag and drop.
- Sub-notes are linked to their parent through the `parent` and `children` properties.
- Zoom into a branch with breadcrumbs, and a parent chain above the open note.
- Headings of the open note shown as ticks in the tree; a click jumps to the heading.
- Optional subtitles under notes: description, beginning of text, tags.
- Folders can be shown as outline bullets; appearance options in Style Settings.
- Up to nine quick branches bound to hotkeys that zoom the tree in.

**По-русски:** первая версия: папки и заметки как аутлайн, перетаскивание, подзаметки через свойства `parent` и `children`, погружение в ветку, заголовки-засечки, подписи под заметками.
