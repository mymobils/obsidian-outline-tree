import { Platform, TAbstractFile, TFile, TFolder } from 'obsidian';
import type { HiddenRule, HotkeyLike, TreeNode } from './types';

// разбор списка «Скрывать файлы»: через запятую или с новой строки
// правила только для файлов, папки всегда видны:
//   png, .png, *.png — расширение;  с * или ? — шаблон: со «/» — по пути, без — по имени;
//   иначе — путь файла (Входящие/черновик.md, .md можно не писать)
export function compileHidden(text: string): HiddenRule[] {
  const glob = (p: string) => new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
  const rules: HiddenRule[] = [];
  for (let p of String(text || '').split(/[,\n]/)) {
    p = p.trim();
    if (!p) continue;
    let m: RegExpMatchArray | null;
    if ((m = p.match(/^(?:\*?\.)?([\p{L}\d_-]+)$/u))) {
      const ext = (m[1] || '').toLowerCase();
      rules.push((af: TFile) => af.extension.toLowerCase() === ext);
    } else if (p.endsWith('/')) {
      continue; // папки не скрываем
    } else if (/[*?]/.test(p)) {
      const re = glob(p.replace(/^\/+/, ''));
      rules.push(p.includes('/') ? (af: TFile) => re.test(af.path) : (af: TFile) => re.test(af.name));
    } else {
      const path = p.replace(/^\/+/, '').toLowerCase();
      rules.push((af: TFile) => af.path.toLowerCase() === path || af.extension === 'md' && af.path.toLowerCase() === path + '.md');
    }
  }
  return rules;
}

// тег под курсором в заметке: в режиме чтения — ссылка .tag, в редакторе — token .cm-hashtag
// папка в хлебных крошках заголовка вкладки Obsidian: DAILY › 2026 › декабрь
export function clickedFolderCrumb(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const crumb = target.closest('.view-header-breadcrumb');
  if (!crumb) return null;
  const box = crumb.closest('.view-header-title-parent') || crumb.parentElement;
  if (!box) return null;
  const crumbs = Array.from(box.querySelectorAll('.view-header-breadcrumb'));
  const idx = crumbs.indexOf(crumb);
  if (idx < 0) return null;
  const parts = crumbs.slice(0, idx + 1).map((c) => (c.textContent || '').trim()).filter(Boolean);
  return parts.length ? parts.join('/') : null;
}

export function clickedTag(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest('a.tag');
  if (anchor) return (anchor.textContent || '').replace(/^#+/, '').trim();
  // теги в свойствах заметки (frontmatter)
  if (target.closest('.multi-select-pill-remove-button')) return null;
  const pill = target.closest('.metadata-property-value[data-property-type="tags"] .multi-select-pill');
  if (pill) {
    const content = pill.querySelector('.multi-select-pill-content') || pill;
    return (content.textContent || '').replace(/^#+/, '').trim();
  }
  const part = target.closest('.cm-hashtag');
  if (!part) return null;
  let first: Element = part;
  for (;;) {
    const prev = first.previousElementSibling;
    if (!prev || !prev.classList.contains('cm-hashtag')) break;
    first = prev;
  }
  let text = '';
  for (let el: Element | null = first; el && el.classList.contains('cm-hashtag'); el = el.nextElementSibling) {
    text += el.textContent || '';
  }
  return text.replace(/^#+/, '').trim();
}

export const idOf = (af: TAbstractFile): string => (af instanceof TFolder ? 'folder:' : 'file:') + af.path;
export const isNote = (af: TAbstractFile | null | undefined): af is TFile => af instanceof TFile && af.extension === 'md';
export const displayName = (af: TAbstractFile | null | undefined): string => (!af ? '' : af instanceof TFolder ? af.name : af instanceof TFile && af.extension === 'md' ? af.basename : af.name);
export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// убираем разметку из текста заголовка: [[a|b]] -> b, **x** -> x
export function cleanHeading(text: string): string {
  return text
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~=]{1,3}/g, '')
    .trim();
}

export function sanitizeName(name: string): string {
  return name.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim();
}
// {modifiers: ['Mod', 'Shift'], key: '1'} -> «⌘⇧1» на Mac, «Ctrl+Shift+1» на остальных
export function formatHotkey(hk: HotkeyLike | null | undefined): string {
  if (!hk) return '';
  const mac = Platform && Platform.isMacOS;
  const names: Record<string, string> = mac
    ? { Mod: '⌘', Meta: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' }
    : { Mod: 'Ctrl', Meta: 'Win', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift' };
  const arrows: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
  const mods = (hk.modifiers || []).map((m: string) => names[m] || m);
  let key = arrows[hk.key || ''] || hk.key || '';
  if (key.length === 1) key = key.toUpperCase();
  return mac ? mods.join('') + key : mods.concat(key).join('+');
}
// CSS-переменная на элементе: через setCssProps, где он есть, без прямого el.style.color
// название узла: у тега — последняя часть, у файла и папки — имя без расширения
export function nodeName(n: TreeNode): string {
  return n.isGroup ? (n.name || '') : displayName(n.af);
}
export function setCssVar(el: HTMLElement, name: string, value: string): void {
  if (typeof el.setCssProps === 'function') el.setCssProps({ [name]: value });
  else el.style.setProperty(name, value);
}

export const errorText = (err: unknown): string => err instanceof Error ? err.message : String(err);
