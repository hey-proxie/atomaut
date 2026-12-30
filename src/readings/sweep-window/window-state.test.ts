/** A sweep's window as a function of its two times and now. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { SWEEP_CI_BOX_MINUTES, SWEEP_PR_OPEN_MINUTES, sweepMinutesLeft, sweepWindowState } from "./window-state.ts";

const MIN = 60_000;
const NOW = Date.UTC(2026, 9, 9, 18, 0, 0);

/**
 * The minutes left to a sweep whose pull request opened `minutes` ago.
 * @param minutes how many minutes after the pull request opened the check is made
 */
const minutesLeftAt = (minutes: number) => sweepMinutesLeft({ claimedAt: NOW - 120 * MIN, prOpenedAt: NOW - minutes * MIN, now: NOW });

/**
 * The state of a sweep whose pull request never opened, `minutes` after its claim.
 * @param minutes how many minutes after the claim the check is made
 */
const unclaimedStateAt = (minutes: number) => sweepWindowState({ claimedAt: NOW - minutes * MIN, prOpenedAt: null, now: NOW });

/**
 * The state of a sweep whose pull request opened 120 minutes after its claim, checked `minutes` after it opened.
 * @param minutes how many minutes after the pull request opened the check is made
 */
const sweepStateAt = (minutes: number) => sweepWindowState({ claimedAt: NOW - 120 * MIN, prOpenedAt: NOW - minutes * MIN, now: NOW });

/**
 * Checks one sweep at `minutes` after its claim or its pull request opened.
 * @param minutes the minutes the check is made after
 */
const unopenedStateAt = (minutes: number) => sweepWindowState({ claimedAt: NOW - minutes * MIN, prOpenedAt: null, now: NOW });

test("the constants are the numbers the row fixes", () => {
  assert.equal(SWEEP_CI_BOX_MINUTES, 60);
  assert.equal(SWEEP_PR_OPEN_MINUTES, 15);
});

test("a sweep at 59 minutes of CI is OPEN, and 61 is OVERRUN; the box is spent only STRICTLY past 60", () => {
  assert.equal(sweepStateAt(59), "open");
  assert.equal(sweepStateAt(60), "open", "at exactly 60 the holder still has the box");
  assert.equal(sweepStateAt(61), "overrun");
});

test("a sweep with no pull request at 15 minutes is STALLED, and at 14 it is still open", () => {
  assert.equal(unclaimedStateAt(14), "open");
  assert.equal(unclaimedStateAt(15), "stalled");
  assert.equal(sweepWindowState({ claimedAt: NOW - 15 * MIN, prOpenedAt: NOW - 1 * MIN, now: NOW }), "open", "control: the same claim with a pull request is not stalled");
});

test("a sweep that never opens a pull request is still released: its box runs from the moment the pull request was due", () => {
  assert.equal(unopenedStateAt(75), "stalled", "15 + 60 minutes is the last minute of the box");
  assert.equal(unopenedStateAt(76), "overrun");
});

test("minutes left count down to the release and never read 0 while the window still holds", () => {
  assert.equal(minutesLeftAt(0), 60);
  assert.equal(minutesLeftAt(59), 1);
  assert.equal(minutesLeftAt(59.5), 1, "30 seconds left rounds UP to a minute");
  assert.equal(minutesLeftAt(61), 0);
});
