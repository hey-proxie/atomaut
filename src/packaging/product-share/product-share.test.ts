/**
 * A product row is decided by its Region, never by a label: a Region entry under a `releasablePaths` entry of a `dora` repository other than `a11ign/agent-org`.
 * The declaration below is the project's own, trimmed to what the rule reads.
 * The unwritable directory is a file, since a path under /proc would hang `mkdir -p`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { productRegionsOf, rowKind } from "../../work-gate/causes/rows-offer.ts";

const DECLARATION = {
  code: [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }, { key: "lab", repo: "a11ign/lab" }],
  dora: [
    { repo: "a11ign/a11ign", releasablePaths: ["packages/cli/", "packages/evidence/", "packages/judge/", "packages/scorer/"] },
    { repo: "a11ign/agent-org", releasablePaths: ["src/"] },
    { repo: "a11ign/lab", releasablePaths: ["packages/lab/"] },
  ],
};
const PRODUCT_REGIONS = productRegionsOf(DECLARATION);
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
