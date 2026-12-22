# Contributing

Thanks for your interest in Outline Tree!

## Reporting bugs and ideas

Open an issue at https://github.com/mymobils/obsidian-outline-tree/issues and include:

- what you did, what you expected, and what happened instead;
- your Obsidian version and platform (desktop or mobile);
- a screenshot, if it helps.

## Code changes

The source is TypeScript in `src/`: `main.ts` (entry), `plugin.ts` (plugin logic), `view.ts` (tree panel), `calendar.ts`, `settings.ts`, `modals.ts`, `i18n.ts`, `utils.ts`, `constants.ts` and `types.ts`. `main.js` is a build artifact bundled by esbuild; `main.js`, `styles.css` and `manifest.json` are the files Obsidian loads.

```bash
npm install
npm run dev        # watch src/ and rebuild main.js (with inline sourcemap)
npm run typecheck  # tsc --noEmit, strict mode
npm run build      # typecheck + production build of main.js
```

1. Fork the repository and install dependencies with `npm install`.
2. Run `npm run dev`, and copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/outline-tree/` of a test vault (or symlink them). Reload the plugin in Obsidian to try it.
3. Make your change in `src/` and commit the rebuilt `main.js` together with it.
4. Add any new interface text to both the `en` and `ru` sections of `STRINGS` in `src/i18n.ts`.
5. Open a pull request that explains what changed and why. CI checks types and verifies that `main.js` matches the source.

Releases are made by pushing a tag that matches the `version` in `manifest.json` (for example `1.2.0`); GitHub Actions builds the release.
