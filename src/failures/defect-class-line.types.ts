/** A `Class:` line as the verdict reads it: `none` with its reason, or a class with where else it occurs and its guard. */
export type ClassDeclaration = { id: string, where: string, guard: string } | { id: "none", reason: string };

/** A row a pull request closes, by its repository (null for this one) and its number. */
export type RowReference = { repo: string | null, number: number };

/** The `Class:` lines of a body: those that parsed, each with its id, and those that name the field and miss its shape. */
export type ClassLineReading = { declared: ClassDeclaration[]; malformed: string[]; };

/** The verdict's input: the pull request's body, the rows it closes, and the reader of a row's labels when the caller can ask. */
export type DefectClassInput = { body: string | null | undefined; rows: RowReference[]; rowLabels?: RowLabelReader; };

/** Reads a row's label names, and throws when the read is refused. */
export type RowLabelReader = (row: RowReference) => string[];

/** The verdict: whether the check passes, and the line the check prints. */
export type DefectClassReport = { ok: boolean; line: string; };

/** A row whose labels could not be read, with the reason. */
export type UnreadableRow = { row: RowReference; why: string; };

/** Which rows carry the defect label, and which could not be read. */
export type DefectsRead = { defects: RowReference[]; unreadable: UnreadableRow[]; };

/** The inputs of one row's check: the row, the reader of its labels, and the list the unreadable rows go in. */
export type CarriesDefectOptions = { row: RowReference; rowLabels: RowLabelReader; unreadable: UnreadableRow[]; };

/** The readers `pr-open` is given by a test: the row labels reader, which throws when the read is refused. */
export type OpenPrReaders = { rowLabels: (number: number, repository: string) => string[] };

/** Undoes a redirection a test made of the output, so the next test writes as it did. */
export type Restore = () => void;
