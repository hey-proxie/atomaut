/** The host test files (HEY-474), each in one group of the matrix of `ci.yml` and `host-tests.yml`. `src/packaging/host-tests/groups.test.ts` holds that every one is here. */
import { globSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { GroupName } from "./groups.types.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** The tests on the real hc (HEY-698), taken by pattern so that a new one needs no line here: their own workflow runs them, with the pinned archive. */
const ON_REAL_HC: Readonly<Record<string, string>> = Object.fromEntries(
  globSync("src/ticket-mode/terminals/core/**/*.host.e2e.test.ts", { cwd: ROOT }).map((file) => [file, "it needs the pinned hc, and herdr-core.yml runs it"]),
);

export const GROUPS: Record<GroupName, readonly string[]> = {
  services: [
    "src/ticket-mode/ticket-process/process.host.test.ts",
    "src/ticket-mode/jobserver/leased-command/command-cap.host.test.ts",
    "src/ticket-mode/host-pressure/pressure-watch/watch.host.test.ts",
    "src/ticket-mode/host-pressure/confined-load.host.e2e.test.ts",
    "src/break-check/copies/copies.host.e2e.test.ts",
    "src/break-check/copies/more-copies.host.e2e.test.ts",
    "src/ticket-mode/run-scope/end-reviewer-scopes.host.e2e.test.ts",
    "src/ticket-mode/review-cap/review-cap.host.e2e.test.ts",
    "src/ticket-mode/run-scope/commands-limit.host.e2e.test.ts",
    "src/ticket-mode/run-scope/bare-scope.host.e2e.test.ts",
  ],
  memory: ["src/ticket-mode/host-pressure/ramp.host.test.ts", "src/ticket-mode/jobserver/memory-replay.host.test.ts", "src/ticket-mode/jobserver/lease-tree.host.e2e.test.ts"],
  alerts: ["src/monitoring/replay.host.test.ts", "src/monitoring/stays-failed.host.test.ts", "src/monitoring/silence-rule.host.test.ts", "src/monitoring/collector-memory.host.test.ts"],
  shipping: [
    "src/monitoring/tunnel.host.test.ts",
    "src/monitoring/vector.host.test.ts",
    "src/ticket-mode/jobserver/sandboxed-lease.host.e2e.test.ts",
  ],
  stores: [
    "src/monitoring/collector-restart.host.test.ts",
    "src/monitoring/idle-connections.host.test.ts",
    "src/monitoring/log-store-memory.host.test.ts",
    "src/monitoring/store-settings/store-settings.host.test.ts",
  ],
};

/** Files CI cannot run, for a reason of the runner and not of the code: each is printed when a change reaches it. */
export const HOST_ONLY: Readonly<Record<string, string>> = {
  ...ON_REAL_HC,
  "src/ticket-mode/cpu-limits/limits.host.e2e.test.ts": "it needs at least 8 CPUs, to set 16 busy processes against 3 booked cores, and a GitHub runner has 4",
  "src/ticket-mode/jobserver/booking/learnt-cores.host.e2e.test.ts": "it needs at least 8 CPUs, to leave a busy command cores to grow into beside another lease, and a GitHub runner has 4",
  "src/ticket-mode/jobserver/resizing/loans.host.e2e.test.ts": "it needs at least 8 CPUs, to leave a second ask cores beside an idle lease, and a GitHub runner has 4",
  "src/ticket-mode/jobserver/resizing/stated-least.host.e2e.test.ts": "it needs at least 8 CPUs, to lease 6 cores and see one busy process lend the rest, and a GitHub runner has 4",
  "src/ticket-mode/jobserver/wide-lease.host.e2e.test.ts": "it needs at least 8 CPUs, to grow a lease of 6 workers beside another lease, and a GitHub runner has 4",
};

export const isGroupName = (name: string): name is GroupName => Object.hasOwn(GROUPS, name);
