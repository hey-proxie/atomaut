import { realpathSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readHostConfig } from "../host/host-config.ts";
import { askProvider, freshState } from "../routes/triage-provider.ts";
import type { Label, ProviderQuestion, TriageDeps } from "../routes/triage-provider.types.ts";
import { LABELS, loadLabels, NO_CAUSE, renderScore, scoreTriage } from "./triage-sample.ts";

/** The ceiling on requests at once: a sheet of 100 rows is read in ten waves, not a hundred sockets. */
export const MAX_IN_FLIGHT = 10;
const QUESTION_NAME = "label";
const INSTRUCTIONS = `Each event is one wake of a manager seat in an agent organisation: the session woken, the cause of the wake, its cause key and what the wake cost. Label the wake as one of: ${LABELS.join(" | ")}.`;

type Sheet = ReturnType<typeof loadLabels>;
type SheetRow = Sheet["rows"][number];

/**
 * One row's reading. `label` is what is WRITTEN; `asked` is what Jev said (null when it was not asked or did not answer), and `confidence` is Jev's, null when it gave none.
 * `outcome` says why the label is what it is: `kept` (at or over the threshold), `under` (a label under it, written `wake`), `failed` (no usable answer) or `no-cause` (not asked).
 * The file keeps `asked`, so the threshold can be re-read from it without a second run.
 */
export type Reading = { position: number; label: Label; asked: Label | null; confidence: number | null; outcome: "kept" | "under" | "failed" | "no-cause"; reason: string };
/** What the run cost, as the API reported it. `unreported` counts replies that carried no `usage`, so a total over fewer replies is not read as a total over all of them. */
export type Usage = { requests: number; inputTokens: number; outputTokens: number; unreported: number };
type ReportedTokens = { input: number; output: number; } | undefined;

const isLabel = (value: unknown): value is Label => typeof value === "string" && (LABELS as readonly string[]).includes(value);
const hasCause = (row: SheetRow): boolean => typeof row.cause === "string" && row.cause !== "" && row.cause !== NO_CAUSE;
const wakeWith = ({ row, outcome, reason, rest = {} }: { row: SheetRow; outcome: Reading["outcome"]; reason: string; rest?: Partial<Reading>; }): Reading => ({ position: row.position, label: "wake", asked: null, confidence: null, outcome, reason, ...rest });

/**
 * The confidence a label needs: the flag, else the host's own declaration (`minConfidence` of its `triage` block, which the host reader defaults to 0.9).
 * @param flag the `--threshold` as parsed, or null when it was not given
 * @param host the host's `triage` block, which declares the `jev` provider and its `minConfidence`
 * @param host.provider the triage provider the host declares, always `jev`
 * @param host.minConfidence the confidence a label needs when no flag is given
 */
export const thresholdFor = (flag: number | null, host: { provider: "jev"; minConfidence: number; }): number => flag ?? host.minConfidence;

async function main() {
  try {
    await scoreAndWrite(parseArgs(process.argv.slice(2)));
  } catch (error) {
    process.stderr.write(`triage-jev: ${Error.isError(error) ? error.message : String(error)}\nusage: node src/trace/triage-jev.ts --out <predictions.json> [--threshold <0..1>] [--input <sheet.json>] [--host <host.json>]\n`);
    process.exitCode = 1;
  }
}

async function scoreAndWrite(commandArguments: ReturnType<typeof parseArgs>) {
  const host = commandArguments.host === null ? readHostConfig() : readHostConfig(commandArguments.host);
  if (host.triage?.provider !== "jev") throw new Error("the host declares no `jev` triage provider, so there is nobody to ask: no request was made and no file was written");
  const sheet = commandArguments.input === null ? loadLabels() : loadLabels(pathToFileURL(commandArguments.input));
  const threshold = thresholdFor(commandArguments.threshold, host.triage);
  const { readings, usage } = await scoreSheet({ sheet, deps: { host }, threshold });
  writeFileSync(commandArguments.out, `${JSON.stringify(readings, null, 2)}\n`);
  process.stdout.write(`${renderRun({ sheet, readings, usage, threshold })}\npredictions written to ${commandArguments.out}\n`);
  failWhenNothingWasRead(readings);
}

/**
 * A run in which nothing that was asked came back readable (a key that cannot be read, a dead API) wrote 100 `wake`s and measured nothing: it must not look like a result.
 * @param readings one reading per sheet row, as the run wrote them
 */
function failWhenNothingWasRead(readings: Awaited<ReturnType<typeof scoreSheet>>["readings"]) {
  const asked = readings.filter((r) => r.outcome !== "no-cause");
  if (asked.length > 0 && asked.every((r) => r.outcome === "failed")) process.exitCode = 1;
}

export function parseArgs(argv: string[]): { input: string | null; out: string; threshold: number | null; host: string | null; } {
  const flags = new Map<string, string>();
  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex += 2) flags.set(...flagPair(argv[argumentIndex], argv[argumentIndex + 1]));
  if (!flags.has("out")) throw new Error("--out <predictions.json> is required: the predictions file is the product");
  return { input: flags.get("input") ?? null, out: flags.get("out") as string, threshold: flags.has("threshold") ? parseThreshold(flags.get("threshold") as string) : null, host: flags.get("host") ?? null };
}

function flagPair(flag: string, value: string | undefined): [string, string] {
  if (!["--input", "--out", "--threshold", "--host"].includes(flag)) throw new Error(`unexpected argument ${flag}`);
  if (value === undefined || value.startsWith("--")) throw new Error(`${flag} takes a value`);
  return [flag.slice(2), value];
}

/**
 * @param text the value of `--threshold`, as typed
 * @returns the `--threshold` as a number from 0 to 1
 */
export function parseThreshold(text: string): number {
  const value = text.trim() === "" ? NaN : Number(text);
  if (!(value >= 0 && value <= 1)) throw new Error(`--threshold takes a number from 0 to 1, got ${JSON.stringify(text)}`);
  return value;
}

/**
 * The request figures and the score (the unmodified #4183 scorer's own), as the text a row's Done-when posts.
 * @param run the sheet, readings, request figures and threshold of one run
 * @param run.sheet the sheet the readings were scored against
 * @param run.readings one reading per sheet row
 * @param run.usage what the requests cost, as the API reported it
 * @param run.threshold the confidence a label needed to be kept
 */
export function renderRun({ sheet, readings, usage, threshold }: { sheet: Sheet; readings: Reading[]; usage: Usage; threshold: number; }): string {
  const asked = readings.filter((r) => r.outcome !== "no-cause").length;
  const failed = readings.filter((r) => r.outcome === "failed").length;
  return [
    `threshold ${threshold}: ${readings.length} rows, ${asked} asked (a row with no cause is not), ${failed} of them not read (written wake)`,
    routedLine(sheet, readings),
    usageLine(usage),
    "", renderScore(scoreTriage(sheet.rows, readings)),
  ].join("\n");
}

function routedLine(sheet: Sheet, readings: Reading[]) {
  const routedAway = readings.filter((r) => r.label !== "wake").length;
  const readable = sheet.rows.filter((row) => !row.excluded).length;
  const routedReadable = readings.filter((r, index) => r.label !== "wake" && !sheet.rows[index].excluded).length;
  return `routed away from the managers: ${routedAway} of ${readings.length}, ${routedReadable} of the ${readable} readable rows`;
}

function usageLine(usage: Usage) {
  return `requests ${usage.requests}, input tokens ${usage.inputTokens}, output tokens ${usage.outputTokens}${usage.unreported > 0 ? ` (${usage.unreported} repl${usage.unreported === 1 ? "y" : "ies"} reported no usage: a floor)` : ""}`;
}

/**
 * Score every row of the sheet. Never throws for a provider's sake: a row whose request failed is `wake` with the reason, and the run finishes.
 * A row is never routed away on a guess. Jev is sent only the printed columns, since no order text exists on the sheet.
 * @param seams the sheet, the provider's dependencies, the confidence a label needs and how many requests may be in flight
 * @param seams.sheet the sheet whose rows are scored
 * @param seams.deps the provider's dependencies, whose `fetch` is counted
 * @param seams.threshold the confidence a label needs to be kept; below it (strictly) the row is `wake`
 * @param [seams.concurrency] how many requests may be in flight (the row's ceiling is {@link MAX_IN_FLIGHT}; a test passes more to show its counter notices)
 */
export async function scoreSheet({ sheet, deps, threshold, concurrency = MAX_IN_FLIGHT }: { sheet: Sheet; deps: TriageDeps; threshold: number; concurrency?: number; }): Promise<{ readings: Reading[]; usage: Usage; }> {
  const { fetch: countedFetch, usage } = counting(deps.fetch ?? fetch);
  const counted = { ...deps, fetch: countedFetch, state: deps.state ?? freshState() };
  const questions = { [QUESTION_NAME]: questionFor(sheet.definitions) };
  return { readings: await pooled(sheet.rows, concurrency, (row) => readRow({ row, counted, questions, threshold })), usage };
}

async function readRow({ row, counted, questions, threshold }: { row: SheetRow; counted: TriageDeps; questions: Readonly<Record<string, ProviderQuestion>>; threshold: number; }): Promise<Reading> {
  if (!hasCause(row)) return wakeWith({ row, outcome: "no-cause", reason: "the row has no cause, and a row that cannot be read is never routed" });
  const state = { session: row.session, cause: row.cause, causeKey: row.causeKey, cost: row.cost };
  const reply = await askProvider({ state, questions }, counted);
  if ("failed" in reply) return wakeWith({ row, outcome: "failed", reason: `the provider did not answer: ${reply.failed}` });
  const answer = readLabel(reply.answers[QUESTION_NAME]);
  if (answer === undefined) return wakeWith({ row, outcome: "failed", reason: "the API's answer was not a label with a confidence" });
  if (answer.confidence < threshold) return wakeWith({ row, outcome: "under", reason: `${answer.asked} at ${answer.confidence}, under the threshold ${threshold}`, rest: answer });
  return { position: row.position, label: answer.asked, asked: answer.asked, confidence: answer.confidence, outcome: "kept", reason: `${answer.asked} at ${answer.confidence}` };
}

/**
 * The question as the provider is given it: the fixture's definitions are the `criteria`, so the labeller's own words are what the model chooses between.
 * @param definitions the fixture's definition of each label
 */
function questionFor(definitions: Sheet["definitions"]): ProviderQuestion {
  return { type: "choice", instructions: INSTRUCTIONS, criteria: Object.fromEntries(LABELS.map((label) => [label, definitions[label]])) };
}

/**
 * Jev's reading of one answer, or why it is not one: a label this sheet allows and a confidence from 0 to 1.
 * @param raw the answer Jev gave to the question, as the reply carries it
 */
function readLabel(raw: unknown): { asked: Label; confidence: number } | undefined {
  const { choice, confidence } = (typeof raw === "object" && raw !== null ? raw : {}) as { choice?: unknown; confidence?: unknown };
  const isMalformedChoice = !isLabel(choice) || typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1);
  if (isMalformedChoice) return undefined;
  return { asked: choice, confidence };
}

/**
 * The seam's `fetch`, wrapped to count: it adds to the `usage` it returns beside it and hands the seam a reply that still has only what the seam reads (`ok`, `status`, `json`). It is a count and never a second
 * client: the request, its header and its timeout are the seam's, and the key is in none of what is kept here.
 * @param fetchFn the seam's `fetch`, which each request is sent through
 */
function counting(fetchFn: typeof fetch): { fetch: typeof fetch; usage: Usage; } {
  const { usage, tally } = tokenTally();
  return { fetch: (async (url: string, init: RequestInit) => {
    usage.requests += 1;
    const response = await fetchFn(url, init);
    return { ok: response.ok, status: response.status, json: countedJson(response, tally) } as Response;
  }) as typeof fetch, usage };
}

function tokenTally(): { usage: Usage; tally: (tokens: ReportedTokens) => void } {
  const usage: Usage = { requests: 0, inputTokens: 0, outputTokens: 0, unreported: 0 };
  const tally = (tokens: ReportedTokens) => {
    if (tokens === undefined) usage.unreported += 1;
    else {
      usage.inputTokens += tokens.input;
      usage.outputTokens += tokens.output;
    }
  };
  return { usage, tally };
}

function countedJson(response: Response, tally: (tokens: ReportedTokens) => void) {
  return async () => {
    const body = await response.json();
    tally(reportedTokens(body));
    return body;
  };
}

function reportedTokens(body: unknown): ReportedTokens {
  const reported = (body as { usage?: { input_tokens?: unknown; output_tokens?: unknown } } | null)?.usage;
  const [input, output] = [tokenCountOf(reported?.input_tokens), tokenCountOf(reported?.output_tokens)];
  return input === undefined || output === undefined ? undefined : { input, output };
}

function tokenCountOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Run `work` over `items` with at most `limit` in flight; results come back in the items' order.
 * @param items the values `work` is run over
 * @param limit how many runs may be in flight at once
 * @param work the run for one item
 */
async function pooled<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const at = next++;
      out[at] = await work(items[at]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
