import type { resolverDefectText } from "./pr-owners.ts";
import type { GhRun, LineSink } from "./index.types.ts";

/** The options of `fileResolverDefects`, by name; each is defaulted. */
export type FileResolverDefectsOptions = { run?: GhRun; statePath?: string; log?: LineSink; };

/** The `gh` runner and the log that a defect's write uses. */
export type DefectWriteOptions = { run: GhRun; log: LineSink; };

/** The result of filing the unfiled defects: the reported pull requests remembered now, and how many were written this tick. */
export type UnfiledDefects = { filed: Record<string, string>; written: number };

/** A row the gate has shelved, with the reason it names and the repository of its tracker when keyed. */
export type ShelvedRow = { number: number; reason: string; repo?: string; };

/** The inputs of `blockingImpactOrders`, by name. */
export type BlockingImpactInput = { shelved: ShelvedRow[]; openRows: any[]; trackers: Record<string, any[]>; prs: any[]; stateDir: string; };

/** The class row's text for one defect, with the runner that files it. */
export type ClassRowFiling = ReturnType<typeof resolverDefectText> & { run: GhRun };
