/**
 * FIRST: the fixture host is set before anything under test is imported, because `claim-scope.ts` reaches `region-paths.ts`, which resolves the project at import. `org-health.ts` does the same, so the dynamic imports below stay after the host is set.
 */
/**
 * a11ign/a11ign#4759 (class `row-not-finishable`, #4627): A CLAIMED ROW WHOSE REGION OR ACCEPTANCE CHANGED AFTER THE CLAIM IS ORDERED TO `product-manager` AS A NEW ROW'S WORTH OF SCOPE.
 *
 * THE POSITIVE CONTROL is the first test: the SAME harness (`claimed`, the record written by hand to the shape `claimRecordComment` writes) flags a row whose Region grew, so every
 * "not flagged" below is a reading of a wired comparison and not of one that cannot fire. Each negative differs from the flagged case by ONE fact. The record is hand-written
 * because this leaf must not import `row-claim.ts` (a tick cannot); `row-claim.test.ts` pins that `claimRecordComment` writes exactly this shape and `claimRecordFrom` reads it back.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { CLAIM_RECORD_MARKER } from "../claims/claim-labels.ts";
import type { RecordFixture } from "./scope-added-orders.types.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "scope-added-orders-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../packaging/fixtures/host-project-paths/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
const { CLAIM_RECORD_SCOPE, claimedScopeOf, scopeHash } = await import("../claims/claim-scope.ts");
/** A row the way the template writes one: prose, a fenced Region, an Acceptance command, and sections the hash must never read. */
const BODY = [
  "## What it is", "", "Prose the hash does not read.", "",
  "## Region", "", "```", "atomaut:src/work-gate/scope-added-orders.ts", "```", "",
  "## Acceptance", "", "```bash", "npx rstest run src/work-gate/scope-added-orders.test.ts", "```", "",
  "## Done-when", "", "1. merged", "",
].join("\n");
const WIDER = BODY.replace("scope-added-orders.ts\n", "scope-added-orders.ts\natomaut:src/row-claim.ts\n");
const NEW_ACCEPTANCE = BODY.replace("scope-added-orders.test.ts", "scope-added-orders.test.ts src/row-claim.test.ts");
const PROSE_ONLY = BODY.replace("Prose the hash does not read.", "A different introduction.").replace("1. merged", "1. merged, and read back");
/**
 * The claim record as `claimRecordComment` writes it: the marker, who, the git objects, and `Claimed-scope:` when the claim read the body.
 * @param options what the record says
 * @param options.scope the scope hash the claim recorded, or `null` for none
 * @param options.released whether the record is a release
 */
const record = ({ scope, released = false }: RecordFixture = {}) => [
  CLAIM_RECORD_MARKER, `**Claim record** -- ${released ? "released" : "claimed"} by \`worker-1\`.`, "",
  ...(released ? [] : ["Claimed-branch: agent/x-1", "Claimed-worktree: ../wt-1", ...(scope ? [`${CLAIM_RECORD_SCOPE} ${scope}`] : [])]),
].join("\n");

const CLAIMED_HASH = scopeHash(BODY);
const RECORD_SCOPED = record({ scope: CLAIMED_HASH });
const RECORD_RELEASED = record({ released: true });
const RECORD_WIDER = record({ scope: scopeHash(WIDER) });
const RECORD_NO_SCOPE = record({});

test("the scope hash changes with the Region and with the Acceptance, and with nothing outside those two sections", () => {
  assert.notEqual(scopeHash(WIDER), CLAIMED_HASH, "the Region gained a path");
  assert.notEqual(scopeHash(NEW_ACCEPTANCE), CLAIMED_HASH, "the Acceptance runs another test");
  assert.equal(scopeHash(PROSE_ONLY), CLAIMED_HASH, "prose elsewhere is the same scope");
});

test("the claimed scope is the NEWEST record's: a release remembers none, a record from before the line has none, and an ordinary comment is not a record", () => {
  assert.equal(claimedScopeOf([RECORD_SCOPED]), CLAIMED_HASH);
  assert.equal(claimedScopeOf([RECORD_SCOPED, RECORD_RELEASED]), null, "released: nothing remembered");
  assert.equal(claimedScopeOf([RECORD_SCOPED, RECORD_RELEASED, RECORD_WIDER]), scopeHash(WIDER), "claimed again at the wider scope");
  assert.equal(claimedScopeOf([RECORD_NO_SCOPE]), null);
  assert.equal(claimedScopeOf(["an ordinary comment", record({ scope: "aaaaaaaaaaaa" }), "a later ordinary comment"]), "aaaaaaaaaaaa");
  assert.equal(claimedScopeOf(["quoting the line: Claimed-scope: bbbbbbbbbbbb"]), null, "a mention without the marker is not a record");
});
