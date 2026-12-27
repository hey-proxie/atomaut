/** A listed agent as the test fakes give it: its label and its status. */
export type LabelledAgent = { label: string; status: string };
/** The herdr command runner a delivery is given: it takes the command's arguments and returns what herdr printed. */
export type HerdrCommandRunner = (arguments_: string[]) => string;

/** A refused case of a delivery: its name, and the check it must pass on what was delivered and the herdr it ran on. */
export type DeliveryCheck<Delivered, Herdr> = { name: string; check: (got: Delivered, herdr: Herdr) => void };

/** A refused case of a delivery: its name, and the check it must pass on what was delivered. */
export type DeliveryOnlyCheck<Delivered> = { name: string; check: (got: Delivered) => void };

/** A tracker a declaration file names: its key, the repository it is in, and the board it reads from. */
export type TrackerDeclaration = { key: string; repo: string; board: { owner: string; number: number } };

/** Puts back what a test changed for its own run. */
export type Restore = () => void;

/** The declaration file: the trackers it declares. */
export type DeclarationFile = { tracker: TrackerDeclaration[] };

/** A row a close reads: its number and its labels. */
export type LabelledRow = { number: number; labels: string[]; };

/** A session still owing an answer on a row. */
export type OwedAnswer = { number: number; session: string; };

/** A row a `Closes: none` names as its own, and the reason it is left open. */
export type LeftoverRow = { number: number; reason: string; };
