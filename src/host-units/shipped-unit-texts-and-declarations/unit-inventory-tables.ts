import type { EventsDeclaration } from "./index.types.ts";
import type { HostOptionalPredicate } from "./unit-inventory-tables.types.ts";

/**
 * Which unit templates the tool ships, and which of them ship only for a project or host that asks: the tool's own entries, the optional ones, and the folders and host-data names beside them.
 */
/**
 * The templates the tool shipped once and ships no longer: row mode's tick and its shadow window (ADR 0019). An update removes the units an older release installed from them, because nothing else
 * would: the program they start is gone, and a unit whose template is not in {@link TOOL_ENTRIES} is otherwise only a finding.
 */
export const RETIRED_ENTRIES = Object.freeze(["work-tick.service.in", "work-tick.timer.in", "shadow-window.service.in", "shadow-window.timer.in"]);

/**
 * The tool's own entries in `SHIPPED_DIR`. A template is named without its prefix; the project supplies that.
 * An entry in neither this list, the project's units nor the host data is refused (`unclassifiedEntries`), not adopted by a glob.
 * A socket only holds a port for the service of its name. A timer is only a clock, and a unit that runs long or at boot has no timer, because no clock starts it.
 * `atomaut`, `claude` and `a11ign-tmp.tmpfiles.conf.in` are copied rather than run as units, and `kernel-reboot.timer.in` has no `Requires=`, so `host:install` never reboots.
 */
export const TOOL_ENTRIES = Object.freeze([
  "board-report.service.in", "board-report.timer.in",
  "worktree-prune.service.in", "worktree-prune.timer.in",
  "chairman-watch.service.in", "chairman-watch.timer.in",
  "chairman-listen.service.in",
  "atomaut",
  "trace-weekly.service.in", "trace-weekly.timer.in",
  "manager-spend-post.service.in", "manager-spend-post.timer.in",
  "trace-publish.service.in", "trace-publish.timer.in",
  "trace-publish-serve.service.in",
  "trace-ingest.service.in", "trace-ingest.timer.in",
  "tmp-prune.service.in", "tmp-prune.timer.in", "a11ign-tmp.tmpfiles.conf.in",
  "tmp-ageout.service.in", "tmp-ageout.timer.in",
  "compile-cache-prune.service.in", "compile-cache-prune.timer.in",
  "otel-receiver.service.in",
  "event-receiver.service.in", "event-receiver.socket.in",
  "event-tunnel.service.in",
  "kernel-reboot.service.in", "kernel-reboot.timer.in",
  "confidence-post.service.in", "confidence-post.timer.in",
  "crash-recover.service.in",
  "claude",
]);

/**
 * TEMPLATES THAT SHIP ONLY FOR A PROJECT THAT ASKS FOR THEM (#2901; docs/messaging.md decision 1, "Optional and off by default"): template -> the
 * top-level key of `.agent-org/project.json` whose PRESENCE turns it on. Absent, the unit is not in `shippedUnits`, so `host:check` neither lists
 * nor misses it, `host:install` does not write it, and an installed copy is an orphan that the install removes -- deleting the key is the off switch.
 * Presence only: whether the key is VALID is `messaging/config.ts`'s refusal, and an invalid one still installs the clock, which then refuses.
 */
export const OPTIONAL_UNITS = (Object.freeze({
  "chairman-watch.service.in": "messaging", "chairman-watch.timer.in": "messaging",
  "chairman-listen.service.in": "messaging",
}) as Readonly<Record<string, string>>);

/**
 * TEMPLATES THAT SHIP ONLY FOR A HOST THAT ASKS FOR THEM (agent-org#980): template -> a predicate over the host declaration's `events`. `OPTIONAL_UNITS` keys on the PROJECT's
 * `project.json`, which is the wrong file for a fact about the HOST (a project is served by many hosts, and a host by many projects). Read by `shippedUnits` the same way: when the
 * predicate says no, the unit is not in `shippedUnits`, `host:check` neither lists nor misses it, `host:install` does not write it, and an installed copy is an orphan the install
 * removes. A host with no `events` block is `poll`, the default, so the off switch is one line, `"source": "poll"`, and `host:install`.
 */
function receives(events: Readonly<EventsDeclaration> | undefined): boolean {
  return events?.source === "webhook" || events?.tunnel === "tailscale-funnel";
}

export const HOST_OPTIONAL_UNITS = (Object.freeze({
  "event-receiver.service.in": receives,
  "event-receiver.socket.in": receives,
  "event-tunnel.service.in": (events: Readonly<EventsDeclaration> | undefined) => events?.tunnel === "tailscale-funnel",
}) as Readonly<Record<string, HostOptionalPredicate>>);

/** The unit that serves a path to the internet, which a host whose exposure is `local` cannot do. */
export const TUNNEL_TEMPLATE = "event-tunnel.service.in";

/** The folders in `SHIPPED_DIR`, apart from its files: nothing renders them or installs a unit from them. `monitoring` is installed by `src/monitoring/install.ts` alone (HEY-289). */
export const TOOL_FOLDERS: readonly string[] = Object.freeze(["monitoring"]);

/** The host-data entry that is no longer a file, and where its content lives now. */
export const HOST_DATA_ENTRIES = (Object.freeze({ "gh-leads-workspaces.txt": "gh.leadsWorkspaces" }) as Readonly<Record<string, string>>);
