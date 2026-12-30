import type { StartedChild } from "./fake-child.ts";
/** The options of the fake processes: how long a player plays, which programs cannot start, and what is told of each program as it starts. */
export type FakeOptions = Readonly<{
  /** How long a player plays what it was given; `Infinity` until it is killed. */
  playMs?: (child: StartedChild) => number;
  /** Programs that cannot start. */
  missing?: readonly string[];
  /** Told of every program as it is started, before it runs: what `open` does to the voice helper, a test does here (HEY-72). */
  onStart?: (child: StartedChild) => void;
}>;
