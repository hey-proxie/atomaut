/**
 * The report's Queue section: how many rows of the home tracker are ready, awaiting merge and open.
 */

import type { QueueFacts } from "./queue-section.types.ts";

/**
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function queue(editionFacts: QueueFacts, lines: string[]) {
  const { open, ready, awaiting } = editionFacts;
  lines.push("## Queue", `**Ready ${ready.length}** · **Awaiting merge ${awaiting.length}** · **Open ${open.length}**`);
  if (ready.length > 0) {
    return;
  }

  lines.push("", "An empty Ready column is a legitimate end state, not a broken filter — the other columns "
    + `still hold ${open.length - ready.length} row(s), which is what tells the two apart.`);
}
