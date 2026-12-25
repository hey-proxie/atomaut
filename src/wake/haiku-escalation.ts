/**
 * The Haiku-to-Sonnet escalation of the wake tick: which Haiku starts have reached a cap or a refusal, and the restart of each one on Sonnet.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attempt } from "../lib/attempt.ts";
import { HAIKU_DEFAULT_CI_FAILURES, type Routed } from "../routes/engineer-route.ts";
import { DEFAULT_CAPS, ESCALATION_KIND, ESCALATION_USE, claimFacts, escalationLogLine, haikuStarts, isHaiku, decideEscalation } from "../routes/engineer-escalation.ts";
import type { Caps } from "../routes/engineer-escalation.types.ts";
import { decisionLogPathFrom } from "../decisions/decision-provider.ts";
import { REPO } from "../project/project-identity.ts";
import { rows } from "../plugins/rows.ts";
import { claimRecordOf } from "../claims/claim-record.ts";
import { firstLine } from "../agents/herdr-agents.ts";
import { type Escalation, workspaceIdOf } from "./ci-class-and-spares.ts";
import { CONTEXT_ACTION, TRANSCRIPT_READER, newestTranscriptRead, type LaunchFacts } from "./fyi-delivery-and-limits.ts";
import { claimOrdersPath, instanceCounts } from "./merge-queue-wait.ts";
import { type ClaimedRow, type SpawnClaimer, spawnEnvironment, spawnWorker } from "./pull-request-spawn-orders.ts";
import { SPAWN_CAUSES } from "./exit-and-limits.ts";
import type { AccountLimit } from "../accounts/account-limit-record.types.ts";
import { promptTarget, wakeIdOf } from "./fyi-queue.ts";
import type { RouteKey } from "./release-line-and-seats.ts";
/** The evidence a Haiku-default start moves up on beyond the caps: the flag, and whether a session's transcript ends in a refusal. */
export type HaikuDefaultEvidence = { on?: boolean; refused?: (label: string) => boolean };

/** What {@link performEscalations} needs from the host, every one a seam so the whole of it is tested without one. */
export type EscalationDeps = {
  run: (args: string[]) => string; gh: (args: string[]) => string; post: (args: string[]) => string; ledgerPath: string; worktreesDir: string;
  env?: Record<string, string>; now?: () => number; sleep?: (ms: number) => void; launch?: LaunchFacts; warn?: (line: string) => void;
};

/**
 * THE ROWS WHOSE LATER START MUST BE SONNET, from the record: every row with an `escalation` line. Layered over the tick's routes so that the gate's own respawn of an
 * escalated row (a restart that failed, or a worker that ended later) does not read the row's `tier:haiku` label and start Haiku again -- the label is KEPT, on purpose.
 * @param recordText the claim-orders record's text
 * @param routes the routes the tick chose for each row
 */
export function escalatedRoutes(recordText: string, routes: ReadonlyMap<RouteKey, Routed>): Map<RouteKey, Routed> {
  const layered = new Map(routes);
  recordText.split("\n").filter(Boolean).forEach((line) => layerEscalatedLine(layered, line));
  return layered;
}

function layerEscalatedLine(layered: Map<RouteKey, Routed>, line: string): void {
  try {
    const entry = JSON.parse(line);
    if (entry.kind === ESCALATION_KIND && Number.isInteger(entry.row)) {
      layered.set(entry.row, { route: "sonnet/high", via: "override", why: `escalated off Haiku (#4630): ${entry.reason ?? "a cap was reached"}`, profile: null });
    }
  } catch {
    return;
  }
}

/**
 * THE ESCALATIONS THIS TICK OWES, PERFORMED. Reads the claim-orders record and the live labels, asks {@link escalationsNow}, and restarts each ({@link restartOnSonnet}).
 * One failed restart is a line and not a throw: the escalation is the cheaper half of the tier and must never take the tick's deliveries with it.
 * A restart on Sonnet is a Claude start, so none is made while the account's pause holds; the escalation stays due and is made after it.
 * @param live the labels of the live agents
 * @param deps what the escalation needs from the host
 * @returns one line per escalation, and the labels it restarted: they are working NOW, so no order of this tick is routed to them
 */
export function performEscalations(live: readonly string[], deps: EscalationDeps & { counts?: (label: string) => { turns: number | null; compactions: number | null; } | null; haikuDefault?: HaikuDefaultEvidence; accountPause?: AccountLimit | null; }): { lines: string[]; busied: string[]; } {
  const recorded = claimOrdersRecordOrFailure(deps.ledgerPath);
  if ("failure" in recorded) return { lines: [recorded.failure], busied: [] };
  if (deps.accountPause) return { lines: [], busied: [] };
  return restartEscalations(recorded.text, live, deps);
}

function claimOrdersRecordOrFailure(ledgerPath: string): { text: string; } | { failure: string; } {
  try {
    return { text: claimOrdersText(ledgerPath) };
  } catch (err) {
    return { failure: `escalation: the claim-orders record could not be read (${firstLine(err)}) -- nothing is escalated this tick` };
  }
}

/**
 * The claim-orders record's text; an absent file is an empty record and any other failure propagates.
 * @param ledgerPath the delivery ledger's path
 */
export function claimOrdersText(ledgerPath: string): string {
  try {
    return String(readFileSync(claimOrdersPath(ledgerPath), "utf8"));
  } catch (err: any) {
    if (err?.code === "ENOENT") return "";
    throw err;
  }
}

function restartEscalations(recordText: string, live: readonly string[], deps: Parameters<typeof performEscalations>[1]): { lines: string[]; busied: string[]; } {
  const lines: string[] = [];
  const busied: string[] = [];
  escalationsNow(recordText, live, { counts: deps.counts ?? ((label) => instanceCounts(label)), haikuDefault: deps.haikuDefault }).forEach((escalation) => {
    const { line, restarted } = restartOrReport(escalation, deps);
    lines.push(line);
    if (restarted) busied.push(escalation.session);
  });
  return { lines, busied };
}

function restartOrReport(escalation: Escalation, deps: EscalationDeps): { line: string; restarted: boolean; } {
  try {
    return restartOnSonnet(escalation, deps);
  } catch (err) {
    return { line: `NOT ESCALATED #${escalation.row}: ${firstLine(err)} -- retried next tick`, restarted: false };
  }
}

/**
 * END ONE HAIKU WORKER AND START ITS REPLACEMENT, in the same worktree, under the same address, with the reason in its brief. The order of the steps is the point:
 * the workspace is closed FIRST and a refusal there writes nothing (retried next tick, the escalation still unspent); then the record, so that a restart that fails
 * AFTER it leaves a row the gate's ordinary release-and-respawn brings back on Sonnet ({@link escalatedRoutes}) and not on Haiku again.
 * @param escalation the row, its session and the reason it escalates
 * @param deps what the restart needs from the host
 * @returns the line the tick prints, and whether a process now runs under the label (only then is the label working)
 */
function restartOnSonnet(escalation: Escalation, deps: EscalationDeps): { line: string; restarted: boolean; } {
  const { row, session } = escalation;
  const { run, gh, env = spawnEnvironment() } = deps;
  const id = workspaceIdOf(run, session);
  if (id === null) return notRestarted(`NOT ESCALATED #${row}: \`${session}\` has no single workspace to end -- retried next tick`);
  const closing = closeFailureOf(run, id);
  if (closing !== null) return notRestarted(`NOT ESCALATED #${row}: \`${session}\` (${id}) could not be closed (${firstLine(closing.err)}) -- retried next tick`);
  recordTierEscalation(escalation, deps);
  const claim = escalatedClaim(row, gh);
  const said = announceRestart(escalation, deps);
  return startOnSonnet({ escalation, claim, said, deps, env });
}

function announceRestart(escalation: Escalation, deps: EscalationDeps): string {
  const { row, session, reason } = escalation;
  const said = `\`${session}\` started #${row} on Haiku and ${reason}: restarted on Sonnet/high (#4630), the claim, branch and worktree unchanged.`;
  commentOnRow({ row, said, deps });
  return said;
}

function startOnSonnet({ escalation, claim, said, deps, env }: { escalation: Escalation; claim: ReturnType<typeof escalatedClaim>; said: string; deps: EscalationDeps; env: ReturnType<typeof spawnEnvironment>; }): { line: string; restarted: boolean; } {
  const { row, session } = escalation;
  if (claim === null) return notRestarted(`ESCALATED #${row}: ${said} NOT RESTARTED -- the claim record is unreadable, so the gate's release-and-respawn starts it on Sonnet`);
  const { run, launch, sleep, now = Date.now } = deps;
  const { order, claimer } = escalatedWorkerOf({ escalation, claim, worktreesDir: deps.worktreesDir });
  const spawn = spawnWorker(order, { agents: [], roster: [], run, env, claimer });
  if ("refusal" in spawn) return notRestarted(`ESCALATED #${row}: ${said} NOT RESTARTED -- ${spawn.refusal}; the gate's release-and-respawn starts it on Sonnet`);
  const failure = promptTarget(order, { label: spawn.label, profile: spawn.profile, claimed: spawn.claimed, workspace: spawn.workspace },
    { run, sleep, launch, context: CONTEXT_ACTION.CLEARED, claimer, env, orderId: wakeIdOf(session, now()) });
  return { line: failure === null ? `ESCALATED #${row}: ${said}` : `ESCALATED #${row}: ${said} NOT PROMPTED -- ${failure}`, restarted: true };
}

function escalatedWorkerOf({ escalation, claim, worktreesDir }: { escalation: Escalation; claim: NonNullable<ReturnType<typeof escalatedClaim>>; worktreesDir: string; }) {
  const { row, session, reason } = escalation;
  const claimed: ClaimedRow = { row, branch: claim.branch, worktree: claim.worktree, launchDir: join(worktreesDir, `role-${session}`), restart: { from: session, reason } };
  const claimer: SpawnClaimer = { claim: () => claimed, release: () => "", tier: () => null };
  const order = { session: "engineers", causeKey: `engineers/ready-row-unclaimed/${row}`, cause: SPAWN_CAUSES[0], title: claim.title, as: session, prompt: "" };
  return { order, claimer };
}

function notRestarted(line: string): { line: string; restarted: boolean; } {
  return { line, restarted: false };
}

function closeFailureOf(run: EscalationDeps["run"], id: string): { err: unknown; } | null {
  try {
    run(["--session", "org", "workspace", "close", id]);
    return null;
  } catch (err) {
    return { err };
  }
}

function commentOnRow({ row, said, deps }: { row: number; said: string; deps: Pick<EscalationDeps, "post" | "warn">; }): void {
  try {
    rows().postRowComment({ repo: REPO, row, body: `${said} Decision log: \`use: ${ESCALATION_USE}\`, \`via: none\`.`, run: deps.post });
  } catch (err) {
    deps.warn?.(`escalation: the row comment on #${row} could not be posted (${firstLine(err)})`);
  }
}

/**
 * The row's title and where its claim put the branch and the worktree, or `null` when the row or its claim record cannot be read.
 * @param row the row's number
 * @param gh runs `gh` with the given arguments and returns its output
 */
function escalatedClaim(row: number, gh: (args: string[]) => string): { title: string; branch: string; worktree: string; } | null {
  try {
    const read = rows().titleAndCommentsOf({ repo: REPO, number: row, run: gh });
    return claimOfRead(read.title, read.comments);
  } catch {
    return null;
  }
}

function claimOfRead(title: string, comments: Parameters<typeof claimRecordOf>[0]): { title: string; branch: string; worktree: string; } | null {
  const record = claimRecordOf(comments);
  return record?.branch && record.worktree ? { title, branch: record.branch, worktree: record.worktree } : null;
}

/**
 * THE ESCALATION'S TWO RECORDS, written once the Haiku process is gone and BEFORE anything can fail after it: the `escalation` line in the claim-orders record (what makes
 * this once per row, and what routes any later start of the row to Sonnet), and the decision log's `model-escalation` line, `via: none` because nothing was asked of a
 * provider. A log that cannot be written says so and does not stop the restart, as `decision-provider.ts` does.
 * @param escalation the row, its session and the reason it escalates
 * @param escalation.row the row's number
 * @param escalation.session the session the row started on
 * @param escalation.reason why the row escalates
 * @param deps the ledger path, the clock and the warning writer
 * @param deps.ledgerPath the delivery ledger's path
 * @param deps.now the clock
 * @param deps.warn writes a warning line
 */
function recordTierEscalation({ row, session, reason }: Escalation, { ledgerPath, now = Date.now, warn = (line) => process.stderr.write(`${line}\n`) }: Pick<EscalationDeps, "ledgerPath" | "now" | "warn">) {
  const at = now();
  appendFileSync(claimOrdersPath(ledgerPath), `${JSON.stringify({ kind: ESCALATION_KIND, at, row, session, reason })}\n`);
  const logged = attempt(() => {
    const log = decisionLogPathFrom(ledgerPath);
    mkdirSync(dirname(log), { recursive: true });
    appendFileSync(log, `${JSON.stringify(escalationLogLine({ row, reason, at }))}\n`);
  });
  if (!logged.ok) warn(`escalation: the decision log could not be written for #${row} (${firstLine(logged.error)})`);
}

/**
 * WHICH OF THE LIVE HAIKU STARTS HAVE REACHED A CAP, from the claim-orders record and a read of each one's transcript. Pure given those reads: `counts` is the seam
 * ({@link instanceCounts}), `null` meaning no transcript names the session -- a figure that could not be read, which never escalates.
 * A Haiku start is the default under the `routing.haikuDefault` setting, so it is given more failing heads (`HAIKU_DEFAULT_CI_FAILURES`) before it moves, and a refusal moves it at once.
 * @param recordText the claim-orders record's text
 * @param live the labels of the live agents
 * @param deps the transcript counts and the Haiku-default evidence
 * @param deps.counts the turns and compactions of a session's transcript, or null when no transcript names it
 * @param deps.haikuDefault the evidence a Haiku-default start moves up on
 */
export function escalationsNow(recordText: string, live: readonly string[], { counts, haikuDefault = {} }: { counts: (label: string) => { turns: number | null; compactions: number | null; } | null; haikuDefault?: HaikuDefaultEvidence; }): Escalation[] {
  const caps = haikuDefault.on === true ? { ...DEFAULT_CAPS, ciFailures: HAIKU_DEFAULT_CI_FAILURES } : DEFAULT_CAPS;
  const found: Escalation[] = [];
  for (const { session, row } of haikuStarts(recordText, live)) {
    const escalation = escalationOfStart({ recordText, session, row, counts, haikuDefault, caps });
    if (escalation !== null) found.push(escalation);
  }
  return found;
}

function escalationOfStart({ recordText, session, row, counts, haikuDefault, caps }: { recordText: string; session: string; row: number; counts: (label: string) => { turns: number | null; compactions: number | null; } | null; haikuDefault: HaikuDefaultEvidence; caps: Caps; }): Escalation | null {
  const facts = claimFacts(recordText, row);
  const read = counts(session);
  const verdict = decideEscalation({ model: facts.model, ciFailures: facts.ciFailures, turns: read?.turns ?? null, compactions: read?.compactions ?? null, escalated: facts.escalated }, caps);
  if (verdict.action === "escalate") return { row, session, reason: verdict.reason };
  const isRefusedHaiku = haikuDefault.on === true && !facts.escalated && isHaiku(facts.model) && haikuDefault.refused?.(session) === true;
  return isRefusedHaiku ? { row, session, reason: "it was refused (its latest response ended in a refusal)" } : null;
}

/**
 * A session's newest transcript, read for a refusal: the API's `stop_reason` of `refusal`. `false` is "none seen", and a transcript that cannot be read is no evidence either way.
 * @param label the session's label
 * @param root the directory the transcripts live under
 * @param reader reads a transcript
 * @param reader.readText reads a transcript whole
 * @param reader.readHead reads the start of a transcript
 */
export function instanceRefused(label: string, root: string = join(process.env.HOME ?? "", ".claude", "projects"), reader: { readText: (file: string) => string; readHead: (file: string) => string; } = TRANSCRIPT_READER): boolean {
  return newestTranscriptRead(label, root, { reader, pick: (text) => latestStopReason(text) === "refusal" ? true : null }) === true;
}

/**
 * The `stop_reason` of the LATEST assistant response in a transcript: a refusal earlier in the session, followed by a normal end, is not a refusal now. `null` when none is named.
 * @param text the transcript's text
 */
function latestStopReason(text: string): string | null {
  let latest: string | null = null;
  for (const line of text.split("\n")) {
    const found = /"stop_reason"\s*:\s*"([^"]*)"/.exec(line);
    if (found !== null) latest = found[1];
  }
  return latest;
}
