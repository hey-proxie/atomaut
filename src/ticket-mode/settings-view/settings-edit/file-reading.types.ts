import type { EditFile } from "../settings-edit.types.ts";

/** What the readers are asked about a file's text: the file, the text as it would be written, its path, the host file's path and the messaging check. */
export type VerdictRequest = Readonly<{ file: EditFile; text: string; path: string; hostPath: string; judge?: ((text: string, path: string) => Promise<string | null>) | undefined }>;
