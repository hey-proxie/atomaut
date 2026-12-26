// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: GH_CREDENTIAL_ENV -- only the names of the variables are read; resolves `gh` with `command -v` and never runs it
/**
 * HEY-178: the suite as configured has the `gh` guard (`src/test-host/test-run-gh.ts`). Inside a real run, `gh` in a child process is the shim in the directory
 * `ATOMAUT_TEST_GH_GUARD` names, and the run carries no token variable. `scripts/rstest/rstest.config.ts` is what lays it, and a run that does not has nothing to name.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { GH_CREDENTIAL_ENV } from "../../test-host/test-run-gh.ts";

test("this run carries no token variable for gh", () => {
  for (const name of GH_CREDENTIAL_ENV) assert.equal(process.env[name], undefined, name);
});
