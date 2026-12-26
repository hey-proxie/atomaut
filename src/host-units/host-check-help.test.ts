// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads one constant
import { test } from "node:test";
import assert from "node:assert/strict";
import { HOST_CHECK_HELP } from "./host-check-help.ts";

test("HEY-428: the help says `--json` can rewrite the gh wrapper, and only for the tool that is running", () => {
  assert.match(HOST_CHECK_HELP.replaceAll(/\s+/g, " "), /--json .*not read-only: it rewrites the installed gh wrapper .*only when the host file's `tool` is the tool that is running/);
});
