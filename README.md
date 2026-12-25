# Claude mods

Mods for [Claude Code](https://claude.com/claude-code): small plugins that change its own interface.

| Mod | What it does |
| --- | --- |
| [git-panel](git-panel/) | A side panel of the repo's open pull requests and issues, on GitHub or GitLab, with buttons to merge and close them, and on GitHub to review and resolve them |
| [mcc-panel](mcc-panel/) | A side panel of every [mcc](https://github.com/luongnv89/mcc) account's Claude Code usage: 5-hour, weekly and per-model limits, and login warnings |

## Install

Put the mod's name from the table in place of `<mod>`. At the prompt of a Claude Code terminal session:

```text
/plugin install <mod> --marketplace luongnv89/claude-mods
```

Or from a shell:

```sh
claude plugin install <mod> --marketplace luongnv89/claude-mods
```

In the desktop app, click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `luongnv89/claude-mods`, then **Add plugin**.

## Develop

```sh
git clone https://github.com/luongnv89/claude-mods
cd claude-mods
claude --plugin-dir ./<mod>      # run it from the folder
claude plugin validate ./<mod>   # check the manifest and types
claude plugin test ./<mod>       # run the tests; no gh or mcc command is really run
```

## License

[MIT](LICENSE)
