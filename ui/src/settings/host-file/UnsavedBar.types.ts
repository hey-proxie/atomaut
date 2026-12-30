import type { EditFile } from "../../api/types.ts";

/** A file with staged changes, and how many of them it holds. */
export type UnsavedFile = Readonly<{ file: EditFile; count: number }>;

/** The props of the unsaved bars: one for each file with a change. */
export type UnsavedBarsProps = Readonly<{ files: readonly UnsavedFile[]; busy: boolean; onDiscard: (file: EditFile) => void; onReview: (file: EditFile) => void }>;

/** The props of one bar: its file, how many changes it holds, and its buttons. */
export type UnsavedBarProps = Readonly<{ file: EditFile; count: number; label: string; busy: boolean; onDiscard: (file: EditFile) => void; onReview: (file: EditFile) => void }>;
