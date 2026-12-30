// @ts-check
/** What a spec watches, in the words the evidence, the handoff and a ticket's Run detail say it in. */
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../watch-model.ts";
import type { ObserveSpec, WindowedSpec } from "../watch-model.types.ts";

/**
 * What any spec watches for, as a ticket's Run detail says it. PURE.
 * @param spec the event, merge or wait the check watches for
 */
export function describeObserve(spec: ObserveSpec): string {
  switch (spec.kind) {
    case "sweep-ticket": { return `a ticket filed by the dependency sweep${spec.scope === undefined ? "" : ` for ${spec.scope}`}`; }
    case "review": { return `a review on ${spec.url}`; }
    case "queue-merge": { return `a pull request merged in ${spec.repository} with no person`; }
    case "wake": { return `the board waking a run on its declared wait${spec.wait === undefined ? "" : ` (${spec.wait})`}`; }
    case "ci-total": { return describeSpec(spec); }
    default: { return `${spec.pass === "absent" ? "no " : ""}${describeSpec(spec).replace(/^an? /, "")} within ${windowWords(spec.windowMs)}`; }
  }
}

/**
 * What a windowed spec watches, as the evidence and the handoff say it. PURE.
 * @param spec the windowed spec
 */
export function describeSpec(spec: WindowedSpec): string {
  switch (spec.kind) {
    case "run-log": { return `a ${spec.event} event in the run log${spec.match === undefined ? "" : ` naming "${spec.match}"`}`; }
    case "merge-queue": { return `a removal from ${spec.repository}'s merge queue${spec.match === undefined ? "" : ` naming "${spec.match}"`}`; }
    case "ci-history": { return `a failed ${spec.workflow} run of ${spec.repository}${spec.branch === undefined ? "" : ` on ${spec.branch}`}`; }
    case "doctor": { return `${spec.host}'s doctor ${spec.pass === "absent" ? "failing" : "passing"} ${spec.check}`; }
    case "release-assets": { return `${spec.count === 1 ? "the next release" : `the next ${spec.count} releases`} of ${spec.repository} carrying ${spec.asset}`; }
    case "stack-merge": { return `a stacked pull request of ${spec.repository} settled by a bot`; }
    case "ci-total": { return "a fall in the weekly CI total"; }
    case "loop-hour": { return "a decided hour of the event loop and page reads"; }
  }
}

/**
 * A window as a person reads it: the largest whole unit it is. PURE.
 * @param ms the window's length, in milliseconds
 */
export function windowWords(ms: number): string {
  if (ms % DAY_MS === 0) return `${ms / DAY_MS} d`;
  return ms % HOUR_MS === 0 ? `${ms / HOUR_MS} h` : `${Math.round(ms / MINUTE_MS)} min`;
}
