// @ts-check
/** module: why nothing was typed into a pane, and how a dialog's choices are quoted in saying so */

/** Nothing was typed, or herdr did not take it: `status` is the route's (404 no run, 409 the run or its screen does not allow it, 502 herdr). */
export class PaneInputRefusal extends Error {
  readonly status: 404 | 409 | 502;
  constructor(status: 404 | 409 | 502, message: string) {
    super(message);
    this.status = status;
  }
}

/** The `choices` as a refusal lists them: each in quotes. PURE. */
export const quoted = (choices: readonly string[]): string => choices.map((choice) => `"${choice}"`).join(", ");
