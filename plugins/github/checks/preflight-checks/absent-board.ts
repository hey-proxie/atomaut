import type { PluginCheck, PluginRepairs, Repair } from "../../../../src/plugins/manifest/doctor.types.ts";
import type { Edit } from "../../../../src/ticket-mode/settings-view/json-edit.types.ts";
import type { Board, Reach, TrackerEntry } from "../preflight-checks.types.ts";
import type { AbsentRowContext, BoardAnswer, BoardListAnswer, BoardRepairContext, MadeBoardAnswer, Numbered } from "./absent-board.types.ts";
import { graphql, hasBoard, rootOf } from "./board-queries.ts";
import { failed, NeedsPersonError, reasonOf, refusalIsAPersons } from "./rows.ts";

/** The failing row `name` of a `board` GitHub does not hold, with its repair where `deps` give repairs. THROWS a {@link NeedsPersonError} when the `reach` may only read there. */
export function absentRow(name: string, board: Board, { reach, deps }: AbsentRowContext): PluginCheck {
  const missing = `${board.owner} has no project board #${board.number}, which project.json declares for ${board.title}`;
  if (!reach.access.mayCreate) throw new NeedsPersonError(`${missing}, and it may only be read there`, reach.access.grant);
  const row = failed(name, missing, `run \`atomaut doctor --fix\`, which creates a board and writes its number into project.json, or set that board.number to a board ${board.owner} has`);
  const { repairs } = deps;
  return repairs === undefined ? row : { ...row, repair: boardRepair(board, reach, { repairs, deps }) };
}

/** The repair that creates a board for `board`, or takes the one its owner has of that title, through the `reach` given, and writes its number into the declaration `deps` read, with `repairs`. */
function boardRepair(board: Board, reach: Reach, { repairs, deps }: BoardRepairContext): Repair {
  const creates = `a project board "${board.title}" for ${board.owner}`;
  const says = `create ${creates} in place of #${board.number}, unless it has one, and write its number to project.json`;
  return { ...repairs.guarded(says, () => makeBoard(board, reach, { repairs, deps })), creates };
}

/**
 * The work of {@link boardRepair}: the board through `reach`, and its number written with `repairs`. Answers what it did. The number is read again from the declaration `deps` read, since the repair
 * of another board may have moved it; nothing is done where `board`'s entries no longer name its owner, or name a board the owner has by now.
 */
async function makeBoard(board: Board, reach: Reach, { repairs, deps }: BoardRepairContext): Promise<string> {
  const readDeclaration = await deps.declaredProject?.();
  const declared = readDeclaration?.tracker ?? [];
  const entry = declared.find((one) => board.keys.includes(one.key) && one.board.owner === board.owner);
  if (entry === undefined) return "project.json changed since the row was read, so nothing was created";
  const current = { ...board, number: entry.board.number };
  if (current.number !== board.number && (await refusalIsAPersons(reach.access, () => hasBoard(reach, current)))) return `${board.owner} has #${current.number}, which project.json declares by now`;
  const taken = declared.filter((other) => other.board.owner === board.owner && !doesDeclare(other, current)).map((other) => other.board.number);
  const { number, did } = await refusalIsAPersons(reach.access, () => boardOf(reach, current, taken));
  return `${did}; ${await writeBoardNumber(repairs, current, { number, taken })}`;
}

/** Whether a tracker `entry`, as the declaration holds it, still declares `board`. PURE. */
const doesDeclare = (entry: TrackerEntry, board: Board): boolean => board.keys.includes(entry.key) && entry.board.owner === board.owner && entry.board.number === board.number;

/**
 * The board of `board`'s title, reached through `access`: the open one the `owner` has whose number no other entry declares (`taken`), as a repair that could not write its number leaves it, else a new one.
 */
async function boardOf({ owner, access }: Reach, board: Board, taken: readonly number[]): Promise<BoardAnswer> {
  const { title, owner: login } = board;
  const listed = await graphql<BoardListAnswer>(access.gh, `query($login:String!,$title:String!){ ${rootOf(owner)}(login:$login){ projectsV2(first:100,query:$title){ nodes{ number title closed } } } }`, { login, title });
  const projects = listed[rootOf(owner)].projectsV2.nodes;
  const found = projects.find((project) => project.title === title && !project.closed && !taken.includes(project.number));
  if (found !== undefined) return { number: found.number, did: `${login} has the project board "${title}" already, #${found.number}` };
  const made = await graphql<MadeBoardAnswer>(access.gh, "mutation($ownerId:ID!,$title:String!){ createProjectV2(input:{ownerId:$ownerId,title:$title}){ projectV2{ number } } }", { ownerId: owner.id, title });
  const { number } = made.createProjectV2.projectV2;
  return { number, did: `created the project board ${login}#${number} "${title}"` };
}

/** Writes the `made` number with `repairs` into each entry that declares `board`, and says what is left to do. THROWS naming the number when it cannot, since the board is there by then. */
async function writeBoardNumber(repairs: PluginRepairs, board: Board, made: Numbered): Promise<string> {
  try {
    const backup = await repairs.editProjectFile((project) => numberEdits(project, board, made.number));
    return writtenWords(board, made, backup);
  } catch (error) {
    throw new Error(`the board is ${board.owner}#${made.number}, but project.json could not be written (${reasonOf(error)}): set its tracker board.number to ${made.number}`, { cause: error });
  }
}

/** What is said after the `number` was written for `board` (`taken` as {@link Numbered}), with the old file kept at `backup`; null is a write that changed nothing, the number declared before or the entries changed meanwhile. */
function writtenWords(board: Board, { number, taken }: Numbered, backup: string | null): string {
  if (backup === null) return number === board.number ? "project.json declares that number already" : `project.json changed meanwhile, so it was not written: set its tracker board.number to ${number}`;
  const written = `wrote board.number ${number} in project.json (the old file is kept at ${backup}): commit it, and restart a running board to read it`;
  return taken.includes(number) ? `${written}; an entry that declared ${board.owner}#${number} now declares #${board.number}, since GitHub gave #${number} to this board` : written;
}

/**
 * The edits that set `number` on each tracker entry of `project` that declares `board`, and none where no entry does. An entry of the same owner that declared `number` takes `board`'s old one: GitHub held no board
 * of its number, so the board just made must not read as that entry's. PURE.
 */
function numberEdits(project: Readonly<Record<string, unknown>>, board: Board, number: number): Edit[] {
  const tracker = project.tracker as TrackerEntry[];
  if (number === board.number || tracker.every((entry) => !doesDeclare(entry, board))) return [];
  const nextOf = (entry: TrackerEntry): number | null => {
    if (doesDeclare(entry, board)) return number;
    return entry.board.owner === board.owner && entry.board.number === number ? board.number : null;
  };
  return tracker.flatMap((entry, at) => {
    const next = nextOf(entry);
    return next === null ? [] : { path: ["tracker", String(at), "board", "number"], value: next };
  });
}
