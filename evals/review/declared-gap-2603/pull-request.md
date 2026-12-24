# fix(ticket-mode): the hook's guards read the calls a command runs

Closes HEY-299

**Reviewer, read this first: the reader does not hold everything the text match held.** It reads the calls a shell would run, as the ticket asks. It does not hold these, each of which the old text patterns matched in at least one guard (probed with `commandsRun`, each lists no call):

- a call kept in a variable or an alias and run later (`CMD='git push'; $CMD`)
- code in another language (`node -e`, `python3 -c`)
- a quoted command given to a program the reader does not know runs it (`docker run img 'git push'`)
- a script written to a file and run afterwards (`echo 'git push' > x.sh; bash x.sh`)

An unquoted mention such as `echo git push` stays refused.

## What changed

- The pre-PR review gate, the draft rule and the planning run's git and `gh pr` rules now match the calls a command runs (`commandsRun`), not its text. `DenyRule` gains `readsCalls`; the patterns are unchanged.
- The regex reader in `git-commands.ts` is replaced by a small shell tokenizer (`shell-syntax.ts`, `shell-script.ts`) and a list of what runs the text it is given (`shell-handoffs.ts`).
- A push over `ssh` now has no local directory, so the `check:changed` gate lets it through and says so.

## Acceptance

| Line | Proof |
|---|---|
| Both reads are let through | `hook-mentions.test.ts`: "before a review, a command that only names gh pr create is let through" and "a planning run may search for and write about a push, a commit and a pull request" |
| A real push, commit or `gh pr create` is still held, also in `sh -c` and a heredoc a shell reads | `hook-mentions.test.ts`: the two "every form that runs" tests, with "each form is marked as the old text patterns held it" |
| The draft rule refuses a call, not a mention | `hook-mentions.test.ts`: "the draft rule refuses a gh pr create that runs, and not one that is named" |
| Forms an independent review found missing | `git-commands.test.ts`: "a pull request's opening is found in each form the review named", "each git of a find's two commands is read" |
| Reading stays bounded | `git-commands.test.ts`: "a long pipeline and deeply handed-on scripts are read in bounded time", "a heredoc left open inside a substitution does not send the reader back over the text" |

Verification:

- Against the base commit `ae6cfc9c0`, the first version of the two test files failed 9 tests, the mention reads among them.
- `npm run check:changed` on the final code: passed (lint, typecheck, tests). `hook.test.ts`, `worker-files.test.ts` and `check-gate.test.ts` are unedited.
- A separate agent reviewed the first diff for lost behaviour. It found that `<<` in arithmetic was read as a heredoc and hid a following push, among other misses and slow inputs. Those are fixed and tested; the fixes had no second independent review.
- Left as they are from that review: `npx eval 'git push'` (not a real way to run a shell builtin), and a few mentions that stay held, such as `echo 'git push' | grep -w bash`.

Pre-PR review: atomaut:clean-code-review ran on the whole diff; it changed: an unterminated heredoc inside `$(...)` could loop the reader forever (fixed), `gh` and `pr:open` calls shared the live directory list, and a duplicated `git` pattern.

## Decisions made without a person

From the plan:

- Technical: the draft rule is fixed too, although the ticket names two guards. It refuses the ticket's own example on any run without `ready-run`.
- Technical: the shared reader is widened before the guards use it, because the acceptance keeps the forms held today.
- Technical: this widens HEY-197's plan, which left out `ssh`, `su -c`, `watch` and `script -c`. The review gate now holds a push or commit in those forms too.
- Technical: `node -e` and `python -c` are no longer matched. Reading them would need a text match again.
- Technical: the marker is an optional field beside an unchanged `pattern`, so an older hook reads `deny.json` as before.
- Technical: an unquoted mention such as `echo git push` stays refused. The reader finds a program behind any wrapper.
- Technical: `docs/guide/ticket-mode.md` is not edited. It says what the gates hold, not how they read a command.

From this run:

- Technical: the reader is a tokenizer in two new modules, not more patterns in `git-commands.ts`: nesting, quoting and heredocs could not be read reliably with patterns.
- Technical: the forms listed at the top are accepted as unread. The plan named only `node -e` and `python -c`; the list is wider, and holding all of them would mean matching text again.
- Technical: beyond the plan's list, the reader also reads `tmux`, `herdr`, `xterm -e`, `nix-shell --run`, `at`, `fish`, `$SHELL`, `git rebase -x`, `git bisect run` and `!` aliases.
- Technical: at most 500 handed-on scripts and 100 nested substitutions are read per command, so no input can stall or crash the hook.

## Found on the path

- `gh pr ready` and the board's mark file names are still matched as text in `src/ticket-mode/hook.ts`, so a command that only names one is refused. It leaves the same lost turns for those two guards. Filed through found-on-path.json.

Outside-Region: src/ticket-mode/shell-reading/shell-syntax.ts — the tokenizer
Outside-Region: src/ticket-mode/shell-reading/shell-script.ts — the parts it builds
Outside-Region: src/ticket-mode/shell-reading/shell-handoffs.ts — what runs the text it is given
Outside-Region: .acceptance/hey-299-guards-read-calls.md — the acceptance file
Outside-Region: .changeset/hey-299-guards-read-calls.md — the changeset

Worked against the ticket as updated 2026-12-22T22:35:52.925Z

🤖 Generated with [Claude Code](https://claude.com/claude-code)

