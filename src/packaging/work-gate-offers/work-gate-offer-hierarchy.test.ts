/**
 * #4524: ONE OFFER HIERARCHY FOR THE GATE -- `priority:chairman`, then `priority`, then the milestone ranking, then age; the product-share floor binds only plain rows.
 *
 * EVERY "NOT OFFERED" ASSERTION HAS A SIBLING FIXTURE THAT DIFFERS IN THE ONE THING THAT OFFERS IT (the control), so a gate that offered everything, or nothing,
 * satisfies half of them and fails the other half. The declaration is the project's, trimmed to what the share reads (`product-share.test.ts`'s).
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readChairmanPriority } from "../../work-gate/causes/rows-offer.ts";
import { CHAIRMAN_PRIORITY_LABEL } from "../../work-gate/vocabulary.ts";
import { parseProjectDeclaration } from "../../project/project-config.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { seedLabelHistory } from "../../plugins/fakes/checks/code-host-gate.ts";
import type { ChairmanReader, StderrBody, Labellers, NumberedRow, ReadyOptions, Row, StderrWrite } from "./work-gate-offer-hierarchy.types.ts";

const CHAIRMAN = "DanBeckDev";
const LABEL = CHAIRMAN_PRIORITY_LABEL;

const noGh = (): string => {
  throw new Error("the fake code host acts on its own state: no gh is run");
};
afterEach(() => forgetActivation());
/**
 * The fake code host whose world holds who labelled each row, as `who(n)` prints it (a login per line, oldest first); a `who` that throws is a history the code host cannot read.
 * @param rows the rows whose label history is seeded
 * @param who the labellers of a row by its number, one login per line, oldest first; it throws when the history cannot be read
 */
function holdHistory(rows: NumberedRow[], who: Labellers): void {
  const host = createFakeCodeHost();
  for (const { number } of rows) {
    try {
      seedLabelHistory(host.rowsWorld, { number, label: LABEL, actors: who(number) });
    } catch (error) {
      seedLabelHistory(host.rowsWorld, { number, label: LABEL, actors: error as Error });
    }
  }
  substituteCodeHost(host);
}

/**
 * A Ready row that carries the sections the claim demands (or `partitionUnclaimed` shelves it as a template defect).
 * @param number the row's number
 * @param options what the row carries beyond its number
 * @param options.region the paths its Region names
 * @param options.labels the labels besides `ready`
 * @param options.milestone the milestone the row belongs to, when it has one
 */
function ready(number: number, { region = [`packages/guards/src/row-${number}.ts`], labels = [], milestone }: ReadyOptions = {}): Row {
  const body = `## Region\n\n\`\`\`\n${region.join("\n")}\n\`\`\`\n\n## Acceptance\n\nA command.\n\n## Open-check\n\nA check.\n`;
  return { number, title: `row ${number}`, labels: ["ready", ...labels].map((name) => ({ name })), body, ...(milestone === undefined ? {} : { milestone }) };
}

const quiet = (function_: ChairmanReader) => withStderrWrite(() => true, function_);

function withStderrWrite<T>(replacement: StderrWrite, body: StderrBody<T>): T {
  const restore = replaceStderrWrite(replacement);
  try {
    return body();
  } finally { restore(); }
}

function replaceStderrWrite(replacement: StderrWrite) {
  const original = process.stderr.write;
  process.stderr.write = replacement as typeof original;
  return () => { process.stderr.write = original; };
}

test("a label whose history cannot be read, or shows no labeller, is not the chairman's (it fails closed)", () => {
  const rows = [ready(20, { labels: [LABEL] })];
  const reading = (who: Labellers) => { holdHistory(rows, who); return quiet(() => readChairmanPriority(rows, noGh)); };
  assert.deepEqual(reading(() => { throw new Error("rate limited"); }).unread, [20]);
  assert.equal(reading(() => "").chairmanRows.size, 0, "no labeled event: not the chairman's");
  assert.equal(reading(() => `${CHAIRMAN}\n`).chairmanRows.size, 1, "control: the same call with the chairman's login");
  assert.equal(reading(() => `${CHAIRMAN}\nsomebody-else\n`).chairmanRows.size, 0, "the NEWEST labeller decides");
});

test("the declaration's offerMilestones is optional and refused when malformed", () => {
  const base = { schema: 1, tracker: [{ key: "", repo: "a/b", board: { owner: "a", number: 1 } }], code: [{ key: "", repo: "a/b" }] };
  assert.deepEqual(parseProjectDeclaration(JSON.stringify(base)).offerMilestones, []);
  assert.deepEqual(parseProjectDeclaration(JSON.stringify({ ...base, offerMilestones: ["10", "11"] })).offerMilestones, ["10", "11"]);
  for (const bad of ["10", [10], [""], ["10", "10"]]) {
    assert.throws(() => parseProjectDeclaration(JSON.stringify({ ...base, offerMilestones: bad })), /offerMilestones/);
  }
});
