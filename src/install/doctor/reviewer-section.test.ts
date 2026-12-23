/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { test } from "node:test";
import { byName, deps, execOf, gateLoads, hostWithProviders, assertRow } from "./fake-machine-fixture.ts";
import { diagnose } from "./diagnose.ts";
import assert from "node:assert/strict";
import type { DoctorDeps } from "./doctor-deps.ts";
import { tmpDirForFile } from "../../lib/tmp-fixture.ts";
import { writeReviewerMemory, reviewerMemoryPath, noReviewerMemory } from "../../ticket-mode/reviewer-port.ts";
import { defaultDoctorDeps } from "./machine-deps.ts";
import { join } from "node:path";

// A11-145, A11-161: Codex, which the atomic reviewer runs on, is on the path and logged in. The reviewer plugin's checks run `which codex` and `codex login status` through the exec seam.
test("A11-145: doctor checks Codex under the atomic reviewer: on the path, and logged in; no reviewer checks nothing of it", async () => {
  const atomic = JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { providers: { reviewer: { provider: "atomic" } } } });
  const loggedIn = byName(await diagnose(deps({ readFile: () => atomic })));
  assert.deepEqual([loggedIn.codex.ok, loggedIn.codex.detail], [true, "/home/me/.local/bin/codex, logged in"]);
  const missing = byName(await diagnose(deps({ readFile: () => atomic, exec: execOf({ codex: null }) })));
  assert.equal(missing.codex.ok, false);
  assert.equal(missing.codex.detail, "`codex` is not on PATH, so the atomic reviewer cannot run");
  assert.equal(missing["reviewer (atomic)"].ok, false);
  const notIn = byName(await diagnose(deps({ readFile: () => atomic, exec: execOf({ codexStatus: 1 }) })));
  assert.equal(notIn.codex.detail, "Codex is not logged in");
  assert.equal(notIn.codex.fix, "run `codex login`, then `atomaut doctor` again");
  const asked: string[] = [];
  const base = execOf();
  const none = byName(await diagnose(deps({ exec: (file, args, options) => { if (file === "codex" || file === "which") asked.push(file); return base(file, args, options); } })));
  assert.equal(none.codex, undefined);
  assert.deepEqual(asked, [], "no reviewer, so Codex is not asked for");
});

test("A11-144: an atomic reviewer fails when its gate does not load, and the row says so with the gate's check; no reviewer asks the gate nothing", async () => {
  const atomic = JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { providers: { reviewer: { provider: "atomic" } } } });
  const refused = byName(await diagnose(deps({ readFile: () => atomic, reviewing: gateLoads("the gate's modules do not load") })));
  assert.equal(refused["reviewer gate"].ok, false);
  assert.equal(refused["reviewer (atomic)"].ok, false);
  assert.equal(refused["reviewer (atomic)"].detail, "from tickets.providers.reviewer: the gate's modules do not load");
  const loads = byName(await diagnose(deps({ readFile: () => atomic })));
  assert.equal(loads["reviewer (atomic)"].ok, true);
  let asked = false;
  const none = byName(await diagnose(deps({ reviewing: { ...gateLoads(), loadGate: async () => { asked = true; } } })));
  assert.equal(none["reviewer (none)"].ok, true);
  assert.equal(asked, false, "no reviewer, so no gate is loaded");
});

// A11-161: reviews required, and no reviewer to do them. The reviewer's section fails, naming the command that puts one back; a machine that does not require one says nothing more.
test("A11-161: with reviews required and the reviewer switched off, the reviewer section fails with `atomaut plugin enable atomic`; with none installed it says `atomaut plugin install atomic`", async () => {
  const disabled = byName(await diagnose(deps({ readFile: () => hostWithProviders({ reviewer: { provider: "atomic", enabled: false } }) })));
  assertRow(disabled, "reviewer (atomic, disabled)", { ok: false, detail: "reviews are required and the reviewer is off: starts no reviewer", fix: "atomaut plugin enable atomic" });
  const none = byName(await diagnose(deps({ readFile: () => hostWithProviders({ reviewer: { provider: "none", required: true } }) })));
  assertRow(none, "reviewer (none)", { ok: false, detail: "reviews are required and the reviewer is off: starts no reviewer", fix: "atomaut plugin install atomic" });
  assert.equal(disabled["host file"].ok, true, "the host file itself reads");
});

test("A11-161: a machine that does not require a reviewer passes with none or with it switched off, and says it starts none", async () => {
  const none = byName(await diagnose(deps()));
  assertRow(none, "reviewer (none)", { ok: true, detail: /starts no reviewer/ });
  const people = byName(await diagnose(deps({ readFile: () => hostWithProviders({ reviewer: { provider: "atomic", enabled: false, required: false } }) })));
  assertRow(people, "reviewer (atomic, disabled)", { ok: true, detail: "disabled: starts no reviewer" });
  const enabled = byName(await diagnose(deps({ readFile: () => hostWithProviders({ reviewer: { provider: "atomic" } }) })));
  assertRow(enabled, "reviewer (atomic)", { ok: true });
});

test("A11-161: reviews required with a reviewer that is on is not the failure: it is the reviewer's own checks that decide (its gate, Codex)", async () => {
  const refusing = byName(await diagnose(deps({ readFile: () => hostWithProviders({ reviewer: { provider: "atomic", required: true } }), reviewing: gateLoads("the gate's modules do not load") })));
  assertRow(refusing, "reviewer (atomic)", { ok: false, detail: /the gate's modules do not load/ });
  assert.equal(refusing["reviewer (atomic)"].fix, "fix what it names: no reviewer starts while the gate does not load", "the fix is the gate's, not the enable command: the reviewer is enabled");
});

// A11-241: herdr refusing to start the reviewer is shown in doctor with herdr's reason, rather than retried in silence.
const ATOMIC = hostWithProviders({ reviewer: { provider: "atomic" } });
const REFUSED_START: DoctorDeps["reviewerRefusals"] = () => [{ url: "https://github.com/a11ign/announcement-emulator/pull/11", head: "1a2b3c4d5e6f", count: 3,
  reason: 'herdr refused to start "reviewer-announcement-emulator-11" (invalid_agent_name: agent name must start with a lowercase letter and contain only lowercase letters, digits, \'-\' or \'_\' (1-32 characters))' }];

test("A11-241: a reviewer start herdr refused fails `reviewer starts`, naming the pull request, its head, how often, and herdr's reason, which is the fix; the reviewer's row says so too", async () => {
  const checks = byName(await diagnose(deps({ readFile: () => ATOMIC, reviewerRefusals: REFUSED_START })));
  assertRow(checks, "reviewer starts", { ok: false,
    detail: /^a11ign\/announcement-emulator #11 at 1a2b3c4d refused 3 times: herdr refused to start "reviewer-announcement-emulator-11" \(invalid_agent_name: agent name must start with a lowercase letter/,
    fix: /^herdr refused to start "reviewer-announcement-emulator-11" \(invalid_agent_name: .*\): fix what herdr says, and the board starts the reviewer again on its next sweep$/ });
  assert.equal(checks["reviewer (atomic)"].ok, false, "the provider's row summarises it");
  assert.match(checks["reviewer (atomic)"].detail, /invalid_agent_name/);
});

test("A11-241: `reviewer starts` passes while herdr refuses nothing, and a machine with no reviewer has no such row, whatever its memory holds", async () => {
  assertRow(byName(await diagnose(deps({ readFile: () => ATOMIC }))), "reviewer starts", { ok: true, detail: "herdr has refused no reviewer start" });
  const none = byName(await diagnose(deps({ reviewerRefusals: REFUSED_START })));
  assert.equal(none["reviewer starts"], undefined);
  assert.equal(none["reviewer (none)"].ok, true);
});

test("A11-241: the refusals doctor reads are the ones the pool wrote to its reviewer memory file, split into pull request and head", () => {
  const stateDir = tmpDirForFile("doctor-refusals-");
  const key = "https://github.com/a11ign/announcement-emulator/pull/11@1a2b3c4d5e6f";
  writeReviewerMemory(reviewerMemoryPath(stateDir), { ...noReviewerMemory(), refusals: new Map([[key, { reason: "herdr refused to start \"r\" (no)", count: 2 }]]) });
  assert.deepEqual(defaultDoctorDeps().reviewerRefusals(stateDir), [{ url: "https://github.com/a11ign/announcement-emulator/pull/11", head: "1a2b3c4d5e6f", count: 2, reason: "herdr refused to start \"r\" (no)" }]);
  assert.deepEqual(defaultDoctorDeps().reviewerRefusals(join(stateDir, "absent")), [], "no memory file is nothing refused");
});
