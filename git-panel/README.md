# Git Panel

The open pull requests and issues of the repo you're in, in a panel beside your Claude Code chat. Modeled on [rex-github](https://github.com/luongnv89/rex-extensions/tree/main/github), the same idea for the Rex terminal.

```text
acme/app                             [ Refresh ]

[ Pull requests 3 ] [ Issues 8 ]

#42 Keep the sidebar open after a reload
ann · fix/sidebar-reload · 2d
✓ Checks passed             [ Review ] [ Merge ]
```

## Install

```text
/plugin install git-panel --marketplace luongnv89/claude-mods
```

It needs:

- the [GitHub CLI](https://cli.github.com) (`gh`), signed in with `gh auth login`;
- for **Review** and **Resolve**, the [IDD skills](https://luongnv.com/idd) `issue-pr-review` and `issue-resolver`.

## Use

The panel opens when a session starts. If you closed it, `/git-panel` opens it again.

| Command | Does |
| --- | --- |
| `/git-panel` | Opens the panel |
| `/git-panel <folder>` | Shows the repo in another folder |
| `/git-panel .` | Goes back to the session's own folder |

While the panel has the keyboard, `1` and `2` switch tabs and `r` refreshes. The lists hold up to 50 pull requests and 50 issues. They refresh every 2 minutes, after each turn, and when you press **Refresh**.

Each pull request says where it stands, in words and with a mark:

| Mark | Means |
| --- | --- |
| `✓` | Ready: approved, or its checks passed |
| `◷` | Waiting: for its checks or a review |
| `✗` | Blocked: conflicts, failed checks or changes requested |
| `◌` | A draft with none of those problems |
| `○` | Not known: it has no checks |

Each issue shows its labels, with a dot in the color they have on GitHub. `+2` means that two more didn't fit.

- **Merge** asks first and merges on the second press. It uses squash if the repo allows it, else a merge commit, else rebase. GitHub refuses the merge if the branch changed since the list was read. The panel never deletes the branch; the repo's own GitHub setting still applies.
- **Close** asks first too, then closes the issue without resolving it.
- **Review** and **Resolve** start the IDD skill in the current chat, or once the running turn ends. These skills can commit, push and open pull requests.

Titles and descriptions are never put in the prompt, since anyone can write those: Claude is told only the number, the repo's name and its folder.

## Limits

GitHub only. No search or filters.

## License

[MIT](../LICENSE)
