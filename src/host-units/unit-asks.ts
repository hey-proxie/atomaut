/**
 * Which of the tool's unit templates a host's MODE uses (HEY-296). Every template is in this table, so a new unit has to choose.
 *
 * It is one question among three. `OPTIONAL_UNITS` asks the project's declaration and `HOST_OPTIONAL_UNITS` the host's `events`; a unit ships only when every rule that names it says yes.
 */
import type { HostMode } from "../host/host-config.ts";

const ORG_ONLY: readonly HostMode[] = ["org"];
const EVERY_MODE: readonly HostMode[] = ["org", "tickets"];

/**
 * The modes each unit template ships on. The shadow window runs beside the tick and compares with it, the trace server serves only the pages `trace-publish` writes, the confidence
 * post reports the org's decision provider, and the OTel receiver feeds the trace store: each is the org's.
 */
export const UNIT_MODES: Readonly<Record<string, readonly HostMode[]>> = Object.freeze({
  "work-tick.service.in": ORG_ONLY, "work-tick.timer.in": ORG_ONLY,
  "shadow-window.service.in": ORG_ONLY, "shadow-window.timer.in": ORG_ONLY,
  "chairman-watch.service.in": ORG_ONLY, "chairman-watch.timer.in": ORG_ONLY,
  "trace-ingest.service.in": ORG_ONLY, "trace-ingest.timer.in": ORG_ONLY,
  "trace-publish.service.in": ORG_ONLY, "trace-publish.timer.in": ORG_ONLY,
  "trace-publish-serve.service.in": ORG_ONLY,
  "trace-weekly.service.in": ORG_ONLY, "trace-weekly.timer.in": ORG_ONLY,
  "board-report.service.in": ORG_ONLY, "board-report.timer.in": ORG_ONLY,
  "manager-spend-post.service.in": ORG_ONLY, "manager-spend-post.timer.in": ORG_ONLY,
  "confidence-post.service.in": ORG_ONLY, "confidence-post.timer.in": ORG_ONLY,
  "otel-receiver.service.in": ORG_ONLY,
  "chairman-listen.service.in": EVERY_MODE,
  "event-receiver.service.in": EVERY_MODE,
  "event-receiver.socket.in": EVERY_MODE,
  "event-tunnel.service.in": EVERY_MODE,
  "tmp-prune.service.in": EVERY_MODE, "tmp-prune.timer.in": EVERY_MODE,
  "tmp-ageout.service.in": EVERY_MODE, "tmp-ageout.timer.in": EVERY_MODE,
  "compile-cache-prune.service.in": EVERY_MODE, "compile-cache-prune.timer.in": EVERY_MODE,
  "worktree-prune.service.in": EVERY_MODE, "worktree-prune.timer.in": EVERY_MODE,
  "kernel-reboot.service.in": EVERY_MODE, "kernel-reboot.timer.in": EVERY_MODE,
  "crash-recover.service.in": EVERY_MODE,
});
