/**
 * Nothing here is GitHub's wire format: the code host is the in-memory one, which ignores the run it is handed, so a read that goes through run is made to say so with a stand-in call.
 * The two readers' calls go out as one wave because neither needs the other's answer, so the wave costs the slower of the two instead of their sum.
 * The main-ordering test reads the readers after the outage check, so an outage tick does not ask more refused questions.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { scopesOf } from "../../work-gate/vocabulary.ts";
import type { RowsReaders } from "./work-gate-one-wave.types.ts";

/** The other declared code repositories, taken from the declaration, so a third one is covered the day it is declared. */
const OTHER_CODE = scopesOf([homeProjectDeclaration()]).filter((scope) => scope.key !== "" && scope.code !== null);
const TRACKER_CALL = "fake-rows";
/** The code host the gate asks: its lists of a tracker's rows are made to go through the `run` they are handed, as the stand-in call `fake-rows <read> <label>`, and answer from its (empty) world. */
function hostReadingThroughRun() {
  const host = createFakeCodeHost();
  const rows = host.rows as unknown as RowsReaders;
  for (const read of ["readRowsByLabel", "openRowsOf"]) {
    const ownRead = rows[read];
    rows[read] = (request) => {
      request.run([TRACKER_CALL, read, request.label ?? ""]);
      return ownRead(request);
    };
  }
  return host;
}

beforeEach(() => substituteCodeHost(hostReadingThroughRun()));
afterEach(() => forgetActivation());

test("POSITIVE CONTROL: the declaration holds at least two other code repositories, so 'one wave' joins more than one reader's calls", () => {
  assert.ok(OTHER_CODE.length >= 2, `the declared other code repositories: ${OTHER_CODE.map((scope) => scope.key).join(", ")}`);
});
