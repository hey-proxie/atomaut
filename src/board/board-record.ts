// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: write an achievement record, refusing when it would displace one — #577
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import path from "node:path";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { bodyCapRefusal, document } from "./board-document.ts";
import { collect, reported } from "./board-data.ts";

const ROOT = path.resolve(path.dirname(realpathSync(new URL(import.meta.url).pathname)), "..", "..");
const ACHIEVEMENTS_DIR = "docs/board/reported/achievements";

/** The fields a record cannot be written without. `order` and `boardClaim` are optional by design:
 * `board-data.ts` already defaults an absent `order` to the end and falls back to `claim`. */
const REQUIRED_FIELDS = ["claim", "evidence", "issue", "reportedBy", "at"];

/** How far apart assigned `order` values sit. `board-data.ts`'s own comment: spacing by tens means
 * inserting between two entries picks a value between them and re-labels nothing. */
const ORDER_STEP = 10;

/**
 * Runs the refusal before the file exists, because a refusal that arrives after the merge cannot stop the merge. It writes nothing when it refuses: an exit code cannot tell "refused" from "wrote and then complained", and the second leaves the trunk as red as before.
 */
function main() {
  refuseUnknownFlags(["--from="], { entry: import.meta.url, command: "board-record" });
  const outcome = recordDraft(process.argv.slice(2));
  if ("failure" in outcome) {
    refuse(outcome.failure, outcome.exitCode);
    return;
  }
  process.stdout.write(`board:record wrote ${path.relative(ROOT, outcome.file)} at order ${outcome.order}\n`
    + "The body still fits with it. Commit it with the change it describes.\n");
}

function refuse(message: string, exitCode: number): void {
  process.stderr.write(message);
  process.exitCode = exitCode;
}

function recordDraft(argv: string[]): { file: string; order: unknown; } | { failure: string; exitCode: number; } {
  const loaded = loadDraft(argv);
  if ("failure" in loaded) return loaded;
  const dir = path.join(ROOT, ACHIEVEMENTS_DIR);
  const records = existingRecords(dir);
  const refusal = refusalForDraft({ draft: loaded.draft, capRefusal: bodyCapRefusal, board: boardOf(loaded.draft), records });
  if (refusal) return { failure: `${refusal}\n`, exitCode: 5 };
  return writeRecord(loaded.draft, dir, records);
}

function boardOf(draft: unknown): RefusalInput["board"] {
  return { data: boardWithDraft(draft), render: (d) => document(d, { text: "placeholder for measurement" }) };
}

function loadDraft(argv: string[]): { draft: unknown; } | { failure: string; exitCode: number; } {
  const from = argv.find((a) => a.startsWith("--from="))?.slice("--from=".length);
  if (!from) {
    return { failure: usage(), exitCode: 2 };
  }
  if (!existsSync(from)) {
    return { failure: `board:record: no such draft: ${from}\n`, exitCode: 2 };
  }
  return readDraft(from);
}

function readDraft(from: string): { draft: unknown; } | { failure: string; exitCode: number; } {
  const parsed = parseDraft(from);
  if ("error" in parsed) {
    return { failure: `board:record: ${from} is not JSON -- ${parsed.error}\n`, exitCode: 2 };
  }
  return { draft: parsed.draft };
}

function parseDraft(from: string): { draft: unknown; } | { error: string; } {
  try {
    return { draft: JSON.parse(readFileSync(from, "utf8")) };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

function usage() {
  return "Usage:\n"
    + "  pnpm run board:record --from=<draft.json>   validate, check the body cap, then write it\n"
    + "\nThe draft is the record you intend to add, in the shape `docs/board/reported/achievements/`\n"
    + "already holds: claim, boardClaim, evidence, issue, reportedBy, at, order. It is written into that\n"
    + "directory only if the body still fits with it; otherwise nothing is written and the refusal names\n"
    + "which achievements to consider retiring, oldest first.\n";
}

/**
 * Writes the record, ONLY after the refusal has come back `null`. A draft's `order` is assigned here, not required of the author: a draft with no `order` gets the next free value, and `refusalForDraft` has already refused a taken one.
 * @param draft the record to write
 * @param dir the directory the record is written into
 * @param [records] the records already on disk, for assigning a free `order`
 * @returns the path written and the order it landed on
 */
export function writeRecord(draft: any, dir: string, records: { order: unknown; }[] = []): { file: string; order: unknown; } {
  const body = draft.order === undefined ? { ...draft, order: nextFreeOrder(records) } : draft;
  const file = path.join(dir, recordFilename(body));
  writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
  return { file, order: body.order };
}

/**
 * Pure: the file this record lands in. Deterministic from the issue number and the claim, so writing the
 * same record twice is visibly the same file rather than a second copy with a different name — the
 * duplicate-record shape `board-summary-check.ts` keys `achievements` on `issue` to detect.
 * @param draft the record being written
 */
export function recordFilename(draft: any): string {
  const digest = createHash("sha256").update(String(draft.claim)).digest("hex").slice(0, 8);
  return `issue-${draft.issue}-${digest}.json`;
}

/**
 * Pure: the next free `order` — the highest in use plus a step.
 *
 * Assigned rather than checked: a writer has no reason to know which values are taken, so the tool assigns the order instead of requiring one.
 * @param records the records already on disk
 */
export function nextFreeOrder(records: { order: unknown; }[]) {
  const used = records.map((r) => r.order).filter((o) => typeof o === "number");
  return used.length === 0 ? ORDER_STEP : Math.max(...used) + ORDER_STEP;
}

/**
 * The board data as it WOULD be with this draft included — the whole point, since the question is not
 * "does the body fit today" but "does it fit once this is in it".
 * @param draft the record the writer intends to add
 * @param deps the data sources, both optional
 * @param deps.collectData the function that collects the board data since a time, collect by default
 * @param deps.reportedData the function that reads the reported records, reported by default
 */
export function boardWithDraft(draft: any, { collectData = collect, reportedData = reported }: { collectData?: typeof collect; reportedData?: typeof reported; } = {}) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const data = collectData(since);
  const existing = reportedData().achievements ?? [];
  return { ...data, ...reportedData(), achievements: [...existing, draft] };
}

type RefusalInput = {
  draft: unknown;
  capRefusal: (d: any, md: string) => string | null;
  board: { data: any; render: (d: any) => string; };
  records?: { issue: unknown; order: unknown; file: string; }[];
};

/**
 * Pure: the decision. `null` to proceed; a refusal STRING to print and stop.
 *
 * Shape first, cap second: a draft missing its `evidence` would otherwise be reported as "the body is too long", which names a real problem that is not this draft's, and sends the writer to retire somebody else's achievement over their own typo. Collisions come before the cap because the collision check reads only files on disk while the cap reads the tracker, so a duplicate is refused with no network at all. It never retires a claim: that judgement is a person's, and a tool that made it automatically would make it in the hurry the refusal exists to prevent.
 *
 * @param options the inputs to the decision
 * @param options.draft the record the writer intends to add
 * @param options.capRefusal the body-cap check: the board data and its rendered text in, a refusal or `null` out
 * @param options.board the board as it would be WITH this draft: its data with the draft in it, and the function that renders the body text for that data
 * @param options.records the records already on disk
 */
export function refusalForDraft({ draft, capRefusal, board, records = [] }: RefusalInput): string | null {
  const missing = missingFields(draft);
  if (missing.length > 0) return missingFieldsRefusal(missing);
  const collision = collisionRefusal(draft, records);
  if (collision) return collision;
  const cap = capRefusal(board.data, board.render(board.data));
  if (!cap) return null;
  return retireDecisionRefusal(cap);
}

function missingFieldsRefusal(missing: string[]): string {
  return `board:record REFUSES — this draft is missing ${missing.join(", ")}.\n`
    + "Nothing was written. Every achievement carries the evidence that makes it a capability claim "
    + "rather than an assertion, and a record without it renders as a heading with no body.";
}

function retireDecisionRefusal(cap: string): string {
  return `${cap}\n\nNOTHING WAS WRITTEN. This is a person's decision, not this tool's: retiring a claim `
    + "is a judgement about which has stopped earning its place, and the list above is oldest first so "
    + "it can be made on age rather than on whoever is in the most hurry. Mark one `\"inBody\": false` "
    + "to retire it from the body (it stays in the record and the appendix), or shorten this draft's "
    + "`boardClaim`, then run this again.";
}

/**
 * Pure: which required fields is this draft missing? Named, never counted: a count sends the reader back to the template to work out which fields are missing.
 * @param draft the record the writer intends to add
 */
export function missingFields(draft: any): string[] {
  return REQUIRED_FIELDS.filter((field) => {
    const supplied = draft?.[field];
    return supplied === undefined || supplied === null || (typeof supplied === "string" && supplied.trim() === "");
  });
}

/**
 * Pure: is this draft's identity or explicit `order` already taken? `null` to proceed; a refusal STRING
 * otherwise, naming the record that holds it AND the free value — a refusal that says only "taken" makes
 * the reader go and find what this function already knows.
 *
 * An explicit `order` is HONOURED when free. Deliberate placement is what the field is for, and a tool
 * that overrode it would trade one silent wrong for another.
 * @param draft the record the writer intends to add
 * @param records the records already on disk
 */
export function collisionRefusal(draft: any, records: { issue: unknown; order: unknown; file: string; }[]): string | null {
  const sameIssue = records.find((r) => r.issue === draft.issue);
  if (sameIssue) return duplicateIssueRefusal(draft, sameIssue);
  if (draft.order === undefined) return null;
  const sameOrder = records.find((r) => r.order === draft.order);
  if (!sameOrder) return null;
  return takenOrderRefusal(draft, sameOrder, records);
}

function duplicateIssueRefusal(draft: any, sameIssue: { file: string; }): string {
  return `board:record REFUSES — issue ${draft.issue} already has a record (${sameIssue.file}).\n`
    + "Nothing was written. `board-summary-check.ts` keys achievements on `issue`, so a second record "
    + "for one issue is two claims wearing one identity. Edit the existing file, or record this under "
    + "the issue it is actually about.";
}

function takenOrderRefusal(draft: any, sameOrder: { file: string; }, records: { order: unknown; }[]): string {
  return `board:record REFUSES — order ${draft.order} is already held by ${sameOrder.file}.\n`
    + `Nothing was written. The next free order is ${nextFreeOrder(records)}; omit \`order\` entirely and `
    + "this tool assigns it. `order` decides the document's reading sequence, and two records sharing one "
    + "leave that sequence decided by filename, which is the defect the field exists to remove.";
}

/**
 * Pure: the records already on disk, as `{ issue, order }`, the only two fields uniqueness is enforced on.
 * @param dir the achievements directory
 */
export function existingRecords(dir: string): { issue: unknown; order: unknown; file: string; }[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).map((file) => {
    const body = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
    return { issue: body.issue, order: body.order, file };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
