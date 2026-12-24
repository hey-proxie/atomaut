/**
 * The entries the board reads from docs/board/reported: the gate results, the fleet-hours total and the authored achievements, each with its freshness, and the check that an achievement's cited issue has not closed under it.
 */
import path from "node:path";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { latestVerdictGate } from "../board/board-gates.ts";

export const HOURS_MS = 3600_000;

/** The directory of recorded numbers, with one file per entry rather than one shared JSON file.
 *
 * Concurrent recorders that agree still conflicted textually in git, so each entry is its own file. Entries
 * are named by their own identity, never by position, because inserting one entry would re-label every
 * entry after it.
 */
const REPORTED_DIR = "docs/board/reported";

/** The subdirectories that hold entries, declared once and exported, so that a new kind is added in one place.
 */
export const REPORTED_KINDS = ["gates", "achievements"];

/**
 * Asks whether the world moved under an authored achievement, the one section of the board that no gate
 * computes and so the one nothing re-checks. It does not judge the claim, which cannot be judged; it asks only
 * whether an issue the entry cites closed after the entry was last affirmed.
 *
 * A closed issue is the normal end of a finished achievement, so a closed reference alone is no finding.
 * `affirmed` is a field that carries why the claim still stands, not a boolean, so the guard cannot be cleared
 * without a reason. An issue the listing did not carry is unknown, not open, and gets its own finding, because
 * reporting it as closed would refuse an edition over a paging limit.
 *
 * @param input the achievements to check, and the state of the issues they cite
 * @param input.achievements the authored entries, each with its issue, its `at` time and its claim
 * @param input.issueState each cited issue's state and closing time, keyed by issue number
 * @param input.now the time to judge an entry's age against, in milliseconds
 * @param input.staleAfterHours how old an entry may be before it is refused
 */
export function achievementsWhoseWorldMoved({ achievements, issueState, now = Date.now(),
  staleAfterHours = 24 }: {
        achievements: any[]; issueState: Record<string, { state: string; closedAt?: string | null; }>;
        now?: number; staleAfterHours?: number;
    }): { index: number; claim: string; why: string; }[] {
  const findings: AchievementFinding[] = [];
  achievements.forEach((entry, index) => {
    findings.push(...findingsForEntry({ entry, index, issueState, now, staleAfterHours }));
  });
  return findings;
}

type AchievementEntry = { issue?: unknown; at: string; boardClaim?: unknown; claim?: unknown; affirmed?: unknown; };

type AchievementFinding = { index: number; claim: string; why: string; };

type IssueState = { state: string; closedAt?: string | null; };

function findingsForEntry({ entry, index, issueState, now, staleAfterHours }: { entry: AchievementEntry; index: number; issueState: Record<string, IssueState>; now: number; staleAfterHours: number; }): AchievementFinding[] {
  const claim = String(entry.boardClaim ?? entry.claim ?? "(no claim text)").slice(0, 90);
  const affirmed = affirmedOf(entry);
  const state: IssueState | undefined = issueState[String(entry.issue)];
  const worldFinding = unlistedIssueFinding({ entry, index, claim, state }) ?? movedFinding({ entry, index, claim, state });
  const ageFinding = staleFinding({ entry, index, claim, affirmed, now, staleAfterHours });
  return [worldFinding, ageFinding].filter((finding): finding is AchievementFinding => finding !== null);
}

function unlistedIssueFinding({ entry, index, claim, state }: { entry: AchievementEntry; index: number; claim: string; state: IssueState | undefined; }): AchievementFinding | null {
  if (entry.issue === undefined || state !== undefined) return null;
  return { index, claim,
    why: `cites issue #${entry.issue}, which the issue listing did not carry -- so whether it is `
      + "still open COULD NOT BE ASKED. Widen the listing or check by hand; do not assume." };
}

function movedFinding({ entry, index, claim, state }: { entry: AchievementEntry; index: number; claim: string; state: IssueState | undefined; }): AchievementFinding | null {
  if (state === undefined || !closedAfterAffirmed(entry, state)) return null;
  return { index, claim,
    why: `cites issue #${entry.issue}, which closed at ${state.closedAt} -- AFTER this entry was last `
      + `affirmed (${entry.at}). The claim may still be true, and a closed issue is the normal end of `
      + "a finished achievement: this does not judge either. What it says is that the world moved "
      + "under the sentence and nobody has looked since. Re-affirm it by updating `at`, or add an "
      + "`affirmed` field saying why it still stands, or retire the entry." };
}

function closedAfterAffirmed(entry: AchievementEntry, state: IssueState): boolean {
  return state.state === "CLOSED" && !affirmedOf(entry) && Date.parse(entry.at) < Date.parse(state.closedAt ?? "");
}

function staleFinding({ entry, index, claim, affirmed, now, staleAfterHours }: { entry: AchievementEntry; index: number; claim: string; affirmed: boolean; now: number; staleAfterHours: number; }): AchievementFinding | null {
  const ageHours = (now - Date.parse(entry.at)) / HOURS_MS;
  if (!(Number.isFinite(ageHours) && ageHours > staleAfterHours && !affirmed)) return null;
  return { index, claim,
    why: `was reported ${ageHours.toFixed(0)}h ago, past the ${staleAfterHours}h freshness this file `
      + "already declares for a gate result. Same rule, same reason: a number nobody has re-read is "
      + "not a current one." };
}

/**
 * A gate result and the fleet-hours total cannot be read from GitHub or git, so they come from docs/board/reported/,
 * where the agent that ran the command records its verbatim output, who ran it and when.
 *
 * An entry that is absent or older than staleAfterHours is printed as "not reported since <date>", never omitted
 * and never estimated. Every gate is returned, not only the newest, because prose written from the newest alone
 * goes stale as soon as the next gate lands.
 */
export function reported() {
  const metaPath = path.join(HOME_CHECKOUT, REPORTED_DIR, "meta.json");
  const raw = { ...(existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, "utf8")) : {}),
    ...Object.fromEntries(REPORTED_KINDS.map((kind) => [kind, readEntries(kind)])) };
  const staleMs = (raw.staleAfterHours ?? 24) * HOURS_MS;
  const fresh = (entry: any) => Date.now() - Date.parse(entry.at) < staleMs;
  const gates = (raw.gates ?? []).filter((g: any) => g.at && Number.isFinite(Date.parse(g.at)));
  const latest = latestVerdictGate(gates);
  return { latestGate: latest, gateIsFresh: latest ? fresh(latest) : false, fleetHours: raw.fleetHours,
    gates, achievements: raw.achievements ?? [] };
}

/**
 * Ordered by an explicit sparse order key, never by filename or date, because the authored order is not
 * chronological and the document renders in it.
 *
 * The key is spaced by tens, so an entry inserted between two picks a value between them and re-labels nothing.
 *
 * @param kind the subdirectory of REPORTED_DIR to read
 */
function readEntries(kind: string) {
  const dir = path.join(HOME_CHECKOUT, REPORTED_DIR, kind);
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir).filter((f) => f.endsWith(".json"))
    .map((f) => ({ file: f, body: JSON.parse(readFileSync(path.join(dir, f), "utf8")) }));
  return entries
    .sort((a, b) => (a.body.order ?? Infinity) - (b.body.order ?? Infinity)
      || a.file.localeCompare(b.file))
    .map((e) => e.body);
}


function affirmedOf(entry: AchievementEntry): boolean {
  return typeof entry.affirmed === "string" && entry.affirmed.trim().length > 20;
}
