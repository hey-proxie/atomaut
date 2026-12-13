// @ts-check
// module: how long a run's agent may sit idle (A11-279) -- DATA, with no import, so `needs_attention` reads the pool's own limit without loading the pool (HEY-5)

/** How long a running run's agent may sit idle at a prompt with no outcome before the board resumes it, and as long again after that before it is handed to a person: the ticket's ten minutes. */
export const IDLE_RESUME_MS = 10 * 60_000;
