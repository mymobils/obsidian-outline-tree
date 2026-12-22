import { App, PluginSettingTab, Setting } from 'obsidian';
import { resolveLanguage, setLanguage, t } from './i18n';
import type { HeadingsMode, Language, OutlineTreeSettings } from './types';
import type OutlineTreePlugin from './plugin';

export const DEFAULT_SETTINGS: OutlineTreeSettings = {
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

export class OutlineTreeSettingTab extends PluginSettingTab {
  plugin: OutlineTreePlugin;
  constructor(app: App, plugin: OutlineTreePlugin) {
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
          s.language = v as 'auto' | Language;
          setLanguage(resolveLanguage(v));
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
          s.headings = v as HeadingsMode;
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
    const tog = (name: string, desc: string, key: 'subDescription' | 'subPreview' | 'previewIfNoDescription' | 'subTags', redraw: boolean): Setting => new Setting(containerEl).setName(name).setDesc(desc)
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
    const keySetting = (name: string, desc: string, key: 'calCreatedKey' | 'calModifiedKey', ph: string): Setting => new Setting(containerEl).setName(t(name)).setDesc(t(desc))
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
