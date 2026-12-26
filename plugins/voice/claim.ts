// @ts-check
/**
 * module: one send's place in the speech queue (HEY-70)
 */
import { rmSync } from "node:fs";
import { join } from "node:path";

import { PLAYER_FILE, readJson, recordPlayer } from "./queue-files.ts";
import type { Player, Ticket } from "./queue-files.types.ts";
import type { HeadId, HeldTicket } from "./claim.types.ts";

export class Claim {
  readonly #directory: string;
  readonly #held: HeldTicket;
  readonly #headId: HeadId;

  constructor(directory: string, held: HeldTicket, headId: HeadId) {
    this.#directory = directory;
    this.#held = held;
    this.#headId = headId;
  }

  /** Whether it is this send's turn to speak. */
  isHead(): boolean {
    return this.#headId() === this.#held.id;
  }

  /** Records that the program `pid` is playing for this ticket, from `file` when it plays one. */
  playing(pid: number, file?: string): void {
    recordPlayer(this.#directory, { ticket: this.#held.id, pid, ...(file === undefined ? {} : { file }) });
  }

  /** Records that the voice helper is playing for this ticket a sound that process `pid` sent. */
  playingInHelper(pid: number): void {
    recordPlayer(this.#directory, { ticket: this.#held.id, pid, helper: true });
  }

  release(): void {
    const playerPath = join(this.#directory, PLAYER_FILE);
    if (readJson<Player>(playerPath)?.ticket === this.#held.id) rmSync(playerPath, { force: true });
    if (this.isCurrent()) rmSync(join(this.#directory, this.#held.name), { force: true });
  }

  /** False once an interrupt removed this ticket. */
  isCurrent(): boolean {
    return readJson<Ticket>(join(this.#directory, this.#held.name))?.id === this.#held.id;
  }
}
