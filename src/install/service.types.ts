import type { MoveDependencies } from "./herdr/herdr-move.types.ts";
import type { ServiceName } from "./service/service-types.ts";
import type { ServiceDependencies } from "./service/index.types.ts";
import type { Answer } from "./service/service-rig-fixture.types.ts";

/** Where a warning line goes. */
export type WarnLine = (line: string) => void;

/** The console's output, for the lines a command says. */
export type ConsoleOut = Pick<Console, "log" | "error">;

/** The options of a migration of renamed units: the names to move, the live-run reader and where warnings go. */
export type RenameOptions = { names?: readonly ServiceName[]; liveRuns?: () => number | null; warn?: WarnLine };

/** The seams a single renamed unit is moved through: the live-run reader and where warnings go. */
export type RenameSeams = { liveRuns: () => number | null; warn: WarnLine };

/** The options of the fixture of a service test: the service manager the machine runs, and what its calls answer. */
export type OnDiskOptions = { platform?: NodeJS.Platform; answers?: Record<string, Answer> };

/** The options of the service command: where its lines go, and a test's seams for the move of herdr. */
export type MainOptions = { out?: ConsoleOut; moveDeps?: MoveDependencies };

/** What an action runs with: the machine's seams, where its lines go, and a test's seams for the move of herdr. */
export type Cli = Readonly<{ deps: ServiceDependencies; out: ConsoleOut; moveDeps?: MoveDependencies }>;

/** Whether the herdr service is to be moved as well as started. */
export type HerdrStart = Readonly<{ move: boolean }>;

/** A probe of a service's state in a test: the platform, the command it runs, its answer and whether it is the auto-update. */
export type ProbeCase = readonly [platform: "linux" | "darwin", file: "systemctl" | "launchctl", answer: string, interval: boolean];
