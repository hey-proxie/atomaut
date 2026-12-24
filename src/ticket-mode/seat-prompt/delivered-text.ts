import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { familyMember, SPARE_FAMILIES } from "../../pulls/arm-pr.ts";
import { blastTail } from "../../trunk/blast-tail.ts";
import type { BlockingRecord } from "../../blocking-impact.ts";
import { escalationNote } from "../../routes/engineer-escalation.ts";
import { haikuBriefTail } from "../../sessions/haiku-brief.ts";
import { HOME_CHECKOUT, homeProjectDeclaration } from "../../project/project-config.ts";
import { roleBriefPath } from "../../project/project-roles.ts";
import { ANSWER_PREFIX } from "../../project/project-vocabulary.ts";
import { briefRoleSentence, engineerBriefSentence } from "../../sessions/spawn-role-brief.ts";
import { ARM, armOf, CALM_FINISH_PARAGRAPH, ROUND_TRIPS_PARAGRAPH, TRIPS_ARM, tripsArmOf } from "../../worker-profile.ts";
import { isReviewerOrder } from "../reviewer-gate/reviewer-invocation.ts";
import { CONTEXT_ACTION, isPerRowInstance } from "./context-window.ts";
import { sessionsFile } from "./handoff-queue.ts";
import { LAUNCH_PLACEHOLDER } from "./launch-placeholder.ts";

/**
 * A row claimed for a spawn, and where. `adopted` says the worktree was a RELEASED holder's, with its work still in it.
 */
export type ClaimedRow = { row: number, branch: string, worktree: string, launchDir: string,
  /** The tracker the row is in, absent for the first's. `row` alone is then the WRONG row's number, so a reader that acts on it asks this. */
  key?: string, adopted?: { from: string, dirty: number, unpushed: number, replaces?: boolean },
  /** This start REPLACES a Haiku worker that was ended for `reason`; its brief says so. The claim is the existing one. */
  restart?: { from: string, reason: string },
  /** What the claim reported doing to the tree's install (`installed`, `install failed: <line>` or `not ready: <what>`); absent when it ran none. */
  install?: string };

/**
 * The same brief by its ABSOLUTE path in the home project, which is what a spawned seat is sent to read.
 * It is a function, not a constant: the path comes from the project's declaration, which a ticket-only host does not have, so a constant threw when this module was imported.
 */
export const engineerBriefAbsolute = (): string => roleBriefPath("engineer.md").absolute;

/** A row and the tracker it lives in: `key` is the tracker's (`""` for the first, the project's own). */
export type RowRef = { key: string; number: number; };

/** What `addressed` asks about the host, so a test can hand it a fixture instead of the real directory. */
export type LaunchFacts = { exists?: (path: string) => boolean, worktreesDir?: string, primary?: string };

/** Where {@link addressed} writes what THIS delivery did to the window into an order whose text was composed before the delivery. */
export const CONTEXT_PLACEHOLDER = "@@CONTEXT@@";

/** The one sentence that sends an engineer to {@link engineerBriefAbsolute}; a spawned order carries it WITHOUT the roster test. Its text is `spawn-role-brief.ts`'s. */
export const engineerBriefSentenceOfHome = (): string => engineerBriefSentence(engineerBriefAbsolute());

/**
 * A header field is one token: a cause with a space or a bracket in it would end the header early for `sessionOf`.
 * @param value the field's text, or nothing
 */
export const headerToken = (value: string | undefined) => (value ?? "").replace(/[\s\]]+/g, "-") || "none";

/**
 * A follow-up carries this one line in place of the first-contact preamble, which is already in the window, since a repeat is a copy that stays.
 * It is an order id, not an identity sentence: `[order:<wake id> session:<session> cause:<cause>]`, which the ledger line for the delivery joins to a turn. `order:` is left out when the caller has no ledger line to name, since a `prompt:session` order is typed by a person or a peer and is never recorded.
 * `token-audit`'s `sessionOf` reads `session:` from this header and still reads the old "You are `<session>`" phrase, so a transcript that opens on either form stays attributed.
 * @param label the session the order is for
 * @param given the order's header fields
 * @param given.orderId the wake id the ledger line for this delivery records, when the caller has one
 * @param given.cause the cause, when the order names one
 */
export const FOLLOW_UP_HEADER = (label: string, { orderId, cause }: { orderId?: string; cause?: string; } = {}) => {
  const fields = [...(orderId ? [["order", orderId]] : []), ["session", label], ["cause", headerToken(cause)]];
  return `[${fields.map(([name, value]) => `${name}:${value}`).join(" ")}]`;
};

/**
 * The host's layout: the PRIMARY
 * checkout, and the directory its linked worktrees (`role-<name>`, `wt-<row>`) sit beside it in.
 */
export const HOST_REPOS = "/home/agent/repos";

export const PRIMARY_CHECKOUT = HOME_CHECKOUT;

/** What a session that must claim its row is told about a refusal; a spawned one has nothing left to claim. */
export const REFUSED_CLAIM_IS_AN_ANSWER = "If you cannot claim the row (already taken, or the claim refuses), that is an "
  + "answer: report it and stop, rather than working outside a claim.";

/**
 * A reviewer claims no row, so the sentence above is the opposite of its job: the author's claim on the row is not a blocker.
 */
export const REVIEWER_CLAIMS_NO_ROW = "You claim no row, and the author's claim on it is not a blocker: review the pull request.";

type AddressedOptions = LaunchFacts & {
  spawned?: ClaimedRow; followUp?: boolean; context?: string; orderId?: string; engineers?: string[]; blocking?: BlockingRecord | null; now?: number; model?: string;
  families?: readonly import("../../pulls/arm-pr.ts").SpareFamily[]; briefRole?: string;
};

/**
 * The prompt as the woken session receives it: the order's text, prefixed with who it is. A woken session knows the work but not its own name, so `<you>` is substituted rather than explained, and it is told who to escalate to, since an agent that blocks on a human it cannot reach has stopped.
 * An engineer is also sent to read its brief, since a spawned one starts knowing nothing of the acceptance standard.
 * A spawned engineer's row is already claimed and it is already in the row's worktree, so its order is {@link spawnedPrompt}, which names no claim command, and it carries no autonomy paragraphs, since the one sentence sending it to `engineer.md` says them once.
 * A standing session keeps the order's own text, with `LAUNCH_PLACEHOLDER` filled by {@link launchAdvice}.
 * A follow-up gets one line, not the whole wrapper, since its window already holds all of the above; the default is the full form, so a caller that does not know is never the one that leaves a session unbriefed. A spawned order is never a follow-up.
 * @param order the order the delivered text is made for
 * @param order.session the session instance the order is for
 * @param order.prompt the order's text, with `<you>` and the placeholders filled in
 * @param order.title the row's title, when the order carries one
 * @param order.causeKey the cause's key, when the order names one
 * @param order.cause the cause, when the order names one
 * @param label the concrete session this went to
 * @param given the delivery's options
 * @param given.spawned the row a spawned engineer was given; absent for any other order
 * @param given.followUp whether the target was neither started nor cleared for this order
 * @param given.context what the delivery did to the window; absent reads as a clear
 * @param given.orderId the wake id the follow-up header names and the ledger line records
 * @param given.blocking the gate's last count of shelved rows, which becomes a spawned order's claim line; absent, no line
 * @param given.now the clock
 * @param given.engineers the engineer roles, read from the roster by default
 * @param given.families the spare-instance families
 * @param given.briefRole the role brief a spawned seat is sent to, the engineer's by default
 * @param given.model the model a spawned seat was started on
 * @param given.launch the host's facts for the launch advice, for a test to replace
 */
export function addressed(order: { session: string; prompt: string; title?: string; causeKey?: string; cause?: string; }, label: string,
  { spawned, followUp = false, context, orderId, blocking = null, now = Date.now(), engineers = engineerRoles(), families = SPARE_FAMILIES,
    briefRole = "engineer", model, ...launch }: AddressedOptions = {}) {
  const prompt = spawned ? spawnedPrompt(order, spawned) : orderPrompt({ order, label, context, launch });
  if (followUp && !spawned) return `${FOLLOW_UP_HEADER(label, { orderId, cause: order.cause })}${staleReadingsClause(label, context)}\n\n${prompt}`;
  const identity = identityLine(label);
  if (spawned) {
    const brief = briefRole === "engineer" ? engineerBriefSentenceOfHome() : briefRoleSentence(briefRole);
    return `${identity}${prompt}\n\n${brief}${calmTail(spawned.row)}${tripsTail(spawned.row)}${blastTail(spawned.row, blocking, now)}${haikuBriefTail(model)}`;
  }
  return `${identity}${prompt}\n\n${engineerBriefLine(label, engineers, families)}${autonomyParagraphs(order, label)}`;
}

function orderPrompt({ order, label, context, launch }: { order: { prompt: string; }; label: string; context: string | undefined; launch: LaunchFacts; }) {
  return order.prompt.replaceAll("<you>", label).replaceAll(LAUNCH_PLACEHOLDER, launchAdvice(label, launch))
    .replaceAll(CONTEXT_PLACEHOLDER, contextSentence(context));
}

function identityLine(label: string) {
  return `You are \`${label}\`, an org session in this repository. Use that name wherever a command `
    + `asks which session you are (\`--session=${label}\`).\n\n`;
}

/**
 * The engineer roles, in the order they are offered work: `sessions.json`'s `live` entries whose `role` is `engineer`, in file order.
 * The roster is read, not typed, so a role added to the file is offered work with no edit here. File order is the offer order, so a spare is started only once the standing engineers are all taken.
 * The `worker-<n>` family is a rule for addresses, not an entry, so it is not in this list; the instances that exist reach the offer through {@link withSpareInstances}, and the name a new one is given is {@link spareLabelForRow}'s.
 * @param path the roster file; a test hands it a fixture
 */
export function engineerRoles(path: string | URL = sessionsFile()): string[] {
  const { live } = (
    JSON.parse(readFileSync(path, "utf8")) as { live: { name: string, role: string, family?: object }[] });
  return live.filter((s) => s.role === "engineer" && s.family === undefined).map((s) => s.name);
}

/**
 * The order a spawned engineer gets. The row is already claimed and the pane is already in the worktree the claim created, so the order says both, names no command to run the claim and no directory but that worktree, and sends the engineer straight to building.
 * A keyed row says where it lives, since the worktree is of the keyed clone and `gh issue view` with no `--repo` would read the wrong repository's issue.
 * @param order the order the engineer is sent
 * @param order.title the row's title, when the order carries one
 * @param claimed the row the engineer was given, with its worktree and branch
 */
export function spawnedPrompt(order: { title?: string; }, claimed: ClaimedRow): string {
  const key = claimed.key ?? "";
  const repo = key === "" ? null : trackerRepositoryOf(key);
  const where = key === "" ? "" : ` It is a row of the \`${key}\` tracker${repo === null ? "" : ` (\`${repo}\`)`}, not of this repository's: read it with \`gh issue view ${claimed.row} --repo ${repo ?? `<${key}'s repository>`}\`, and the worktree is of that repository's clone.`;
  return `Row ${rowMention({ key, number: claimed.row })}${order.title ? `: ${order.title}` : ""} has been claimed for you, and you are in its `
    + `worktree \`${claimed.worktree}\` on branch \`${claimed.branch}\`. Build it here: read the row, then do the work `
    + "in this directory. The claim was made before your process started, as your own session, so there is nothing "
    + `left to claim.${where}${adoptedNote(claimed)}${claimed.restart === undefined ? "" : `\n\n${escalationNote({ session: claimed.restart.from, reason: claimed.restart.reason })}`}`;
}

/**
 * `#481` for the first tracker's row and `agent-org#481` for another's -- the spelling a refusal and a row's prompt use for it.
 * @param row the row, which the spelling names
 * @param row.key the tracker's key, empty for the first tracker
 * @param row.number the row's number
 */
export function rowMention({ key, number }: RowRef): string {
  return key === "" ? `#${number}` : `${key}#${number}`;
}

/**
 * THE SENTENCE A RESPAWN INTO A KEPT TREE NEEDS: the tree is not empty. An instance told only "build it here" would read the row
 * and start again from `origin/main`'s idea of the code, which is exactly the work the release kept.
 * @param claimed the claim, with the tree it kept
 */
export function adoptedNote(claimed: ClaimedRow): string {
  if (claimed.adopted === undefined) return "";
  const { from, dirty, unpushed, replaces } = claimed.adopted;
  if (replaces) return closedPullRequestNote({ branch: claimed.branch, from, dirty, unpushed });
  return `\n\nTHIS WORKTREE IS NOT EMPTY. It is \`${from}\`'s, taken back when that claim stopped moving, and it holds ${dirty} changed `
    + `file(s) and ${unpushed} commit(s) that exist nowhere else. READ \`git status\` AND \`git log origin/main..HEAD\` FIRST and `
    + "continue what is there; do not redo it from the row. If it is wrong or finished, say so on the row and commit or push what is "
    + "worth keeping before you change direction.";
}

function closedPullRequestNote({ branch, from, dirty, unpushed }: { branch: string; from: string; dirty: number; unpushed: number; }) {
  return `\n\nTHIS WORKTREE IS NOT EMPTY, AND ITS PULL REQUEST WAS CLOSED UNMERGED (#3892). It is \`${from}\`'s, on \`${branch}\`, which \`origin\` already holds; it has ${dirty} changed `
    + `file(s) and ${unpushed} unpushed commit(s). READ THE ROW FIRST for why the pull request was closed, then \`git log origin/main..HEAD\`: the replacement is this work, `
    + "brought up to date and opened with `atomaut pr:open` from this workspace. Do not delete or rename the branch.";
}

/**
 * The three paragraphs a standing seat and a reviewer read after the order, on every first order: autonomy, the end-of-turn rule and what to do when the action is not yours. A spawned engineer is not given them, since they live in `engineer.md` once and the one sentence sending it there says so.
 * @param order the order the paragraphs follow
 * @param order.session the session instance the order is for
 * @param order.cause the cause the order names, which isReviewerOrder reads
 * @param label the session the order is for
 */
export function autonomyParagraphs(order: { session: string; cause?: string; }, label: string) {
  return "Work autonomously to the end: nobody is at this terminal to answer you. If something genuinely "
    + `blocks you, say so on the row and message \`${escalationFor(label)}\` -- never stop and wait on a `
    + `human. ${isReviewerOrder(order) ? REVIEWER_CLAIMS_NO_ROW : REFUSED_CLAIM_IS_AN_ANSWER}\n\n`
    + endOfTurnParagraph();
}

function endOfTurnParagraph() {
  return "ENDING YOUR TURN WITH A QUESTION IS THE SAME AS STOPPING. Nobody reads this terminal, so "
    + "\"want me to file it?\" and not filing it are the same outcome -- except the first also looks "
    + "like progress. IF THE ACTION IS IN YOUR LANE, TAKE IT AND REPORT WHAT YOU DID.\n"
    + "IF IT IS GENUINELY NOT YOURS, that is not a question either: say what you would do, name who "
    + `owns it, and route it -- \`${ANSWER_PREFIX}<session>\` on the row for a ruling, or the row itself for work. `
    + "Then end your turn. The gate will bring you back when something changes; waiting is never your "
    + "job, and polling a pull request for a verdict that has its own cause is a turn spent on a "
    + "question the tick already answers.";
}

/**
 * THE CALM FINISH PARAGRAPH, LAST, FOR A `calm`-ARM ROW'S FIRST-CONTACT PREAMBLE AND NOTHING ELSE: empty for a `control` row, so
 * the two arms' preambles are byte-identical up to it, and a follow-up never reaches this (`addressed` returns before). The arm is {@link armOf}'s.
 * @param row the row number
 */
export function calmTail(row: number) {
  return armOf(row) === ARM.CALM ? `\n\n${CALM_FINISH_PARAGRAPH}` : "";
}

/**
 * WHAT THIS DELIVERY DID TO THE WINDOW, in the words an order's header quotes. The sentence "each delivery clears your context
 * first" was true of every standing delivery until a recent window was kept, and is false of a kept one, so it is said per delivery.
 * @param context a {@link CONTEXT_ACTION} value; absent reads as a clear
 */
export function contextSentence(context: string | undefined) {
  if (context === CONTEXT_ACTION.KEPT) return "THIS DELIVERY KEPT YOUR CONTEXT (your previous order was recent and your window is small).";
  if (context === CONTEXT_ACTION.COMPACTED) return "THIS DELIVERY COMPACTED YOUR CONTEXT (your previous order was recent and your window is large): a summary of it remains.";
  return "THIS DELIVERY CLEARED YOUR CONTEXT first, so what a previous order built is gone.";
}

/**
 * The paragraph that tells an engineer to read {@link ENGINEER_BRIEF}, or nothing for any other label. Membership in the roster is tested, not the name, so a role added to the file is briefed with no edit here. A spare-family member is a member too, since its address is listed nowhere.
 * @param label the session the paragraph is for
 * @param engineers the engineer roles
 * @param families the spare-instance families
 */
export function engineerBriefLine(label: string, engineers: string[], families: readonly import("../../pulls/arm-pr.ts").SpareFamily[]) {
  if (!engineers.includes(label) && familyMember(label, families) === null) return "";
  return `${engineerBriefSentenceOfHome()}\n\n`;
}

/**
 * Who a session escalates to when it is genuinely blocked. The chairman is the route from `ceo`, which no session can message, so it says so rather than naming a dead end.
 * @param label the session that is blocked
 */
export function escalationFor(label: string) {
  if (label === "product-manager") return "ceo";
  if (label === "ceo") return "the chairman on the row itself -- no session can message them";
  return "product-manager";
}

/**
 * What a standing session is told about where to launch the claim from: `role-<you>` when it exists, and the one command that creates it when it does not -- never a path that is absent, and never a peer's worktree to borrow. The primary is named only to say the tooling refuses it, after the directory to use.
 * @param label the session
 * @param given the host's facts, each defaulted
 * @param given.exists whether a path exists
 * @param given.worktreesDir the directory the linked worktrees sit in
 * @param given.primary the primary checkout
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
 * One clause for a standing seat whose window was kept: it holds readings from earlier turns, and acting on an old reading of a row is the failure a clear prevents. A per-row instance's follow-up is unchanged byte for byte.
 * @param label the session
 * @param context what the delivery did to the window
 */
export function staleReadingsClause(label: string, context: string | undefined) {
  const kept = context === CONTEXT_ACTION.KEPT || context === CONTEXT_ACTION.COMPACTED;
  if (!kept || isPerRowInstance(label)) return "";
  return " Your window was NOT cleared, so what it holds from earlier turns is a reading at a moment: re-read the row, the PR and the API before acting on it.";
}

/**
 * The repository a tracker key names in the project's declaration, or `null` for a key it does not declare, which the caller reads as "cannot tell", never as the first tracker's repository. The row lives in the tracker, which is not always the code repository ({@link codeRepositoryOf}), so the tracker list answers.
 * @param key the tracker's key
 */
export function trackerRepositoryOf(key: string): string | null {
  return homeProjectDeclaration().tracker.find((tracker) => tracker.key === key)?.repo ?? null;
}

/**
 * The round-trips paragraph, after the calm one, for a `batched`-arm row's first-contact preamble and nothing else: empty for a control row, so a control row's preamble is byte-identical to the calm A/B's. The arm is {@link tripsArmOf}'s, assigned from a different bit of the row number than {@link armOf}'s.
 * @param row the row number
 */
export function tripsTail(row: number) {
  return tripsArmOf(row) === TRIPS_ARM.BATCHED ? `\n\n${ROUND_TRIPS_PARAGRAPH}` : "";
}
