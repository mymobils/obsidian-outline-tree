import { App, FuzzySuggestModal, Modal, Setting, TAbstractFile, TFolder } from 'obsidian';
import { t } from './i18n';

class TextPromptModal extends Modal {
  title: string;
  value: string;
  cta: string;
  resolve: (value: string | null) => void;
  done: boolean;
  constructor(app: App, title: string, value: string, cta: string, resolve: (value: string | null) => void) {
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

export const promptText = (app: App, title: string, value = '', cta = t('done')): Promise<string | null> =>
  new Promise<string | null>((resolve) => new TextPromptModal(app, title, value, cta, resolve).open());

class ConfirmModal extends Modal {
  message: string;
  resolve: (value: boolean) => void;
  done: boolean;
  constructor(app: App, message: string, resolve: (value: boolean) => void) {
    super(app);
    this.message = message;
    this.resolve = resolve;
    this.done = false;
  }
  onOpen() {
    this.titleEl.setText(t('confirm'));
    this.contentEl.createEl('p', { text: this.message });
    new Setting(this.contentEl)
      .addButton((b) => {
        b.setButtonText(t('delete')).onClick(() => {
          this.done = true; this.resolve(true); this.close();
        });
        const destructive = b as unknown as { setDestructive?: () => void };
        if (typeof destructive.setDestructive === 'function') destructive.setDestructive();
        else b.buttonEl.addClass('mod-warning');
      })
      .addButton((b) => b.setButtonText(t('cancel')).onClick(() => this.close()));
  }
  onClose() {
    this.contentEl.empty();
    if (!this.done) this.resolve(false);
  }
}

export const confirmAction = (app: App, message: string): Promise<boolean> =>
  new Promise<boolean>((resolve) => new ConfirmModal(app, message, resolve).open());

export class NoteSuggestModal<T extends TAbstractFile> extends FuzzySuggestModal<T> {
  files: T[];
  onChoose: (file: T) => void;
  constructor(app: App, files: T[], onChoose: (file: T) => void, placeholder?: string) {
    super(app);
    this.files = files;
    this.onChoose = onChoose;
    this.setPlaceholder(placeholder || t('pickParent'));
  }
  getItems(): T[] { return this.files; }
  getItemText(f: T): string { return f.path.replace(/\.md$/, ''); }
  onChooseItem(f: T): void { this.onChoose(f); }
}

// выбор папки хранилища (для «Переместить в папку…» и «Вставить в папку…»)
export class FolderSuggestModal extends FuzzySuggestModal<TFolder> {
  folders: TFolder[];
  onChoose: (folder: TFolder) => void;
  constructor(app: App, folders: TFolder[], onChoose: (folder: TFolder) => void, placeholder?: string) {
    super(app);
    this.folders = folders;
    this.onChoose = onChoose;
    this.setPlaceholder(placeholder || t('pickFolder'));
  }
  getItems(): TFolder[] { return this.folders; }
  getItemText(f: TFolder): string { return f.isRoot() ? '/' : f.path; }
  onChooseItem(f: TFolder): void { this.onChoose(f); }
}

// простой ввод текста с подтверждением (имя копии, имя при вставке)
class NamePromptModal extends TextPromptModal {
  constructor(app: App, title: string, value: string, resolve: (value: string | null) => void) {
    super(app, title, value, t('done'), resolve);
  }
}
export const promptName = (app: App, title: string, value = ''): Promise<string | null> =>
  new Promise<string | null>((resolve) => new NamePromptModal(app, title, value, resolve).open());
