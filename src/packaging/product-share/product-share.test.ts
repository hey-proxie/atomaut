// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here reaches `gh`: `decide` is pure and the one reader of local state is handed a temporary directory
/**
 * A product row is decided by its Region, never by a label: a Region entry under a `releasablePaths` entry of a `dora` repository other than `a11ign/agent-org`.
 * The declaration below is the project's own, trimmed to what the rule reads.
 * The unwritable directory is a file, since a path under /proc would hang `mkdir -p`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { rowKind, productRegionsOf, productShare, offeredByShare, recordEngineerStarts, PRODUCT_SHARE_WINDOW, PRODUCT_SHARE_FLOOR, ENGINEER_STARTS_FILE } from "../../work-gate/causes/rows-offer.ts";
import type { ReadyRowOrder, OfferedRow } from "../index.types.ts";
import type { EngineerStart, RecordedStart } from "./product-share.types.ts";

const DECLARATION = {
  code: [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }, { key: "lab", repo: "a11ign/lab" }],
  dora: [
    { repo: "a11ign/a11ign", releasablePaths: ["packages/cli/", "packages/evidence/", "packages/judge/", "packages/scorer/"] },
    { repo: "a11ign/agent-org", releasablePaths: ["src/"] },
    { repo: "a11ign/lab", releasablePaths: ["packages/lab/"] },
  ],
};
const PRODUCT_REGIONS = productRegionsOf(DECLARATION);
const log = () => undefined;

const PRODUCT = ready(30, "packages/judge/src/score.ts");
const ORG = ready(20, "packages/guards/src/rule.ts");

const starts = (product: number, org: number) => [
  ...Array.from({ length: org }, (_, i) => ({ at: i, kind: "org" })),
  ...Array.from({ length: product }, (_, i) => ({ at: org + i, kind: "product" })),
];
const offered = (rows: unknown[], engineerStarts: EngineerStart[]) => {
  const lines: string[] = [];
  const orders = decide({ prs: [], readyRows: rows, engineerStarts, projectDeclaration: DECLARATION, shareLog: (line: string) => { lines.push(line); } });
  return { subjects: orders.filter((o: ReadyRowOrder) => o.cause === "ready-row-unclaimed").map((o: ReadyRowOrder) => o.subject), lines };
};

test("(a) a Region under packages/judge/ is a product row", () => {
  assert.equal(rowKind(["packages/judge/src/score.ts"], PRODUCT_REGIONS).kind, "product");
  assert.equal(rowKind(["packages/judge/"], PRODUCT_REGIONS).kind, "product", "a directory entry lies under it too");
  assert.equal(rowKind(["docs/x.md", "packages/cli/src/a.ts"], PRODUCT_REGIONS).kind, "product", "ONE entry is enough");
});

test("(b) a Region under packages/guards/ only is an org row", () => {
  assert.equal(rowKind(["packages/guards/src/rule.ts"], PRODUCT_REGIONS).kind, "org");
  assert.equal(rowKind(["atomaut:src/work-gate.ts"], PRODUCT_REGIONS).kind, "org", "agent-org's src/ is releasable and still not product");
  assert.equal(rowKind(["packages/judgement/x.ts"], PRODUCT_REGIONS).kind, "org", "a prefix is a directory, not a spelling");
  assert.equal(rowKind(["lab:packages/lab/src/x.ts"], PRODUCT_REGIONS).kind, "product", "a keyed entry reads against ITS repository's paths");
  assert.equal(rowKind(["packages/lab/src/x.ts"], PRODUCT_REGIONS).kind, "org", "and a bare one against the first repository's, which does not release packages/lab/");
});

test("(c) nine of ten starts org and a product row offerable: only the product row is offered", () => {
  const { subjects, lines } = offered([ORG, PRODUCT], starts(1, 9));
  assert.deepEqual(subjects, ["row-30"]);
  assert.deepEqual(lines, [], "a product row was on offer, so there is nothing to say");
});

test("(d) the same with no product row offerable: the org row is offered and ONE line says so", () => {
  const { subjects, lines } = offered([ORG], starts(1, 9));
  assert.deepEqual(subjects, ["row-20"], "an engineer is never left idle to hold a ratio");
  assert.deepEqual(lines, ["NO PRODUCT ROW OFFERABLE (share 1/10)\n"]);
});

test("(e) six of ten starts product: the unrestricted order, oldest first", () => {
  const { subjects, lines } = offered([ORG, PRODUCT], starts(6, 4));
  assert.deepEqual(subjects, ["row-20", "row-30"]);
  assert.deepEqual(lines, []);
  assert.equal(PRODUCT_SHARE_FLOOR, 6);
  assert.equal(PRODUCT_SHARE_WINDOW, 10);
});

test("the window is the last ten starts, newest by `at`, and the product count is over those", () => {
  const old = Array.from({ length: 5 }, (_, i) => ({ at: i - 100, kind: "product" }));
  assert.deepEqual(productShare([...old, ...starts(0, 10)]), { product: 0, of: 10 }, "five older product starts have left the window");
  assert.deepEqual(productShare(starts(10, 0).toReversed()), { product: 10, of: 10 }, "order of the array is not the order of the starts");
  assert.deepEqual(productShare([]), { product: 0, of: 10 }, "no history reads as none of ten, which offers product first");
});

test("a row with no Region, or an empty one, is org and is NAMED in the line, never guessed", () => {
  assert.equal(rowKind(null, PRODUCT_REGIONS).kind, "org");
  assert.equal(rowKind([], PRODUCT_REGIONS).kind, "org");
  const { subjects, lines } = offered([ready(40), ORG], starts(0, 10));
  assert.deepEqual(subjects, ["row-20", "row-40"]);
  assert.deepEqual(lines, ["NO PRODUCT ROW OFFERABLE (share 0/10); counted org, Region unreadable or empty: 40\n"]);
});

test("a gate not given the starts or the declaration offers as it always did", () => {
  const lines: string[] = [];
  const orders = decide({ prs: [], readyRows: [ORG, PRODUCT] });
  assert.deepEqual(orders.map((o: ReadyRowOrder) => o.subject), ["row-20", "row-30"]);
  assert.deepEqual(offeredByShare([ORG, PRODUCT], { shareLog: (line: string) => { lines.push(line); } }).map((r: OfferedRow) => r.number), [20, 30]);
  assert.deepEqual(lines, []);
});

test("recording starts: a worker's in-progress row once, never a seat's, and only the last ten kept", () => {
  const stateDirectory = mkdtempSync(join(tmpdir(), "product-share-"));
  try {
    const open = assertFirstStartsRecorded(stateDirectory);
    assertLastTenKept(stateDirectory, open);
  } finally {
    rmSync(stateDirectory, { recursive: true, force: true });
  }
});

function assertFirstStartsRecorded(stateDirectory: string) {
  const open = openStartRows();
  const first = recordEngineerStarts(open, { stateDir: stateDirectory, declaration: DECLARATION, now: 1000, log });
  assert.deepEqual(first.map((s: RecordedStart) => [s.row, s.kind]), [["1", "product"], ["2", "org"]], "ceo holds a row and starts nothing; an unclaimed row is not a start, even one still carrying a worker label");
  const again = recordEngineerStarts(open, { stateDir: stateDirectory, declaration: DECLARATION, now: 2000, log });
  assert.deepEqual(again, first, "a row already recorded is not a second start, and keeps its first time");
  return open;
}

function openStartRows() {
  return [claimedRow(1, "worker-1", "packages/judge/a.ts"), claimedRow(2, "worker-2", "packages/guards/a.ts"), claimedRow(3, "ceo", "packages/judge/b.ts"),
    ready(4, "packages/judge/c.ts"), { ...ready(5, "packages/judge/d.ts"), labels: [{ name: "session:worker-5" }] }];
}

function assertLastTenKept(stateDirectory: string, open: ReturnType<typeof openStartRows>) {
  const many = Array.from({ length: 12 }, (_, i) => claimedRow(10 + i, `worker-${10 + i}`, "packages/cli/a.ts"));
  const last = recordEngineerStarts([...open, ...many], { stateDir: stateDirectory, declaration: DECLARATION, now: 3000, log });
  assert.equal(last.length, PRODUCT_SHARE_WINDOW);
  const kept = JSON.parse(readFileSync(join(stateDirectory, ENGINEER_STARTS_FILE), "utf8"));
  assert.equal(Object.keys(kept).length, PRODUCT_SHARE_WINDOW, "and what is kept on disk is the same ten");
}

function claimedRow(number: number, session: string, region: string) {
  return { ...ready(number, region), labels: [{ name: "in-progress" }, { name: `session:${session}` }] };
}

test("recording starts never throws: an unwritable directory says so and reads as no history", () => {
  const directory = mkdtempSync(join(tmpdir(), "product-share-"));
  try {
    assertUnwritableReadsAsNoHistory(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertUnwritableReadsAsNoHistory(directory: string) {
  writeFileSync(join(directory, "not-a-directory"), "");
  const lines: string[] = [];
  const claimed = { ...ready(1, "packages/judge/a.ts"), labels: [{ name: "in-progress" }, { name: "session:worker-1" }] };
  const read = recordEngineerStarts([claimed], { stateDir: join(directory, "not-a-directory"), declaration: DECLARATION, now: 1, log: (line: string) => { lines.push(line); } });
  assert.deepEqual(read, []);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^engineer-starts: could not run/);
}

/**
 * A Ready row whose Region is the given entries, one per line in a fence.
 * It carries the Acceptance and Open-check sections the claim demands, or `partitionUnclaimed` shelves the row as a template defect.
 * @param number the row's number
 * @param region the Region entries, one per line; none makes a Region section naming no path
 */
function ready(number: number, ...region: string[]) {
  const regionSection = region.length === 0 ? "## Region\n\nNo file.\n" : `## Region\n\n\`\`\`\n${region.join("\n")}\n\`\`\`\n`;
  const body = `${regionSection}\n## Acceptance\n\nA command.\n\n## Open-check\n\nA check.\n`;
  return { number, title: `row ${number}`, labels: [{ name: "ready" }], body };
}
