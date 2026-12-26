/** A window a test waits for: what it runs when the window ends, and after how many ms. */
export type LaterWindow = { run: () => void; ms: number };
