import type { EditFile, FileSystem } from "../settings-edit.types.ts";
import type { Json } from "../settings-verdict.types.ts";

/** What a restore is given: the file as it is now and as the backup would make it, parsed, and the file operations. */
export type RestoreDiff = Readonly<{ file: EditFile; before: Json; after: Json; fs: FileSystem }>;
