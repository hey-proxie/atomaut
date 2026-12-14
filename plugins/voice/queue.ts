// @ts-check
/**
 * module: the speech queue and the player's pid, kept in files so that every process shares them (HEY-70)
 *
 * THE LIAISON ANSWERS FROM ITS OWN PROCESS (`chairman:reply`), NOT THE LISTENER'S. A queue in memory would let two replies overlap, and a stop could not
 * kill a player the listener did not start.
 *
 * ONE TICKET FILE PER SEND, numbered, so sends speak in the order they arrived; the lowest live ticket holds the speaker. A ticket whose process is gone, or
 * that is older than any send can live, is stale; a player that outlives its sender keeps the ticket until it ends. AN INTERRUPT REMOVES EVERY TICKET: a send that finds its ticket gone was cut. No file holds audio or text.
 */
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { Claim } from "./claim.ts";
import { enqueue, namesIn, type Player, PLAYER_FILE, readJson, type Ticket } from "./queue-files.ts";
import { discardReplyFile } from "./reply-file.ts";

export const STALE_AFTER_MS = 10 * 60_000;

type Held = Readonly<{ name: string; ticket: Ticket }>;
export type QueueOptions = Readonly<{ directory: string; now: () => number; isAlive: (pid: number) => boolean; pid?: number }>;

export class SpeechQueue {
  readonly #options: QueueOptions;

  constructor(options: QueueOptions) {
    this.#options = options;
  }

  claim(): Claim {
    const { directory, now, pid = process.pid } = this.#options;
    const id = randomUUID();
    const name = enqueue(directory, { id, pid, at: now() });
    return new Claim(directory, { name, id }, () => this.#live()[0]?.ticket.id);
  }

  /** A send is playing or waiting to. */
  isBusy(): boolean {
    return this.#live().length > 0;
  }

  /** A program is playing now. */
  isPlaying(): boolean {
    return this.#playerOf(this.#live()) !== null;
  }

  /** Removes every ticket, and returns the player that was playing for one of them. The tickets go first: a send that records its player after this reads its ticket as gone. */
  clear(): Player | null {
    const tickets = this.#live();
    for (const { name } of tickets) rmSync(join(this.#options.directory, name), { force: true });
    return this.#playerOf(tickets);
  }

  /** The tickets of sends that can still be alive, in order; a stale one is removed as it is found. */
  #live(): Held[] {
    return namesIn(this.#options.directory).flatMap((name) => this.#heldAt(name));
  }

  #heldAt(name: string): Held[] {
    const path = join(this.#options.directory, name);
    const ticket = readJson<Ticket>(path);
    if (ticket === null) return [];
    if (this.#isLive(ticket)) return [{ name, ticket }];
    this.#forget(path, ticket);
    return [];
  }

  /** The send of a `ticket` lives while its process does, and while its player does: a player can outlive a killed sender, and it is still heard. */
  #isLive(ticket: Ticket): boolean {
    const isRecent = this.#options.now() - ticket.at < STALE_AFTER_MS;
    return isRecent && (this.#options.isAlive(ticket.pid) || this.#isPlayedOn(ticket.id));
  }

  #isPlayedOn(id: string): boolean {
    const player = this.#player();
    return player?.ticket === id && this.#options.isAlive(player.pid);
  }

  /** Removes the stale `ticket` at `path`, and the reply file its sender did not live to remove. */
  #forget(path: string, ticket: Ticket): void {
    rmSync(path, { force: true });
    const player = this.#player();
    if (player?.ticket === ticket.id && player.file !== undefined) discardReplyFile(player.file);
  }

  #player(): Player | null {
    return readJson<Player>(join(this.#options.directory, PLAYER_FILE));
  }

  /** The player on record, when it plays for one of `tickets`. */
  #playerOf(tickets: readonly Held[]): Player | null {
    const player = this.#player();
    return player !== null && tickets.some(({ ticket }) => ticket.id === player.ticket) ? player : null;
  }
}
