# mcc Panel

The Claude Code usage of every account [mcc](https://github.com/luongnv89/mcc) manages, in a panel beside your chat. Modeled on [rex-mcc](https://github.com/luongnv89/rex-extensions/tree/main/mcc), the same idea for the Rex terminal.

```text
● Claude Code operational          [ Details ]
cpu 23%  memory 61%  disk 74%

╭──────────────────────────────────────────╮
│ ► work this folder                       │
│   ╭─────╮     ╭─────╮     ╭─────╮        │
│   │ 25% │     │ 24% │     │97%!!│        │
│   ╰─────╯     ╰─────╯     ╰─────╯        │
│  5h · 1h27  week · 6d0h    fable         │
╰──────────────────────────────────────────╯
╭──────────────────────────────────────────╮
│ personal                                 │
│   ╭─────╮                                │
│   │ 8%  │                                │
│   ╰─────╯                                │
│ week · 2d3h                              │
│ ⚠ login expired. Run: mcc login personal │
╰──────────────────────────────────────────╯

Looked up live 4m ago         [ Look up live ]
```

## Install

```text
/plugin install mcc-panel --marketplace luongnv89/claude-mods
```

It needs mcc 0.6 or later on macOS or Linux. Per-model limits, such as Fable's, need mcc 0.18. The panel looks for `mcc` on the `PATH`, then in `~/.local/bin`, `~/.cargo/bin`, `/opt/homebrew/bin` and `/usr/local/bin`; set `MCC_BIN` when it is elsewhere.

## Use

`/mcc-panel` opens it. It doesn't open by itself, and reads nothing while closed. While the panel has the keyboard, `d` shows the details and `r` looks up live.

- **Each account** is a card, with a ring for each limit; in a terminal, which can't draw rings, a bar. It shows its 5-hour and weekly use and the time until each starts over, then any model with a weekly limit of its own. Devin has a day in place of the 5 hours. An API-key profile shows its estimated spend this month against its budget. `!` marks 80% or more and `!!` marks 95% or more.
- **Order:** least used this week first.
- **►** and a green border mark the profile `mcc run` starts in this chat's folder, when one is set for it or a parent folder. It isn't necessarily the account this chat runs on.
- **A gray model ring or bar** was read more than an hour ago: mcc reads those limits only in a live lookup.
- **⚠** says what is wrong with an account and the command that fixes it.
- **Details** adds when each account was last used and read, and when its login ends, if mcc knows.

### Look up live

This runs `mcc usage --all`, which sends each account's login token to Anthropic's undocumented, rate-limited usage endpoint, and may start a one-turn Claude Code session to renew an expired one. It only runs when you press it. See `mcc usage --help`.

## What it runs

While it is open:

- `mcc usage --json-v2`, about once a minute. Your open sessions share one reading. With other machines set up in mcc, each reading makes mcc connect to them over SSH;
- `mcc here`, in this chat's folder, every 30 seconds;
- `top`, `vm_stat`, `sysctl` and `df` on macOS, or `df` and two files of `/proc` on Linux, every 30 seconds;
- a request to `https://status.claude.com` for Claude Code's status, every 5 minutes. It says nothing about you or your accounts.

It never shows or keeps an account's email. The shared reading, kept in the mod's own storage, holds profile names and usage.

## Not here

rex-mcc also shows network and disk speeds, resets as clock times, and a collapsed strip.

## License

[MIT](../LICENSE)
