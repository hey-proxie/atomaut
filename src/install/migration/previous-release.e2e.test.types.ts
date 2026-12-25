/** What the previous release's readers answer for one host file's text: what each reader reads, what it refuses and which keys it knows. */
export type PreviousAnswer = Readonly<{ settings: { read?: unknown; refused?: string }; host: { read?: unknown; refused?: string }; keys: string[] }>;

/** The previous release's reader: the answer it gives for a host file's text. */
export type PreviousReader = (text: string) => PreviousAnswer;
