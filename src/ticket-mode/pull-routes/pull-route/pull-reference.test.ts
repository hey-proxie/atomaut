import assert from "node:assert/strict";

import { testEach } from "../../../lib/test-each.ts";
import { pullRefOf } from "./pull-reference.ts";

const REPOSITORY = "a11ign/lab";
const URL = `https://github.com/${REPOSITORY}/pull/7`;

testEach("a bare repo#n is resolved against the board's repositories by the name after the slash", [
  { name: "one match", ref: "lab#7", repositories: ["a11ign/lab", "a11ign/agent-org"], said: { pull: { url: URL, repository: REPOSITORY, number: 7, short: "a11ign/lab#7" } } },
  { name: "an address", ref: `${URL}/`, repositories: [], said: { pull: { url: URL, repository: REPOSITORY, number: 7, short: "a11ign/lab#7" } } },
  { name: "owner/repo#n", ref: " a11ign/lab#007 ", repositories: [], said: { pull: { url: URL, repository: REPOSITORY, number: 7, short: "a11ign/lab#7" } } },
  { name: "none", ref: "nope#7", repositories: ["a11ign/lab"], said: { error: "no repository of the board is named nope (the board's repositories are a11ign/lab): name it as owner/repo#7" } },
  { name: "several", ref: "lab#7", repositories: ["a11ign/lab", "other/lab"], said: { error: "lab names 2 of the board's repositories (a11ign/lab, other/lab): name it as owner/repo#7" } },
], ({ ref, repositories, said }) => {
  assert.deepEqual(pullRefOf(ref, repositories), said);
});
