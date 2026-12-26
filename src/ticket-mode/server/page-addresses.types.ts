/** What `/api/config` answers, as far as the terminal address is read from it. */
export type TerminalConfig = { terminal: string | null };

/** The ports an exposure serves the page and the terminal on, when it serves them on ports of its own. */
export type ExposurePorts = { ui: number; terminal: number };
