/**
 * What a command's text has given its variables so far, each shell's apart (HEY-482). Forgetting them all, after a call of a function, costs the same however many there are.
 *
 * @module
 */
import { ScopedMap } from "../shell-reading/scoped-map.ts";
import type { Entry, Values } from "./shell-values.types.ts";

export class Variables implements Values {
  private readonly entries = new ScopedMap<string, Entry>();
  private readonly eras = new ScopedMap<"now", number>();
  private forgettings = 0;

  has(name: string): boolean {
    return this.entries.has(name);
  }

  get(name: string): readonly string[] | undefined {
    const entry = this.entries.get(name);
    return entry !== undefined && entry.era === this.era ? entry.value : undefined;
  }

  set(name: string, value: readonly string[] | undefined): void {
    this.entries.set(name, { value, era: this.era });
  }

  /** Leave every variable set so far unread. */
  forgetAll(): void {
    this.forgettings += 1;
    this.eras.set("now", this.forgettings);
  }

  enter(): void {
    this.entries.enter();
    this.eras.enter();
  }

  leave(): void {
    this.entries.leave();
    this.eras.leave();
  }

  private get era(): number {
    return this.eras.get("now") ?? 0;
  }
}
