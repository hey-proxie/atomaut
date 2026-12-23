/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import type { DoctorDeps } from "./doctor-deps.ts";
import { test } from "node:test";
import { byName, deps } from "./fake-machine-fixture.ts";
import { diagnose } from "./diagnose.ts";
import assert from "node:assert/strict";
import { report } from "./report.ts";

// A11-191: the running version should have the UI build its release ships, and doctor FAILS when it does not (A11-266).
const LOOKED = "/home/me/.atomaut/tool/versions/v0.290.0/ui-build";
const uiBuildOf = (reading: Partial<ReturnType<DoctorDeps["uiBuild"]>>): DoctorDeps["uiBuild"] => () => ({ found: null, declared: true, looked: LOOKED, version: "v0.290.0", ...reading });

test("A11-191: doctor's ui build row is ok, naming the folder / is served from, when the build is there", async () => {
  const checks = byName(await diagnose(deps({ uiBuild: uiBuildOf({ found: LOOKED }) })));
  assert.deepEqual(checks["ui build"], { name: "ui build", ok: true, detail: `/ is served from ${LOOKED}`, fix: null });
});

test("A11-191: a version whose release declares a UI build and has none fails, says where it looked, and the fix is `atomaut doctor --fix`, which fetches it now", async () => {
  const checks = byName(await diagnose(deps({ uiBuild: uiBuildOf({}) })));
  assert.deepEqual(checks["ui build"], {
    name: "ui build", ok: false, fix: "run `atomaut doctor --fix`, which fetches it now (or `atomaut update`)",
    detail: `v0.290.0 should have a UI build and none is in ${LOOKED}, so / shows the missing-build page`,
  });
  assert.match(report(Object.values(checks)), /FAIL {2}ui build: v0\.290\.0 should have a UI build and none is in .*\n {6}fix: run `atomaut doctor --fix`, which fetches it now \(or `atomaut update`\)/);
});

test("A11-191: a checkout's fix is to build it, and the main channel's is to move to a release, which has a build to fetch", async () => {
  const checkout = byName(await diagnose(deps({ uiBuild: uiBuildOf({ version: null, looked: "/src/agent-org/ui-build" }) })))["ui build"];
  assert.equal(checkout.ok, false);
  assert.equal(checkout.fix, "run `pnpm ui:build`");
  assert.match(checkout.detail, /^this version should have a UI build and none is in \/src\/agent-org\/ui-build/);
  const main = byName(await diagnose(deps({ uiBuild: uiBuildOf({ version: "main-1a2b3c4d" }) })))["ui build"];
  assert.equal(main.ok, false);
  assert.equal(main.fix, "main has no release to fetch a UI build from: run `atomaut update --channel release`, which moves to the newest release");
});

test("A11-191: a version whose release declares no UI build is ok, and says so, and a build that is there is ok whatever the release declares", async () => {
  const undeclared = byName(await diagnose(deps({ uiBuild: uiBuildOf({ declared: false }) })))["ui build"];
  assert.deepEqual(undeclared, { name: "ui build", ok: true, detail: "this version ships no UI build", fix: null });
  const dev = byName(await diagnose(deps({ uiBuild: uiBuildOf({ declared: false, found: "/src/agent-org/ui/dist", version: null }) })))["ui build"];
  assert.equal(dev.detail, "/ is served from /src/agent-org/ui/dist");
  assert.equal(dev.warning, undefined);
});
