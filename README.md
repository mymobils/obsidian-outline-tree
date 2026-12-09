# Outline Tree для Obsidian

Боковая панель, где папки и заметки показаны как иерархический список-аутлайн, как в Workflowy или Logseq, только из настоящих файлов.

*English version below.*

## Как устроена связь «заметка → подзаметка»

У подзаметки в свойствах (frontmatter) записывается ссылка на родителя, а у родителя — список его подзаметок:

```yaml
# Особенности ведения заметок.md
---
parent: "[[Ведение заметок]]"
---

# Ведение заметок.md
---
children:
  - "[[Особенности ведения заметок]]"
---
```

Это обычные ссылки Obsidian, поэтому связь видна в обратных ссылках и в графе и не пропадёт, даже если плагин отключить. Файлы лежат в той же папке, что и родитель, а вложенность показывает панель.

## Что умеет

- **Подзаметки.** Наведите на заметку и нажмите «+», либо выберите в контекстном меню «Новая подзаметка».
- **Список подзаметок у родителя.** Плагин сам ведёт свойство `children` в порядке дерева: дописывает, переставляет и убирает ссылки. Своё свойство `children` с обычным текстом плагин не трогает.
- **Перетаскивание:**
  - на верхнюю или нижнюю часть строки: поставить выше или ниже, порядок запоминается;
  - на середину заметки: сделать подзаметкой;
  - на середину папки: переместить в папку;
  - в пустое место: перенести на текущий уровень.
- **Папки** перетаскиваются так же, в том числе одна в другую. Подзаметки переезжают вместе с родителем.
- **Погружение.** Клик по точке-маркеру заметки (или по значку папки) оставляет на экране только её ветку. Сверху путь `⌂ › Папка › Родитель`, по нему можно подняться. Также `Alt+→` / `Alt+←` и пункт «Погрузиться» в меню.
- **Цепочка над заметкой.** Над открытой подзаметкой видна строка «Родитель › Подзаметка», по родителю можно перейти.
- **Заголовки-засечки.** Под открытой заметкой в дереве видны её заголовки с маркерами-чёрточками. Клик переносит к заголовку в основном окне.
- **Клавиатура.** Кликните по пустому месту панели и выберите строку стрелками `↑/↓`, затем:
  - `Tab`: сделать подзаметкой предыдущей;
  - `Shift+Tab`: вынести на уровень выше;
  - `Alt+↑/↓`: поменять порядок;
  - `←/→`: свернуть или развернуть;
  - `Enter`: открыть;
  - `F2`: переименовать.
- **Команды** для открытой заметки: новая подзаметка, «Сделать подзаметкой…» (с поиском), «Вынести на уровень выше», сдвиг вверх и вниз, погружение. На команды можно назначить горячие клавиши.

## Настройки

- имя свойства для родителя (`parent`) и для списка подзаметок (`children`);
- вести ли список подзаметок у родителя;
- заголовки: только у открытой заметки, у всех или не показывать;
- цепочка родителей над заметкой;
- держать подзаметки в папке родителя;
- показывать не только заметки, но и вложения.

## Установка

**Через BRAT** (удобно, обновления приходят сами):
1. Установите плагин BRAT из каталога сторонних плагинов.
2. В BRAT выберите «Add beta plugin» и вставьте адрес `https://github.com/mymobils/obsidian-outline-tree`.
3. Включите Outline Tree в «Настройки → Сторонние плагины».

**Вручную:**
1. Скачайте `main.js`, `manifest.json` и `styles.css` из последнего релиза (раздел Releases).
2. Положите их в папку `<хранилище>/.obsidian/plugins/outline-tree/`.
3. Включите плагин в «Настройки → Сторонние плагины».

## Лицензия

MIT

---

# Outline Tree for Obsidian

A sidebar that shows your folders and notes as a collapsible outline, like Workflowy or Logseq, built from real files. The interface is in Russian.

- **Sub-notes.** A sub-note stores a link to its parent in the `parent` property. The parent gets an auto-maintained `children` list in tree order. Both are plain Obsidian links, so they show up in backlinks and the graph.
- **Drag and drop.** Drop on the top or bottom of a row to reorder, on the middle of a note to nest it, or on a folder to move it there. Folders can be dragged too.
- **Zoom.** Click a note's bullet to focus on its branch. Breadcrumbs at the top lead back up.
- **Parent breadcrumbs** appear above an open sub-note.
- **Headings** of the open note appear in the tree as small ticks. Click one to jump to it.
- **Keyboard.** `Tab` / `Shift+Tab` to indent or outdent, `Alt+↑/↓` to reorder, `Alt+→/←` to zoom in or out.

Install it with BRAT (`https://github.com/mymobils/obsidian-outline-tree`), or copy `main.js`, `manifest.json` and `styles.css` from the latest release into `.obsidian/plugins/outline-tree/`.

License: MIT.
