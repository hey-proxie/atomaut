/** What the pane does after the prompt, as the live one did. */
export type Pane = {
  /** Does the prompt start a turn on its own? `false` is the bug: the text is typed and the submit landed as a newline. */
  promptStartsTurn: boolean;
  /** Does one Enter submit what is in the box? */
  enterStartsTurn?: boolean;
  /** `interactive_ready` as `agent get` reports it; `false` for the whole run models an agent that never gets there. */
  ready?: boolean;
};
