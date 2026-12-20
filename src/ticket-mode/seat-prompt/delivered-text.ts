/**
 * The text an order is delivered as (HEY-91): who the session is, who sent the order, what to read first, and what a spawned seat is told.
 *
 * Moved, unchanged, from `wake/fyi-queue.ts`, `wake/pull-request-spawn-orders.ts`, `wake/exit-and-limits.ts` and `wake/fyi-delivery-and-limits.ts`.
 *
 * @module
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { familyMember, SPARE_FAMILIES } from "../../arm-pr.ts";
import { blastTail } from "../../blast-tail.ts";
import type { BlockingRecord } from "../../blocking-impact.ts";
import { escalationNote } from "../../engineer-escalation.ts";
import { haikuBriefTail } from "../../haiku-brief.ts";
import { HOME_CHECKOUT, homeProjectDeclaration } from "../../project-config.ts";
import { roleBriefPath } from "../../project-roles.ts";
import { ANSWER_PREFIX } from "../../project-vocabulary.ts";
import { briefRoleSentence, engineerBriefSentence } from "../../spawn-role-brief.ts";
import { ARM, armOf, CALM_FINISH_PARAGRAPH, ROUND_TRIPS_PARAGRAPH, TRIPS_ARM, tripsArmOf } from "../../worker-profile.ts";
import { isReviewerOrder } from "../reviewer-gate/reviewer-invocation.ts";
import { CONTEXT_ACTION, isPerRowInstance } from "./context-window.ts";
import { sessionsFile } from "./handoff-queue.ts";
import { LAUNCH_PLACEHOLDER } from "./launch-placeholder.ts";

/**
 * A row claimed for a spawn, and where. `adopted` (#2470) says the worktree was a RELEASED holder's, with its work still in it.
 */
export type ClaimedRow = { row: number, branch: string, worktree: string, launchDir: string,
  /** #4685: the tracker the row is in, absent for the first's. `row` alone is then the WRONG row's number, so a reader that acts on it asks this. */
  key?: string, adopted?: { from: string, dirty: number, unpushed: number, replaces?: boolean },
  /** #4630: this start REPLACES a Haiku worker that was ended for `reason`; its brief says so. The claim is the existing one. */
  restart?: { from: string, reason: string },
  /** agent-org#1265: what the claim reported doing to the tree's install (`installed`, `install failed: <line>` or `not ready: <what>`); absent when it ran none. */
  install?: string };

/**
 * The same brief by its ABSOLUTE path in the home project, which is what a spawned seat is sent to read (#850).
 * A FUNCTION AND NOT A CONSTANT (HEY-104): the path comes from the project's declaration, which a ticket-only host does not have, so a constant threw when this module was imported.
 */
export const engineerBriefAbsolute = (): string => roleBriefPath("engineer.md").absolute;

/** A row and the tracker it lives in: `key` is the tracker's (`""` for the first, the project's own). */
export type RowRef = { key: string; number: number; };

/** What `addressed` asks about the host, so a test can hand it a fixture instead of the real directory. */
export type LaunchFacts = { exists?: (path: string) => boolean, worktreesDir?: string, primary?: string };

/** Where {@link addressed} writes what THIS delivery did to the window into an order whose text was composed before the delivery (#3440). */
export const CONTEXT_PLACEHOLDER = "@@CONTEXT@@";

/** The one sentence that sends an engineer to {@link engineerBriefAbsolute}; a spawned order carries it WITHOUT the roster test (#3444). Its text is `spawn-role-brief.ts`'s (#828). */
export const engineerBriefSentenceOfHome = (): string => engineerBriefSentence(engineerBriefAbsolute());

/** A header field is one token: a cause with a space or a bracket in it would end the header early for `sessionOf`. */
export const headerToken = (value: string | undefined) => (value ?? "").replace(/[\s\]]+/g, "-") || "none";

/**
 * THE ONE LINE A FOLLOW-UP CARRIES IN PLACE OF THE FIRST-CONTACT PREAMBLE (#2538). `deliver` and `clearThenPrompt` send it
 * to a session whose context they did NOT just start or clear -- a per-row instance mid-row, or a resume (#2470) -- where the
 * preamble is already in the window and a repeat is a copy that stays: ~1,640 chars per order, four copies on a PR with three
 * review rounds.
 *
 * IT IS AN ORDER ID, NOT AN IDENTITY SENTENCE (#4068, #4055 move 5): `[order:<wake id> session:<session> cause:<cause>]`. The session
 * already knows who it is; what no order carried was an id the ledger's line for it can be joined to a turn by. `token-audit`'s
 * `sessionOf` reads `session:` from this header, and still reads the old "You are \`<session>\`" phrase, so a transcript that opens on
 * either form stays attributed. `order:` is left out when the caller has no ledger line to name (a `prompt:session` order is typed by a
 * person or a peer and is never recorded), rather than carrying an id that joins nothing.
 */
export const FOLLOW_UP_HEADER = (label: string, { orderId, cause }: { orderId?: string; cause?: string; } = {}) => {
  const fields = [...(orderId ? [["order", orderId]] : []), ["session", label], ["cause", headerToken(cause)]];
  return `[${fields.map(([name, value]) => `${name}:${value}`).join(" ")}]`;
};

/**
 * The host's layout, which the gate's own order text already hardcoded (`/home/agent/repos/...`): the PRIMARY
 * checkout, and the directory its linked worktrees (`role-<name>`, `wt-<row>`) sit beside it in.
 */
export const HOST_REPOS = "/home/agent/repos";

export const PRIMARY_CHECKOUT = HOME_CHECKOUT;

/** What a session that must claim its row is told about a refusal; a spawned one has nothing left to claim (#2405). */
export const REFUSED_CLAIM_IS_AN_ANSWER = "If you cannot claim the row (already taken, or the claim refuses), that is an "
  + "answer: report it and stop, rather than working outside a claim.";

/**
 * A REVIEWER CLAIMS NO ROW (#2590), so the sentence above is the opposite of its job: `reviewer-2584` ran `row-claim claim 2556`, was
 * refused because the PR's own author still held the claim -- the normal state -- and ended its turn without a verdict.
 */
export const REVIEWER_CLAIMS_NO_ROW = "You claim no row, and the author's claim on it is not a blocker: review the pull request.";

/**
 * The prompt as the woken session receives it: the order's text, prefixed with WHO IT IS.
 *
 * THE DEFECT THIS FIXES, seen in production 2026-09-17. `work-gate`'s row order says *"claim it with
 * `row-claim.ts claim <n> --session=<you> --branch=agent/<branch>`"*, and `<you>` is a placeholder no
 * woken agent can resolve. A freshly spawned session has no memory and no assignment: it knows the work
 * but not its own name. The first engineer woken by this system stopped and asked a human which session
 * it was, rather than guess a name and mutate shared GitHub state under it -- which was the RIGHT call
 * on its part and a hole in this one. `wake` has always known the answer: it just routed the order.
 *
 * AND WHO TO ASK, because "ask a human" is the other half of the same hole. `.claude/rules/agent-
 * practices.md` already routes questions -- *"product-manager is the first reader for rows, the queue
 * and process"* -- but a session woken with no context has not necessarily read that yet, and the whole
 * point of this design is that nobody is sitting at that terminal. An agent that blocks on a human it
 * cannot reach is an agent that has stopped.
 *
 * AND, FOR AN ENGINEER ONLY, THE BRIEF TO READ (#2406). No code read `sessions.json`'s `brief` field, and this
 * function named no file under `docs/roles`, so a spawned engineer -- which starts knowing nothing -- was
 * never told the acceptance standard or the resource ban. {@link engineerBriefLine} adds one line for the
 * roster's engineer roles and for no other label.
 *
 * A SPAWNED ENGINEER'S ORDER IS DIFFERENT IN KIND (#2405): its row is already claimed and it is already in the
 * row's worktree, so `spawned` REPLACES the order's text with {@link spawnedPrompt} -- there is no claim command
 * to run and no other directory to name -- AND IT CARRIES NO AUTONOMY PARAGRAPHS (#3444): identity, that text, and the one sentence sending it to
 * `engineer.md`, which says them once ({@link autonomyParagraphs}). A STANDING session keeps the order's own text, with `LAUNCH_PLACEHOLDER`
 * filled by {@link launchAdvice}. `engineers` and `families` are parameters so a test can hand `addressed` a roster.
 *
 * A FOLLOW-UP GETS ONE LINE, NOT THIS WHOLE WRAPPER (#2538). `followUp` is `deliver`'s and `clearThenPrompt`'s say-so that the
 * target was neither started nor cleared for this order, so its window already holds all of the above; the default is the full
 * form, so a caller that does not know is never the one that leaves a session unbriefed. A `spawned` order is never a follow-up.
 *
 * `context` IS WHAT {@link prepareContext} DID TO THIS WINDOW (#3440): it fills {@link CONTEXT_PLACEHOLDER} in a batched order's header,
 * and a kept or compacted STANDING seat's follow-up says its earlier readings are stale ({@link staleReadingsClause}). Absent, the
 * placeholder reads as a clear -- the sentence that was true of every delivery before #3440.
 *
 *
 * @param order the order the delivered text is made for
 * @param order.session the session instance the order is for
 * @param order.prompt the order's text, with `<you>` and the placeholders filled in
 * @param order.title the row's title, when the order carries one
 * @param order.causeKey the cause's key, when the order names one
 * @param order.cause the cause, when the order names one
 * @param label the concrete session this went to
 * `briefRole` (#828) is the role brief a SPAWNED seat is sent to, the engineer's by default (byte-identical to the sentence before #828); it is read on the `spawned` branch only, and nothing passes it yet.
 * `blocking` (#4605) is the gate's last count of shelved rows, which `blastTail` turns into the spawned order's `your claim blocks N rows` line; absent, no line, so a caller that does not read it is never the one that invents one.
 * `orderId` (#4068) is the wake id the follow-up header names and the ledger line for this delivery records; see {@link FOLLOW_UP_HEADER}.
 * `model` (#5113) is the model a SPAWNED seat was started on; a Haiku one gets {@link haikuBriefTail} when `workers.haikuBrief` is on, and absent it, nothing is added.
 */
export function addressed(order: { session: string; prompt: string; title?: string; causeKey?: string; cause?: string; }, label: string,
  { spawned, followUp = false, context, orderId, blocking = null, now = Date.now(), engineers = engineerRoles(), families = SPARE_FAMILIES,
    briefRole = "engineer", model, ...launch }: LaunchFacts & {
      spawned?: ClaimedRow; followUp?: boolean; context?: string; orderId?: string; engineers?: string[]; blocking?: BlockingRecord | null; now?: number; model?: string;
      families?: readonly import("../../arm-pr.ts").SpareFamily[]; briefRole?: string;
  } = {}) {
  // `<you>` SUBSTITUTED, not merely explained: the order's own command text carries the placeholder, and
  // an agent that has been told its name still has to edit the command it was handed. Handing it a
  // command it can run is the difference between an instruction and a task.
  const prompt = spawned ? spawnedPrompt(order, spawned)
    : order.prompt.replaceAll("<you>", label).replaceAll(LAUNCH_PLACEHOLDER, launchAdvice(label, launch))
      .replaceAll(CONTEXT_PLACEHOLDER, contextSentence(context));
  if (followUp && !spawned) return `${FOLLOW_UP_HEADER(label, { orderId, cause: order.cause })}${staleReadingsClause(label, context)}\n\n${prompt}`;
  const identity = `You are \`${label}\`, an org session in this repository. Use that name wherever a command `
    + `asks which session you are (\`--session=${label}\`).\n\n`;
  if (spawned) {
    const brief = briefRole === "engineer" ? engineerBriefSentenceOfHome() : briefRoleSentence(briefRole);
    return `${identity}${prompt}\n\n${brief}${calmTail(spawned.row)}${tripsTail(spawned.row)}${blastTail(spawned.row, blocking, now)}${haikuBriefTail(model)}`;
  }
  return `${identity}${prompt}\n\n${engineerBriefLine(label, engineers, families)}${autonomyParagraphs(order, label)}`;
}

/**
 * The engineer roles, in the order they are offered work: `sessions.json`'s `live` entries whose `role` is
 * `engineer`, in file order.
 *
 * READ, NOT TYPED (#2279). The default roster here was the literal `"worker-capture,worker-judge,worker-tooling"`,
 * so a role added to `sessions.json` could be claimed under and armed for and still never be offered work or
 * spawned into -- the second copy of a list `arm-pr.ts` already reads from the file (#1453). File order is
 * the offer order, so the standing three come before the spares and a spare is only started once they are
 * all taken.
 *
 * ADDRESSES THE FILE NAMES, NEVER THE FAMILY (#2403): the `worker-<n>` entry is a RULE for addresses, not one, so
 * it is not in this list. The instances that exist reach the offer through {@link withSpareInstances}, and the
 * name a NEW one is given is {@link spareLabelForRow}'s.
 *
 * @param [path] the roster file; a parameter so a test can hand it a fixture
 */
export function engineerRoles(path: string | URL = sessionsFile()): string[] {
  const { live } = (
    JSON.parse(readFileSync(path, "utf8")) as { live: { name: string, role: string, family?: object }[] });
  return live.filter((s) => s.role === "engineer" && s.family === undefined).map((s) => s.name);
}

/**
 * The order a SPAWNED engineer gets (#2405). The row is already claimed and the pane is already in the worktree the
 * claim created, so the order says both, names no command to run the claim and no directory but that worktree, and
 * sends the engineer straight to building.
 */
export function spawnedPrompt(order: { title?: string; }, claimed: ClaimedRow): string {
  const key = claimed.key ?? "";
  const repo = key === "" ? null : trackerRepositoryOf(key);
  // A KEYED ROW SAYS WHERE IT LIVES (#4685): `#481` alone reads as this repository's row 481. The worktree is of the keyed clone, so `gh issue view`
  // with no `--repo` would read the wrong repository's issue, which is the mistake the sentence exists to prevent.
  const where = key === "" ? "" : ` It is a row of the \`${key}\` tracker${repo === null ? "" : ` (\`${repo}\`)`}, not of this repository's: read it with \`gh issue view ${claimed.row} --repo ${repo ?? `<${key}'s repository>`}\`, and the worktree is of that repository's clone.`;
  return `Row ${rowMention({ key, number: claimed.row })}${order.title ? `: ${order.title}` : ""} has been claimed for you, and you are in its `
    + `worktree \`${claimed.worktree}\` on branch \`${claimed.branch}\`. Build it here: read the row, then do the work `
    + "in this directory. The claim was made before your process started, as your own session, so there is nothing "
    + `left to claim.${where}${adoptedNote(claimed)}${claimed.restart === undefined ? "" : `\n\n${escalationNote({ session: claimed.restart.from, reason: claimed.restart.reason })}`}`;
}

/** `#481` for the first tracker's row and `agent-org#481` for another's -- the spelling a refusal and a row's prompt use for it. */
export function rowMention({ key, number }: RowRef): string {
  return key === "" ? `#${number}` : `${key}#${number}`;
}

/**
 * THE SENTENCE A RESPAWN INTO A KEPT TREE NEEDS (#2470): the tree is not empty. An instance told only "build it here" would read the row
 * and start again from `origin/main`'s idea of the code, which is exactly the work the release kept.
 */
export function adoptedNote(claimed: ClaimedRow): string {
  if (claimed.adopted === undefined) return "";
  const { from, dirty, unpushed, replaces } = claimed.adopted;
  if (replaces) {
    return `\n\nTHIS WORKTREE IS NOT EMPTY, AND ITS PULL REQUEST WAS CLOSED UNMERGED (#3892). It is \`${from}\`'s, on \`${claimed.branch}\`, which \`origin\` already holds; it has ${dirty} changed `
      + `file(s) and ${unpushed} unpushed commit(s). READ THE ROW FIRST for why the pull request was closed, then \`git log origin/main..HEAD\`: the replacement is this work, `
      + "brought up to date and opened with `atomaut pr:open` from this workspace. Do not delete or rename the branch.";
  }
  return `\n\nTHIS WORKTREE IS NOT EMPTY. It is \`${from}\`'s, taken back when that claim stopped moving, and it holds ${dirty} changed `
    + `file(s) and ${unpushed} commit(s) that exist nowhere else. READ \`git status\` AND \`git log origin/main..HEAD\` FIRST and `
    + "continue what is there; do not redo it from the row. If it is wrong or finished, say so on the row and commit or push what is "
    + "worth keeping before you change direction.";
}

/**
 * THE THREE PARAGRAPHS A STANDING SEAT AND A REVIEWER READ AFTER THE ORDER, EVERY FIRST ORDER (#3444): autonomy, the end-of-turn rule and
 * what to do when the action is not yours. A spawned engineer is NOT given them: they live in `engineer.md` ({@link ENGINEER_BRIEF}) once
 * and the one sentence above sends it there, so the order does not repeat what it tells the engineer to read.
 *
 * THE STORY BEHIND THE END-OF-TURN RULE, moved here from the order (#3444) where it was read on every delivery by an agent that cannot
 * use it: on 2026-09-21 `product-manager` ended two consecutive turns asking permission to file a COMPLETE, EVIDENCED ROW DRAFT (two
 * incidents, commit hashes, timestamps) -- filing being the first line of its own brief -- and the row did not get filed.
 */
export function autonomyParagraphs(order: { session: string; cause?: string; }, label: string) {
  return "Work autonomously to the end: nobody is at this terminal to answer you. If something genuinely "
    + `blocks you, say so on the row and message \`${escalationFor(label)}\` -- never stop and wait on a `
    + `human. ${isReviewerOrder(order) ? REVIEWER_CLAIMS_NO_ROW : REFUSED_CLAIM_IS_AN_ANSWER}\n\n`
    + "ENDING YOUR TURN WITH A QUESTION IS THE SAME AS STOPPING. Nobody reads this terminal, so "
    + "\"want me to file it?\" and not filing it are the same outcome -- except the first also looks "
    + "like progress. IF THE ACTION IS IN YOUR LANE, TAKE IT AND REPORT WHAT YOU DID.\n"
    + "IF IT IS GENUINELY NOT YOURS, that is not a question either: say what you would do, name who "
    + `owns it, and route it -- \`${ANSWER_PREFIX}<session>\` on the row for a ruling, or the row itself for work. `
    + "Then end your turn. The gate will bring you back when something changes; waiting is never your "
    + "job, and polling a pull request for a verdict that has its own cause is a turn spent on a "
    + "question the tick already answers.";
}

/**
 * THE CALM FINISH PARAGRAPH, LAST, FOR A `calm`-ARM ROW'S FIRST-CONTACT PREAMBLE AND NOTHING ELSE (#4070, #4055 move 2): empty for a `control` row, so
 * the two arms' preambles are byte-identical up to it, and a follow-up never reaches this (`addressed` returns before). The arm is {@link armOf}'s.
 */
export function calmTail(row: number) {
  return armOf(row) === ARM.CALM ? `\n\n${CALM_FINISH_PARAGRAPH}` : "";
}

/**
 * WHAT THIS DELIVERY DID TO THE WINDOW, in the words an order's header quotes (#3440). The sentence "each delivery clears your context
 * first" was true of every standing delivery until a recent window was kept, and is false of a kept one, so it is said per delivery.
 * @param context a {@link CONTEXT_ACTION} value; absent reads as a clear, as it did before #3440
 */
export function contextSentence(context: string | undefined) {
  if (context === CONTEXT_ACTION.KEPT) return "THIS DELIVERY KEPT YOUR CONTEXT (your previous order was recent and your window is small).";
  if (context === CONTEXT_ACTION.COMPACTED) return "THIS DELIVERY COMPACTED YOUR CONTEXT (your previous order was recent and your window is large): a summary of it remains.";
  return "THIS DELIVERY CLEARED YOUR CONTEXT first, so what a previous order built is gone.";
}

/**
 * The paragraph that tells an ENGINEER to read {@link ENGINEER_BRIEF}, or nothing for any other label.
 *
 * MEMBERSHIP IN THE ROSTER, NOT A NAME TEST: the roster is `sessions.json`'s engineer roles, so a role added
 * there is briefed with no edit here, and `ceo`, `product-manager`, `orchestrator` and a reviewer -- none of
 * which is an engineer role -- are not told to read a brief written for someone else.
 *
 * A SPARE-FAMILY MEMBER IS A MEMBER (#2403): `engineerRoles` lists ADDRESSES, and `worker-9` is listed nowhere, so
 * an address-only test would leave the instance the pilot spawns -- the one that starts knowing nothing -- the one
 * engineer never told to read the brief. The family is read from the same file, so it is a rule and not a name test.
 */
export function engineerBriefLine(label: string, engineers: string[], families: readonly import("../../arm-pr.ts").SpareFamily[]) {
  if (!engineers.includes(label) && familyMember(label, families) === null) return "";
  return `${engineerBriefSentenceOfHome()}\n\n`;
}

/**
 * Who a session escalates to when it is genuinely blocked.
 *
 * `product-manager` IS THE FIRST READER FOR ROWS, per the routing rule -- but this line was appended to
 * every order regardless of who received it, so the order that woke `product-manager` told it to message
 * ITSELF, and the chairman read that as the order having fired twice. `ceo` is `product-manager`'s own
 * onward route in that same rule ("three things come up from product-manager to ceo"), and `ceo`'s is the
 * chairman -- which no session can message, so it says so rather than naming a dead end.
 */
export function escalationFor(label: string) {
  if (label === "product-manager") return "ceo";
  if (label === "ceo") return "the chairman on the row itself -- no session can message them";
  return "product-manager";
}

/**
 * What a STANDING session is told about where to launch the claim from (#2405): `role-<you>` when it EXISTS, and the one
 * command that creates it when it does not -- never a path that is absent, and never a peer's worktree to borrow. The primary is named only to say the tooling refuses it, AFTER the directory to use.
 */
export function launchAdvice(label: string, { exists = existsSync, worktreesDir = HOST_REPOS, primary = PRIMARY_CHECKOUT }: LaunchFacts = {}): string {
  const dir = join(worktreesDir, `role-${label}`);
  const refused = `NOT the primary checkout at \`${primary}\`, which the tooling refuses`;
  if (exists(dir)) {
    return `Run the command from your own linked worktree \`${dir}\` -- ${refused} -- then do all the work inside `
      + "the new worktree.";
  }
  return `You have no linked worktree yet (\`${dir}\` does not exist), so create it and run the command from there: `
    + `\`git -C ${primary} fetch --quiet origin && git -C ${primary} worktree add --detach ${dir} origin/main\` `
    + `-- ${refused} -- then do all the work inside the new worktree.`;
}

/**
 * ONE CLAUSE FOR A STANDING SEAT WHOSE WINDOW WAS KEPT (#3440): it holds readings from earlier turns, and acting on an hour-old reading
 * of a row is the failure the clear used to prevent for free. A per-row instance's follow-up is unchanged byte for byte (#2483).
 */
export function staleReadingsClause(label: string, context: string | undefined) {
  const kept = context === CONTEXT_ACTION.KEPT || context === CONTEXT_ACTION.COMPACTED;
  if (!kept || isPerRowInstance(label)) return "";
  return " Your window was NOT cleared, so what it holds from earlier turns is a reading at a moment: re-read the row, the PR and the API before acting on it.";
}

/**
 * The repository a tracker KEY names in the project's declaration, or `null` for a key it does not declare -- which the caller reads as
 * "cannot tell", never as the first tracker's repository (#4685). The row lives in the TRACKER, which is not always the code repository
 * ({@link codeRepositoryOf}), so the tracker list answers.
 */
export function trackerRepositoryOf(key: string): string | null {
  return homeProjectDeclaration().tracker.find((tracker) => tracker.key === key)?.repo ?? null;
}

/**
 * THE ROUND-TRIPS PARAGRAPH, AFTER THE CALM ONE, FOR A `batched`-ARM ROW'S FIRST-CONTACT PREAMBLE AND NOTHING ELSE (#4182): empty for a `control` row, so a
 * control row's preamble is byte-identical to the calm A/B's. The arm is {@link tripsArmOf}'s, assigned from a different bit of the row number than {@link armOf}'s.
 */
export function tripsTail(row: number) {
  return tripsArmOf(row) === TRIPS_ARM.BATCHED ? `\n\n${ROUND_TRIPS_PARAGRAPH}` : "";
}
