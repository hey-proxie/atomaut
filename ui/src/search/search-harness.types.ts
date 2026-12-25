import type { TicketView } from "../api/types.ts";
import type { Failure, InstanceAnswers } from "../../test/fixtures.types.ts";
import type { RunFields } from "../../test/runs/runs-stand.types.ts";

/** What the search answers for the words asked: the tickets it found, or the failure it refused with. */
export type SearchAnswer = (text: string) => readonly TicketView[] | Failure;

/** The optional parts of a searching instance: the runs the queue holds, and the instance's other answers, which replace the defaults. */
export type SearchingOptions = Readonly<{ runs?: readonly RunFields[]; more?: InstanceAnswers }>;

/** A searching instance: the answers the shell reads, and every word asked so far. */
export type SearchingResult = Readonly<{ instance: InstanceAnswers; asked: string[] }>;
