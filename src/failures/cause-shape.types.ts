/** The model, effort and reason one cause is routed with. */
export type CauseProfile = { kind: "claude"|"codex", model: string, effort: string, why: string };

/** One cause as it is declared: its name, the group it belongs to, and the profile it is routed with. */
export type CauseDeclaration = Readonly<{ cause: string, group: string, profile: Readonly<CauseProfile> }>;
