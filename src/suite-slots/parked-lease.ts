/**
 * A RUN THAT WAITS FOR A SUITE SLOT GIVES ITS BOOKED CORES BACK (HEY-506, `docs/adr/0038-a-run-gives-its-cores-back-while-it-waits-for-a-suite-slot.md`). Inside a `budget run` it has the board park the lease of that
 * process while it waits. Once a slot looks free it books the cores again before it takes the slot, and parks again when another run was quicker: cores first, slot second (HEY-546,
 * `docs/adr/0042-cores-first-then-the-suite-slot.md`). So it never holds one while it waits for the other.
 *
 * IT NEVER STOPS A RUN: a board that is away, refuses or is of an earlier release leaves the wait for the slot as it was.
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
import type { SlotLooks } from "./suite-slot-looks.ts";
import { clearLeaseWait, hasHolderBelow, recordLeaseWait } from "./suite-slot-record.ts";

/** The lease of the `budget run` that the process with `environment` runs under, as a wait in the folders of `request` treats it; null outside a `budget run`. */
export function slotLease(environment: Readonly<Record<string, string | undefined>>, request: LeaseRequest): SlotLease | null {
  const pid = Number(environment[RUN_ENV]?.split(":", 1)[0]);
  if (!(pid > 0)) return null;
  const connect = async () => connectJobserver(jobserverSocket(ticketStateDirectoryOf(environment)));
  return new Lease(pid, { connect, ...request });
}

/**
 * Whether a run may try the `slots`: always with its cores in hand. With `lease` parked it may not until `looks` shows one may be free, and then only once its cores are booked again for this process.
 */
export async function bookBeforeTry(lease: SlotLease | null, looks: Pick<SlotLooks, "mayBeFree">, slots: number): Promise<boolean> {
  if (lease === null || !lease.isParked()) return true;
  if (!looks.mayBeFree(slots)) return false;
  await lease.resume(process.pid);
  return true;
}

/** The lease of one `budget run`, as one run that wants a slot sees it. */
class Lease implements SlotLease {
  readonly #pid: number;
  readonly #asker: LeaseAsker;
  #client: JobserverClient | null = null;
  #isDropped = false;
  #isParked = false;

  constructor(pid: number, asker: LeaseAsker) {
    this.#pid = pid;
    this.#asker = asker;
  }

  /** Have the lease parked, on a connection that is kept, unless a slot holder is below the `budget run`: what it does would lose its cores. Called on every poll of a wait, so a restarted board is told again. */
  async park(): Promise<void> {
    const { directories, slots } = this.#asker;
    if (directories.some((directory) => hasHolderBelow(directory, slots, this.#pid))) return;
    const parked = await attemptAsync(() => this.#withClient((client) => client.park(this.#pid)));
    this.#isParked = parked.ok && parked.value.ok;
    if (!parked.ok) this.#disconnect();
  }

  /** Whether the board has the lease parked over the open connection. */
  isParked(): boolean {
    return this.#isParked;
  }

  /** Wait until the lease is booked again, while the process `waiter` is named as waiting for a lease. A board that goes away ends the wait, as `drop` does. */
  async resume(waiter: number): Promise<void> {
    const [directory] = this.#asker.directories;
    await recordLeaseWait(directory, waiter);
    const resumed = await attemptAsync(() => this.#withClient((client) => client.resume(this.#pid, (reason) => this.#asker.write(`suite-slots: a slot is free; waiting for the cores it gave back: ${reason}\n`))));
    this.#isParked = false;
    if (!resumed.ok) this.#disconnect();
    await clearLeaseWait(directory, waiter);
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
    this.#isParked = false;
  }

  /** What `call` answers over the open connection, or over a new one. */
  async #withClient<T>(call: Call<T>): Promise<T> {
    const client = await this.#connected();
    return call(client);
  }

  /** The open connection, or a new one. None is made once the lease is let go. */
  async #connected(): Promise<JobserverClient> {
    if (this.#isDropped) throw new Error("the lease was let go");
    if (this.#client !== null) return this.#client;
    const client = await this.#asker.connect();
    void client.closed.then(() => {
      if (this.#client !== client) return;
      this.#client = null;
      this.#isParked = false;
    });
    this.#client = client;
    return client;
  }
}
