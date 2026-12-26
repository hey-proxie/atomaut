import type { LineSink } from "../index.types.ts";

/** A repository the code declaration names, with the key its Region entries carry. */
export type CodeRepository = { key: string; repo: string; };

/** A repository in the DORA declaration: its releasable paths, and whether an outside adopter takes them. */
export type DoraRepository = { repo: string; releasablePaths: string[]; adopterFacing?: boolean; };

/** The project declaration the product share is read from: the code repositories and the DORA repositories. */
export type ProductDeclaration = { code: CodeRepository[]; dora: DoraRepository[]; };

/** The releasable paths of one repository key, as `productRegionsOf` gives them. */
export type RegionPaths = { key: string; paths: string[]; };

/** One recorded engineer start: when it was recorded and whether it was product work. */
export type StartRecord = { at: number; kind: string; };

/** One engineer start as `recordEngineerStarts` returns it, with its row key. */
export type RecordedStart = { row: string; at: number; kind: string; };

/** The product share of the recent starts: how many were product, out of the window. */
export type ProductShare = { product: number; of: number; };

/** Where the printed share line is remembered, and the tick's time. */
export type ShareMemory = { stateDir: string; now?: number; };

/** The options of the floor: the starts, the declaration, the line writer and its memory. */
export type FloorOptions = {
  starts?: StartRecord[]; declaration?: ProductDeclaration; shareLog?: LineSink; shareMemory?: ShareMemory; paced?: boolean;
};

/** The floor options, plus the verified chairman rows and the emergency rows. */
export type OfferedByShareRead = FloorOptions & { chairmanRows?: ReadonlySet<number>; emergencyRows?: ReadonlySet<number>; };

/** The inputs of `offerWithoutFloor`, by name. */
export type OfferWithoutFloorInput = {
  offerable: any[]; declaration: ProductDeclaration; share: ProductShare; paced: boolean; shareLog: LineSink; shareMemory?: ShareMemory;
};

/** One row of the engineer pool, with whether its Region could not be read. */
export type PoolEntry = { row: any; unreadable: boolean; };

/** The inputs of `shareLineText`, by name. */
export type ShareLineInput = { paced: boolean; share: ProductShare; pool: PoolEntry[]; };

/** Whether a row's Region is product work, and whether its Region could not be read. */
export type RowKind = { kind: "product" | "org"; unreadable: boolean; };

/** The options of `recordEngineerStarts`, by name. */
export type EngineerStartsOptions = { stateDir?: string; declaration: ProductDeclaration; now?: number; log?: LineSink; };

/** The inputs of `keptStarts`, by name. */
export type KeptStartsInput = { openRows: any[]; stateDir: string; declaration: ProductDeclaration; now: number; };

/** The inputs of `withNewStarts`, by name. */
export type NewStartsInput = { before: Record<string, any>; openRows: any[]; declaration: ProductDeclaration; now: number; };
