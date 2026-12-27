/** What ending the other processes of a unit does on the machine. */
export type EndSeams = Readonly<{
  /** A clock that only goes forward, in milliseconds. */
  now: () => number;
  wait: (ms: number) => Promise<void>;
  /** The processes of the unit, but for the one that ends them. */
  others: () => readonly number[];
  signal: (pid: number, signal: NodeJS.Signals) => void;
}>;

/** End what else is in the unit, and answer whether something had to be killed. */
export type Ending = () => Promise<boolean>;
