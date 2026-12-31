import assert from "node:assert/strict";
import { test } from "node:test";

import { exitCodeOf } from "../lib/processes/command-end.ts";
import { inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { postEdition } from "./edition-posting.ts";

test("a post with no issue to comment on is refused with exit 2, before anything is posted", async () => {
  const done = await inProcess(() => exitCodeOf(() => postEdition(["--post", "--allow-dirty-read-set"], "the body")));
  assert.equal(done.status, 2);
  assert.equal(done.stdout, "");
  assert.match(done.stderr, /^--post needs --issue=<number>/);
});
