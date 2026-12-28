# Outline Tree

A sidebar for Obsidian that shows your folders and notes as a collapsible outline, like Workflowy or Logseq, but built from real files.

The interface is available in English and Russian and follows Obsidian's language. You can also pick a language in the plugin settings.

*Русская версия ниже.*

![Outline Tree: notes, tags and the month calendar](https://cdn.jsdelivr.net/gh/mymobils/obsidian-outline-tree@main/images/overview.png)

![Zoom into a note with breadcrumbs, and the calendar as a list](https://cdn.jsdelivr.net/gh/mymobils/obsidian-outline-tree@main/images/zoom-calendar.png)

## How sub-notes work

A sub-note stores a link to its parent in its properties (frontmatter), and the parent keeps a list of its sub-notes:

```yaml
# Note-taking tips.md
---
parent: "[[Note taking]]"
---

# Note taking.md
---
children:
  - "[[Note-taking tips]]"
---
```

These are ordinary Obsidian links. They show up in backlinks and the graph, and they stay in place even if you turn the plugin off. Sub-notes live in the same folder as their parent; the nesting is shown by the tree.

## Features

- **Sub-notes.** Hover a note and click “+”, or choose “New sub-note” from the context menu.
- **Sub-note list on the parent.** The plugin keeps the parent's `children` property in tree order: it adds, reorders and removes links for you. A `children` property with plain text is left alone.
- **Context menu like the file explorer.** Right-click a note, folder or file in the tree for the same menu as in Obsidian's file explorer: open in a new tab / to the right / in a new window, change icon (Iconic/Iconize), duplicate, move file to…, add to bookmarks, merge entire file with…, the Copy path submenu, open in default app, show in Finder, plugin items (Dataview, etc.), rename and delete. Notes also get a first group with **Add sub-note**, New note next to it, Make sub-note of…, Move up one level and Pin; the same menu opens on notes in the Tags and Calendar views. “Open outline”, “Open local graph”, backlinks, outgoing links, file properties and “Reveal file in navigation” are hidden. Copy, cut, duplicate, paste and copy-path are available as commands for hotkeys; paste asks for a new name for a file and confirms before copying a folder with its contents, and cut removes the source only after a successful paste.
- **Drag and drop:**
  - top or bottom of a row: put the item above or below, and the order is remembered;
  - middle of a note: make it a sub-note;
  - middle of a folder: move it into the folder;
  - empty space: move it to the current level.
- **Folders** can be dragged the same way, including into each other. Sub-notes move with their parent.
- **Zoom.** Click a note's bullet (or a folder icon) to show only its branch. Breadcrumbs like `⌂ › Folder › Parent` at the top lead back up. You can also use `Alt+→` / `Alt+←` or “Zoom in” in the context menu.
- **Pinned branch path.** A fixed line like `⌂ › HOME › NOTES` above the tree stays in place while you open notes from that folder or branch, so you always see where the open note belongs. In the calendar the same line shows the open note's year and month, e.g. `2026 › Декабрь`. Click the branch name (`NOTES`, `Декабрь`) or any level to open that branch; the home/calendar icon and upper levels lead back up (`Alt+←` works too). Can be turned off in the settings.
- **Parent chain above the note.** An open sub-note shows a “Parent › Sub-note” line above its text; click a parent to open it.
- **Heading ticks.** The open note's headings appear under it in the tree as small ticks. Click one to jump to that heading.
- **Subtitles.** Optionally show a description (from the `description` property), the beginning of the text, and tags under each note, separately or together.
- **Hotkeys for branches.** Right-click a folder or note → “Assign hotkey…”. The Hotkeys settings open on its “Go to: …” command; press a key combination, and from then on it zooms the tree straight into that branch (a note also opens). The assigned hotkey is shown in the item's context menu and in the plugin settings. Any number of branches.
- **Three views.** Three buttons at the top right switch the panel between notes and folders, tags and the calendar.
- **Auto-reveal.** The toggle at the top makes the tree follow the open note: its folders expand and the tree scrolls to it.
- **Calendar.** Year › month, and inside a month each day is a small label like “13 Sun” with that day's notes to the right of it, the time on the right. Or as a grid (the switch is next to the calendar button): a square under a date marks a daily note, a dot marks other notes; click a day to see its notes below, or the week number on the left to see the entire ISO week (Monday–Sunday), including days in adjacent months. Only the weeks intersecting the month are displayed (4–6 rows). The grid can be kept in place at the top while you scroll the selected day’s or week’s notes (the “Keep the month grid in place” setting, on by default). The daily note always comes first in its day. Click the calendar button again to see modified notes instead: the icon changes to a calendar with a pencil. Dates come from the `created` and `modified` properties (`2026-12-12`, `2026-12-12T14:30`, `[[2026-12-12]]` or just `2026-12`); notes without them are placed by the file’s date. The property names are set in the settings.
- **Tag tree.** In the tags view, nested tags (`#project/book`) are branches, and notes with a tag sit under it; a sub-note whose parent has the same tag stays under its parent. Tags can be expanded, zoomed into and searched with “Show current note”.
- **Sorting.** The sort button at the top switches between manual order, name and modified or created date. Your manual order is kept while another sort is selected and comes back when you switch to manual.
- **Pinned notes.** Click the pin next to the “+” button (or use the context menu) to keep a note at the top of its own folder.
- **Pure outliner.** One switch (in the settings or as a command) shows only outline markers and hides icons from Iconic or Iconize in the tree: a folder gets a diamond marker, a note a round one, a daily note a square; a collapsed folder's diamond has a halo, an empty folder is an outlined diamond. A daily note has a square marker in every mode. Those icons are not changed: turn the switch off and they are back.
- **Icons from icon plugins.** Icons and colors set with [Iconic](https://github.com/gfxholo/iconic) or Iconize appear in the tree. Right-click an item in the tree and use the icon plugin's “Change icon”.
- **Styling.** With the Style Settings plugin installed, an Outline Tree section lets you change sizes, colors, indents, guide lines, tags and headings.
- **Keyboard.** Click an empty part of the panel and pick a row with `↑/↓`, then:
  - `Tab`: make it a sub-note of the previous item;
  - `Shift+Tab`: move it up one level;
  - `Alt+↑/↓`: reorder;
  - `←/→`: collapse or expand;
  - `Enter`: open;
  - `F2`: rename.
- **Commands** for the open note: new sub-note, “Make current note a sub-note of…” (with search), move up one level, move up and down, zoom in; and switching between notes, tags and the calendar. You can assign hotkeys to any of them.

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## Settings

- interface language;
- property names for the parent (`parent`) and the sub-note list (`children`);
- whether to keep the sub-note list on the parent;
- headings: only for the open note, for all notes, or hidden;
- parent chain above the note;
- pin the open note's branch path at the top of the tree;
- keep sub-notes in their parent's folder;
- what to show under the title: description, beginning of text, tags;
- pure outliner;
- which files to hide: extensions (`png`, `pdf`), name patterns (`_*`) or exact paths. By default images, PDFs, audio and video are hidden; leave the list empty to show every file. Folders are always shown, as in Obsidian.

## Installation

**With BRAT** (updates arrive automatically):
1. Install the BRAT plugin from Community plugins.
2. In BRAT, choose “Add beta plugin” and paste `https://github.com/mymobils/obsidian-outline-tree`.
3. Enable Outline Tree in Settings → Community plugins.

**Manually:**
1. Download `main.js`, `manifest.json` and `styles.css` from the latest release.
2. Put them in `<vault>/.obsidian/plugins/outline-tree/`.
3. Enable the plugin in Settings → Community plugins.

## License

MIT

---

# Outline Tree — по-русски

Боковая панель для Obsidian, где папки и заметки показаны как иерархический список-аутлайн, как в Workflowy или Logseq, только из настоящих файлов. Интерфейс на русском и английском, язык выбирается по языку Obsidian или в настройках плагина.

![Outline Tree: заметки, теги и календарь на месяц](https://cdn.jsdelivr.net/gh/mymobils/obsidian-outline-tree@main/images/overview.png)

**Подзаметки.** У подзаметки в свойстве `parent` записана ссылка на родителя, а у родителя в свойстве `children` — список подзаметок в порядке дерева. Это обычные ссылки Obsidian: они видны в обратных ссылках и в графе и не пропадут, даже если плагин отключить.

**Что умеет:**
- создавать подзаметки кнопкой «+» или через контекстное меню;
- **контекстное меню как в проводнике:** правый клик по заметке, папке или файлу в дереве открывает то же меню, что и в файловом проводнике Obsidian: открыть в новой вкладке / справа / в новом окне, изменить значок (Iconic/Iconize), дублировать, переместить файл в…, добавить в закладки, объединить весь файл с…, подменю «Копировать путь», открыть в приложении по умолчанию, показать в Finder, пункты плагинов (Dataview и др.), переименовать и удалить. У заметок первой группой идут действия дерева: **«Добавить подзаметку»**, «Новая заметка рядом», «Сделать подзаметкой…», «Вынести на уровень выше» и «Закрепить»; то же меню открывается у заметок в режимах тегов и календаря. Пункты «Открыть структуру», «Открыть локальный граф», обратные ссылки, исходящие ссылки, свойства файла и «Показать в файловом менеджере» скрыты. Копирование, вырезание, дублирование, вставка и копирование пути доступны командами — на них можно назначить горячие клавиши; при вставке файла спрашивается новое имя, перед копированием папки с содержимым — подтверждение, а вырезанный файл удаляется только после успешной вставки;
- перетаскивать заметки и папки: выше, ниже, внутрь заметки (сделать подзаметкой) или в папку;
- погружаться в ветку кликом по точке-маркеру, с путём `⌂ › Папка › Родитель` сверху;
- видеть сверху закреплённый путь к ветке открытой заметки, например `⌂ › HOME › NOTES`, а в календаре — год и месяц открытой заметки, например `2026 › Декабрь`: он остаётся на месте, пока открыты заметки из этой папки; клик по названию ветки (`NOTES`, `Декабрь`) или по любому уровню открывает эту ветку, домик/календарь и верхние уровни ведут обратно наверх (`Alt+←` тоже работает); можно выключить в настройках;
- показывать цепочку родителей над открытой подзаметкой;
- показывать заголовки открытой заметки в дереве как засечки, с переходом по клику;
- показывать под названием описание, начало текста и теги;
- три вида вверху справа: заметки и папки, теги, календарь;
- переключатель «Автоматически показывать текущую заметку»: дерево само раскрывается и прокручивается к открытой заметке;
- календарь: год › месяц, внутри месяца каждый день — плашка «13 вс», заметки дня справа от неё, справа время; или сеткой (переключатель справа от кнопки календаря) — месяц, под датой квадрат — ежедневная заметка, точка — другие заметки; нажмите день или номер ISO-недели слева, чтобы увидеть заметки за день или за всю неделю (понедельник–воскресенье, включая дни соседних месяцев). Сетка показывает только 4–6 нужных недель; сетку можно закрепить сверху, чтобы она не уходила при прокрутке заметок дня или недели (настройка «Фиксировать календарь-сетку», включена по умолчанию); ежедневная заметка в дне всегда первая; повторное нажатие показывает изменённые заметки, значок меняется на календарь с карандашом; даты берутся из свойств `created` и `modified`, у заметок без них — дата файла;
- показывать дерево тегов: вложенные теги — ветки, под тегом его заметки, подзаметки остаются под родителем;
- режим «Чистый аутлайнер» (в настройках или командой): только метки, без значков из Iconic и Iconize — у папки ромб (у свёрнутой с ободком, у пустой — контур), у заметки точка; у ежедневной заметки квадрат в любом режиме; сами значки не меняются и возвращаются, когда режим выключен;
- скрывать лишние файлы: в настройке «Скрывать файлы» перечисли расширения (`png`, `pdf`), шаблоны имён (`_*`) или пути; по умолчанию скрыты картинки, PDF, аудио и видео, пустой список — видны все файлы; папки всегда видны, как в Obsidian;
- сортировать вручную, по имени или по дате изменения и создания (кнопка вверху); ручной порядок сохраняется, пока выбрана другая сортировка;
- закреплять заметку булавкой рядом с «+»: она встаёт наверх своей папки;
- показывать иконки и цвета из плагинов Iconic и Iconize (назначаются через их пункт «Change icon» в меню правой кнопки прямо в дереве);
- назначать горячие клавиши папкам и заметкам: правой кнопкой → «Назначить горячую клавишу…», по сочетанию дерево сразу погружается в эту ветку; сочетание видно в контекстном меню и в настройках плагина;
- переключать вид на заметки, теги или календарь горячими клавишами: команды «Показать заметки и папки», «Показать теги», «Показать календарь»;
- управлять с клавиатуры: `Tab` / `Shift+Tab`, `Alt+↑/↓`, `Alt+→/←`, `Enter`, `F2`;
- настраивать оформление через плагин Style Settings.

Что менялось в каждой версии — в [CHANGELOG.md](CHANGELOG.md), у каждой версии есть краткое описание по-русски.

**Установка.** Через BRAT: «Add beta plugin» → `https://github.com/mymobils/obsidian-outline-tree`. Или вручную: скачайте `main.js`, `manifest.json` и `styles.css` из последнего релиза и положите их в `<хранилище>/.obsidian/plugins/outline-tree/`.
