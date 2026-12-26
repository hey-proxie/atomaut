import type { OrgSideVerdict } from "../specs/acceptance-commands.types.ts";

/** The options of `shadowRun`: the verdict the outside job gives, the outside switches, and the numbers of the pull requests not yet armed. */
export type ShadowRunOptions = { kind?: OrgSideVerdict["kind"]; switches?: Record<string, unknown>; unarmed?: number[]; };
