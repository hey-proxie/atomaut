/**
 * The provider's answers remembered beside the decision log, so a row whose text was already asked is not asked again. A memory that cannot be read or written costs a call, never a route.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Decision, Question } from "../decisions/decision-provider.types.ts";
import { decide } from "../decisions/decision-provider.ts";
import { printDiagnostic } from "../routes/triage-provider.ts";
import { routeState } from "./route-row-reading.ts";
import { idOf, jsonOrNothing } from "./route-shapes.ts";
import type { RouteDependencies, RouteRow } from "./route-shapes.types.ts";
import type { DecideOnceResult, Remembered } from "./route-memory.types.ts";

/** The line a start writes when it reused a remembered provider answer (#4990): the route is the earlier start's line, and this start asked nobody. */
export const REUSED_LINE = "route reused";

/** One line per provider answer, beside the decision log: the key of what the provider was shown, and the answer it gave. */
const ROUTE_MEMORY_FILE = "route-memory.jsonl";

/**
 * WHAT THE PROVIDER WAS SHOWN, hashed (#4990): the row's id, title, body and labels, and the questions as they were posted. A changed Region, label or guidance is another key and asks
 * again; `routeState` is not hashed alone, because it clips the body and a change past the clip would then be read as the same row.
 * @param row the row whose text is hashed
 * @param questions the questions as they are posted
 */
const askedKey = (row: RouteRow, questions: unknown): string =>
  createHash("sha256").update(JSON.stringify({ id: idOf(row), title: row.title, body: row.body, labels: [...row.labels], questions })).digest("hex");

/**
 * Where the memory is: beside the decision log, as the cost guard's ledger is. No log, no memory: a start with nowhere to remember asks every time.
 * @param dependencies the decision log path, which the memory sits beside
 */
const memoryPathOf = (dependencies: Pick<RouteDependencies, "logPath">): string | undefined => (dependencies.logPath === undefined ? undefined : join(dirname(dependencies.logPath), ROUTE_MEMORY_FILE));

/**
 * THE PROVIDER ASKED ONCE PER ROW BODY (#4990). A start whose key matches a remembered provider answer reuses it and asks nothing. Any other start asks through `decide`, and only an
 * answer the provider gave is remembered: a fallback is not, so the next start asks again. `reused` tells the caller the route is an earlier start's. The provider is asked through
 * `decide`, so there is one client, one switch and one log.
 * @param row the row being routed
 * @param questions the questions to ask
 * @param dependencies the decision, log and clock dependencies
 */
export async function decideOnce(row: RouteRow, questions: Readonly<Record<string, Question>>, dependencies: RouteDependencies): Promise<DecideOnceResult> {
  const key = askedKey(row, questions);
  const remembered = rememberedDecision(key, dependencies);
  if (remembered !== null) return { decision: remembered, reused: true };
  const decision = await decide("model-routing", { state: routeState(row), questions, deps: { ...dependencies, id: idOf(row) } });
  if (decision.via === "jev") rememberDecision(key, decision, dependencies);
  return { decision, reused: false };
}

/**
 * The provider's answer remembered for this key, or `null`. A memory that cannot be read is `null` and says so: the start asks, which costs a call and never a route.
 * @param key the key of what the provider was shown
 * @param dependencies the decision, log and clock dependencies
 */
function rememberedDecision(key: string, dependencies: RouteDependencies): Decision | null {
  const path = memoryPathOf(dependencies);
  if (path === undefined || !existsSync(path)) return null;
  return readRemembered(path, key, dependencies);
}

function readRemembered(path: string, key: string, dependencies: RouteDependencies): Decision | null {
  try {
    const lines = String((dependencies.read ?? readFileSync)(path, "utf8")).split("\n").filter((line) => line !== "").map(jsonOrNothing) as (Partial<Remembered> | undefined)[];
    return lines.findLast((line) => line?.key === key)?.decision ?? null;
  } catch (error) {
    (dependencies.diagnostic ?? printDiagnostic)(`atomaut: engineer-route: the route memory could not be read (${Error.isError(error) ? error.message : String(error)}), so the route is asked again`);
    return null;
  }
}

/**
 * Remembers a provider answer under its key. A memory that cannot be written costs the next start a call, so it is said, and never thrown.
 * @param key the key of what the provider was shown
 * @param decision the provider's answer
 * @param dependencies the decision, log and clock dependencies
 */
function rememberDecision(key: string, decision: Decision, dependencies: RouteDependencies): void {
  const path = memoryPathOf(dependencies);
  if (path !== undefined) writeRemembered(path, { key, decision }, dependencies);
}

function writeRemembered(path: string, remembered: Remembered, dependencies: RouteDependencies): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(remembered)}\n`);
  } catch (error) {
    (dependencies.diagnostic ?? printDiagnostic)(`atomaut: engineer-route: the route could not be remembered (${Error.isError(error) ? error.message : String(error)}), so the next start asks again`);
  }
}