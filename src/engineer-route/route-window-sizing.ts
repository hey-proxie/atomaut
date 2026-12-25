/**
 * The context window a route starts with: the Region's own size first, then the provider's `score` and `subsystems` answers one rung either way, read only while the window switch is on. The model's ceiling has the last word, in the caller.
 */
import { readFileSync } from "node:fs";
import type { Answer } from "../decisions/decision-provider.types.ts";
import { readSwitches } from "../decisions/decision-provider.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { printDiagnostic, processState } from "../routes/triage-provider.ts";
import { AUTOCOMPACT_WINDOW_TOKENS, MIN_WORKING_ROOM_TOKENS, ordinaryTierProfile, SONNET_WINDOW_RUNGS, type TierProfile } from "../worker-profile.ts";
import { regionSize } from "./route-row-reading.ts";
import type { Answers, Provided, Routed, RouteDependencies, RouteRow } from "./route-shapes.types.ts";
import type { Sizing, WindowSize } from "./route-window-sizing.types.ts";

/**
 * THE WINDOW. A route sets the context window as well as the model and effort, because a row that touches many files compacts mid-edit in the ordinary one. It is sized in two steps:
 * {@link fallbackWindow} from the Region alone (always, so no provider is needed), then {@link adjustWindow} by the provider's `score` and `subsystems` answers, one rung either way.
 */

/** One large module read costs about this many tokens: layer-edges.mjs ~11k and ADR 0040 ~16k (the figures `worker-profile.ts` measured), at the middle. */
const FILE_READ_TOKENS = 12_000;
/** The files the ordinary window's working room reads ONCE: a row naming this many cannot be read and then edited inside it without a compaction between. */
export const LARGE_ROW_FILES = Math.floor(MIN_WORKING_ROOM_TOKENS / FILE_READ_TOKENS);
/** Twice that: each file read once to understand it and again around the edits. */
export const LARGEST_ROW_FILES = LARGE_ROW_FILES * 2;
/** Two repositories mean two checkouts' layouts and conventions held at once, whatever the file count; three is the widest row there is. */
const MULTI_REPOSITORIES = 2;
const LARGEST_REPOSITORIES = 3;
/** The provider's complexity `score` from which a row is larger than its Region says ("a change that touches how two modules agree") and up to which it is smaller ("a few stated edits"). */
const LARGER_SCORE = 4;
const SMALLER_SCORE = 2;
/** The key in `.agent-org/decisions.json` that lets the provider's answers move the window. The router's own `model-routing` key is what lets it be ASKED. */
const WINDOW_SWITCH = "model-routing-window";
const TOKENS_PER_K = 1_000;

export const windowLabel = (tokens: number): string => `${Math.round(tokens / TOKENS_PER_K)}k`;

export function sizeOf(row: RouteRow, provided: Provided | null, dependencies: RouteDependencies): Sizing {
  const base = fallbackWindow(row.body);
  if (provided === null || !isWindowSwitchOn(dependencies)) return { ...base, provider: false };
  const tokens = adjustWindow(base.tokens, provided.answers);
  const held = (["score", "subsystems"] as const).filter((name) => provided.answers[name] === null).map((name) => `${name}: ${provided.notGiven[name] ?? "no reason"}`);
  const moved = tokens === base.tokens ? `kept it at ${windowLabel(tokens)}` : `${tokens > base.tokens ? "raised" : "lowered"} it from ${windowLabel(base.tokens)}`;
  const heldText = held.length === 0 ? "" : ` (not given, so left out: ${held.join("; ")})`;
  return { tokens, basis: `${base.basis}; the provider's answers ${moved}${heldText}`, provider: true };
}

/**
 * WITH NO PROVIDER: the ordinary window for a row under {@link LARGE_ROW_FILES} files and {@link MULTI_REPOSITORIES} repositories, the next rung from either, the largest from {@link LARGEST_ROW_FILES} or {@link LARGEST_REPOSITORIES}.
 * @param body the row's body text
 */
export function fallbackWindow(body: string): WindowSize {
  const { files, repositories } = regionSize(body);
  const [ordinaryRung, largeRung, largestRung] = SONNET_WINDOW_RUNGS;
  const isLargest = files >= LARGEST_ROW_FILES || repositories >= LARGEST_REPOSITORIES;
  const isLarge = files >= LARGE_ROW_FILES || repositories >= MULTI_REPOSITORIES;
  return { tokens: isLargest ? largestRung : (isLarge ? largeRung : ordinaryRung), basis: `the Region names files=${files} repositories=${repositories}` };
}

function isWindowSwitchOn(dependencies: RouteDependencies): boolean {
  const switches = dependencies.switches ?? (dependencies.switchesPath === undefined ? {} : readSwitches(dependencies.switchesPath, { diagnostic: dependencies.diagnostic ?? printDiagnostic, state: dependencies.state ?? processState, read: dependencies.read ?? readFileSync }));
  return (switches as Record<string, boolean | undefined>)[WINDOW_SWITCH] === true;
}

/**
 * THE PROVIDER'S READING OF A SIZE, PURE. One rung UP when either answer says the row is larger (`subsystems` yes, or a score of at least {@link LARGER_SCORE}); one rung DOWN only
 * when BOTH are given and say smaller, because a compaction mid-edit costs more than the rung does. An answer that was not given (`null`) counts for nothing in either direction.
 * @param tokens the window the Region gives
 * @param answers the provider's answers
 * @param answers.score the complexity score, when it was given
 * @param answers.subsystems whether the row spans interacting modules, when it was given
 */
function adjustWindow(tokens: number, { score, subsystems }: Pick<Answers, "score" | "subsystems">): number {
  const isLarger = subsystems === true || (score !== null && score >= LARGER_SCORE);
  const isSmaller = subsystems === false && score !== null && score <= SMALLER_SCORE;
  const at = Math.max(0, SONNET_WINDOW_RUNGS.indexOf(tokens));
  const moved = Math.min(Math.max(at + (isLarger ? 1 : (isSmaller ? -1 : 0)), 0), SONNET_WINDOW_RUNGS.length - 1);
  return SONNET_WINDOW_RUNGS[moved];
}

/**
 * THE `--autocompact` WINDOW A ROUTE'S START GETS (#4738), read off its profile: no profile is the ordinary one, at {@link AUTOCOMPACT_WINDOW_TOKENS}.
 * @param routed the route whose window is read
 * @param routed.profile its profile, when it has one
 */
export const windowOf = ({ profile }: Pick<Routed, "profile">): number => profile?.autocompactWindow ?? AUTOCOMPACT_WINDOW_TOKENS;

/**
 * The route's profile at `tokens`: a profile it already has with the window set, or for the ordinary route no profile at all while the window is the ordinary one (byte-identical to before).
 * @param routed the route whose profile is set
 * @param tokens the window it is set to
 */
export function profileAt(routed: Routed, tokens: number): TierProfile | null {
  if (routed.profile !== null) return { ...routed.profile, autocompactWindow: tokens };
  if (tokens === AUTOCOMPACT_WINDOW_TOKENS) return null;
  return ordinaryTierProfile({ autocompactWindow: tokens, why: `the ordinary profile at a ${windowLabel(tokens)} window (${homeProjectDeclaration().tracker[0].repo}#4738)` });
}

const asBool = (value: unknown): boolean | null => (value === "yes" ? true : (value === "no" ? false : null));

/**
 * THE WINDOW'S ANSWERS (unchanged by #4875): the values given at or over the floor, and why each one that was not given was not. The confidence floor applies to the window and every
 * other use, not to the route.
 * @param raw the provider's answers, by question
 */
export function windowAnswers(raw: Record<string, Answer>): Provided {
  const given = (name: keyof Answers) => (raw[name].fellBack ? null : raw[name].value);
  const answers: Answers = { mechanical: asBool(given("mechanical")), subsystems: asBool(given("subsystems")), debugging: asBool(given("debugging")),
    score: typeof given("score") === "number" ? (given("score") as number) : null };
  const notGiven = Object.entries(raw).filter(([, a]) => a.fellBack).map(([name, a]) => [name, a.reason ?? "no reason"]);
  return { answers, notGiven: Object.fromEntries(notGiven) };
}
