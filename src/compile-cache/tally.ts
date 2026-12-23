// @ts-check
/**
 * What a pass over the compile cache has found so far (HEY-320).
 * @module
 */
import { NOTHING, plus, type Figure } from "./figures.ts";

/** What became of an entry: taken by this run, still there, or still there until the person allows the pile to go. */
export type Fate = "removed" | "left" | "waiting";

export class Tally {
  readonly #figures: Record<Fate, Figure> = { removed: NOTHING, left: NOTHING, waiting: NOTHING };
  readonly #notes: string[] = [];
  readonly #folders: string[] = [];
  #complete = true;
  #bytesEstimated = false;
  #unrecognised = 0;
  #refused = 0;

  add(fate: Fate, figure: Figure): void {
    this.#figures[fate] = plus(this.#figures[fate], figure);
  }

  figure(fate: Fate): Figure {
    return this.#figures[fate];
  }

  /** The run stopped before it had seen everything, so its figures are "at least". */
  cutShort(): void {
    this.#complete = false;
  }

  complete(): boolean {
    return this.#complete;
  }

  /** Some bytes counted here were read from a sample. */
  estimate(): void {
    this.#bytesEstimated = true;
  }

  bytesEstimated(): boolean {
    return this.#bytesEstimated;
  }

  countUnrecognised(): void {
    this.#unrecognised += 1;
  }

  unrecognised(): number {
    return this.#unrecognised;
  }

  /** An entry that could not be unlinked. */
  refuse(): void {
    this.#refused += 1;
  }

  refused(): number {
    return this.#refused;
  }

  note(text: string): void {
    this.#notes.push(text);
  }

  notes(): readonly string[] {
    return this.#notes;
  }

  folder(line: string): void {
    this.#folders.push(line);
  }

  folders(): readonly string[] {
    return this.#folders;
  }
}
