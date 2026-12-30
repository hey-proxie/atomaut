/** What the messaging checks of a host file are read with: the environment, the home directory and the fetch a plugin's checks may use. */
export type MessagingContext = Readonly<{ env: Readonly<Record<string, string | undefined>>; home: string; fetch?: typeof fetch }>;
