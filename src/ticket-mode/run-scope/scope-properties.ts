// @ts-check
/** The properties a run's scope is started with: those of every one, and those of its kind. PURE. */
import { HERDR_UNIT } from "../../install/herdr/herdr-place.ts";
import { RUNS_SLICE } from "../../install/service/service-memory.ts";
import { isReviewScope, REVIEW_BASE_BYTES } from "../review-cap/review-scope.ts";
import { AGENT_WEIGHT, BARE_PROPERTIES } from "./bare-scope.ts";
import { isBareScope } from "./end-left-scopes/scope-names.ts";

const REVIEW_CAP_PROPERTIES: readonly (readonly string[])[] = [["MemoryMax", "t", String(REVIEW_BASE_BYTES)], ["MemorySwapMax", "t", "0"]];

/** The properties of the run scope `scope`, which starts around `pid`, each as `busctl` takes it: its name, its type and its value. PURE. */
export const propertiesOf = (scope: string, pid: number): readonly (readonly string[])[] => [...commonProperties(pid), ...ownProperties(scope)];

/** What `scope` has of its own: a review's its cap, a bare scope its weight and limit, and any other run's its weight. PURE. */
function ownProperties(scope: string): readonly (readonly string[])[] {
  if (isReviewScope(scope)) return REVIEW_CAP_PROPERTIES;
  return isBareScope(scope) ? BARE_PROPERTIES : [["CPUWeight", "t", String(AGENT_WEIGHT)]];
}

/** Every run scope's properties, each as `busctl` takes it: its name, its type and its value. It starts around `pid`. PURE. */
function commonProperties(pid: number): readonly (readonly string[])[] {
  return [
    ["PIDs", "au", "1", String(pid)],
    ["Slice", "s", RUNS_SLICE],
    ["OOMPolicy", "s", "continue"],
    ["PartOf", "as", "1", HERDR_UNIT.systemd],
    ["Delegate", "b", "true"],
    ["CollectMode", "s", "inactive-or-failed"],
  ];
}
