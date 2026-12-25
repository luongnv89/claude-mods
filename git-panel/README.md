# Git Panel

The open pull requests and issues of the repo you're in, on GitHub or [GitLab](#gitlab), in a panel beside your Claude Code chat. Modeled on [rex-github](https://github.com/luongnv89/rex-extensions/tree/main/github), the same idea for the Rex terminal.

```text
acme/app                             [ Refresh ]
● GitHub operational                [ Settings ]

[ Pull requests 3 ] [ Issues 8 ]

Search words of a title
Sort Newest (usual)  Label Any
Opened Any  Status Any

#42 Keep the sidebar open after a reload
Reloading the window closed the sidebar, even when…
ann · fix/sidebar-reload · 2d
✓ Checks passed             [ Review ] [ Merge ]
```

## Install

```text
/plugin install git-panel --marketplace luongnv89/claude-mods
```

It needs:

- the [GitHub CLI](https://cli.github.com) (`gh`), signed in with `gh auth login`;
- for a repo on GitLab, the [GitLab CLI](https://gitlab.com/gitlab-org/cli) (`glab`) instead, 1.111 or newer, signed in with `glab auth login`;
- for **Review**, **Resolve** and **Auto-pilot**, the [IDD skills](https://luongnv.com/idd) `issue-pr-review`, `issue-resolver` and `auto-pilot`. A button that sends [your own prompt](#settings) needs no skill.

## Use

The panel opens when a session starts, on the list you chose last in any session: pull requests or issues. If you closed it, `/git-panel` opens it again.

| Command | Does |
| --- | --- |
| `/git-panel` | Opens the panel |
| `/git-panel <folder>` | Shows the repo in another folder |
| `/git-panel .` | Goes back to the session's own folder |

While the panel has the keyboard, `1` and `2` switch tabs, `r` refreshes, `,` opens and closes the settings, and on the issues `p` turns Auto-pilot on or off and `s` starts it. The lists hold up to 50 pull requests and 50 issues. They refresh every 2 minutes, after each turn, and when you press **Refresh**.

**Search**, above each list, narrows it as you type to the rows whose title has every word, in any order and in capitals or not. Part of a word is enough. The panel says how many rows match, and **Clear** brings them all back, turning off the filters below too. Each list keeps its own search and filters until you clear them or the panel shows another repo. Only the rows listed are searched and filtered, so at most the 50 most recent. While you type in the field, the keys above are text in it.

**Sort**, under the search, says which order the list is in and changes it:

| Order | Puts first |
| --- | --- |
| Newest (usual) | The one opened last, as on GitHub |
| Oldest | The one opened first; each row then says when it was opened |
| Title A to Z, Title Z to A | By title, with 9 before 10 |
| Label | By the first of its labels from A to Z, and those without one last; pull requests then show their labels too |
| Status, for pull requests | Approved, then checks passed, checks running, needs review, conflicts, checks failed, changes requested, draft and no checks |
| Status, for issues | Those assigned to nobody, then the assigned ones; each row then says to whom |

Rows that tie stay in GitHub's order. Each list keeps its own order until the session ends, also when the panel shows another repo. Only the rows listed are sorted, so Oldest starts at the oldest of the 50 most recent. Changing the order takes back an open question to merge or close.

Three filters, beside the sort, narrow a list further. A row must pass each one that's on, and the search:

| Filter | Keeps |
| --- | --- |
| Label | The rows with that label, or `(none)` for those without any |
| Opened | The rows opened in the last 24 hours, 7 days or 30 days, or longer ago than that; each row then says when |
| Status, for pull requests | Those that stand there, in the words of their row |
| PR, for issues | Those that a listed pull request closes, and each row then says which; or those that none does |

`None listed` means none of the open pull requests the panel lists, so at most the 50 most recent. When the panel can't tell which issues have a pull request, it says so and that filter hides none. That happens when the pull requests, or what they close, can't be read, as with a `gh` too old to say.

For a repo on github.com, the line under its name is GitHub's own status, from [githubstatus.com](https://www.githubstatus.com), so that an outage isn't mistaken for a problem with the repo:

| Status | Means |
| --- | --- |
| `● GitHub operational` | All is well |
| `▲ GitHub degraded` | A minor problem |
| `✕ GitHub outage` | GitHub is down, in part or whole |
| `◆ GitHub maintenance` | Maintenance is under way |
| `? GitHub status unknown` | The status couldn't be read; the rest of the panel works as before |

It stays when the repo itself can't be read. The panel asks `www.githubstatus.com` for it when it refreshes, at most once a minute, and never while it's closed. A repo on another host, GitHub Enterprise and GitLab included, shows no status.

Each row links to its page on GitHub, and shows one line of its description, as plain text, and the time since its last update.

Each pull request says where it stands, in words and with a mark:

| Mark | Means |
| --- | --- |
| `✓` | Ready: approved, or its checks passed |
| `◷` | Waiting: for its checks or a review |
| `✗` | Blocked: conflicts, failed checks or changes requested |
| `◌` | A draft with none of those problems |
| `○` | Not known: it has no checks |

Each issue shows its labels, with a dot in the color they have on GitHub. `+2` means that two more didn't fit.

- **Merge** asks first and merges on the second press. It uses squash if the repo allows it, else a merge commit, else rebase. GitHub refuses the merge if the branch changed since the list was read. It says first whether the branch will go: the panel keeps it unless you [choose otherwise](#settings), and the repo's own GitHub setting still applies. Once GitHub accepts the merge, the panel says that it merged, that it's waiting for its checks or the merge queue, or, when its state can't be read, only that the merge was sent. Then it refreshes the list.
- **Close** asks first too, then closes the issue without resolving it.
- **Review** and **Resolve** each start the IDD skill in a new session, with the model and thinking level of a [profile](#profiles) if you like, and put no prompt in the current chat. These skills can commit, push and open pull requests, and a review can merge when the repo's `.idd.yml` says so. You can give either button [your own label and prompt](#settings).

Titles and descriptions are never put in the prompt, since anyone can write those: Claude is told only the numbers and the repo's name.

### Settings

**Settings**, under the repo's name, takes the place of the lists until you close it. What you choose is kept for all sessions.

**After a merge** says what becomes of a pull request's branch:

- **Keep the branch**, the usual: the panel leaves it on GitHub.
- **Delete the branch**: the panel deletes it on GitHub, once GitHub says that the pull request is merged. If your checkout is on that branch, the panel then [tidies it](#your-checkout-after-a-merge).

With either one, a repo whose own GitHub setting deletes merged branches still does that; the panel then leaves it to GitHub, and tidies your checkout only with **Delete the branch**.

The panel never deletes a fork's branch, the default branch, the branch merged into, or one that another open pull request of the repo uses, to merge from or into. It asks GitHub for those again after the merge, so the ones not listed count too. It also keeps the branch when GitHub doesn't say enough to rule those out, or when something was pushed to it since the merge. A merge that waits for its checks or the merge queue keeps its branch too: the panel doesn't follow it further.

After the merge, the panel says whether the branch was deleted, or why not. If the delete fails, the pull request is merged all the same. A setting that can't be saved isn't changed, and the panel says so.

#### Your checkout after a merge

With **Delete the branch**, once the branch is gone from GitHub, a checkout that is on it ends on the default branch with the merge in it. The panel fetches the default branch from the remote that your local one follows, moves your local one forward to it, switches, and deletes the local copy of the merged branch. Submodules stay at the commit they were on, whatever `submodule.recurse` says.

It forces nothing. It leaves the checkout as it is, and says why, when:

- it has uncommitted or untracked files, an untracked `.idd/` included, or an unfinished merge, rebase or bisect;
- a session on this computer is at work in it or waits for you there, or the panel can't tell. It asks `claude agents --json`, which knows the sessions of the Claude account in use, and waits a minute after it started one there itself;
- it's on no branch, or another worktree has the default branch;
- there is no local default branch, or it follows no remote, has commits of its own, or can't be brought up to the merge;
- the default branch no longer has one of the submodules that the checkout has, or the panel can't tell;
- the pull request was merged into another branch than the default one;
- git refuses the switch, for instance because it would overwrite an ignored file. The local default branch may be up to date by then.

The local copy of the merged branch is deleted only when each of its commits was in the pull request as it merged. Otherwise the checkout still goes to the default branch, and the panel says why the local branch is kept.

A checkout on any other branch isn't touched, and neither is its copy of the merged one. The same goes when the branch stays on GitHub, or the merge waits for its checks or the merge queue. Whatever becomes of the checkout, the pull request is merged. Your git hooks don't run for these steps.

**Review button**, **Resolve button** and **Auto-pilot button** each have two fields. Press Enter or **Save** to keep what you typed, and **Use the default** to go back to the panel's own.

- The **label** is what the button says on every row. It can be 20 characters wide (a Chinese character or an emoji counts as two), and each has to be one that shows. It changes nothing of what the button starts, and messages and sessions keep the usual name.
- The **prompt** is what the new session is told, in place of the IDD skill, which then needn't be installed. It can have several lines; a new one is typed as in Claude Code's own prompt.

A prompt has to say where the number goes:

| Button | Write | It becomes |
| --- | --- | --- |
| Review | `{number}` | The pull request's number, such as `42` |
| Resolve | `{number}` | The issue's number, such as `42` |
| Auto-pilot | `{numbers}` | The numbers of the checked issues, such as `12,15` |

Nothing else is filled in: a prompt with `{title}`, say, is refused, and so is one that starts with a dash or is longer than 4,000 characters. The panel says why under the field. The rest of the prompt is sent as you wrote it, so what the skill does by itself, such as keeping to the checked issues, is then up to your prompt.

When the panel can't read the settings, or finds a prompt there that it can't use, these buttons start nothing and say why, rather than run a skill you may have replaced.

#### Profiles

A profile names a model and a thinking level for the sessions that **Review** and **Resolve** start. **Add a profile**, under **Profiles** in the settings, takes:

- a **name** of your own, up to 20 characters wide;
- a **model**, written as Claude Code's `--model` takes it. The panel has no list of models and checks only that it can be a name, so a misspelled one is found out only when the session starts;
- a **thinking level**: low, medium, high, extra high or max.

The model or the thinking level can be left as the usual one, but not both. **Change** opens a profile again, to edit or delete it, one at a time.

**Review starts with** and **Resolve starts with** give each button a profile. With only one profile, a press uses the button's own at once. With more, it asks which one to use for that start, with the button's own first and **No profile** among them. Without a profile, or once it's deleted, a session starts as if there were none. Auto-pilot takes no profile.

A profile can't always be applied, and the panel says what it knows:

- **In the desktop app**, the app ignores a model above the one of the chat you're in, and wants a thinking level no higher than that chat's. After the start the panel asks the app what the session has. It says so when that differs from the profile, or when the app doesn't tell.
- **On a card**, the panel can't tell: the session starts only when you press the card.
- **In a terminal**, `claude` gets both, but doesn't say whether it could use them. Open the session to see.

A profile in the settings that can't be used, such as one with a thinking level the panel doesn't know, starts nothing, and the panel says why.

### Auto-pilot

**Auto-pilot**, above the issues, hands several of them to one session:

1. Press it. Each issue then has a **Check** button in place of **Close** and **Resolve**.
2. Check the issues to work on. **Start** appears with the first one, and says how many are checked.
3. Press **Start**. One new session runs the IDD `auto-pilot` skill on those issues and no others; the skill picks the order. With [your own prompt](#settings), it does what that says instead.

The skill resolves and reviews them without asking. It also merges the pull requests it finds clean, unless the repo's `.idd.yml` says not to.

Once the session starts, the mode ends and nothing stays checked. If it can't start, the panel says why and the checks stay. **Cancel** drops them, and so does showing another repo. An issue that leaves the list is no longer checked. One that a search or a filter hides stays checked and is started too; the panel says how many are hidden.

Start it while the repo's folder is free (see below). The skill switches to the default branch as it goes, and git refuses that in a worktree while the folder itself is on that branch.

### Where the new session is

The app stays on the chat you're in. A message pops up over it, and a line in the panel says the same: which session started, or why none did.

- **In the desktop app**, it's in the sidebar, under the chat whose panel you used. The panel uses the app's own tool for starting sessions, which isn't a documented interface, so an app update could change it. When that session finishes, the app may let the chat you pressed the button in know, and that can start a turn there.
- **In a Project's thread**, the app can refuse to let a panel start a session by itself. When it asks for a card instead, the press puts one in the chat, and the session starts when you press **Start** on it. Pressing the panel's button again replaces the card. There is no card when the panel shows a repo other than the chat's own. The new session is a normal one on this computer, not another thread of the Project.
- **In a terminal**, it's a background session (`claude --bg`). The panel shows the `claude attach` command that opens it; `claude agents` lists them all.

It works in the repo's folder when that is free (from a card, only Auto-pilot does; the others get a worktree): no uncommitted or untracked files (IDD's own `.idd/` aside), no turn running or waiting for you in this chat, and no session the panel already started there. Otherwise it gets a git worktree of its own, since the skills switch branches. In the desktop app it also gets one when the chat you pressed the button in has, or is set to move to, a worktree of its own and the panel shows that chat's project.

When no session can be started, the panel says why and nothing runs. In a folder Claude Code doesn't trust yet, open `claude` there once first.

## GitLab

For a repo on gitlab.com or on a GitLab of your own, the panel lists its open merge requests (`!12`) and issues (`#7`), and **Merge** and **Close** ask first as on GitHub. Search, sort, the label and opened filters, and the settings for a branch and your checkout after a merge work the same. What differs:

- **Merge** goes by the project's and the merge request's own settings for the method and squashing. GitLab refuses it if the branch changed since the list was read, and the panel sends none when GitLab didn't say which commit it listed.
- **Whether GitLab deletes the branch** itself is told of each merge request, and the question says so. With **Delete the branch**, the panel still looks after the merge and deletes the branch if it's there. It keeps a branch that is protected on GitLab, or that GitLab doesn't say is unprotected.
- **A merge request's state** is the one thing GitLab says stands in the way of its merge: ready, checks running, needs review, conflicts, changes requested, pipeline must pass, open threads, needs rebase, blocked, draft, or not checked yet. The status filter and sort use those.
- **Review**, **Resolve** and **Auto-pilot** aren't there, with your own prompts neither: the IDD skills work with GitHub only.
- **The PR filter** of the issues isn't there: GitLab's list doesn't say which merge requests close an issue.
- **The status line** isn't there: it's GitHub's.

### Which GitLab

A repo with any remote on github.com is GitHub's, and `glab` isn't run for it. Otherwise the panel goes by the address of `origin`, or of the first remote when there is no `origin`. It's GitLab's if `glab` is signed in to that host. The rest is left to `gh`, as for GitHub Enterprise. When another remote may be on a GitHub too, `gh` is asked first, and what it can list stays GitHub's.

The panel sends nothing to a host that `glab` has no sign-in for. When a GitLab you're signed in to redirects a request to another host, `glab` follows it there, and the panel can't stop that. The panel reads whether there is a sign-in from `glab`'s own settings, without a request, again before each call. When `glab` is missing or has no sign-in, a host with `gitlab` in its name gets a message that says so. For any other host the panel can't know that it's a GitLab until you sign in to it with `glab auth login --hostname <host>`.

It runs `glab` with its usage reports and update checks off, since those go to hosts by themselves.

These don't work:

- a sign-in by a token in the environment only, such as `GITLAB_TOKEN`, or one made with a `glab` older than 1.111: sign in again;
- a `use_keyring` line at the top of `glab`'s settings, outside `hosts`: the panel then can't tell the hosts apart, and takes none as signed in;
- an SSH alias in the remote's address, or a GitLab whose SSH host has another name than its website;
- a GitLab under a path of its website, such as `example.com/gitlab`, when the remote's address starts with `https`.

## Limits

GitHub and GitLab only. A mobile app that can't draw a text field in a panel shows no search and no labels, prompts or profiles to change, and one that can't draw a list of choices shows no sorting or filters, and no way to give a button its profile.

## License

[MIT](../LICENSE)
