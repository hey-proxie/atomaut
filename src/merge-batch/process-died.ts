/** The simulated queue's process died, just after a write. */
export class ProcessDiedError extends Error {
  override name = "ProcessDiedError";
}
