# Claude mods

Mods for [Claude Code](https://claude.com/claude-code): small plugins that change its own interface.

| Mod | What it does |
| --- | --- |
| [git-panel](git-panel/) | A side panel of the repo's open pull requests and issues, with buttons to merge, close, review and resolve them |

## Install

At the prompt of a Claude Code terminal session:

```text
/plugin install git-panel --marketplace luongnv89/claude-mods
```

Or from a shell:

```sh
claude plugin install git-panel --marketplace luongnv89/claude-mods
```

In the desktop app, click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `luongnv89/claude-mods`, then **Add plugin**.

## Develop

```sh
git clone https://github.com/luongnv89/claude-mods
cd claude-mods
claude --plugin-dir ./git-panel      # run it from the folder
claude plugin validate ./git-panel   # check the manifest and types
claude plugin test ./git-panel       # run the tests; no gh command is really run
```

## License

[MIT](LICENSE)
