/** `host-units-project.ts` is imported first: it names the fixture project the tool resolves at import. */
import "../../packaging/host-units-project.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { wrapperOf } from "../../host-units/host-drift-findings-and-notes/identity-files-findings.ts";
import { activeCodeHost, forgetActivation, PluginActivationRefusalError } from "../active.ts";
import { activateCodeHost } from "./activate-host.ts";

test("a process that did not activate a code host is refused by name when it asks for the wrapper", () => {
  forgetActivation();
  assert.throws(() => wrapperOf(), (error: unknown) => error instanceof PluginActivationRefusalError && /no code host is active in this process/.test(error.message));
});

test("after activateCodeHost the bundled GitHub plugin's wrapper is the one asked for, and a wrapper handed in wins", async () => {
  forgetActivation();
  await activateCodeHost();
  const wrapper = activeCodeHost().wrapper;
  assert.ok(wrapper !== undefined, "the host file names no code host block, so the bundled github runs, and it has a wrapper");
  assert.equal(wrapperOf(), wrapper);
  const own = { ...wrapper };
  assert.equal(wrapperOf({ wrapper: own }), own);
  forgetActivation();
});
