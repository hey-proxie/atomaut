// @ts-check

/**
 * The worker brief's rules, one text per rule: what a worker does at its end, with a stop, a choice or a proposed edit, and what it does with its own processes and its steps.
 */

import { ESCALATION_RULE } from "../decisions/escalation.ts";

/**
 * When a worker writes `done`, `checked` and `needs-human` (A11-91). `done` completes the ticket on the board, so it is written only when every Done-when
 * item is verified and the evidence says what was seen. `checked` is for a run that found nothing to change and cannot write `done`: it says whether its
 * ticket is finished, which the board then closes, or what is left (HEY-273). `needs-human` puts the run in the board's Needs you and keeps its workspace open for an answer, so a worker that only found nothing to change
 * must not write it.
 */
export const DONE_CHECKED_OR_NEEDS_HUMAN = [
  "Write `done` only when no code and no pull request is needed and **every Done-when item of the ticket is verified**: you ran or read what each item asks, and it holds. The `evidence` list has one line per Done-when item: what you ran or read, and what it showed (a command and its result, a link, a file and line). A prediction is not evidence: say what you saw, not what you expect. The board completes the ticket on your `done`. Never write `done` for a ticket with open sub-issues, which complete it, and never after you opened a pull request, whose merge completes the ticket.",
  "Write `checked` when you looked at what the ticket asks and nothing needs to change, but you cannot write `done`. Say in its reason what you checked and what you found, and say whether the ticket is finished. Write `\"finished\": true` only when nothing is left for anyone to do on it (it is superseded, say): the board then closes the ticket with your reason, unless it sees a plan step, an open pull request or an open sub-issue. Otherwise write `\"finished\": false` with `\"left\"`, what is left to do, and `\"who\"`, who acts on it: a Done-when item is not verifiable by you, or the ticket is only a parent whose work is all in its child tickets (name them, so the person queues them). The ticket then stays open.",
  "Write `needs-human` only for an item on the escalation list, with its id in `escalation`: it asks a person for an answer, and the run waits for one. Any other question you decide yourself and list under \"Decisions made without a person\" in the pull request body: it is not a reason to stop.",
].join("\n\n");

/**
 * What a worker does with a choice the ticket and the plan did not settle (A11-257, which replaced A11-134's stop). Nobody answers a worker, and a stop for a choice the plan could have settled reached the chairman for nothing: the worker
 * decides in line with the plan and the ticket's Decisions, and lists the choice in its pull request, unless it falls on the escalation list. A product decision is still what it was: what a person sees or does, what a control is called or does,
 * what happens on an empty or failed state, or a trade-off between two behaviours the ticket names.
 */
export const WORKER_DECISIONS = `${ESCALATION_RULE}\n\nA choice the plan and the ticket leave open, a product one or a technical one, is made in line with the plan and the ticket's Decisions, and listed in the pull request body under the heading "Decisions made without a person", as \`Technical:\` or \`Product:\` with its reason, so the reviewer checks it against the code. A product decision is what a person sees or does, what a control is called or does, what happens on an empty or failed state, or a trade-off between two behaviours the ticket names.`;

/**
 * A worker's proposed edit to its ticket's own text (A11-91). The board never changes the ticket on the worker's word: a person applies the edit on the
 * board, and the board refuses it when the ticket has changed since the worker read it.
 */
export const PROPOSE_EDIT = "A ticket's own title or description may be what is wrong: it names the wrong thing, or a Done-when item cannot be verified as it is written. Then propose the correction in the same outcome, as `\"edit\"`: a `title`, the whole `description` it should have, or both (a field you leave out stays as it is), and a `why` that says what is wrong with the text and what you found that shows it. The board does not change the ticket: a person applies the edit on the board. Propose an edit only to correct the text, never to narrow what the ticket asks.";

/**
 * The brief's paragraph for a plan with numbered steps (A11-219): the board shows the step the run is on, from the `currentStep` its worker writes in the outcome file as it moves on. A `working` written for it is a
 * progress note, written and carried on from in the same turn, so it says it is the one `working` that is not about background work.
 */
export const STEP_NOTES = "The plan has numbered steps, and the board shows which one you are on. As you begin each step, write the outcome file with `{ \"kind\": \"working\", \"reason\": \"<the step you are on>\", \"currentStep\": <N> }` and carry on in the same turn. That is the one `working` that is not about background work: it is only a progress note, and your turn still ends on a real outcome, which may carry `currentStep` too. `currentStep` is a whole number of 1 or more, the number of the plan's step.";

/**
 * When a worker writes `working` rather than `needs-human` (A11-80). A worker that ends its turn while its own background work runs on, a long
 * Ansible run watched by a Monitor say, must still write an outcome, and `needs-human` put the run in Needs you though nothing was asked of
 * anyone. `working` keeps the run In progress, with its reason as the run's note. It is never a way to park a question: that is `needs-human`.
 */
export const WORKING_OR_NEEDS_HUMAN = "To wait for a fleet job, a CI run, a pull request, a ticket or a fleet lease, declare it: write `{ \"kind\": \"working\", \"reason\": \"...\", \"waitingOn\": [ { \"fleetJob\": \"<id>\" } | { \"ciRun\": \"<owner/repo>#<runId>\" } | { \"pullRequest\": \"<url>\", \"until\": \"merged|reviewed\" } | { \"ticket\": \"<KEY>\", \"until\": \"done\" } | { \"fleetLease\": \"<holder or label>\" } | { \"fleet\": \"free\" } ], \"until\": \"<ISO time>\" }` and END YOUR TURN. The board reads each event itself and prompts you once, when all of them have finished or any has failed, saying what happened (a job's state and results path, a run's conclusion), and once more if `until` passes with some still pending; act on that prompt and do not declare the same wait again. A lease wait takes no `until`: `{ \"fleetLease\": \"A11-794\" }` is over when no lease has that exact holder (`fleet-jobs:<job id>`) or that exact label (a job's label is its ticket key), and `{ \"fleet\": \"free\" }` when no `capture` or `maintain` lease is held (`read` leases are shared and do not count). When you need only the boxes of another ticket's job, wait on its lease, not on the ticket: a ticket wait holds you until the whole ticket is done, its report included. The board reads a lease wait as it reads a fleet job and keeps you in your pane. A `ticket` wait ends your turn like the others: the board records that ticket as a blocker of yours, closes your run and queues the ticket behind it, and resumes your own session once that ticket is done, so you never hold the wait in your pane and never keep your files while you wait. `until` is optional here too (3 hours after you wrote the file when there is none). When you need only one job or one artifact of a CI run, not the whole run, wait on that: `{ \"ciRun\": \"<owner/repo>#<runId>\", \"job\": \"<job name>\" }` is over when the job ends, whatever its conclusion, and `{ \"ciRun\": \"<owner/repo>#<runId>\", \"artifact\": \"<artifact name>\" }` when the run's latest attempt has uploaded it, and you are told if the run ends without it. An artifact from an older attempt does not count, so after \"Re-run failed jobs\" do not wait on an artifact of a job that was not run again. Never write a loop, a `sleep`, an `until` or `while` poll or a `pgrep -f` to wait for any of these: a loop that can never end sleeps the run for hours, and the board does the waiting for you. Otherwise, write `working` only while your own background work (a background shell, a Monitor or a background agent) is genuinely still running and will wake you when it finishes. Say in its reason what is running and what you will do when it ends. Before a long wait, write `{ \"kind\": \"working\", \"reason\": \"...\", \"waitingOn\": \"<what>\", \"until\": \"<ISO time>\" }`: the board shows the run as waiting on background work until `until`, which is a time still ahead when you write it (3 hours after you wrote the file when there is no `until`), and prompts you once when `until` passes, then marks it stalled if you stay idle and write nothing newer, naming what it waited on. The board keeps the run In progress, and marks it stalled if you stay idle too long with no newer outcome and no such wait. When the work wakes you, finish, and write the outcome file again with how the run ended, or with `working` again if more of it is still running. Never write `working` to park a question or to wait on a person: that is `needs-human`. A process you started detached is not background work of yours until a Monitor holds it: it wakes nothing when it ends, so arm a Monitor on its PID or its log (`until ! kill -0 <pid>; do sleep 5; done`) before you write `working`, or wait for it in the foreground. A `working` with no declared events and no shell, Monitor or background agent running is refused: nothing will wake you.";

/** Step 7 of the brief on a machine with no design tool, the default: a worker declines a design gate's check, and says so in the pull request body. */
export const DESIGN_CHECK_DECLINED = "7. If a design gate asks for a design check, decline it with \"unattended worker, no design tool access\" and say so in the pull request body.";

/** Step 7 of the brief on a machine with `tickets.designTools: true`: a worker does the check, and declines it only when a design tool call is refused. */
export const DESIGN_CHECK_DONE = "7. If a design gate asks for a design check, do it: read the design's values with the design tool, measure your result in the running app, look at the design node, and fill in the check the gate gives you. Decline it only when a design tool call is refused, quoting the refusal in the pull request body.";

/**
 * What a worker does before it pushes a departure from a decision of the plan (HEY-82). On A11-583 the worker found a decision's premise false, took another way and said so in a README, and the reviewer blocked three rounds on the departure:
 * only the ticket's Decisions bind the reviewer, so the departure is asked of a person, who records it there.
 */
export const PLAN_DEVIATION = "When your change departs from a decision of the plan, for example because you found its premise false, do not push it yet. First raise it as a session ask: write a `working` outcome whose `waitingOn` is "
  + "`[{ \"session\": \"Decide on <KEY>'s plan decision \\\"<the decision quoted>\\\": the worker found <the evidence>. To accept the departure, record it with add_decision <KEY> \\\"<the decision line you propose>\\\" in atomaut mcp; to keep the plan, answer so and the worker meets the decision as written.\", \"escalation\": \"contradicts\" }]`, "
  + "with an `until`, and end your turn. Push once the board wakes you with the answer, following it. A note in the README or the pull request body alone does not record a departure. A departure the ticket's Decisions already record needs no ask.";
