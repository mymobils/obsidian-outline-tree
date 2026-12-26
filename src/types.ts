import type { App, Menu, MenuItem, TAbstractFile, TFile, TFolder } from 'obsidian';

export type Language = 'en' | 'ru';
export type ViewMode = 'tree' | 'tags' | 'calendar';
export type CalendarKind = 'ctime' | 'mtime';
export type CalendarView = 'list' | 'grid';
export type HeadingsMode = 'active' | 'all' | 'none';
export type SortMode =
  | 'manual'
  | 'name-asc'
  | 'name-desc'
  | 'mtime-desc'
  | 'mtime-asc'
  | 'ctime-desc'
  | 'ctime-asc';

export interface OutlineTreeSettings {
  language: 'auto' | Language;
  parentKey: string;
  syncChildren: boolean;
  childrenKey: string;
  keepWithParent: boolean;
  addLinkInParent: boolean;
  hiddenFiles: string;
  headings: HeadingsMode;
  noteBreadcrumbs: boolean;
  pinBranch: boolean;
  subDescription: boolean;
  subTags: boolean;
  subPreview: boolean;
  previewIfNoDescription: boolean;
  descriptionKey: string;
  previewLength: number;
  sortMode: SortMode;
  pureOutliner: boolean;
  calCreatedKey: string;
  calModifiedKey: string;
  calFileDates: boolean;
  calGridSticky: boolean;
  autoReveal: boolean;
  /** устаревшие поля из старых версий формата data.json */
  foldersAsBranches?: boolean;
  showAllFiles?: boolean;
  subtitle?: string;
}

export interface TreeNode {
  id: string;
  af?: TAbstractFile;
  fileId?: string;
  name?: string;
  tag?: string;
  isFolder?: boolean;
  isGroup?: boolean;
  isTag?: boolean;
  isCal?: boolean;
  level?: 'root' | 'year' | 'month' | 'day';
  icon?: string;
  children: TreeNode[];
  parent: TreeNode | null;
  files?: TFile[];
  count?: number;
  recent?: boolean;
  sortKey?: number;
  sortTs?: number;
  time?: number;
  isDaily?: boolean;
  weekday?: string;
  noDay?: boolean;
}

export interface Tree {
  root: TreeNode;
  nodes: Map<string, TreeNode>;
}

export type HiddenRule = (af: TFile) => boolean;

export interface Jump {
  cmd: string;
  id: string;
}

export interface FileClipboard {
  mode: 'copy' | 'cut';
  path: string;
  isFolder: boolean;
  name: string;
  basename?: string;
  extension?: string;
}

export interface DateParts {
  y: number;
  m: number;
  d: number | null;
  hasTime: boolean;
  ts: number;
}

export interface DailyConfig {
  folder: string;
  format: string;
}

export interface Heading {
  heading: string;
  level: number;
  position: { start: { line: number } };
}

export interface IconSpec {
  icon: string | null;
  color: string | null;
  source: 'iconic' | 'iconize';
}

export interface PreviewEntry {
  mtime: number;
  max: number;
  text: string;
}

export interface PreviewInFlight {
  mtime: number;
  max: number;
  promise: Promise<string>;
}

export interface CalendarBranch {
  year: TreeNode;
  month: TreeNode;
  day: TreeNode | null;
}

export interface PersistedData {
  settings?: Partial<OutlineTreeSettings> & Record<string, unknown>;
  order?: Record<string, string[]>;
  fold?: Record<string, boolean>;
  pinned?: string[];
  opened?: boolean;
  jumps?: Jump[];
  slots?: string[];
}

export interface HotkeyLike {
  modifiers?: string[];
  key?: string;
}

export interface IconicItem {
  icon?: string | null;
  color?: string | null;
}

export interface IconizeItem {
  iconName?: string | null;
  iconColor?: string | null;
}

export interface IconizeIconResult {
  svgElement?: string | null;
  svgContent?: string | null;
}

export interface PeriodicDailyConfig {
  enabled?: boolean;
  folder?: string;
  format?: string;
}

export interface PluginSettingsLike {
  daily?: PeriodicDailyConfig;
  tagIcons?: Record<string, IconicItem>;
}

export interface PluginInstanceLike {
  addItem?: (item: Record<string, unknown>) => void;
  options?: PeriodicDailyConfig;
}

export interface PluginLike {
  settings?: PluginSettingsLike;
  getFileItem?: (path: string) => IconicItem | null | undefined;
  ruleManager?: { checkRuling?: (kind: string, path: string) => IconicItem | null | undefined };
  getData?: () => Record<string, string | IconizeItem>;
  api?: { getIconByName?: (name: string | null) => IconizeIconResult | null | undefined };
  instance?: PluginInstanceLike;
  addItem?: (item: Record<string, unknown>) => void;
}

export interface AppWithInternals extends App {
  plugins?: {
    plugins?: Record<string, PluginLike>;
  };
  internalPlugins?: {
    getPluginById?: (id: string) => PluginLike | null;
  };
  hotkeyManager?: {
    getHotkeys?: (commandId: string) => HotkeyLike[] | null;
    getDefaultHotkeys?: (commandId: string) => HotkeyLike[] | null;
  };
  commands?: {
    removeCommand?: (commandId: string) => void;
  };
  setting?: {
    open: () => void;
    openTabById: (id: string) => void;
    activeTab?: {
      searchComponent?: { setValue: (value: string) => void };
      updateHotkeyVisibility?: () => void;
    } | null;
  };
}

export type AbstractFile = TAbstractFile | TFile | TFolder;


export interface MenuItemInternals extends MenuItem {
  section?: string;
  title?: string;
  titleEl?: HTMLElement;
  iconEl?: HTMLElement;
  dom?: HTMLElement;
  callback?: (evt: MouseEvent | KeyboardEvent) => unknown;
  disabled?: boolean;
}

export interface MenuInternals extends Menu {
  addSections?: (sections: string[]) => void;
  submenuConfigs?: Record<string, { title?: string; icon?: string }>;
  items?: MenuItemInternals[];
}
