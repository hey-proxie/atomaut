/**
 * The tunnel's failures: which of them no retry can mend, and what the command exits with.
 */

import type { FailureOptions } from "../event-tunnel.types.ts";
import { REFUSED_EXIT } from "../install/service/refused-exit.ts";
import { PluginActivationRefusalError } from "../plugins/activation/code-host-slot.ts";
import { TicketSettingsRefusalError } from "../ticket-mode/settings/settings-refusal.ts";

/** The errors known by name that say a setting is wrong: this file's own, and the host declaration reader's, whose module is imported only once a command runs. */
const SETTING_REFUSALS: ReadonlySet<string> = new Set(["EventTunnelRefusal", "HostConfigRefusalError"]);

/** Whether `error` says a setting is wrong, so that no retry can succeed: a refusal of a host file's reader, or one the plugin loader calls final. */
const isSettingRefusal = (error: unknown): boolean =>
  error instanceof TicketSettingsRefusalError || (error instanceof PluginActivationRefusalError && error.final) || (Error.isError(error) && SETTING_REFUSALS.has(error.name));

/** A failure that names the call and its status, never a body that could echo a secret. */
export class EventTunnelFailureError extends Error {
  constructor(why: string, options?: FailureOptions) {
    super(`event-tunnel: ${why}`, options);
    this.name = "EventTunnelFailureError";
  }
}

/** A setting no retry can mend, which `why` says. `up` exits {@link REFUSED_EXIT} on it, and the unit's `RestartPreventExitStatus` stops on that (HEY-296). */
export const refusal = (why: string): EventTunnelFailureError => Object.assign(new EventTunnelFailureError(why), { name: "EventTunnelRefusal" });

/** What `command` exits with after `error`: {@link REFUSED_EXIT} when `up` met a setting no retry can mend, else 1. */
export const exitAfter = (command: string | undefined, error: unknown): number =>
  command === "up" && isSettingRefusal(error) ? REFUSED_EXIT : 1;
