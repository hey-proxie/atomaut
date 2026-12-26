/**
 * The restart limit of a unit's text, judged (HEY-296), for the tests over the unit templates and over the units `service.ts` writes. systemd's default, 5 starts in 10 s, is never reached by a unit that
 * waits 10 s between starts: a tunnel that could not work restarted 151,932 times.
 */

/** The value of the setting `name` in the unit `text`, or undefined when it has none. */
const setting = (text: string, name: string): string | undefined => new RegExp(`^${name}=(.*)$`, "m").exec(text)?.[1];

/** Whether the unit `text` says to start its service again. */
export function restarts(text: string): boolean {
  return !["no", undefined].includes(setting(text, "Restart"));
}

/** Why the restarts of the unit `text` are not limited as they should be, or null. */
export function limitFault(text: string): string | null {
  const interval = setting(text, "StartLimitIntervalSec");
  if (interval === "0") return /^# ENDLESS RESTARTS: \S.*\nStartLimitIntervalSec=0$/m.test(text) ? null : "endless, with no `# ENDLESS RESTARTS:` line directly above";
  const burst = Number(setting(text, "StartLimitBurst"));
  if (interval === undefined || !burst) return "no StartLimitIntervalSec and StartLimitBurst";
  if (text.indexOf("StartLimitIntervalSec=") > text.indexOf("[Service]")) return "the limit is not in [Unit]";
  return burst * Number(setting(text, "RestartSec")) < Number(interval) ? null : "StartLimitBurst restarts take longer than the interval, so the limit is never reached";
}
