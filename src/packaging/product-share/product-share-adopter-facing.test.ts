/**
 * #4399: THE 60% PRODUCT SHARE FOLLOWS `adopterFacing` (`ceo` on #4378: "yes, the share follows adopterFacing").
 *
 * #3820's share counted a Region under any `dora` repository but the tool's as PRODUCT, so a sweep of `toolchain`, `control` or `lab` `src/` met a
 * floor meant for what an outside adopter gets. `productRegionsOf` is now the ONE place the key is read for the share: a repository declared
 * `adopterFacing: false` contributes no product path. A row with ANY entry under an adopter-facing repository stays product (`rowKind` reads `some`),
 * and an entry that omits the key is adopter-facing, as it always was.
 *
 * POSITIVE CONTROLS, NAMED: the same Region under the same repository with the key ABSENT is `product` (so "org" is the key's doing, not the
 * Region's), and `packages/judge/` is `product` in every fixture (so a rule that read everything as org would fail it).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { productRegionsOf, rowKind } from "../../work-gate/causes/rows-offer.ts";
import { adopterRowKind } from "../../work-gate/org-health/milestone-clock-rows.ts";
import type { ToolingSettings } from "./product-share-adopter-facing.types.ts";

const CODE = [
  { key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }, { key: "documents", repo: "a11ign/documents" },
  { key: "control", repo: "a11ign/control" }, { key: "lab", repo: "a11ign/lab" }, { key: "toolchain", repo: "a11ign/toolchain" },
];
const dora = (tooling: ToolingSettings) => [
  { repo: "a11ign/a11ign", releasablePaths: ["packages/cli/", "packages/judge/"] },
  { repo: "a11ign/agent-org", releasablePaths: ["src/"] },
  { repo: "a11ign/documents", releasablePaths: ["src/"], adopterFacing: true },
  { repo: "a11ign/control", releasablePaths: ["src/"], ...tooling },
  { repo: "a11ign/lab", releasablePaths: ["src/"], ...tooling },
  { repo: "a11ign/toolchain", releasablePaths: ["src/"], ...tooling },
];
/** The project's own shape since #4396: the three tooling repositories declare `adopterFacing: false`. */
const DECLARED = { code: CODE, dora: dora({ adopterFacing: false }) };
/** The same declaration with the key ABSENT on those three: the positive control. */
const UNDECLARED = { code: CODE, dora: dora({}) };

const TOOLING_ENTRIES = ["toolchain:src/js-to-ts.ts", "control:src/fleet.ts", "lab:src/gate.ts"];

test("a Region whose every entry sits under a repository declared adopterFacing: false is org", () => {
  const regions = productRegionsOf(DECLARED);
  for (const entry of TOOLING_ENTRIES) assert.equal(rowKind([entry], regions).kind, "org", entry);
  assert.equal(rowKind(TOOLING_ENTRIES, regions).kind, "org", "all three together");
  assert.deepEqual(regions.map((region) => region.key).toSorted(compareCodeUnits), ["", "documents"], "the tooling keys contribute no paths, and the tool's own never did");
});

test("(positive control) the same entries with NO adopterFacing key are product, as before", () => {
  const regions = productRegionsOf(UNDECLARED);
  for (const entry of TOOLING_ENTRIES) assert.equal(rowKind([entry], regions).kind, "product", entry);
  assert.equal(rowKind(["packages/judge/src/score.ts"], productRegionsOf(DECLARED)).kind, "product", "and the primary repository is product in the declared shape too");
});

test("a Region with ONE entry under an adopter-facing repository stays product, among tooling entries", () => {
  const regions = productRegionsOf(DECLARED);
  assert.equal(rowKind(["toolchain:src/js-to-ts.ts", "packages/judge/src/score.ts"], regions).kind, "product");
  assert.equal(rowKind(["control:src/fleet.ts", "documents:src/parse.ts"], regions).kind, "product", "an explicit adopterFacing: true is the same as the key absent");
  assert.equal(rowKind(["toolchain:src/js-to-ts.ts", "docs/x.md"], regions).kind, "org", "an entry under no releasable path adds nothing");
});

test("an explicit adopterFacing: true reads exactly as the key absent", () => {
  assert.deepEqual(productRegionsOf({ code: CODE, dora: dora({ adopterFacing: true }) }), productRegionsOf(UNDECLARED));
});

test("the share and #4378's milestone rule agree on every entry, because the share's `productRegionsOf` is the only place that reads the key", () => {
  const entries = [...TOOLING_ENTRIES, "packages/judge/src/score.ts", "documents:src/parse.ts", "atomaut:src/work-gate.ts", "docs/x.md"];
  for (const declaration of [DECLARED, UNDECLARED]) {
    for (const entry of entries) {
      const isShare = rowKind([entry], productRegionsOf(declaration)).kind === "product";
      assert.equal(adopterRowKind([entry], declaration).kind === "adopter", isShare, entry);
    }
  }
});
