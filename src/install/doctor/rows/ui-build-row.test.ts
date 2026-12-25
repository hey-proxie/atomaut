/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import { test } from "node:test";
import { byName, dependencies as dependencies } from "../fake-machine-fixture.ts";
import { diagnose } from "../diagnose.ts";
import assert from "node:assert/strict";
import { report } from "../report.ts";

const LOOKED = "/home/me/.atomaut/tool/versions/v0.290.0/ui-build";
const uiBuildOf = (reading: Partial<ReturnType<DoctorDependencies["uiBuild"]>>): DoctorDependencies["uiBuild"] => () => ({ found: null, declared: true, looked: LOOKED, version: "v0.290.0", ...reading });

/**
 * The doctor's checks on a machine whose UI build reads as `reading`, by name.
 * @param reading the UI build reading that replaces the stand-in's own
 */
const uiBuildChecks = async (reading: Partial<ReturnType<DoctorDependencies["uiBuild"]>>) => {
  const checks = await diagnose(dependencies({ uiBuild: uiBuildOf(reading) }));
  return byName(checks);
};

test("A11-191: doctor's ui build row is ok, naming the folder / is served from, when the build is there", async () => {
  const checks = await uiBuildChecks({ found: LOOKED });
  assert.deepEqual(checks["ui build"], { name: "ui build", ok: true, detail: `/ is served from ${LOOKED}`, fix: null });
});

test("A11-191: a version whose release declares a UI build and has none fails, says where it looked, and the fix is `atomaut doctor --fix`, which fetches it now", async () => {
  const checks = await uiBuildChecks({});
  assert.deepEqual(checks["ui build"], {
    name: "ui build", ok: false, fix: "run `atomaut doctor --fix`, which fetches it now (or `atomaut update`)",
    detail: `v0.290.0 should have a UI build and none is in ${LOOKED}, so / shows the missing-build page`,
  });
  assert.match(report(Object.values(checks)), /FAIL {2}ui build: v0\.290\.0 should have a UI build and none is in .*\n {6}fix: run `atomaut doctor --fix`, which fetches it now \(or `atomaut update`\)/);
});

test("A11-191: a checkout's fix is to build it, and the main channel's is to move to a release, which has a build to fetch", async () => {
  const checkoutChecks = await uiBuildChecks({ version: null, looked: "/src/agent-org/ui-build" });
  const checkout = checkoutChecks["ui build"];
  assert.equal(checkout.ok, false);
  assert.equal(checkout.fix, "run `pnpm ui:build`");
  assert.match(checkout.detail, /^this version should have a UI build and none is in \/src\/agent-org\/ui-build/);
  const mainChecks = await uiBuildChecks({ version: "main-1a2b3c4d" });
  const main = mainChecks["ui build"];
  assert.equal(main.ok, false);
  assert.equal(main.fix, "main has no release to fetch a UI build from: run `atomaut update --channel release`, which moves to the newest release");
});

test("A11-191: a version whose release declares no UI build is ok, and says so, and a build that is there is ok whatever the release declares", async () => {
  const undeclaredChecks = await uiBuildChecks({ declared: false });
  const undeclared = undeclaredChecks["ui build"];
  assert.deepEqual(undeclared, { name: "ui build", ok: true, detail: "this version ships no UI build", fix: null });
  const developmentChecks = await uiBuildChecks({ declared: false, found: "/src/agent-org/ui/dist", version: null });
  const development = developmentChecks["ui build"];
  assert.equal(development.detail, "/ is served from /src/agent-org/ui/dist");
  assert.equal(development.warning, undefined);
});
