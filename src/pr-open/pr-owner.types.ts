/** Reads one row's labels: the row's number in the repository it is in. */
export type RowLabelsReader = (number: number, repository: string) => string[];

/** The seams of the owner a create is labelled with: the tree's stamp reader and the row labels reader. */
export type OwnerSeams = { owner?: () => string | null; rowLabels?: RowLabelsReader };

/** The create or edit being sent: its mode, its body, the arguments handed to `gh pr <mode>`, and the printer. */
export type OwnerCall = { mode: string; body: string; rest: string[]; err: (line: string) => void };

/** What the owner the named row carries is read from: the pull request body, its arguments, the row labels reader and the printer. */
export type RowOwnerDependencies = { body: string; rest: string[]; rowLabels: RowLabelsReader; err: (line: string) => void };

/** A row a pull request names: its repository and its number in it. */
export type RowRef = { repo: string; number: number };

/** Reads the owner a pull request is labelled with, or null when there is none. */
export type OwnerRead = () => string | null;
