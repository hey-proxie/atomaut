/** The verdict on a row with no claim event. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ARM_LABELS_FROM, attributionFor } from "./attribution.ts";

test("#848: #887's shape -- closed by a merged PR from BEFORE #839 -- names the work, not the worker", () => {
  const { verdict, line } = attributionFor({
    number: 894, headRefName: "agent/exhausted-over-a-gap-887", merged: true,
    createdAt: "2026-09-09T16:00:00Z", sessionLabels: [],
  });
  assert.equal(verdict, "work", "a branch name is not an attribution -- and not a finding either");
  assert.match(line, /PR #894 \(agent\/exhausted-over-a-gap-887\)/);
  assert.match(line, /the WORK, not the worker/);
});

test("#848: #853's shape -- no closing PR at all -- is the one that needs a person", () => {
  const { verdict, line } = attributionFor(null);
  assert.equal(verdict, "undeclared");
  assert.match(line, /no merged pull request declared it/);
  assert.doesNotMatch(line, /PR #/, "there is no PR to name, and inventing one would be worse than none");
});

test("#848: a PR armed after #839 carries the worker and IS an attribution", () => {
  const { verdict, line } = attributionFor({
    number: 900, headRefName: "agent/anything-1", merged: true,
    createdAt: ARM_LABELS_FROM, sessionLabels: ["session:worker-capture"],
  });
  assert.equal(verdict, "worker");
  assert.match(line, /session:worker-capture/);
});

test("#848: an UNMERGED closing reference attributes nothing", () => {
  const { verdict } = attributionFor({
    number: 89, headRefName: "agent/never-landed", merged: false,
    createdAt: "2026-09-09T18:00:00Z", sessionLabels: ["session:worker-judge"],
  });
  assert.equal(verdict, "undeclared", "#89 closed unmerged and #79 was closed anyway -- the work never landed");
});

test("#848: a PR opened AFTER #839 with no session label is a finding -- there, absence means something", () => {
  const { verdict, line } = attributionFor({
    number: 912, headRefName: "agent/unclaimed-912", merged: true,
    createdAt: ARM_LABELS_FROM, sessionLabels: [],
  });
  assert.equal(verdict, "undeclared");
  assert.match(line, /never claimed through row-claim/);
});
