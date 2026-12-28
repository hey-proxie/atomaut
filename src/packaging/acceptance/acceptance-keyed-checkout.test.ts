/** A row filed into a second tracker has its pull request land in that repository, and its Acceptance runs in that clone's primary checkout, which carries the change only after the merge. The host read through the environment is in `acceptance-keyed-checkout.e2e.test.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { primaryCheckoutCdReason } from "../../acceptance-commands/suite-and-checkout-commands/checkout-tsx-and-token-refusals.ts";
import { parseHostConfig } from "../../host/host-config.ts";
import { builtInCheckoutOf } from "../../project/built-in-checkout.ts";
import { parseProjectDeclaration } from "../../project/project-config.ts";
import { standInRootListing } from "../../region-paths/root-file-reading.ts";
import { standInTrackedListing } from "../../specs/region-paths.ts";
import type { JudgedOptions } from "./acceptance-keyed-checkout.types.ts";
import { DECLARATION, fiveBodies, KEYED, OTHER, PRIMARY, rowBody } from "./acceptance-keyed-checkout-bodies.test.support.ts";

const CD_KEYED = `cd ${KEYED} && node --import tsx --test src/x.test.ts`;
const CHECKOUT = "/home/agent/checkout";
const CLONE = "/home/agent/clone";

standInTrackedListing(() => "scripts/x.mjs\n");
standInRootListing(() => `100644 blob ${"0".repeat(40)}\telsewhere.mjs\n`);

test("POSITIVE CONTROL: a `cd` into the built-in (keyed) clone is refused, naming the clone and the remedy", () => {
  const reason = primaryCheckoutCdReason(rowBody([CD_KEYED]), "row-file", { primaryCheckout: PRIMARY, builtInCheckout: KEYED });
  assert.notEqual(reason, null, "the positive control: a refusal must come back for the row's own clone");
  assert.ok((reason ?? "").includes(`(${KEYED})`), "the refusal names the clone");
  assert.ok((reason ?? "").includes(`\`${CD_KEYED}\``), "the refusal names the line");
  assert.match(reason ?? "", /the clone of the repository this row is built in/);
  assert.match(reason ?? "", /Run the command from the worktree root/);
});

test("the built-in refusal also fires for a subdirectory of the clone and for the `bash -c` spelling, as #4322's does", () => {
  const sub = `bash -c 'cd ${KEYED}/packages/x && ls'`;
  assert.notEqual(primaryCheckoutCdReason(rowBody([sub]), "row-file", { primaryCheckout: PRIMARY, builtInCheckout: KEYED }), null);
});

test("a `cd` into ANOTHER repository's checkout is not refused by the built-in check", () => {
  const body = rowBody([`cd ${OTHER} && node --test x.test.ts`]);
  assert.equal(primaryCheckoutCdReason(body, "row-file", { primaryCheckout: PRIMARY, builtInCheckout: KEYED }), null);
});

test("a `Hand-run:` body that cds into the built-in clone is not refused", () => {
  const body = rowBody([CD_KEYED], "Hand-run: the host owner runs it in the tool's clone.\n\n");
  assert.equal(primaryCheckoutCdReason(body, "row-file", { primaryCheckout: PRIMARY, builtInCheckout: KEYED }), null);
});

test("a left-out built-in checkout is `cannot tell` (no declaration names a clone): the check is skipped, not passed as a refusal", () => {
  assert.equal(primaryCheckoutCdReason(rowBody([CD_KEYED]), "row-file", { primaryCheckout: PRIMARY }), null);
});

test("the primary-checkout refusal is unchanged when a built-in clone is also declared: the primary message wins for the primary", () => {
  const reason = primaryCheckoutCdReason(rowBody([`cd ${PRIMARY} && ls`]), "row-file", { primaryCheckout: PRIMARY, builtInCheckout: KEYED });
  assert.match(reason ?? "", /^row-file: REFUSING -- the Acceptance `cd`s into this project's own primary checkout \(/);
});

/**
 * The verdicts of `fiveBodies` under a host that names the keyed clone, unless `declared` is false, or some other set of clones.
 * @param options the host options
 * @param options.declared whether the host names a clone for the org tracker
 */
function judged({ declared = true }: JudgedOptions = {}): Record<string, string | null> {
  const host = parseHostConfig(JSON.stringify({
    schema: 1, home: "/home/agent", binDir: "/home/agent/.local/bin", primary: "proj",
    projects: [{ id: "proj", checkout: CHECKOUT }], gh: { workers: "/home/agent/workers", leads: "/home/agent/leads", leadsHeader: [], leadsWorkspaces: [] },
    ...(declared && { clones: { "agent-org": CLONE } }),
  }));
  const declaration = parseProjectDeclaration(JSON.stringify(DECLARATION));
  const bodies = Object.entries(fiveBodies({ checkout: CHECKOUT, clone: CLONE }));
  return Object.fromEntries(bodies.map(([name, body]) => {
    const builtInCheckout = builtInCheckoutOf(body, () => ({ declaration, host }));
    return [name, primaryCheckoutCdReason(body, "row-file", { primaryCheckout: CHECKOUT, builtInCheckout: builtInCheckout ?? undefined })];
  }));
}

test("under the same host, the Open-check's own shape (no Region) that cds into the keyed clone is refused too", () => {
  assert.notEqual(judged().keyedNoRegion ?? null, null, "a row with no Region reads as the org tracker, so its clone is the one refused");
});

test("under the same host, another repository, a Hand-run body and the primary are judged as before: the primary by #4322's message", () => {
  const verdicts = judged();
  assert.equal(verdicts.other, null, "a cd into another repository's checkout was refused");
  assert.equal(verdicts.handRun, null, "a Hand-run body was refused");
  assert.match(verdicts.primary ?? "", /^row-file: REFUSING -- the Acceptance `cd`s into this project's own primary checkout \(/);
});

test("a host that names no clone for the org tracker cannot tell, so the keyed body is not refused", () => {
  const verdicts = judged({ declared: false });
  assert.equal(verdicts.keyedRegion, null);
  assert.equal(verdicts.keyedNoRegion, null);
});

test("a sibling directory whose name only starts with the clone's is not a `cd` into it", () => {
  assert.equal(primaryCheckoutCdReason(rowBody([`cd ${KEYED}-2 && ls`]), "row-file", { primaryCheckout: PRIMARY, builtInCheckout: KEYED }), null);
});

test("a row of the home tracker has no built-in clone, though the host names one under the home tracker's empty key", () => {
  const declaration = parseProjectDeclaration(JSON.stringify({ ...DECLARATION, tracker: [DECLARATION.tracker[0]] }));
  const host = parseHostConfig(JSON.stringify({
    schema: 1, home: "/home/agent", binDir: "/home/agent/.local/bin", primary: "proj",
    projects: [{ id: "proj", checkout: CHECKOUT }], gh: { workers: "/home/agent/workers", leads: "/home/agent/leads", leadsHeader: [], leadsWorkspaces: [] },
    clones: { "": CLONE },
  }));
  assert.equal(builtInCheckoutOf(rowBody([CD_KEYED]), () => ({ declaration, host })), null);
});

test("a Region git cannot list throws out of the clone's lookup, and is never read as `cannot tell`", () => {
  standInTrackedListing(() => { throw new Error("fatal: not a git repository"); });
  const declaration = parseProjectDeclaration(JSON.stringify(DECLARATION));
  const host = parseHostConfig(JSON.stringify({
    schema: 1, home: "/home/agent", binDir: "/home/agent/.local/bin", primary: "proj",
    projects: [{ id: "proj", checkout: CHECKOUT }], gh: { workers: "/home/agent/workers", leads: "/home/agent/leads", leadsHeader: [], leadsWorkspaces: [] },
  }));
  assert.throws(() => builtInCheckoutOf(rowBody([CD_KEYED]), () => ({ declaration, host })), /not a git repository/);
});
