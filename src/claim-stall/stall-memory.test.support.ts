/**
 * The claim-stall tick's nudge memory as a test keeps it between ticks, in place of the state file the tick reads and writes: a test hands `read` and `write`
 * to `claimStallTick`. It keeps what was written last and reads it back as a copy, as the state file does.
 */
export class StallMemory {
  private state: object;

  /** A memory holding `start` as if the tick had written it, `{}` by default. `start` itself is not changed. */
  constructor(start: object = {}) {
    this.state = { ...start };
  }

  /** A deep copy of what was written last, or `{}` before the first write. */
  read(): Record<string, unknown> {
    // eslint-disable-next-line unicorn/prefer-structured-clone -- the state file is JSON, so the copy must drop undefined and turn dates into strings as that file does
    return JSON.parse(JSON.stringify(this.state));
  }

  /** Keeps `state`, what the tick keeps, in place of what it kept before. */
  write(state: object): void {
    this.state = { ...state };
  }
}
