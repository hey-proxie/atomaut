// @ts-check
/** The types of `unit-files.ts`: what a launchd plist and a systemd timer are written from. */
import type { ServiceName } from "./service-types.ts";

/** What a launchd plist is written from: the job's label and command line, its variables, its folder, its schedule, and its log. */
export type PlistSource = { id: string; argv: string[]; variables: Record<string, string>; workingDirectory: string; everySeconds: number | null; log: string };

/** What a systemd timer and the oneshot service it starts are written from: the unit directory, the service's file name, and the lines of its `[Service]` section that say what it runs. */
export type TimerSource = Readonly<{ name: ServiceName; dir: string; service: string; description: string; body: string }>;

/** The parts of a systemd service's text that vary by service: what it runs, its memory limits, and the comment and exit status of a refusal. */
export type SystemdServiceParts = { body: string; memory: string; exitComment: string; preventLine: string };
