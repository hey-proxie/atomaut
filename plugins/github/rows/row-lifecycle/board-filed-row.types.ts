import type { RowsRun as Run } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a board filing of a row: its repository, number, owner, Project, Status, labels, and the executor. */
export type BoardFiledRowArguments = { repo: string; number: number; owner: string; projectNumber: number; status: string; labels: string[]; run: Run };

/** What a test's board says about one issue: whether its card is already on the board. */
export type BoardMembership = { onBoard: boolean };

/** The options of a test's board: whether its card is already on it, and the calls that throw. */
export type BoardOptions = { onBoard?: boolean; refuse?: (arguments_: string[]) => boolean };
