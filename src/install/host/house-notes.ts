import { join } from "node:path";
import { CHECK_CHANGED_RULE, PUSH_ONCE_RULE } from "../../ticket-mode/ci-spend/rules.ts";
import { escalationList } from "../../ticket-mode/decisions/escalation.ts";
import { END_AT_PUSH } from "../../ticket-mode/hook/ci-wait.ts";
import { LIVE_HOST_RULE } from "../../ticket-mode/brief-text/live-host-rule.ts";
import { agentOrgHome } from "../paths.ts";
import type { Env } from "../paths.types.ts";

/**
 * The shipped worker text names no organisation, because atomaut is public; an organisation's own rules travel in its profile as `notes.worker`. It claims no GitHub App identity, because on a laptop the workers act as the person.
 */
export const WORKER_NOTES = `# Worker house rules

- **Identity.** Every \`gh\` call goes out as the GitHub login this machine's \`gh\` uses. Never set \`GH_TOKEN\` by hand.
- **Toolchain and pushes.** ${PUSH_ONCE_RULE}
- **Checks while you work.** ${CHECK_CHANGED_RULE}
- **The live host file.** ${LIVE_HOST_RULE}
- **After a push.** ${END_AT_PUSH}
- **Releases.** A change to a published package carries a changeset. A change with no release says \`no-release: <reason>\` in the pull request body.
- **Acceptance.** A pull request carries \`.acceptance/<branch>.md\`. It says what the change does and gives an \`Acceptance:\` bash block that proves it. The reviewer runs that block.
- **Opening a pull request:** use the \`pr:open\` command your brief gives, not \`gh\` directly, so the body is checked before it is sent; open it ready, not draft. Its body says what changed and how it was verified, names the ticket with \`Closes <ticket key>\` when the pull request completes the ticket, or \`Refs <ticket key>\` with a \`Partial: <what remains>\` line and a \`Closes: none — step <N> of <M> of <ticket key>; <what closes it>\` line when it does not (a plan step, \`step <N> of <M>\`, never an After-merge line of the Done-when: a pull request that leaves only those names the ticket \`Closes\`; pull requests that finish the ticket together each say \`Refs\`, with the others named in their \`Partial:\` line and no \`partial\` in the outcome), and gives an \`Outside-Region: <path> — <reason>\` line for each path outside the plan.
- **Never** force-push, merge, or publish. Those are the person's.

## Proof before merge

Every line of a ticket's Acceptance and Done-when is proven by a named test or a runnable check, and the pull request body says which proves which. If a line can only be proven after merge, build the check so it runs against your branch before merge, and say how to run it. A check that only the person's session can run now is not a stop: ask it with a \`session\` wait (below).

## Outcome file shape (exact)

The board reads outcome.json strictly. A wrong field name reads as "could not be read" and shows the ticket as Needs you, although nothing was asked. Use exactly these:

- Pull request ready: { "kind": "ready-pr", "prs": [ { "repo": "owner/repo", "url": "https://github.com/owner/repo/pull/1" } ], "reason": "one line" }  -- \`prs\` is an ARRAY of {repo, url}; never \`pr\`.
- Waiting on events the board reads for you (your brief lists them): { "kind": "working", "reason": "what you wait for", "waitingOn": [ { "<event>": "<id>" } ], "until": "<ISO time>" }  -- then END YOUR TURN: the board prompts you when all of them have finished or any has failed, and once if \`until\` passes. Never write a wait loop, a \`sleep\` or a \`pgrep -f\` to wait for them.
- Waiting on something only the person's session can do (running a command on the person's machine, reading the board, a live check): { "kind": "working", "reason": "what you ask", "waitingOn": [ { "session": "<the exact command, where it runs, and what a pass looks like>", "escalation": "<id>" } ], "until": "<ISO time>" }  -- \`escalation\` names the item of the escalation list the ask needs, as a \`needs-human\` does, and the Stop hook sends back a session wait that names none; a fact a command on the host can read is not an ask for a person, run the command and quote its output as evidence. A session ask is for something the session does now, never a watch over hours or days: that is an After-merge check, and the Stop hook sends back a session ask that asks for one. Then END YOUR TURN: the board lists the ask in the session's queue (\`GET /api/session-asks\`), the session answers it (\`POST /api/session-asks/<KEY>/answer\`), and the board prompts you with the result. Never write \`needs-human\` for it.
- Still running your own background work (a shell, a Monitor or a background agent): { "kind": "working", "reason": "what is still running", "waitingOn": "<what>", "until": "<ISO time>" }  -- before a long wait; \`waitingOn\` and \`until\` are optional, and the board reads \`until\` as the end of the wait.
- Nothing to build and nothing left to do on the ticket: { "kind": "checked", "reason": "what you read", "finished": true }  -- the board closes the ticket with your reason, unless a plan step, an open pull request or an open sub-issue is left.
- Nothing to build, but the ticket is not finished: { "kind": "checked", "reason": "what you read", "finished": false, "left": "what is left to do", "who": "who acts on it" }
- A person must act, for an item on the escalation list below: { "kind": "needs-human", "reason": "the one thing only they can do", "escalation": "<id>" }
- Wrong repository: { "kind": "wrong-repo", "where": "owner/repo" }

Before ending your turn, re-read the file you wrote and check each key against this list.

## Ending a run

Use \`checked\` when you verified something and there is nothing to change, and say in \`finished\` whether the ticket is finished. Use \`needs-human\` only for an item on the escalation list, and name its id in \`escalation\`. ${escalationList()}

Everything else you decide yourself, in line with the plan and the ticket's Decisions, and list under "Decisions made without a person" in the pull request body.
`;

export const REVIEW_NOTES = `# How pull requests are reviewed

A pull request is opened ready, never as a draft. Once it is ready, this machine's reviewer runs on its head and posts a verdict: APPROVED, or CHANGES_REQUESTED with each finding.

**What the worker does not wait for.** CI on the last commit, and that review. The board watches both, and starts a round when a required check is red or the review has findings. Answer every finding: fix it, with a test where it is about behaviour, or rebut it with evidence. Then push, reply once on the pull request, and end the round. A new head gets a new review.

**Merging.** A person merges the pull request. Nothing is published anywhere.
`;

/** The two house notes: the key each one is named under in the host file's `tickets`, its file name beside the host file, and the shipped text. */
const NOTES = [
  { key: "brief", file: "worker-notes.md", shipped: WORKER_NOTES, profile: "worker" },
  { key: "review", file: "review-notes.md", shipped: REVIEW_NOTES, profile: "review" },
] as const;

export type NoteKey = (typeof NOTES)[number]["key"];

/** What the house notes do: each file to write, the `tickets` keys to set, and one line per note saying what was done. */
export type HouseNotes = Readonly<{ writes: readonly Readonly<{ path: string; text: string }>[]; keys: Readonly<Partial<Record<NoteKey, string>>>; lines: readonly string[] }>;

/**
 * The notes to write for a host whose `tickets` hold `keys`, and whose files exist where `exists` says. A note whose key is named, or whose file exists, is left
 * as it is and said. A profile's `notes` file is copied instead of the shipped text, when it is written. PURE: the reads and the existence check are injected.
 * @param options the inputs the notes are written from
 * @param options.env the environment the agent-org home is found from
 * @param options.home the person's home folder
 * @param options.keys the `tickets` keys the host file already names
 * @param options.exists tells whether a file is there
 * @param options.read reads the text of a file
 * @param options.profile the profile's own notes files, by profile name
 */
export function houseNotes({ env, home, keys, exists, read, profile = {} }: Readonly<{
  env: Env; home: string; keys: Readonly<Record<string, unknown>>; exists: (path: string) => boolean; read: (path: string) => string;
  profile?: Readonly<Partial<Record<"worker" | "review", string>>>;
}>): HouseNotes {
  const done = NOTES.map((note) => noteDone(note, join(agentOrgHome(env, home), note.file), { keys, exists, read, profile }));
  return {
    writes: done.flatMap(({ write }) => write ?? []),
    keys: Object.fromEntries(done.flatMap(({ key, write }) => (write === undefined ? [] : [[key, write.path]]))),
    lines: done.map(({ line }) => line),
  };
}

/** What is done about one note: the line that says it, and the file to write when it is written. */
type NoteDone = Readonly<{ key: NoteKey; line: string; write?: Readonly<{ path: string; text: string }> }>;

/**
 * A file that exists is never overwritten, because a person edits these, so a difference from the shipped text is not an error.
 * @param note the note being decided
 * @param path the file the note is written to
 * @param options the keys, the existence check, the reads and the profile
 * @param options.keys the `tickets` keys the host file already names
 * @param options.exists tells whether a file is there
 * @param options.read reads the text of a file
 * @param options.profile the profile's own notes files, by profile name
 */
function noteDone(note: (typeof NOTES)[number], path: string, { keys, exists, read, profile = {} }: Omit<Parameters<typeof houseNotes>[0], "env" | "home">): NoteDone {
  const { key } = note;
  if (keys[key] !== undefined) return { key, line: `tickets.${key} is named already: its notes are left as they are` };
  if (exists(path)) return { key, line: `${path} exists, so it is kept and not overwritten, and tickets.${key} is not set` };
  const from = profile[note.profile];
  const write = { path, text: from === undefined ? note.shipped : read(from) };
  return { key, line: `wrote ${path}${from === undefined ? "" : `, copied from ${from}`}, and named it under tickets.${key}`, write };
}
