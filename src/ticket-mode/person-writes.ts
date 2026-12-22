// @ts-check
/**
 * A person's write goes ahead of the board's background calls to the tracker (HEY-272, the owner's decision of 2026-12-22): while one is under way, a call made outside it waits to start.
 *
 * WHOSE CALL IT IS follows the request: everything a write's route does, its lookups included, runs inside {@link PersonWrites.during}. Work the route starts and leaves running is background again once the route has
 * answered. The wait has a limit, so a write that hangs, or one write after another, never stops the board's own reads.
 */
import { AsyncLocalStorage } from "node:async_hooks";

/** How long a background call waits for the writes under way before it is made anyway, in ms. */
export const HOLD_LIMIT_MS = 10_000;

/** The POST routes a person's write of the tracker arrives on: queueing, a decision or answer on a queued ticket, and the MCP server's tracker writes. */
const WRITE_ROUTES = /^\/api\/(queue|queue-children|queue\/[\w-]+\/[\w-]+|tracker\/.+)$/;

export type PersonWrites = Readonly<{
  /** Run `route`, the answer to a request of `method` and `path`, as a person's write when it is one. */
  during: <T>(request: Readonly<{ method: string; path: string }>, route: () => Promise<T>) => Promise<T>;
  /** Whether the call being made now is part of a person's write. */
  ahead: () => boolean;
  /** Resolves when a call being made now may start: at once inside a write or with none under way, else when the last one ends or the limit passes. */
  turn: () => Promise<void>;
}>;

/** The writes under way, and who waits for them to end. */
class Lane {
  #underWay = 0;
  readonly #waiting = new Set<() => void>();

  get busy(): boolean { return this.#underWay > 0; }

  /** Counts a write in, and gives it the mark that says whether it is over. */
  enter(): { over: boolean } {
    this.#underWay += 1;
    return { over: false };
  }

  /** Counts a write out, and lets the waiting calls go when it was the last. */
  leave(): void {
    this.#underWay -= 1;
    if (!this.busy) for (const release of [...this.#waiting]) release();
  }

  /** Resolves when no write is under way any more, or after `holdMs`. */
  wait(holdMs: number): Promise<void> {
    return new Promise((resolve) => {
      const release = (): void => {
        clearTimeout(timer);
        this.#waiting.delete(release);
        resolve();
      };
      const timer = setTimeout(release, holdMs);
      this.#waiting.add(release);
    });
  }
}

/**
 * The lane of one board.
 * @param holdMs how long a background call waits at most
 */
export function personWrites(holdMs: number = HOLD_LIMIT_MS): PersonWrites {
  const scope = new AsyncLocalStorage<{ over: boolean }>();
  const lane = new Lane();
  const ahead = (): boolean => scope.getStore()?.over === false;
  return {
    during: (request, route) => (request.method === "POST" && WRITE_ROUTES.test(request.path) ? runAhead(lane, scope, route) : route()),
    ahead,
    turn: () => (ahead() || !lane.busy ? Promise.resolve() : lane.wait(holdMs)),
  };
}

/** Run `route` counted in `lane` as under way, inside a `scope` that ends with it. */
async function runAhead<T>(lane: Lane, scope: AsyncLocalStorage<{ over: boolean }>, route: () => Promise<T>): Promise<T> {
  const write = lane.enter();
  try {
    return await scope.run(write, route);
  } finally {
    write.over = true;
    lane.leave();
  }
}

/** The process's own lane: the server marks its requests in it, and the outside client reads it. */
export const boardWrites: PersonWrites = personWrites();
