// @ts-check
/**
 * The health figures the watchdog's tests answer with, at a fixed time.
 */
import type { HealthFigures } from "../instance-health/health-figures.types.ts";
import type { FigureOverrides } from "../watchdog.types.ts";

export const MINUTE = 60_000;
export const NOON = Date.parse("2026-10-27T12:00:00Z");

/**
 * Figures of an instance that has run an hour, with a pass 4 s ago, a run started 2 min ago, and nothing waiting to start unless a test says so.
 * @param over the figures a test sets, each left at its default when not given
 * @param over.uptimeMs how long the instance has been up, in ms
 * @param over.sinceFill ms since a fill pass last completed, or null when none has
 * @param over.sinceStart ms since a run last started, or null when none has
 * @param over.startable how many queued runs could start
 * @param over.freeSlots how many slots are free
 * @param over.starting how many runs are starting
 * @param over.oldestStarting ms the oldest starting run has been starting, or null
 * @param over.early the reason the last fill pass returned early, when it did
 * @param over.holding the reason the board holds starts on purpose, or null
 * @param over.startableFor ms a run has been startable, or null
 * @param over.queued how many runs are queued
 */
export function figures(over: FigureOverrides = {}): HealthFigures {
  return {
    at: NOON, uptimeMs: over.uptimeMs ?? 60 * MINUTE,
    loop: { lastMinute: { p50Ms: 1, p99Ms: 5 }, lastHour: { p50Ms: 1, p99Ms: 9 } }, syncHolds: { lastHour: 0, holdMs: 100 },
    calls: { linear: { calls: 0, failures: 0, failuresPer100: 0 }, github: { calls: 0, failures: 0, failuresPer100: 0 }, herdr: { calls: 0, failures: 0, failuresPer100: 0 } },
    outsideCalls: { calls: 0, failures: 0, failuresPer100: 0 },
    runs: runsOf(over),
    fill: { sinceLastCompletedMs: over.noFill === true ? null : (over.sinceFill ?? 4000), lastEarlyReturn: over.early === undefined ? null : { reason: over.early, agoMs: 1000 }, held: [] },
  };
}

/**
 * The `runs` figures a test gives: each one left to its default when absent.
 * @param over the figures the test overrides
 */
function runsOf(over: FigureOverrides): HealthFigures["runs"] {
  return { sinceLastStartMs: over.noStart === true ? null : (over.sinceStart ?? 2 * MINUTE), startable: over.startable ?? 0, freeSlots: over.freeSlots ?? 2, starting: over.starting ?? 0, oldestStartingMs: over.oldestStarting ?? null, holding: over.holding ?? null,
    ...(over.noStartableFor === true && { startableForMs: undefined }), ...(over.startableFor !== undefined && { startableForMs: over.startableFor }), ...(over.queued !== undefined && { queued: over.queued }) };
}

