/** Reads a machine's name on the tailnet: the name, or null while it cannot be read. */
export type MachineNameRead = () => Promise<string | null>;

/** A machine's name and port, as the fake exposure gives its hosts and origins. */
export type MachineAddress = { name: string; port: number };

/** A request to the page, sent with the Host header it names and the other fields given. */
export type SendAsRequest = { base: string; host: string; path: string; method?: string; headers?: Record<string, string>; body?: string };

/** What the page answered: the status, the body and the Set-Cookie header. */
export type PageAnswer = { status: number; body: string; setCookie: string };
