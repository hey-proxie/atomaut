/** A verb that takes a run off the board, and the body it is posted with. */
export type TakeOff = Readonly<{ verb: "remove" | "dismiss"; body?: Readonly<{ who?: string; refuseOpenPull?: true }> }>;
