import type { LinePrinter } from "../index.types.ts";
import { MS_PER_MINUTE } from "./duration-units.ts";
import type { Clock, Heard, Hearing, SayIt } from "./hearing.types.ts";

/** How long without one good poll before the listener says it hears nothing (HEY-364). One lost poll is made good within seconds. */
const DEAF_AFTER_MS = 5 * 60_000;

/**
 * Keeps when the last good poll was, from now, and says with `log` once when there has been none for {@link DEAF_AFTER_MS}, and once when polls work again.
 * @param now the clock
 * @param log where log lines go
 */
export function hearingOn(now: Clock, log: LinePrinter): Hearing {
  let heard: Heard = { goodAt: now(), isSaid: false };
  return {
    good: () => { heard = heardAgain(heard, now(), log); },
    failed: (reason) => { heard = stillDeaf(heard, now(), () => log(deafLine(now() - heard.goodAt, reason))); },
  };
}

/** What `heard` becomes with a good poll at `at`, after saying with `log` that polls work again when their loss was said. */
function heardAgain(heard: Heard, at: number, log: LinePrinter): Heard {
  if (heard.isSaid) log(`polls work again, after ${minutesIn(at - heard.goodAt)} minutes without a good one level=info`);
  return { goodAt: at, isSaid: false };
}

/** What `heard` becomes with a failed poll at `at`, after having `sayIt` say, once, that there was no good one for {@link DEAF_AFTER_MS}. */
function stillDeaf(heard: Heard, at: number, sayIt: SayIt): Heard {
  if (heard.isSaid || at - heard.goodAt < DEAF_AFTER_MS) return heard;
  sayIt();
  return { ...heard, isSaid: true };
}

const minutesIn = (ms: number): number => Math.floor(ms / MS_PER_MINUTE);

/** What is said after `ms` without a good poll, the last one failing with `reason`. */
const deafLine = (ms: number, reason: string): string => `no good poll for ${minutesIn(ms)} minutes, so messages are not heard: ${reason} level=error`;
