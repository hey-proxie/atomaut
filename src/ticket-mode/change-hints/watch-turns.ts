import type { TurnPass } from "./watch-turns.types.ts";
// @ts-check
/**
 * The order of a board's feedback watches, full and of one repository (HEY-287): one at a time. One asked for during another runs after it, because the one under way may already have read the old state.
 */

/** The key the full watch waits under; no repository is named so. */
const FULL = "";

/** One owner's watches. */
class Turns {
  /** The newest pass asked for, while it has not ended. */
  private last?: Promise<void>;
  /** The full pass under way or waiting. */
  private full?: Promise<void>;
  /** The passes not started yet, by what they cover. */
  private readonly waiting = new Map<string, Promise<void>>();

  /**
   * The pass that already covers `repository`: for the full watch one under way or waiting, for a repository one still waiting.
   * @param repository a repository, lower-cased, or null for the full watch
   */
  covering(repository: string | null): Promise<void> | undefined {
    return repository === null ? this.full : this.waiting.get(repository) ?? this.waiting.get(FULL);
  }

  /**
   * Puts `pass` last.
   * @param key what it covers
   * @param pass the watch
   */
  add(key: string, pass: TurnPass): Promise<void> {
    const mine = this.after(key, pass);
    if (key === FULL) this.full = mine;
    this.last = mine;
    const done = (): void => this.forget(mine);
    void mine.then(done, done);
    return mine;
  }

  /**
   * Runs `pass` now when no pass is under way, else once the newest has ended, however it ended.
   * @param key what it covers
   * @param pass the watch
   */
  private after(key: string, pass: TurnPass): Promise<void> {
    if (this.last === undefined) return pass();
    const start = (): Promise<void> => {
      this.waiting.delete(key);
      return pass();
    };
    // eslint-disable-next-line unicorn/prefer-await -- `start` must run after the newest pass settles, on either outcome, and the stored promise must be this chain
    const mine = this.last.then(start, start);
    this.waiting.set(key, mine);
    return mine;
  }

  /**
   * Lets go of a pass that has ended.
   * @param ended the pass
   */
  private forget(ended: Promise<void>): void {
    if (this.last === ended) this.last = undefined;
    if (this.full === ended) this.full = undefined;
  }
}

const TURNS = new WeakMap<object, Turns>();

/**
 * Runs `pass` for `owner` once every pass asked for before it has ended, or at once when none is under way. A full watch asked for during a full watch is that one, and a repository's watch is one already waiting that covers it.
 * @param owner whose watches take turns
 * @param repository what the pass covers: a repository, lower-cased, or null for the full watch
 * @param pass the watch
 */
export function takeTurn(owner: object, repository: string | null, pass: TurnPass): Promise<void> {
  const turns = TURNS.get(owner) ?? new Turns();
  TURNS.set(owner, turns);
  return turns.covering(repository) ?? turns.add(repository ?? FULL, pass);
}
