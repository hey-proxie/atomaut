/**
 * `reset-failed`, which the install runs before it starts or restarts a unit (HEY-296), because a manager refuses both for one that has reached its restart limit, and after it removes one.
 */

/** Run `args` of `systemctl` on `unit`, its failures forgotten first. */
export function startAfresh(args: readonly string[], unit: string, systemctl: (args: string[]) => string): void {
  forgetFailures(unit, systemctl);
  systemctl([...args, unit]);
}

/** Forget the failures of `unit` through `systemctl`. A unit that has not failed may no longer be loaded, and there is then nothing to clear. */
export function forgetFailures(unit: string, systemctl: (args: string[]) => string): void {
  try {
    systemctl(["reset-failed", unit]);
  } catch {
    return;
  }
}
