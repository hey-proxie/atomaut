/** What the route answers once the ticket is filed elsewhere: `failed` names the step that did not finish here, and `byHand` says another call cannot finish it. */
export type MoveAnswer = Readonly<{ key: string; filed: Readonly<{ key: string; url: string; board: string }>; state?: string; done: readonly string[]; failed?: string; byHand?: true }>;
