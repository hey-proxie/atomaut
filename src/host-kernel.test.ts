// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `host-kernel.ts` starts a process only through the injected `run` (its comment on the row is the code host's `commentOnCheckoutRowByInput`, in `--read-back`'s main, never called here), reads herdr only through the injected `agents`, and the record is a temp-dir fixture; nothing here reboots, stops a timer or reaches a network a11ign/a11ign#4046: a newer kernel than the one running is NOTED by `host:check`, and the org does the drained reboot in #3846's order. FIXTURES ONLY.
/**
 * Every host here is a fixture: no test reads or changes this machine. The hang settings file is owned by this module, and `softlockup_panic = 0` is written here, so no host check can put 1 back. Rendered against a host built here, never the machine's own declaration, because CI has no `a11y-witness` checkout to read it from.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { kernelNotes, kernelReading, parseRelease, recordStore } from "./host-kernel-program.ts";
import { driftReport } from "./host-units.ts";
import { moduleSource } from "./lib/source-reading/source-text-reads.ts";
import { BOOT, NOW, notesFor, scratchDirectory } from "./host-kernel/fake-host.test.support.ts";

const scratch = scratchDirectory();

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

describe("the record store", () => {
  test("round-trips, answers null for an absent record, and THROWS for a corrupt one", () => {
    const path = join(scratch, "state", "kernel-reboot.json");
    const store = recordStore(path);
    assert.equal(store.read(), null);
    store.write({ at: NOW, from: "a", to: "b" });
    assert.deepEqual(store.read(), { at: NOW, from: "a", to: "b" });
    writeFileSync(path, "{not json");
    assert.throws(() => store.read(), /is not JSON/);
    store.write(null);
    assert.equal(store.read(), null);
  });
});
