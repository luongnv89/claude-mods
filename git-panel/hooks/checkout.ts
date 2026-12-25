// Takes a checkout off a branch that was merged. Nothing here is ever forced: each
// step is one that git itself refuses when something would be lost, and all that can
// be known beforehand is checked before the first change.
import type { Notice } from '../types'
import { firstLine, isBranchName } from './github'

/** `code` is null when git couldn't run, or didn't end in time. */
export type GitRan = { code: number | null; stdout: string; reason: string }
export type Git = (...args: string[]) => Promise<GitRan>

/** A merge, as GitHub has it afterwards; empty where it didn't tell. */
export type Merge = {
  /** The pull request's branch, and its last commit that merged. */
  ref: string
  head: string
  /** The branch merged into, and the commit that the merge made there. */
  base: string
  commit: string
  defaultBranch: string
  /** GitHub or GitLab. */
  forge: string
}

type Look = {
  git: Git
  exists: (path: string) => Promise<boolean>
  /** Why somebody may be at work in the checkout; null when nobody is. */
  whyInUse: () => Promise<string | null>
  /** Called once it's known that there is something to do. */
  onStart: () => Promise<unknown>
}

/** What git says went wrong: its first line can be about something else. */
export const gitReason = (stderr: string) =>
  firstLine(stderr.split('\n').find(line => /^(?:fatal|error):|^ ! /.test(line)) ?? stderr)

const HEADS = 'refs/heads/'
// Left by a merge, a rebase and the like until it's finished. Git forbids a switch
// during most of them, but not during a bisect.
const UNFINISHED = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_LOG']

// Named in full and without a `+`, so that it only ever moves this one ref forward,
// whatever the person's own git settings say.
const fetchArgs = (from: string, source: string, target: string) => [
  'fetch', '--no-tags', '--no-prune', '--no-recurse-submodules', '--no-write-fetch-head', '--refmap=', from, `${source}:${target}`,
]
const branchArgs = (branch: string, fields: string[]) => [
  'for-each-ref', `--format=${fields.map(field => `%(${field})`).join('%09')}`, HEADS + branch,
]

/** Whether the first commit is part of the second's history; null when git can't tell. */
async function isPartOf(git: Git, commit: string, of: string): Promise<boolean | null> {
  const { code } = await git('merge-base', '--is-ancestor', commit, of)

  return code === 0 ? true : code === 1 ? false : null
}

/** Why the checkout must be left as it is, whatever branch it's on; null when it may change. */
async function whyNotNow({ git, exists, whyInUse }: Look): Promise<string | null> {
  const use = await whyInUse()
  if (use) return use
  const asked = UNFINISHED.flatMap(name => ['--git-path', name])
  const paths = await git('rev-parse', '--path-format=absolute', ...asked)
  const marks = paths.stdout.split('\n').filter(Boolean)
  if (paths.code !== 0 || marks.length !== UNFINISHED.length) return `git couldn't look into it (${paths.reason})`
  if ((await Promise.all(marks.map(exists))).includes(true)) return "a merge, rebase or the like isn't finished there"
  // Said in full: the person's own git settings can hide some of it.
  const status = await git('status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none')
  if (status.code !== 0) return `couldn't tell whether it has uncommitted files (${status.reason})`

  return status.stdout.trim() ? 'it has uncommitted or untracked files' : null
}

/** Deletes the local branch if every commit of it was merged. Answers why it's kept; null when it's gone. */
async function dropLocal(git: Git, { ref, head }: Merge): Promise<string | null> {
  const found = await git(...branchArgs(ref, ['objectname', 'worktreepath']))
  const [tip = '', worktree] = found.stdout.trimEnd().split('\t')
  if (found.code !== 0 || !/^[0-9a-f]{40,}$/.test(tip)) return `couldn't read it (${found.reason})`
  if (worktree) return 'another worktree has it checked out'
  // Not `git branch -d`: that goes by the branch it's on, where a squash or a rebase leaves none of these commits.
  const isMerged = tip === head || (await isPartOf(git, tip, head))
  if (!isMerged) return isMerged === null ? "couldn't tell whether all of it was merged" : "it has commits that weren't merged"
  // Refused if the branch is no longer at the commit just looked at.
  const ran = await git('update-ref', '--no-deref', '-d', HEADS + ref, tip)
  if (ran.code !== 0) return ran.reason
  // What git kept on it, as `git branch -d` does. There may be none.
  await git('config', '--local', '--remove-section', `branch.${ref}`)

  return null
}

/**
 * Brings a checkout that is on the merged branch to the default one, with the merge
 * in it. Says how that went, as a warning only when it needs a look; null when it's on another branch.
 */
export async function tidyCheckout(look: Look, merge: Merge): Promise<Notice | null> {
  const { git } = look
  const { ref, head, base, commit, defaultBranch: main, forge } = merge
  const stays = (why: string): Notice => ({ tone: 'good', text: `Your checkout stays as it is: ${why}.` })

  const at = await git('symbolic-ref', '-q', 'HEAD')
  if (at.code === 1) return stays("it's on no branch")
  if (at.code !== 0) return stays(`couldn't tell which branch it's on (${at.reason})`)
  if (at.stdout.trim() !== HEADS + ref) return null

  if (!isBranchName(main) || main.startsWith('-')) return stays("the default branch's name isn't one git takes")
  if (base !== main) return stays(`the merge isn't into ${main}`)
  if (!head || !commit) return stays(`${forge} didn't say which commits merged`)
  await look.onStart()
  const why = await whyNotNow(look)
  if (why) return stays(why)

  const found = await git(...branchArgs(main, ['refname', 'upstream', 'upstream:remotename', 'upstream:remoteref', 'worktreepath']))
  if (found.code !== 0) return stays(`couldn't read ${main} (${found.reason})`)
  const [name, upstream = '', remote, remoteRef, worktree] = found.stdout.replace(/\n$/, '').split('\t')
  if (name !== HEADS + main) return stays(`there's no local ${main}`)
  if (worktree) return stays(`${main} is checked out in ${worktree}`)
  if (!remote || !remoteRef || !upstream.startsWith('refs/remotes/')) return stays(`the local ${main} follows no branch of a remote`)

  const fetched = await git(...fetchArgs(remote, remoteRef, upstream))
  if (fetched.code !== 0) return stays(`couldn't fetch ${main} (${fetched.reason})`)
  // Also tells a remote that is another repo, such as the person's fork.
  if (!(await isPartOf(git, commit, upstream))) return stays(`the merge isn't in ${main} at ${remote} yet`)
  const isBehind = await isPartOf(git, HEADS + main, upstream)
  if (!isBehind) return stays(isBehind === null ? `couldn't compare ${main} with ${remote}'s` : `the local ${main} has commits that ${remote}'s doesn't`)
  // A switch deletes the whole folder of a submodule, ignored files included, to put a file in its place.
  // That is one way for a submodule to go; the checkout stays for all of them.
  const gone = await git('diff-tree', '-r', '--raw', '--no-renames', '--ignore-submodules=none', '--diff-filter=DT', 'HEAD', upstream)
  if (gone.code !== 0) return stays(`couldn't compare its files with ${main}'s (${gone.reason})`)
  if (/^:160000 /m.test(gone.stdout)) return stays(`${main} no longer has one of its submodules`)

  // The fetch can take long enough for all of it to change.
  const late = await whyNotNow(look)
  if (late) return stays(late)
  if ((await git('symbolic-ref', '-q', 'HEAD')).stdout.trim() !== HEADS + ref) return stays('it changed branches meanwhile')

  // Before the switch, so that the files change once, and a refusal leaves them as they are.
  const moved = await git(...fetchArgs('.', upstream, HEADS + main))
  if (moved.code !== 0) return stays(`couldn't update ${main} (${moved.reason})`)
  // An ignored file that the default branch has too would be overwritten without a word.
  // Git doesn't check that inside submodules, so they aren't switched, whatever `submodule.recurse` says.
  const switched = await git('switch', '--no-guess', '--no-overwrite-ignore', '--no-recurse-submodules', main)
  if (switched.code !== 0) {
    const now = await git('symbolic-ref', '-q', 'HEAD')
    const isUntouched = now.stdout.trim() === HEADS + ref && (await whyNotNow(look)) === null

    return isUntouched
      ? stays(`git didn't switch to ${main} (${switched.reason})`)
      : { tone: 'wait', text: `Couldn't finish the switch of your checkout to ${main} (${switched.reason}). See what git status says there.` }
  }

  const kept = await dropLocal(git, merge)

  return {
    tone: 'good',
    text: `Your checkout is now on ${main}, with the merge in it${kept === null ? ', and the local branch is deleted.' : `. The local branch is kept: ${kept}.`}`,
  }
}

type Session = { cwd?: unknown; status?: unknown; state?: unknown }

/** The folders in which a session is at work or waits for an answer, by `claude agents --json`. Null when it can't be read. */
export function parseAtWork(json: string): string[] | null {
  try {
    const sessions = JSON.parse(json) as Session[]
    // A background session's `state` says whether it has more to do: its process is idle too while it waits for CI.
    const isOver = ({ status, state }: Session) =>
      (status === undefined || status === 'idle')
      && (state === undefined ? status === 'idle' : ['done', 'failed', 'stopped'].includes(String(state)))
    const folders = sessions.filter(one => !isOver(one)).map(one => one.cwd)

    return folders.every(folder => typeof folder === 'string') ? folders : null
  } catch {
    return null
  }
}
