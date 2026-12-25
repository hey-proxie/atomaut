import type { RepeatingGroup } from "../ticks/repeating-lines.types.ts";
import type { TicketPort } from "../ticket-port/port.types.ts";

/** The text of a row a repeating line is searched for in: its title and its body. */
export type CitedItem = { title?: string; body?: string; };

/** A row a repeating line may be cited by: its number and, when it is not the tracker's own, its repository. */
export type CitableRow = { number: number; repo?: string; };

/** An open row as the settle reads it: its number, its repository, and the title and body searched. */
export type OpenRowForCitation = CitableRow & CitedItem;

/** An open row with its normalised text, the text a cited line is searched for in. */
export type SearchableRow = { row: CitableRow; text: string; };

/** The ticket a count comment is written to: its tracker, its scope and its number. */
export type CitedRef = { tracker: string; scope: string; id: number; };

/** The seams of `settleCitedRepeatingLines`: the open rows, the port of each tracker, the environment, the log and the clock. */
export type CitedSettleSeams = {
  /** The rows open this tick, whose titles and bodies are searched for the cited line. */
  openRows: OpenRowForCitation[];
  /** The ticket port of one tracker, by `owner/name`. */
  portFor: (scope: string) => TicketPort;
  /** The environment the switch is read from. */
  environment?: Record<string, string | undefined>;
  /** Where a group the tick did not suppress is said. */
  log?: (line: string) => void;
  /** The clock the count comment's run id is stamped with. */
  now?: number;
};

/** What `isCitedByAnOpenRow` is handed: one repeating group, the searchable open rows, and the port, log and clock it needs. */
export type CitedRowSearch = {
  group: RepeatingGroup;
  searchable: SearchableRow[];
  portFor: (scope: string) => TicketPort;
  log: (line: string) => void;
  now: number;
};

/** What `isCitingThisLine` is handed: one candidate row, the needle, and the group, port, log and clock it needs. */
export type CitedLineCheck = {
  row: CitableRow;
  needle: string;
  group: RepeatingGroup;
  portFor: (scope: string) => TicketPort;
  log: (line: string) => void;
  now: number;
};

/** What `writeCount` is handed: the group and its headline, the clock, the port of the tracker and the ticket to write to. */
export type CountWrite = {
  group: RepeatingGroup;
  headline: string;
  now: number;
  port: TicketPort;
  ref: CitedRef;
};
