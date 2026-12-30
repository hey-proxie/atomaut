import assert from "node:assert/strict";
import { test } from "node:test";

import { settledByPulls } from "./pull-requests/pull-settled.ts";
import { canonicalPull, isSamePull } from "./pull-url.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";

const PULL = "https://github.com/hey-proxie/atomaut/pull/2311";

test("HEY-108: a pull request's address has one canonical form: the owner and the repository lower-cased, and no trailing slash, fragment, query or page", () => {
  for (const spelled of [PULL, `${PULL}/`, `${PULL}#issuecomment-1`, `${PULL}?notification_referrer_id=1`, `${PULL}/files`, "https://github.com/Hey-Proxie/Atomaut/pull/2311"]) {
    assert.equal(canonicalPull(spelled), PULL, spelled);
  }
});

test("HEY-108: an address that is no GitHub pull request is compared as it is", () => {
  for (const other of ["https://linear.app/heyproxie/issue/HEY-108/x", "https://github.com/hey-proxie/atomaut/issues/2311", "not an address"]) {
    assert.equal(canonicalPull(other), other);
  }
  assert.equal(isSamePull("https://linear.app/X", "https://linear.app/x"), false);
});

test("HEY-108: two spellings of one pull request are the same, and another number or another repository is not (a transferred repository is another name until the board is told of it)", () => {
  assert.equal(isSamePull(PULL, "https://github.com/Hey-Proxie/atomaut/pull/2311/files"), true);
  assert.equal(isSamePull(PULL, "https://github.com/hey-proxie/atomaut/pull/2312"), false);
  assert.equal(isSamePull(PULL, "https://github.com/a11ign/agent-org/pull/2311"), false);
});

/** A finished run that holds {@link PULL} as its outcome's pull request, with `pullStates` as the tracker recorded them. */
const holdingWith = (pullStates: Record<string, string>): ViewEntry => ({ phase: "finished", outcome: { kind: "needs-human", prs: [{ repo: "atomaut", url: PULL }] }, review: [{ repo: "atomaut", url: PULL }], pullStates }) as unknown as ViewEntry;

test("HEY-108: a run's pull request merged under another spelling of its address is settled, and one with no state recorded under either is not", () => {
  assert.equal(settledByPulls(holdingWith({ [PULL]: "merged" })), "completed");
  assert.equal(settledByPulls(holdingWith({ "https://github.com/Hey-Proxie/atomaut/pull/2311/": "merged" })), "completed");
  assert.equal(settledByPulls(holdingWith({ "https://github.com/hey-proxie/atomaut/pull/2312": "merged" })), null);
});
