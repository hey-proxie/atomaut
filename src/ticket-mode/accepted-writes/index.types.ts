/** The body of a POST: the JSON object a route reads. */
export type Body = Readonly<Record<string, unknown>>;

/** A route's answer: its HTTP status and its JSON body. */
export type Answer = [number, unknown];

/** A line of the board's log, written with the time in front. */
export type LogLine = (line: string) => void;

/** A write as the keeper knows it. */
export type Write = Readonly<{
  /** Whether the board keeps it over a restart and tries it again until it ends. */
  kept: boolean;
  /** The tool and what it acts on, as the answer names it. */
  label: string;
  /** The tickets it names: writes that name the same one run one after another. */
  keys: readonly string[];
  /** Whether a second try must wait for the tracker's search to have caught up. */
  searched: boolean;
}>;
