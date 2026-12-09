# Contributing

Thanks for your interest in Outline Tree!

## Reporting bugs and ideas

Open an issue at https://github.com/mymobils/obsidian-outline-tree/issues and include:

- what you did, what you expected, and what happened instead;
- your Obsidian version and platform (desktop or mobile);
- a screenshot, if it helps.

## Code changes

The plugin is plain JavaScript with no build step: `main.js`, `styles.css` and `manifest.json` are the files Obsidian loads.

1. Fork the repository and copy the three files into `<vault>/.obsidian/plugins/outline-tree/` of a test vault.
2. Make your change and reload the plugin in Obsidian to try it.
3. Add any new interface text to both the `en` and `ru` sections of `STRINGS` in `main.js`.
4. Open a pull request that explains what changed and why.

Releases are made by pushing a tag that matches the `version` in `manifest.json` (for example `1.2.0`); GitHub Actions builds the release.
