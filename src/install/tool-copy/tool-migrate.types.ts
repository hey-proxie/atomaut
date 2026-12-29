import type { MovableFolder, Warn } from "../migration/index.types.ts";
import type { ServiceDependencies, ServiceName, Unit } from "../service.ts";

/** A unit that was rewritten, with the name of the service it runs. */
export type Rewritten = Readonly<{ name: ServiceName; unit: Unit }>;

/** The install `migrateInstall` works on: the code the update came from, the tool's folder, the person's home, the update's environment, the service manager, the host file and the bin directory. */
export type Install = Readonly<{ oldRoot: string; tool: string; home: string; env: NodeJS.ProcessEnv; services: ServiceDependencies; hostPath: string; binDir: string }>;

/** What `migrateInstall` is given: the install, and where its warnings go, which is `console.error` when none is given. */
export type MigrateOptions = Install & { warn?: Warn };

/** How units are rewritten: the entry they run through, the update's environment, the service manager and where warnings go. */
export type Rewriting = Readonly<{ entry: string; env: NodeJS.ProcessEnv; services: ServiceDependencies; warn: Warn }>;

/** What the rewritten launchd jobs are loaded again with: the updater's environment, the service manager and where warnings go. */
export type LaunchdReloading = Readonly<{ env: NodeJS.ProcessEnv; services: ServiceDependencies; warn: Warn }>;

/** Where the launcher and the host file are pointed: the checkout that is left, the entry to name instead, the bin directory and the host file's path. */
export type CheckoutSeams = Readonly<{ oldRoot: string; entry: string; binDir: string; hostPath: string }>;

/** A file to rewrite: its path, the checkout path it names, the path to name instead, and the mode it is written with, given its path. */
export type FileRewrite = Readonly<{ path: string; oldRoot: string; entry: string; modeOf: (path: string) => number }>;

/** What the host file and the installed tool are after the home move: the host file's path, the `current` link and the version folders held. */
export type HostAfterMove = Readonly<{ hostPath: string; toolLink: () => string | null; heldRoots: () => string[] | null }>;

/** What an update that moves nothing holds: the folders, and the home and host file its state entries are read from. */
export type Holding = { folders: readonly MovableFolder[], home: string, hostPath: string };
