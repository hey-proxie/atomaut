/** A routing: one request line, with the outcome labels written for it after, in file order. `at` names the request when it has no `id`. */
export type Routing = { id?: string; at: number; answers: Record<string, unknown>; outcomes: string[] };

/** A routing that carries a confidence and could not be judged: the name is its `id`, or the request's time when it has none. */
export type Unjoined = { name: string; reason: string };

/** One question's reading: the floor to set, whether it was measured (`calibrated`), why, and what it rests on. */
export type FloorReading = { floor: number; calibrated: boolean; reason: string; sample: number; rightRate?: number };

/** The calibration of one routing kind: how many routings were judged, the reading of each question, and the routings that could not be judged. */
export type Calibration = { judged: number; floors: Record<string, FloorReading>; unjoined: Unjoined[] };

/** One judged answer of a question: its confidence, and whether the routing it is in was right. */
export type Sample = { confidence: number; right: boolean };

/** A routing with the verdict its outcomes give. */
export type Judged = { routing: Routing; right: boolean };

/** What the trace store measured of a routing's session: its compactions and its turns. A figure that could not be read is absent, and absence is not a reading. */
export type Measured = { compactions?: number; turns?: number };

/** The routing kind whose floors are read, the floor that stands when no reading can be made, and what the trace store measured. */
export type FloorsOptions = { use: string; flatFloor?: number; measured?: ReadonlyMap<string, Measured> };

/** The inputs of judging the routings: the routings read, the questions asked of them, and what the trace store measured. */
export type JudgeCall = { routings: Routing[]; questions: string[]; measured: ReadonlyMap<string, Measured> | undefined };

/** The routings judged, and the routings that could not be judged. */
export type JudgedRoutings = { judged: Judged[]; unjoined: Unjoined[] };

/** The inputs of noting one line of the decision log: the line, its routing kind, the routings so far, and the open ones by id. */
export type NoteCall = { line: unknown; use: string; routings: Routing[]; open: Map<string, Routing> };

/** The inputs of opening a routing: the routing, the routings so far, and the open ones by id. */
export type OpenCall = { routing: Routing; routings: Routing[]; open: Map<string, Routing> };

/** How many routings a test writes, each at this confidence and closed with this outcome label. */
export type RoutingSpec = { confidence: number; label: string };
