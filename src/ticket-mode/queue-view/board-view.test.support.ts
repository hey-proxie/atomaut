/**
 * The fixtures `board-view.test.ts` shares with the test files of the modules split out of its subject.
 */
import type { ViewTicket } from "../board-view/view-types-and-filters.types.ts";

export const keys = (tickets: readonly ViewTicket[]) => tickets.map((x) => x.key);
