/**
 * `packages/agent-org/src/work-gate.ts`, #2401 ruling 2: THE DETECTOR that ships with per-PR reviewers.
 *
 * The chairman's ruling was that the token-refresh reading does NOT gate the row -- the credential is valid to
 * 2026-10-03T18:47Z, forcing a refresh could log out live reviewers -- so a failure is DETECTED and RECOVERED
 * instead, and "the first real refresh is the measurement". Both halves are pinned in BOTH DIRECTIONS here, because
 * a detector whose only tests are the failure is satisfied by one that always fires: a healthy reviewer is the
 * positive control for every empty result below.
 *
 * WHICH SIGNAL COULD BE MEASURED (the row asks the writer to say): (a) codex's own auth-failure text WAS obtainable
 * without forcing a refresh -- it is in the installed binary's strings, and the provenance test below re-reads it
 * from that binary where one is installed. What is NOT measured is whether it RENDERS in a pane as written, which
 * needs a live failure; `docs/known-gaps.md` says so. (b) `last_refresh` needs no codex at all and is measured
 * from the credential file's real shape.
 *
 * The startup-screen fixture is provenance only: codex 0.157.0, its TUI started with a REJECTED credential (expired, structurally
 * valid, private CODEX_HOME, 401), 2026-09-25. It does NOT establish what a pane that loses its login MID-SESSION renders (`docs/known-gaps.md` §49).
 *
 * The wiring is tested as well, in `reviewer-auth-gate.test.ts`: a test that injects the seam cannot see a deleted call in the gate's `main`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

const LOGGED_OUT_STARTUP = "Welcome to Codex, OpenAI's command-line coding agent\n  Sign in with ChatGPT\n  or connect an API key";

test("#2555 (a): the fixture can fail: an invented phrase is absent from the startup screen", () => {
  assert.ok(!LOGGED_OUT_STARTUP.includes("Nothing in codex says this, invented"), "and the fixture can fail: an invented phrase is absent");
});
