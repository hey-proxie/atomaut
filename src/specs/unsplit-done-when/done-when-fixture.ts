/**
 * The clock, the row body and the items of each class that the Done-when tests read.
 */
import { unfinishableItems } from "../unsplit-done-when.ts";

export const NOW = new Date("2026-10-09T20:40:00Z");
export const HEAD = "## Region\n\nscripts/foo.ts\n\n## Acceptance\n\n```\nnpx tsx --test src/foo.test.ts\n```\n\n## Open-check\n\n```\ngit grep -n foo origin/main | wc -l\n0\n```\n\n";
export const bodyWith = (doneWhen: string, extra = "") => `${HEAD}## Done-when\n\n${doneWhen}\n\n${extra}`;
export const kindsOf = (body: string, declared = {}) => unfinishableItems(body, { now: NOW, declared }).map((item) => item.kind);

export const FUTURE = ["1. The reading is taken on day 3 and posted.", "1. The count is read after 2026-10-12 and posted.", "1. The window closes 2026-10-11T19:00:00Z.",
  "1. Re-read the count in three days.", "1. The worker-count reading is due tomorrow.", "1. Read it two weeks after the freeze."];
export const SEAT = ["1. ceo approves the wording.", "1. The ruling is confirmed by the chairman.", "1. product-manager's sign-off is posted.", "1. orchestrator then reads the lab and posts the number.",
  "1. The chairman must confirm the brief."];
export const ROW = ["1. Once #4438 merges, the reading is re-run.", "1. After #4441 closes the label is removed.", "1. The row waits on #4437.", "1. When a11ign/agent-org#541 lands, rebase.",
  "1. #4438's merge is confirmed."];
