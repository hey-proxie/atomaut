/**
 * `reset-failed`, which the install runs before it starts or restarts a unit (HEY-296), because a manager refuses both for one that has reached its restart limit, and after it removes one.
 */
import type { Systemctl } from "./forget-failures.types.ts";

/** Run `arguments_` of `systemctl` on `unit`, its failures forgotten first. */
export function startAfresh(arguments_: readonly string[], unit: string, systemctl: Systemctl): void {
  forgetFailures(unit, systemctl);
  systemctl([...arguments_, unit]);
}

/** Forget the failures of `unit` through `systemctl`. A unit that has not failed may no longer be loaded, and there is then nothing to clear. */
export function forgetFailures(unit: string, systemctl: Systemctl): void {
  try {
    systemctl(["reset-failed", unit]);
  } catch {
    return;
  }
}
