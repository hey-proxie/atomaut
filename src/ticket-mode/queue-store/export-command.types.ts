import type { TicketSettings } from "../settings/index.types.ts";

/** What the command reads: the board's settings, and whether its instance runs as a service. */
export type ExportDependencies = Readonly<{ settings: () => Pick<TicketSettings, "stateDir" | "max">; isRunning: () => boolean }>;

/** The command's exit code, and the line it prints: on stderr when the code is not 0. */
export type ExportResult = Readonly<{ code: 0 | 1; out: string }>;
