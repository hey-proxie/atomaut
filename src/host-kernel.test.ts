// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `host-kernel.ts` starts a process only through the injected `run` (its comment on the row is the code host's `commentOnCheckoutRowByInput`, in `--read-back`'s main, never called here), reads herdr only through the injected `agents`, and the record is a temp-dir fixture; nothing here reboots, stops a timer or reaches a network a11ign/a11ign#4046: a newer kernel than the one running is NOTED by `host:check`, and the org does the drained reboot in #3846's order. FIXTURES ONLY.
/**
 * Every host here is a fixture: no test reads or changes this machine. The hang settings file is owned by this module, and `softlockup_panic = 0` is written here, so no host check can put 1 back. Rendered against a host built here, never the machine's own declaration, because CI has no `a11y-witness` checkout to read it from.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { kernelFindings, kernelNotes, kernelReading, parseRelease, readBack, readBackOwed } from "./host-kernel.ts";
import { driftReport } from "./host-units.ts";
import { moduleSource } from "./lib/source-text-reads.ts";
import { BOOT, HOUR, NOW, cleanHost } from "./host-kernel/host-kernel-fixture.ts";

/**
 * @param running the kernel release the host runs
 * @param boot the file names in /boot
 */
const notesFor = (running: string, boot: string[] = BOOT) => kernelNotes({ uname: () => `${running}\n`, bootEntries: () => boot });

describe("the note: version order, and what a refused read is", () => {
  test("running 7.0.0-34 over installed 7.0.0-38 gives the note, named as the row words it", () => {
    const [note, ...rest] = notesFor("7.0.0-34-generic");
    assert.equal(note.problem, "newer kernel installed, not running: 7.0.0-38-generic over 7.0.0-34-generic");
    assert.equal(rest.length, 0);
  });

  test("running 7.0.0-38 with the same /boot gives none (the twin), and the same reader notes the other running kernel (emptiness's control)", () => {
    assert.deepEqual(notesFor("7.0.0-38-generic"), []);
    assert.equal(notesFor("7.0.0-34-generic").length, 1);
  });

  test("a running kernel NEWER than every installed one gives none", () => {
    assert.deepEqual(notesFor("7.0.0-100-generic"), []);
  });

  test("7.0.0-100 over 7.0.0-38 is newer: VERSION order, where the string order says the opposite", () => {
    assert.ok("7.0.0-100-generic" < "7.0.0-38-generic", "the control: as strings, 100 sorts BEFORE 38");
    const [note] = notesFor("7.0.0-38-generic", [...BOOT, "vmlinuz-7.0.0-100-generic"]);
    assert.equal(note.problem, "newer kernel installed, not running: 7.0.0-100-generic over 7.0.0-38-generic");
  });

  test("`vmlinuz`, `vmlinuz.old` and another flavour are not candidates", () => {
    assert.deepEqual(notesFor("7.0.0-38-generic", [...BOOT, "vmlinuz-7.0.0-99-lowlatency", "vmlinuz-7.0.0-99-generic.dpkg-bak"]), []);
    assert.equal(parseRelease("vmlinuz.old"), null);
    assert.deepEqual(parseRelease("7.0.0-38-generic"), { nums: [7, 0, 0, 38], flavour: "generic" });
  });

  test("a refused read of the running kernel is NOT READ, never clear", () => {
    const [note] = kernelNotes({ uname: () => { throw new Error("uname: permission denied"); }, bootEntries: () => BOOT });
    assert.equal(note.problem, "NOT READ");
    assert.match(note.detail, /running kernel .* could not be read: uname: permission denied/);
    assert.equal(kernelReading(() => { throw new Error("x"); }, () => BOOT).state, "not-read");
  });

  test("a refused read of /boot is NOT READ, never clear", () => {
    const [note] = kernelNotes({ uname: () => "7.0.0-34-generic", bootEntries: () => { throw new Error("EACCES"); } });
    assert.equal(note.problem, "NOT READ");
    assert.match(note.detail, /\/boot could not be listed: EACCES/);
  });

  test("a /boot with no kernel of the running flavour, and a running name that is no release, are NOT READ too", () => {
    assert.equal(notesFor("7.0.0-34-generic", ["vmlinuz", "vmlinuz.old"])[0].problem, "NOT READ");
    assert.equal(notesFor("custom-build", BOOT)[0].problem, "NOT READ");
  });

  test("host:check PRINTS the note against a fixture and the note is not a failure (driftReport's notes block); with the kernels equal it prints none", () => {
    const printed = driftReport([], notesFor("7.0.0-34-generic"));
    assert.match(printed, /notes \(not failures\):\n {2}kernel: newer kernel installed, not running: 7\.0\.0-38-generic over 7\.0\.0-34-generic/);
    assert.doesNotMatch(driftReport([], notesFor("7.0.0-38-generic")), /newer kernel/);
  });

  test("the wiring: host-units.ts adds the note to hostNotes and the findings to hostFindings", () => {
    const source = moduleSource("host-units.ts");
    assert.match(source, /function hostNotes\(\)[^}]*\.\.\.kernelNotes\(\)/);
    assert.match(source, /function hostFindings\(\)[^}]*\.\.\.kernelFindings\(/);
  });
});

describe("the read-back after boot", () => {
  const record = { at: NOW - HOUR, from: "7.0.0-34-generic", to: "7.0.0-38-generic", row: 4046 };

  test("it is owed when the host booted after the record and none was posted; not before, not twice, not with no record", () => {
    assert.equal(readBackOwed(record, NOW - 30 * 60_000), true);
    assert.equal(readBackOwed(record, NOW - 2 * HOUR), false, "this boot predates the record");
    assert.equal(readBackOwed({ ...record, readBackAt: NOW }, NOW - 30 * 60_000), false);
    assert.equal(readBackOwed(null, NOW), false);
  });

  test("host:check raises an owed read-back as a finding naming the command", () => {
    const [finding] = kernelFindings({ uname: () => "7.0.0-38-generic", bootEntries: () => BOOT, reads: cleanHost(), now: () => NOW, bootedAt: () => NOW - 30 * 60_000,
      store: () => ({ read: () => record, write: () => {} }) });
    assert.equal(finding.problem, "REBOOT NOT READ BACK");
    assert.match(finding.detail, /--read-back/);
  });

  test("a boot time that cannot be read is a NOT READ finding, not an exception that crashes host:check (#367 review)", () => {
    const refused = () => { throw new Error("EACCES: /proc/uptime"); };
    const base = { uname: () => "7.0.0-38-generic", bootEntries: () => BOOT, reads: cleanHost(), now: () => NOW, bootedAt: refused };
    const [finding, ...rest] = kernelFindings({ ...base, store: () => ({ read: () => record, write: () => {} }) });
    assert.equal(finding.problem, "NOT READ");
    assert.match(finding.detail, /boot time could not be read/);
    assert.deepEqual(rest, []);
    assert.deepEqual(kernelFindings({ ...base, store: () => ({ read: () => null, write: () => {} }) }), []);
    assert.deepEqual(kernelFindings({ ...base, store: () => ({ read: () => ({ ...record, readBackAt: NOW }), write: () => {} }) }), []);
    const looped = kernelFindings({ ...base, uname: () => "7.0.0-34-generic", store: () => ({ read: () => ({ ...record, at: NOW - 2 * HOUR }), write: () => {} }) });
    assert.deepEqual(looped.map((f) => f.problem), ["NOT READ", "REBOOTED INSIDE 24 H, NEWER KERNEL STILL NOT RUNNING"]);
  });

  const deps =(over: Partial<Parameters<typeof readBack>[0]> = {}) => ({
    run: (argv: string[]) => (argv.includes("show") ? "747554924\n" : "active\n"),
    uname: () => "7.0.0-38-generic\n", agents: () => [{ label: "ceo", status: "idle" }], seats: () => ["ceo"],
    proc: (name: string) => ({ softlockup_panic: "1", panic_on_rcu_stall: "1", panic_on_oops: "1", hung_task_panic: "0", panic: "10" })[name] + "\n",
    tracePages: async () => "https://host/ answered 200, 1102 characters", ...over,
  });

  test("it reads the kernel, the five sysctls, the tick, the seats and the trace pages", async () => {
    const lines = await readBack(deps());
    assert.deepEqual(lines, ["- uname -r: 7.0.0-38-generic", "- kernel.softlockup_panic: 1", "- kernel.panic_on_rcu_stall: 1", "- kernel.panic_on_oops: 1",
      "- kernel.hung_task_panic: 0", "- kernel.panic: 10", "- work tick: fired since boot; timer active", "- standing seats: every persistent seat is listed",
      "- trace pages: https://host/ answered 200, 1102 characters"]);
  });

  test("each refused read is NOT READ on its own line, and a tick that has not fired, a missing seat are said", async () => {
    const lines = await readBack(deps({
      run: (argv) => (argv.includes("show") ? "0\n" : "active\n"), seats: () => ["ceo", "liaison"],
      proc: (name) => { if (name === "panic") throw new Error("EACCES"); return "1"; },
      tracePages: async () => { throw new Error("tailscale serve publishes no web handler"); } }));
    assert.ok(lines.includes("- kernel.panic: NOT READ (EACCES)"));
    assert.ok(lines.includes("- work tick: has NOT fired since boot; timer active"));
    assert.ok(lines.includes("- standing seats: ABSENT: liaison"));
    assert.ok(lines.includes("- trace pages: NOT READ (tailscale serve publishes no web handler)"));
    assert.equal(lines.length, 9);
  });
});
