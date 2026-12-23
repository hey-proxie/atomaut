The reviewer blocks a pull request whose body does not say how and by whom each After-merge line is run, and no worker was told to write it. Now the brief says so and `pr:open` sees to it.

Closes HEY-343
https://linear.app/heyproxie/issue/HEY-343/fixticket-mode-a-pull-request-is-sent-back-because-its-body-does-not

## What changed

- One wording, `names how that line will be run and by whom`, is a literal type in `src/plugins/contracts/after-merge-naming.ts`. The reviewer's prompt and the worker's brief each build from a constant of that type. The reviewer's prompt text is unchanged.
- In a ticket run, `pr:open create` and `edit` add a `## After merge: how and by whom` part for each After-merge line the body does not name, from an `After-merge-how: <n> — <how>` body line. A line with no how is refused, nothing is sent, and the line to add is printed.
- The house notes template sends workers to `pr:open` instead of `gh`.

## How it is proven

Tests are in `src/ticket-mode/after-merge/body-part.test.ts` unless another file is named. Run against the base code (with the new module stubbed), 11 of the 14 fail, and the three that pin kept behaviour pass.

| Done-when | Test |
| --- | --- |
| The brief says it in the reviewer's words | "the brief says the reviewer's rule in the reviewer's words, for draft and ready runs"; `npm run typecheck` holds the two together |
| The reviewer's rule stays as it is | `plugins/atomic-reviewer/prompt.test.ts` pins the whole `POST_MERGE_RULE` |
| `pr:open` puts the part in, with each line and who | "a ticket with two After-merge lines shows the part in the body, with who from the line and from the plan, and the worker's how"; "a line neither the ticket nor a plan gives a runner is an agent's" |
| Refuses only when the how is empty | "a missing, blank or placeholder how is refused with the line to add, and nothing is sent" |
| A ticket without After-merge lines shows no part | "a ticket with no After-merge line shows no such part, and its arguments are sent as given" |
| The house notes line | `src/install/house-notes.test.ts`, "the opening-a-pull-request line sends workers to pr:open" |

A body that already quotes every line in an "After merge" section is sent unchanged, with or without a how there; how the worker words its own section is left to the reviewer. Unchecked live: no pull request has been opened with the new `pr:open`.

`npm run check:changed` passed. A separate read-only review of the diff found six points; five are fixed with tests, and the sixth is the first Product decision below.

Pre-PR review: atomaut:clean-code-review ran on the whole diff; it changed: reused the fence pattern and line span of `ticket-decisions.ts`, renamed an overloaded field, and said why the verify stamp reads the body as given.

## After merge: how and by whom

- "The next five board pull requests with an After-merge line get no finding about how or by whom. The managing agent (the owner session) counts them in the reviews."
  - **Who:** run by an agent, in a verifier run (the plan's `Runner: agent`, window 7 days).
  - **How:** read the first review of each of the first five board pull requests opened after the release whose ticket has an After-merge line, and record each URL with what that review said about how and by whom. Five with no such finding passes.

## Decisions made without a person

- Technical: the work lands in `atomaut`, where the brief, `pr:open` and the reviewer's prompt are.
- Technical: the text is shared as a literal type, because a plugin may import only core's types and core imports no plugin.
- Technical: the how is asked for with a body line, since nobody answers a prompt in an unattended run.
- Technical: a missing how refuses and prints the lines to add; one local retry costs less than a review round.
- Technical: a paraphrased line counts as not named.
- Technical: the plan's `Evidence:` is not used as the how.
- Technical: the rule is in the first brief only, not in a feedback round's.
- Technical: an agent runs the After-merge check, with a 7-day window.
- Technical: no ADR.
- Technical: a how given for a line the body only quotes adds the full item, even though the quote then appears twice, so the worker's words are never dropped.
- Technical: the verify stamp of a ready create is read against the body the worker wrote, not the one sent, because the stamp holds that file's hash.
- Technical: the house notes template is changed although the plan listed it as out of scope: a worker following it skipped `pr:open`. Existing notes files are not overwritten.
- Product: who runs a line is the owner the ticket's line names first, as the plan orders. For a line that names a session or host ("Chairman session: …") the part prints that name, although such an owner runs nothing now.
- Product: when neither the ticket nor the plan says who, the part says an agent does.

## Found on the path

A host that is already onboarded keeps its old house notes, which still say to open pull requests with `gh`. Its workers can still skip `pr:open` until that file is edited. Filed through found-on-path.json.

Flag: none — the change only adds a part to a ticket run's pull request body and refuses a create that lacks the how; a ticket with no After-merge line is untouched.
Health-signals: claims-refused, wakes-held
No recorded health signal watches `pr:open` itself; the two above are named because the gate requires at least one.
Revert: revert this pull request; no stored state changes.

Outside-Region: src/ticket-mode/ticket-decisions.ts — exports the fence pattern and line span the new module reuses
Outside-Region: src/install/house-notes.ts — the template line that sent workers past pr:open
Outside-Region: src/install/house-notes.test.ts — the test of that line
Outside-Region: .changeset/after-merge-how-and-by-whom.md — the changeset
Outside-Region: .acceptance/admin/hey-343-fixticket-mode-a-pull-request-is-sent-back.md — the acceptance file

Worked against the ticket as updated 2026-12-23T15:19:41.916Z

## Acceptance

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/after-merge/body-part.test.ts plugins/atomic-reviewer/prompt.test.ts src/ticket-mode/pr-open-ticket.test.ts src/plugins/boundary.test.ts src/install/house-notes.test.ts
```
