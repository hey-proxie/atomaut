/** The core cannot be used: its socket is not to be trusted, or it is not the one the board speaks to. Nothing was asked of it. */
export class HcUnusableError extends Error {
  override readonly name = "HcUnusableError";
}
