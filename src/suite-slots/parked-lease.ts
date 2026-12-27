/**
 * A RUN THAT WAITS FOR A SUITE SLOT GIVES ITS BOOKED CORES BACK (HEY-506, `docs/adr/0038-a-run-gives-its-cores-back-while-it-waits-for-a-suite-slot.md`). Inside a `budget run` it has the board park the lease of that
 * process while it waits, and book it again once it has the slot: slot first, cores second.
 *
 * IT NEVER STOPS A RUN: a board that is away, refuses or is of an earlier release leaves the wait as it was, and cores that are not back after {@link RESUME_MS} are not waited for.
 *
 * EVERY SUITE LOADS THIS, so it imports only the light modules of the jobserver.
 */
import { attempt, attemptAsync } from "../lib/attempt.ts";
import { RUN_ENV } from "../ticket-mode/jobserver/budget-arguments.ts";
import { connectJobserver } from "../ticket-mode/jobserver/client.ts";
import type { JobserverClient } from "../ticket-mode/jobserver/index.types.ts";
import { jobserverSocket } from "../ticket-mode/jobserver/socket.ts";
import { ticketStateDirectoryOf } from "../ticket-mode/jobserver/ticket-state-directory.ts";
import type { Call, LeaseAsker, LeaseRequest, SlotLease } from "./parked-lease.types.ts";
import { clearLeaseWait, hasHolderBelow, recordLeaseWait } from "./suite-slot-record.ts";

/** How long a run with a slot in hand waits for its cores. */
export const RESUME_MS = 300_000;

/** The lease of the `budget run` that the process with `environment` runs under, as a wait in the folders of `request` treats it; null outside a `budget run`. */
export function slotLease(environment: Readonly<Record<string, string | undefined>>, request: LeaseRequest): SlotLease | null {
  const pid = Number(environment[RUN_ENV]?.split(":", 1)[0]);
  if (!(pid > 0)) return null;
  const connect = async () => connectJobserver(jobserverSocket(ticketStateDirectoryOf(environment)));
  return new Lease(pid, { connect, resumeMs: RESUME_MS, ...request });
}

/** The lease of one `budget run`, as one run that wants a slot sees it. */
class Lease implements SlotLease {
  readonly #pid: number;
  readonly #asker: LeaseAsker;
  #client: JobserverClient | null = null;
  #isDropped = false;

  constructor(pid: number, asker: LeaseAsker) {
    this.#pid = pid;
    this.#asker = asker;
  }

  /** Have the lease parked, on a connection that is kept, unless a slot holder is below the `budget run`: what it does would lose its cores. Called on every poll of a wait, so a restarted board is told again. */
  async park(): Promise<void> {
    const { directories, slots } = this.#asker;
    if (directories.some((directory) => hasHolderBelow(directory, slots, this.#pid))) return;
    const parked = await attemptAsync(() => this.#withClient((client) => client.park(this.#pid)));
    if (!parked.ok) this.#disconnect();
  }

  /** Wait, `resumeMs` at most, until the lease is booked again, while the process `waiter`, which has the slot, is named as waiting for a lease; then close the connection. */
  async resume(waiter: number): Promise<void> {
    const [directory] = this.#asker.directories;
    await recordLeaseWait(directory, waiter);
    const timer = setTimeout(() => this.#giveUp(), this.#asker.resumeMs);
    await attemptAsync(() => this.#withClient((client) => client.resume(this.#pid, (reason) => this.#asker.write(`suite-slots: has its slot and waits for the cores it gave back: ${reason}\n`))));
    clearTimeout(timer);
    await clearLeaseWait(directory, waiter);
    this.drop();
  }

  /** Let the lease go for good: close the connection, which books a lease this still has parked, and make no other, also for a `resume` still under way. */
  drop(): void {
    this.#isDropped = true;
    this.#disconnect();
  }

  /** Close the open connection, if there is one. */
  #disconnect(): void {
    attempt(() => this.#client?.close());
    this.#client = null;
  }

  /** The cores are not back in time: the run goes on, and closing the connection has its lease booked with no admission. */
  #giveUp(): void {
    this.#asker.write(`suite-slots: its cores were not back after ${this.#asker.resumeMs / 1000} s, so it goes on with its whole lease booked beside the others (HEY-506)\n`);
    this.drop();
  }

  /** What `call` answers over the open connection, or over a new one. */
  async #withClient<T>(call: Call<T>): Promise<T> {
    const client = await this.#connected();
    return call(client);
  }

  /** The open connection, or a new one. None is made once the run has given up. */
  async #connected(): Promise<JobserverClient> {
    if (this.#isDropped) throw new Error("the run goes on without its lease");
    if (this.#client !== null) return this.#client;
    const client = await this.#asker.connect();
    void client.closed.then(() => {
      if (this.#client === client) this.#client = null;
    });
    this.#client = client;
    return client;
  }
}
