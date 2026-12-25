// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- spawns `doctor` as its own process on a temporary host file, with a `gh` of its own that refuses every call, and reads nothing else
/**
 * END TO END: `doctor` and `doctor --fix --dry-run` as processes of their own on a ticket-only host (A11-144), which is what shows they load no project declaration there. What the planner decides is in
 * `migrate-host.test.ts`; `--fix` for real is in `migrate-host-ticket-only.e2e.test.ts` and `migrate-host-shapes.e2e.test.ts`, one host shape in each so that each file stays within its programs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { TICKET_ONLY_FILE } from "./host-shapes.test.support.ts";
import { DOCTOR, plainDoctorEnvironment } from "./migrate-host-doctor.test.support.ts";

test("A11-144: doctor and doctor --fix run on a ticket-only host with no primary, in processes that do not load the project declaration", () => {
  const host = join(temporaryDirectory("doctor-ticket-only-"), "host.json");
  writeFileSync(host, JSON.stringify(TICKET_ONLY_FILE, null, 2));
  const environment = plainDoctorEnvironment(host);
  const fix = spawnSync(process.execPath, [DOCTOR, "--fix", "--dry-run"], { env: environment, encoding: "utf8" });
  assert.equal(fix.status, 0, fix.stderr);
  assert.match(fix.stdout, /would move, and nothing is written/);
  assert.doesNotMatch(fix.stderr, /REFUSED|ProjectDeclarationRefusal/);
  const plain = spawnSync(process.execPath, [DOCTOR], { env: environment, encoding: "utf8", timeout: 120_000 });
  assert.doesNotMatch(plain.stderr, /REFUSED|ProjectDeclarationRefusal/);
  assert.match(plain.stdout, /host file: .*: 1 repositories/);
});
