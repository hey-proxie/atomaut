/** A stall that another item already explains is not listed twice. */
import { isExplainedBy as explainedBy } from "../../ticket-mode/stalls/detect.ts";
import type { AttentionItem } from "../needs-attention.types.ts";

/** The kinds of item worked out here that never explain a stall. */
const EXPLAINS_NO_STALL: ReadonlySet<string> = new Set(["idle-at-prompt", "person-check", "person-check-parked"]);

/** `items` less each `stalled` item that another item already explains (A11-552): the specific detectors keep priority, and one stall is listed once. This catches what the board's own sweep cannot see, the items worked out here. An `idle-at-prompt` item explains none (HEY-5): the operator run may answer a stalled run, and not an idle one. A `person-check` or `person-check-parked` item explains none either (HEY-491): a check left to run says nothing of why its ticket's run went quiet. PURE. */
export const withoutExplainedStalls = (items: readonly AttentionItem[]): AttentionItem[] => {
  const explaining = items.filter((item) => !EXPLAINS_NO_STALL.has(item.kind));
  return items.filter((item) => item.kind !== "stalled" || item.target === undefined || !explainedBy(item.target, explaining));
};
