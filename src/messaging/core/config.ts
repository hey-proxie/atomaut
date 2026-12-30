/**
 * The numbers the core runs on: what each kind of event is, how often a request is reminded, and how fast messages may go.
 */

import type { ConfigOverrides } from "../core.types.ts";
import type { GiveUp } from "../give-up.ts";
import { RELEASE_GIVE_UP } from "../give-up.ts";
import { AUDIENCE } from "../providers/provider-contract/audience.ts";
import { DEFAULT_RATE } from "../rate-limit.ts";

const MINUTE_MS = 60_000;

const HOUR_MS = 3_600_000;

/**
 * A request needs the chairman and is a row's, so it is an ask that is refused without a row; everything else is told to him and asks nothing.
 * The summary is the only silent message, since there are no quiet hours, and a release, milestone or watch is news, so it is not silent.
 */
export const DEFAULT_CONFIG = Object.freeze({
  kinds: Object.freeze({
    request: Object.freeze({ holdDownMs: 0, remind: true, silent: false, audience: AUDIENCE.ask, rowLess: null as string | null, giveUp: null as GiveUp | null }),
    incident: Object.freeze({ holdDownMs: 30 * MINUTE_MS, remind: true, silent: false, audience: AUDIENCE.announcement, rowLess: null as string | null, giveUp: null as GiveUp | null }),
    summary: Object.freeze({ holdDownMs: 0, remind: false, silent: true, audience: AUDIENCE.announcement, rowLess: null as string | null, giveUp: null as GiveUp | null }),
    release: Object.freeze({ holdDownMs: 0, remind: false, silent: false, audience: AUDIENCE.announcement, rowLess: null as string | null, giveUp: RELEASE_GIVE_UP as GiveUp | null }),
    milestone: Object.freeze({ holdDownMs: 0, remind: false, silent: false, audience: AUDIENCE.announcement, rowLess: null as string | null, giveUp: null as GiveUp | null }),
    watch: Object.freeze({ holdDownMs: 0, remind: false, silent: false, audience: AUDIENCE.announcement, rowLess: null as string | null, giveUp: null as GiveUp | null }),
  }),
  reminders: Object.freeze({ max: 3, everyMs: 24 * HOUR_MS }),
  rate: Object.freeze({ burst: DEFAULT_RATE.burst, hourlyCap: DEFAULT_RATE.hourlyCap, windowMs: HOUR_MS }),
});

export const kindOf = (key: string): string => key.split(":", 1)[0];

/**
 * All the numbers are config with the design's defaults. A partial override merges per kind, so overriding the incident hold-down
 * does not silently remove the request policy.
 * @param overrides the config overrides
 * @param overrides.kinds overrides for each kind's policy, merged per kind
 * @param overrides.reminders overrides for the reminder limits
 * @param overrides.rate overrides for the rate limits
 */
export function resolveConfig(overrides: ConfigOverrides = {}) {
  const kinds = Object.fromEntries(Object.entries(DEFAULT_CONFIG.kinds).map(([kind, policy]) =>
    [kind, { ...policy, ...overrides.kinds?.[kind] }]));
  return {
    kinds,
    reminders: { ...DEFAULT_CONFIG.reminders, ...overrides.reminders },
    rate: { ...DEFAULT_CONFIG.rate, ...overrides.rate },
  };
}
