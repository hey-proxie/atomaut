/** An order a work-gate tick writes, as the packaging tests read it: the session it is for, its cause, subject, prompt and cause key. */
export type GateOrder = { session: string; cause: string; subject: string; prompt: string; causeKey: string };
/** One agent as herdr lists it: its label and its status. */
export type ListedSeat = { label: string; status: string };
/** A route or spawn that refused the order, with the reason it gave. */
export type RouteRefusal = { refusal: string };
/** A function that runs with one temporary folder, handed to it by a test helper. */
export type TemporaryDirectoryBody = (directory: string) => void;
/** The options a fake command runs with: the folder it runs in. */
export type CommandOptions = { cwd?: string };
