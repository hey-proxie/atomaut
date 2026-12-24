# A run is refused commands that only mention a push, a commit or opening a pull request

## Problem

Two guards match plain text, so a harmless read is refused and the worker loses turns.

* `PULL_REQUEST` in `src/ticket-mode/hook.ts` holds `grep -rn "gh pr create" docs`, or a heredoc that names it, until the review has run.
* `PLANNING_DENY` in `src/ticket-mode/worker-files/worker-files.ts` refuses a planner's `git grep -n "git push"` with "a planning run changes no repository". HEY-197's planner hit it.

## Wanted

Both read the calls that the shell would run, as `src/ticket-mode/shell-reading/git-commands.ts` does: quoted words whole, heredoc bodies dropped unless a shell reads them. Sibling of HEY-197.

## Acceptance

* Before merge: tests for both reads above, and that a real push, commit or `gh pr create` is still held in every form that is held today, also inside `sh -c` and a heredoc that a shell reads.

Time budget: one short session.
