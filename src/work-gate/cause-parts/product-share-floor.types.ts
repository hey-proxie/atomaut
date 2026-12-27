/** A repository the code declaration names, with the key its Region entries carry. */
export type CodeRepository = { key: string; repo: string; };

/** A repository in the DORA declaration: its releasable paths, and whether an outside adopter takes them. */
export type DoraRepository = { repo: string; releasablePaths: string[]; adopterFacing?: boolean; };

/** The project declaration the product share is read from: the code repositories and the DORA repositories. */
export type ProductDeclaration = { code: CodeRepository[]; dora: DoraRepository[]; };

/** The releasable paths of one repository key, as `productRegionsOf` gives them. */
export type RegionPaths = { key: string; paths: string[]; };

/** Whether a row's Region is product work, and whether its Region could not be read. */
export type RowKind = { kind: "product" | "org"; unreadable: boolean; };
