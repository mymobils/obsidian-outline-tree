import type { App } from 'obsidian';
import type { AppWithInternals, SortMode } from './types';

export const VIEW_TYPE = 'outline-tree-view';

export type DropPos = 'inside' | 'before' | 'after' | 'first';
export const appOf = (app: App): AppWithInternals => app as AppWithInternals;

export type MoveOpts = { flat?: boolean };
export const SORT_MODES: SortMode[][] = [['manual'], ['name-asc', 'name-desc'], ['mtime-desc', 'mtime-asc'], ['ctime-desc', 'ctime-asc']];
