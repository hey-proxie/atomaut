// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import "../host-units-project.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { Asked } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { systemctlStub, WITHOUT_MESSAGING, shippedText } from "./host-units-fixture.ts";
import { shippedUnits, shippedUnitText } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { unitState, unitDrift, windowEnd } from "../../host-units/host-drift-findings-and-notes.ts";
import { hostUnitsInstall } from "../../host-units.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { windowEndNotes } from "../../host-units/gh-wrapper-and-notes.ts";
import type { WindowHostState } from "./shadow-window-timer-record.types.ts";

after(standInForFile(gitSaysNoCheckout));

/**
 * The installer asks git which checkout the project's units are read from, only to print it: the answer here is that there is none.
 * @param asked the program the installer asked for
 * @param asked.file the program's name
 */
function gitSaysNoCheckout({ file }: Asked) {
  return file === "git" ? { status: 128, stderr: "fatal: not a git repository\n" } : undefined;
}

const WINDOW_TIMER = "a11ign-shadow-window.timer";
const STOP_ROW = '{"kind":"stop","cause":"cancelled-by-chairman-ruling","ticks":355,"at":"2026-10-02T06:52:12.000Z"}';
const TICK_ROW = '{"tickMs":1,"tick":"t","differences":[]}';
const MARKER_PATH = "/nowhere/shadow-window-open";
/** An empty installed directory of this file's own: the fixture serves the SHIPPED text for it, so the copy is current on a CI runner as on a host. */
const FAKE_INSTALLED_DIR = temporaryDirectoryForFile("host-units-window-");

/**
 * The real shipped pair, with only the record and the marker faked: where the record lives is read off the rendered service, not typed here.
 *
 * @param options the window's record, its marker and the timer's state
 * @param options.record the diff record's text, or null when the file is missing
 * @param options.marker the marker's text, or null when the marker is absent
 * @param options.enabled whether the window timer is enabled
 */
const windowHost = ({ record, marker, enabled }: WindowHostState) => {
  const read = ((path: string) => {
    if (path.endsWith("diff-record.jsonl")) { if (record === null) throw new Error("ENOENT"); return record; }
    if (path === MARKER_PATH) { if (marker === null) throw new Error("ENOENT"); return marker; }
    if (path.startsWith(`${FAKE_INSTALLED_DIR}/`)) return shippedUnitText(basename(path)) ?? "";
    return readFileSync(path, "utf8");
  }) as never;
  return { read, markerPath: MARKER_PATH, installedDir: FAKE_INSTALLED_DIR, exists: (() => true) as never,
    systemctl: systemctlStub({ "is-enabled": { [WINDOW_TIMER]: enabled }, "is-active": { [WINDOW_TIMER]: "active" } }) };
};

const REARMED = '{"schema":1,"t0":"2026-10-02T09:00:00.000Z"}';
const STALE_MARKER = '{"schema":1,"t0":"2026-10-01T06:00:00.000Z"}';

test("#2971: the cross product -- (stop | no stop | stop then re-armed) x (enabled | disabled) -- and only the DISABLED, ENDED one is quiet", () => {
  const cases = [
    { name: "no stop row, disabled: today's finding, the positive control", record: TICK_ROW, marker: null, enabled: "disabled", problem: "NOT ENABLED" },
    { name: "no record at all, disabled", record: null, marker: null, enabled: "disabled", problem: "NOT ENABLED" },
    { name: "stop row, disabled", record: `${TICK_ROW}\n${STOP_ROW}\n`, marker: null, enabled: "disabled", problem: undefined },
    { name: "stop row, marker left over from the SAME window, disabled", record: `${STOP_ROW}\n`, marker: STALE_MARKER, enabled: "disabled", problem: undefined },
    { name: "stop row then a LATER marker, disabled", record: `${STOP_ROW}\n`, marker: REARMED, enabled: "disabled", problem: "NOT ENABLED" },
    { name: "no stop row, enabled", record: TICK_ROW, marker: null, enabled: "enabled", problem: undefined },
    { name: "stop row, enabled", record: `${STOP_ROW}\n`, marker: null, enabled: "enabled", problem: undefined },
    { name: "stop row then a LATER marker, enabled", record: `${STOP_ROW}\n`, marker: REARMED, enabled: "enabled", problem: undefined },
  ] as const;
  for (const testCase of cases) {
    const found = unitDrift([unitState(WINDOW_TIMER, windowHost(testCase))]).map((f) => f.problem);
    assert.deepEqual(found, testCase.problem === undefined ? [] : [testCase.problem], testCase.name);
  }
});

test("#2971: it is NAMED, not silent -- the ended window is a note with its cause, and a re-armed one is not", () => {
  const [note] = windowEndNotes(windowHost({ record: `${STOP_ROW}\n`, marker: null, enabled: "disabled" }));
  assert.equal(note.unit, WINDOW_TIMER);
  assert.equal(note.problem, "EXPECTED DISABLED -- ITS WINDOW ENDED");
  assert.match(note.detail, /cancelled-by-chairman-ruling, 355 ticks/);
  assert.deepEqual(windowEndNotes(windowHost({ record: `${STOP_ROW}\n`, marker: REARMED, enabled: "disabled" })), []);
  assert.deepEqual(windowEndNotes(windowHost({ record: `${STOP_ROW}\n`, marker: null, enabled: "enabled" })), [],
    "a timer that is enabled has nothing to explain");
});

/**
 * `hostUnitsInstall` over the real shipped directory, with the window timer's state and record faked, keeping every systemctl call and every line it printed.
 *
 * @param host the window timer's record, marker and enabled state, as `windowHost` takes them
 * @param host.record the diff record's text, or null when the file is missing
 * @param host.marker the marker's text, or null when the marker is absent
 * @param host.enabled whether the window timer is enabled
 */
const installOver = (host: WindowHostState) => {
  const base = windowHost(host);
  const calls: string[][] = [];
  const lines: string[] = [];
  const systemctl = (commandArguments: string[]) => {
    calls.push(commandArguments);
    return ["is-enabled", "is-active"].includes(commandArguments[0]) ? base.systemctl(commandArguments) : "";
  };
  hostUnitsInstall({ ...base, systemctl: systemctl as never, declaredKeys: WITHOUT_MESSAGING, write: (() => undefined) as never,
    mkdir: (() => undefined) as never, out: (line: string) => { lines.push(line); } } as never);
  return { enables: calls.filter((c) => c[0] === "enable"), lines };
};
const doesEnableWindowTimer = (enables: string[][]) => enables.some((c) => c[2] === WINDOW_TIMER);

test("#3484: a disabled timer with a `stop` row gets NO enable and is SKIPPED with the cause; the same install without the row DOES enable it", () => {
  const ended = installOver({ record: `${TICK_ROW}\n${STOP_ROW}\n`, marker: null, enabled: "disabled" });
  assert.equal(doesEnableWindowTimer(ended.enables), false, "the ended window is not restarted");
  assert.ok(ended.lines.some((line) => line.startsWith(`SKIPPED ${WINDOW_TIMER} -- its window ended (cancelled-by-chairman-ruling, 355 ticks, 2026-10-02T06:52:12.000Z)`)), ended.lines.join(""));
  assert.ok(ended.enables.length > 0, "CONTROL: it skips ONE timer and still enables the others");
  const control = installOver({ record: TICK_ROW, marker: null, enabled: "disabled" });
  assert.equal(doesEnableWindowTimer(control.enables), true, "POSITIVE CONTROL: no stop row, the same timer is enabled --now");
  assert.ok(control.lines.every((line) => !line.startsWith("SKIPPED")), "and nothing is reported skipped");
  assert.equal(control.enables.length, ended.enables.length + 1, "the skip declines exactly one timer");
});

test("#3484: the other two cases are enabled as before -- no record at all (a deliberate stop), and a stop that a LATER marker superseded", () => {
  assert.equal(doesEnableWindowTimer(installOver({ record: null, marker: null, enabled: "disabled" }).enables), true, "no window record: not this installer's to decide, so enabled");
  assert.equal(doesEnableWindowTimer(installOver({ record: `${STOP_ROW}\n`, marker: REARMED, enabled: "disabled" }).enables), true, "re-armed after the stop: enabled");
  assert.equal(doesEnableWindowTimer(installOver({ record: `${STOP_ROW}\n`, marker: null, enabled: "enabled" }).enables), true,
    "an enabled timer keeps its idempotent enable --now, which is what restarts one that is enabled but dead (#1858)");
});

test("#3484: no enable the installer makes is bare, skip or not -- and the checker's note says what the installer does", () => {
  for (const enables of [installOver({ record: `${STOP_ROW}\n`, marker: null, enabled: "disabled" }).enables, installOver({ record: null, marker: null, enabled: "disabled" }).enables]) {
    for (const call of enables) assert.deepEqual(call.slice(0, 2), ["enable", "--now"], `bare enable in ${JSON.stringify(call)}`);
  }
  const [note] = windowEndNotes(windowHost({ record: `${STOP_ROW}\n`, marker: null, enabled: "disabled" }));
  assert.doesNotMatch(note.detail, /would restart it/, "the installer no longer restarts it");
  assert.match(note.detail, /`host:install` skips it/);
});

test("#2971: a record or marker that cannot be read keeps the finding -- could-not-tell is not ended", () => {
  const unparsable = windowHost({ record: `${STOP_ROW}\nnot json\n`, marker: null, enabled: "disabled" });
  assert.equal(windowEnd(WINDOW_TIMER, unparsable), null, "a record with a line nobody can parse is not read");
  const garbledMarker = windowHost({ record: `${STOP_ROW}\n`, marker: "{", enabled: "disabled" });
  assert.equal(windowEnd(WINDOW_TIMER, garbledMarker), null, "a marker with no readable T0 may be a re-arm, so the stop is not trusted");
  assert.deepEqual(unitDrift([unitState(WINDOW_TIMER, garbledMarker)]).map((f) => f.problem), ["NOT ENABLED"]);
});

test("#2971: no other timer is excused -- one that names no record reads NOT ENABLED whatever file exists, and the record is found, not named", () => {
  const ended = windowHost({ record: `${STOP_ROW}\n`, marker: null, enabled: "disabled" });
  const others = shippedUnits().filter((u: string) => u.endsWith(".timer") && u !== WINDOW_TIMER);
  assert.ok(others.length > 0, "CONTROL: there are other shipped timers to check");
  const assertTimerIsNotExcused = (unit: string) => {
    assert.equal(windowEnd(unit, ended), null, `${unit} names no window record`);
    const disabled = { ...ended, systemctl: systemctlStub({ "is-enabled": { [unit]: "disabled" }, "is-active": { [unit]: "inactive" } }) };
    assert.deepEqual(unitDrift([unitState(unit, disabled)]).map((f) => f.problem), ["NOT ENABLED"], unit);
  };
  for (const unit of others) assertTimerIsNotExcused(unit);
  assert.match(shippedText(WINDOW_TIMER), /^Requires=\S*shadow-window\.service$/m, "the pair is what the reader walks");
  assert.match(shippedText("a11ign-shadow-window.service"), /--record=\S+diff-record\.jsonl/, "and the service is where the record is named");
});
