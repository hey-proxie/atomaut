/** A project's declaration, read for whether it says which repositories reach an adopter. */
export type AdopterFacingDeclaration = { dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; }[]; };

/** The project's declaration as `adopterRowKind` reads it: its code and `dora` entries, with the adopter doc prefixes. */
export type AdopterRowDeclaration = { code: { key: string; repo: string; }[]; dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; adopterDocs?: string[]; }[]; };

/** The project's declaration as `orgEntryReason` reads it: its code and `dora` entries. */
export type OrgEntryDeclaration = { code: { key: string; repo: string; }[]; dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; }[]; };

/** Whether a row is adopter-facing: the kind, whether its Region was unreadable, and the reason for an org row. */
export type AdopterRowKind = { kind: "adopter" | "org"; unreadable: boolean; because: string | null; };
