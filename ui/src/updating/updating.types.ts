/** The failure a fake link answers its reads with: the status and the error body. */
export type LinkFailure = Readonly<{ status: number; error: string }>;
