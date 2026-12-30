import type { Warn } from "../migration/index.types.ts";
import type { ServiceDependencies } from "../service.ts";

/** The install `migrateInstall` works on: the code the update came from, the tool's folder, the person's home, the update's environment, the service manager, the host file and the bin directory. */
export type Install = Readonly<{ oldRoot: string; tool: string; home: string; env: NodeJS.ProcessEnv; services: ServiceDependencies; hostPath: string; binDir: string }>;

/** What `migrateInstall` is given: the install, and where its warnings go, which is `console.error` when none is given. */
export type MigrateOptions = Install & { warn?: Warn };

/** What the host file and the installed tool are after the home move: the host file's path, the `current` link and the version folders held. */
export type HostAfterMove = Readonly<{ hostPath: string; toolLink: () => string | null; heldRoots: () => string[] | null }>;
