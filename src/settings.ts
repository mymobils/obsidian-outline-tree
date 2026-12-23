import { App, PluginSettingTab, Setting } from 'obsidian';
import type {
  SettingDefinition, SettingDefinitionGroup, SettingDefinitionItem, SettingGroup,
} from 'obsidian';
import { resolveLanguage, setLanguage, t } from './i18n';
import type { Language, OutlineTreeSettings } from './types';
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

  // на Obsidian 1.13+ есть декларативные настройки; на старых версиях рисуем тот же список вручную
  redraw(): void {
    const tab = this as unknown as { update?: () => void };
    if (typeof tab.update === 'function') tab.update();
    else this.renderLegacy();
  }

  display(): void {
    this.renderLegacy();
  }

  private refreshVisibility(): void {
    const tab = this as unknown as { refreshDomState?: () => void };
    if (typeof tab.refreshDomState === 'function') tab.refreshDomState();
  }

  private renderLegacy(): void {
    const { containerEl } = this;
    containerEl.empty();
    for (const item of this.getSettingDefinitions()) this.renderLegacyItem(containerEl, item);
  }

  private renderLegacyItem(containerEl: HTMLElement, item: SettingDefinitionItem): void {
    if ('type' in item && (item.type === 'group' || item.type === 'list')) {
      const group = item as SettingDefinitionGroup;
      if (group.heading) new Setting(containerEl).setName(group.heading).setHeading();
      for (const sub of group.items || []) this.renderLegacyDefinition(containerEl, sub);
      return;
    }
    this.renderLegacyDefinition(containerEl, item as SettingDefinition);
  }

  private renderLegacyDefinition(containerEl: HTMLElement, def: SettingDefinition): void {
    if (def.visible === false) return;
    if (typeof def.visible === 'function' && !def.visible()) return;
    const setting = new Setting(containerEl).setName(def.name).setDesc(def.desc ?? '');
    if (def.render) {
      def.render(setting, undefined as unknown as SettingGroup);
      return;
    }
    if (def.action) {
      setting.addButton((b) => b.setButtonText(def.name).onClick(() => def.action?.(setting.settingEl, 0)));
      return;
    }
    if (!def.control) return;
    const control = def.control;
    const key = control.key;
    const current = this.getControlValue(key);
    const set = (value: unknown): void => { this.setControlValue(key, value); };
    switch (control.type) {
      case 'toggle': {
        const v = typeof current === 'boolean' ? current : !!control.defaultValue;
        setting.addToggle((toggle) => toggle.setValue(v).onChange(set));
        break;
      }
      case 'dropdown': {
        const v = typeof current === 'string' ? current : control.defaultValue || '';
        setting.addDropdown((d) => {
          for (const [value, label] of Object.entries(control.options)) d.addOption(value, label);
          d.setValue(v).onChange(set);
        });
        break;
      }
      case 'text': {
        const v = typeof current === 'string' ? current : control.defaultValue || '';
        setting.addText((text) => {
          if (control.placeholder) text.setPlaceholder(control.placeholder);
          text.setValue(v).onChange(set);
        });
        break;
      }
      case 'textarea': {
        const v = typeof current === 'string' ? current : control.defaultValue || '';
        setting.addTextArea((area) => {
          if (control.placeholder) area.setPlaceholder(control.placeholder);
          area.setValue(v).onChange(set);
          if (control.rows) area.inputEl.rows = control.rows;
        });
        break;
      }
      case 'slider': {
        const v = typeof current === 'number' ? current : control.defaultValue ?? control.min;
        setting.addSlider((slider) => {
          slider.setLimits(control.min, control.max, control.step).setValue(v).onChange(set);
          const legacy = slider as unknown as { setDynamicTooltip?: () => void };
          if (typeof legacy.setDynamicTooltip === 'function') legacy.setDynamicTooltip();
        });
        break;
      }
      default:
        break;
    }
  }

  getControlValue(key: string): unknown {
    return (this.plugin.settings as unknown as Record<string, unknown>)[key];
  }

  setControlValue(key: string, value: unknown): void {
    const s = this.plugin.settings;
    let redraw = false;
    switch (key) {
      case 'language': {
        const lang: 'auto' | Language = value === 'en' || value === 'ru' ? value : 'auto';
        s.language = lang;
        setLanguage(resolveLanguage(lang));
        redraw = true;
        break;
      }
      case 'parentKey':
        s.parentKey = (typeof value === 'string' ? value.trim() : '') || 'parent';
        break;
      case 'syncChildren':
        s.syncChildren = !!value;
        break;
      case 'childrenKey':
        s.childrenKey = (typeof value === 'string' ? value.trim() : '') || 'children';
        break;
      case 'headings':
        if (value === 'active' || value === 'all' || value === 'none') s.headings = value;
        this.plugin.headingSigs.clear();
        break;
      case 'noteBreadcrumbs':
        s.noteBreadcrumbs = !!value;
        break;
      case 'pinBranch':
        s.pinBranch = !!value;
        break;
      case 'keepWithParent':
        s.keepWithParent = !!value;
        break;
      case 'addLinkInParent':
        s.addLinkInParent = !!value;
        break;
      case 'subDescription':
        s.subDescription = !!value;
        redraw = true;
        break;
      case 'subPreview':
        s.subPreview = !!value;
        redraw = true;
        break;
      case 'previewIfNoDescription':
        s.previewIfNoDescription = !!value;
        redraw = true;
        break;
      case 'subTags':
        s.subTags = !!value;
        break;
      case 'descriptionKey':
        s.descriptionKey = (typeof value === 'string' ? value.trim() : '') || 'description';
        break;
      case 'previewLength': {
        const n = typeof value === 'number' ? value : Number(value);
        s.previewLength = Number.isFinite(n) ? Math.min(300, Math.max(40, n)) : 120;
        if (this.plugin.previews) this.plugin.previews.clear();
        break;
      }
      case 'pureOutliner':
        s.pureOutliner = !!value;
        break;
      case 'calCreatedKey':
        s.calCreatedKey = typeof value === 'string' ? value.trim() : '';
        break;
      case 'calModifiedKey':
        s.calModifiedKey = typeof value === 'string' ? value.trim() : '';
        break;
      case 'calFileDates':
        s.calFileDates = !!value;
        break;
      case 'calGridSticky':
        s.calGridSticky = !!value;
        break;
      default:
        return;
    }
    this.plugin.saveSettings();
    if (redraw) this.redraw();
    else this.refreshVisibility();
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const s = this.plugin.settings;
    return [
      {
        name: t('setLang'),
        desc: t('setLangDesc'),
        control: {
          type: 'dropdown',
          key: 'language',
          defaultValue: 'auto',
          options: { auto: t('langAuto'), en: 'English', ru: 'Русский' },
        },
      },
      {
        name: t('setParentKey'),
        desc: t('setParentKeyDesc'),
        control: { type: 'text', key: 'parentKey', placeholder: 'parent', defaultValue: 'parent' },
      },
      {
        name: t('setSync'),
        desc: t('setSyncDesc'),
        control: { type: 'toggle', key: 'syncChildren' },
      },
      {
        name: t('setChildrenKey'),
        desc: t('setChildrenKeyDesc'),
        control: { type: 'text', key: 'childrenKey', placeholder: 'children', defaultValue: 'children' },
      },
      {
        name: t('setHeadings'),
        desc: t('setHeadingsDesc'),
        control: {
          type: 'dropdown',
          key: 'headings',
          defaultValue: 'active',
          options: { active: t('optActive'), all: t('optAll'), none: t('optNone') },
        },
      },
      {
        name: t('setCrumbs'),
        desc: t('setCrumbsDesc'),
        control: { type: 'toggle', key: 'noteBreadcrumbs' },
      },
      {
        name: t('setPinBranch'),
        desc: t('setPinBranchDesc'),
        control: { type: 'toggle', key: 'pinBranch' },
      },
      {
        name: t('setKeep'),
        desc: t('setKeepDesc'),
        control: { type: 'toggle', key: 'keepWithParent' },
      },
      {
        name: t('setAddLink'),
        desc: t('setAddLinkDesc'),
        control: { type: 'toggle', key: 'addLinkInParent' },
      },
      {
        type: 'group',
        heading: t('hSubtitle'),
        items: [
          {
            name: t('subDesc'),
            desc: t('subDescDesc'),
            control: { type: 'toggle', key: 'subDescription' },
          },
          {
            name: t('subPreview'),
            desc: t('subPreviewDesc'),
            control: { type: 'toggle', key: 'subPreview' },
          },
          {
            name: t('subPreviewIfNo'),
            desc: t('subPreviewIfNoDesc'),
            visible: () => this.plugin.settings.subPreview && this.plugin.settings.subDescription,
            control: { type: 'toggle', key: 'previewIfNoDescription' },
          },
          {
            name: t('subTags'),
            desc: t('subTagsDesc'),
            control: { type: 'toggle', key: 'subTags' },
          },
          {
            name: t('setDescKey'),
            desc: t('setDescKeyDesc'),
            visible: () => this.plugin.settings.subDescription,
            control: { type: 'text', key: 'descriptionKey', placeholder: 'description', defaultValue: 'description' },
          },
          {
            name: t('setPreviewLen'),
            desc: t('setPreviewLenDesc'),
            visible: () => this.plugin.settings.subPreview,
            control: { type: 'slider', key: 'previewLength', min: 40, max: 300, step: 20, defaultValue: 120 },
          },
        ],
      },
      {
        name: t('setPure'),
        desc: t('setPureDesc'),
        control: { type: 'toggle', key: 'pureOutliner' },
      },
      {
        type: 'group',
        heading: t('hCalendar'),
        items: [
          {
            name: t('setCalCreatedKey'),
            desc: t('setCalCreatedKeyDesc'),
            control: { type: 'text', key: 'calCreatedKey', placeholder: 'created', defaultValue: 'created' },
          },
          {
            name: t('setCalModifiedKey'),
            desc: t('setCalModifiedKeyDesc'),
            control: { type: 'text', key: 'calModifiedKey', placeholder: 'modified', defaultValue: 'modified' },
          },
          {
            name: t('setCalFileDates'),
            desc: t('setCalFileDatesDesc'),
            control: { type: 'toggle', key: 'calFileDates' },
          },
          {
            name: t('setCalGridSticky'),
            desc: t('setCalGridStickyDesc'),
            control: { type: 'toggle', key: 'calGridSticky' },
          },
        ],
      },
      {
        type: 'group',
        heading: t('hSlots'),
        items: [
          { name: '', desc: t('slotsDesc') },
          ...this.plugin.jumps.map((j) => {
            const key = this.plugin.hotkeyText(j.cmd);
            return {
              id: 'slot-' + j.id,
              name: this.plugin.slotLabel(j.id),
              desc: (j.id.startsWith('folder:') ? t('folder') : t('note')) + ' · ' + (key || t('hotkeyNone')),
              render: (setting: Setting) => {
                setting
                  .addExtraButton((b) => b.setIcon('keyboard').setTooltip(t('hotkeyAssign')).onClick(() => this.plugin.openHotkeySettings(j)))
                  .addExtraButton((b) => b.setIcon('x').setTooltip(t('hotkeyRemove')).onClick(() => this.plugin.removeJump(j.id)));
              },
            };
          }),
        ],
      },
      {
        name: t('setHidden'),
        desc: t('setHiddenDesc'),
        render: (setting: Setting) => {
          setting.addTextArea((x) => {
            x.setValue(s.hiddenFiles).onChange((v) => {
              this.plugin.settings.hiddenFiles = v;
              this.plugin.hiddenRules = null;
              this.plugin.saveSettings();
            });
            x.inputEl.rows = 3;
            x.inputEl.addClass('ot-hidden-files');
          });
        },
      },
    ];
  }
}
