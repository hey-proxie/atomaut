// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: herdr -- every probe here runs a stub `herdr` put first on PATH in a child process; the real herdr is never reached
/**
 * agent-org#1487: A PROBE OF AN ENDED SEAT WRITES NOTHING TO THE TICK'S JOURNAL, AND ANY OTHER REFUSAL STILL DOES.
 *
 * `herdr` answers `agent_not_found` / `pane_not_found` for every seat that has ended, and every caller reads that as gone. The runner used to
 * inherit the tick's stderr, so each such answer was written to the journal once per probe per tick. These tests run the REAL runner in a child
 * process, so the child's stderr stands for the tick's, and the stub `herdr` stands for the real one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { Probe, Probes } from "./wake-herdr-stderr.types.ts";

const moduleUrl = (path: string): string => pathToFileURL(fileURLToPath(new URL(path, import.meta.url))).href;
const HERDR_AGENTS = moduleUrl("../../agents/herdr-agents.ts");
const HOST_UNITS = moduleUrl("../../host-units/gh-wrapper-and-notes.ts");
const PROMPT_SESSION = moduleUrl("../../sessions/prompt-session-program.ts");
const TELL_BLOCKED = moduleUrl("../../worker-state/tell-blocked.ts");

/** What separates one probe's stderr from the next one's in the child's. */
const MARK = "\u{1E}";

/**
 * The child that probes once for each case, so that one `node` serves them all: `readAgents()` through its default runner, `herdrRun` with its thrown error printed so the test can read what
 * rode on it, `liveClaudeSessions` (which CATCHES a refused probe and reads it as "no listing"), and `tellBlocked` through its default pane reader.
 */
const DRIVER = `
import { herdrRun, readAgents } from ${JSON.stringify(HERDR_AGENTS)};
import { liveClaudeSessions } from ${JSON.stringify(HOST_UNITS)};
import { tellBlocked } from ${JSON.stringify(TELL_BLOCKED)};
const thrown = () => { try { return herdrRun(["--session", "org", "agent", "get", "worker-1"]); } catch (err) { return String(err.stderr); } };
const pane = () => JSON.stringify(tellBlocked({ roster: [{ label: "worker-1", status: "blocked" }], path: process.argv[2], send: () => {} }));
const probes = [
  ["listing agent_not_found", "agent_not_found", () => JSON.stringify(readAgents())],
  ["listing pane_not_found", "pane_not_found", () => JSON.stringify(readAgents())],
  ["thrown agent_not_found", "agent_not_found", thrown],
  ["listing agent_blocked", "agent_blocked", () => JSON.stringify(readAgents())],
  ["caught agent_not_found", "agent_not_found", () => JSON.stringify(liveClaudeSessions())],
  ["caught pane_not_found", "pane_not_found", () => JSON.stringify(liveClaudeSessions())],
  ["pane on the menu", "menu", pane],
];
const said = {};
for (const [name, code, probe] of probes) {
  process.stderr.write(${JSON.stringify(MARK)} + name + ${JSON.stringify(MARK)});
  process.env.HERDR_ANSWERS = code;
  said[name] = probe();
}
process.stdout.write(JSON.stringify(said));
`;

/** The child for a caller that LETS the refusal escape: `defaultRun` throws and nothing in the child catches it. */
const ESCAPING_DRIVER = `
import { defaultRun } from ${JSON.stringify(PROMPT_SESSION)};
defaultRun(["--session", "org", "agent", "get", "worker-1"]);
`;

/** A `herdr` that shows the limit menu when `HERDR_ANSWERS` is `menu`, and else refuses with that code on stderr, as a refused probe does. */
const HERDR = String.raw`#!/bin/sh
if [ "$HERDR_ANSWERS" = menu ]; then
  case "$*" in *"--source recent"*) printf '1. Stop and wait for limit to reset\n3. Switch to usage credits\n'; exit 0 ;; esac
  exit 1
fi
printf '{"error":{"code":"%s","message":"%s"}}\n' "$HERDR_ANSWERS" "$HERDR_ANSWERS" >&2
exit 1
`;

const directory = temporaryDirectoryForFile("herdr-stderr-");
writeFileSync(join(directory, "herdr"), HERDR);
chmodSync(join(directory, "herdr"), 0o755);

/** The one run of {@link DRIVER}, read per probe: what it printed, and what reached the child's stderr while it ran. */
function probesOnce(): Probes {
  const child = runChild(DRIVER);
  assert.equal(child.status, 0, child.stderr);
  const said = JSON.parse(child.stdout) as Record<string, string>;
  const parts = child.stderr.split(MARK);
  return (name) => ({ status: child.status, stdout: said[name], stderr: parts[parts.indexOf(name) + 1] });
}

function runChild(driver: string, environment: Record<string, string> = {}): Probe {
  const script = join(directory, "driver.mts");
  writeFileSync(script, driver);
  const child = spawnSync(process.execPath, [script, join(directory, "told.json")], { encoding: "utf8", env: { ...process.env, PATH: `${directory}:${process.env.PATH ?? ""}`, ...environment } });
  return { status: child.status, stdout: child.stdout, stderr: child.stderr };
}

const probe: Probes = probesOnce();

for (const code of ["agent_not_found", "pane_not_found"]) {
  test(`an ended seat's ${code} is not written to the tick's stderr`, () => {
    const tick = probe(`listing ${code}`);
    assert.equal(tick.stdout, "null", "the caller reads the refused probe as no listing");
    assert.equal(tick.stderr, "", `the tick's stderr must stay empty, got: ${tick.stderr}`);
  });
}

test("the refusal rides on the thrown error, so callers that read it still do", () => {
  const tick = probe("thrown agent_not_found");
  assert.match(tick.stdout, /agent_not_found/);
  assert.equal(tick.stderr, "");
});

test("a refusal other than 'gone' is still written to the tick's stderr", () => {
  const tick = probe("listing agent_blocked");
  assert.equal(tick.stdout, "null");
  assert.match(tick.stderr, /agent_blocked/, "a refusal that is not 'gone' must still reach the journal");
});

for (const code of ["agent_not_found", "pane_not_found"]) {
  test(`a caller that catches ${code} reads the seat as gone, and the tick's stderr stays empty`, () => {
    const tick = probe(`caught ${code}`);
    assert.equal(tick.stdout, "null", "the caller reads the refused probe as no listing, not as an empty org");
    assert.equal(tick.stderr, "", `the tick's stderr must stay empty, got: ${tick.stderr}`);
  });
}

test("#1412: the default pane reader asks the real `herdr` on PATH for a seat's screen, so a seat on the limit menu is told nothing", () => {
  assert.equal(probe("pane on the menu").stdout, JSON.stringify({ sent: [], untold: [] }));
});

test("a caller that lets a refusal escape still gets it thrown", () => {
  const tick = runChild(ESCAPING_DRIVER, { HERDR_ANSWERS: "agent_not_found" });
  assert.notEqual(tick.status, 0, "the refusal must still throw out of the caller");
  assert.match(tick.stderr, /agent_not_found/, "the thrown error is what the tick prints");
});
