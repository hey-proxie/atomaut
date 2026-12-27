/** The body a check-now is sent with: the confirmation, and who asked when the call says. */
export type CheckNowBody = Readonly<{ confirm: true; who?: string }>;

/** A check a call names: its id, and the board's route to it. */
export type NamedCheck = Readonly<{ id: string; path: string }>;
