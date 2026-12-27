/** The body a check-now is sent with: the confirmation, and who asked when the call says. */
export type CheckNowBody = Readonly<{ confirm: true; who?: string }>;
