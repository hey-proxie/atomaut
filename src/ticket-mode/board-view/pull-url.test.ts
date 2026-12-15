import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalPull, samePull } from "./pull-url.ts";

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
  assert.equal(samePull("https://linear.app/X", "https://linear.app/x"), false);
});

test("HEY-108: two spellings of one pull request are the same, and another number or another repository is not (a transferred repository is another name until the board is told of it)", () => {
  assert.equal(samePull(PULL, "https://github.com/Hey-Proxie/atomaut/pull/2311/files"), true);
  assert.equal(samePull(PULL, "https://github.com/hey-proxie/atomaut/pull/2312"), false);
  assert.equal(samePull(PULL, "https://github.com/a11ign/agent-org/pull/2311"), false);
});
