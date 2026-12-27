/**
 * The org-health readings the wake tick takes from herdr and from its own deferral record: the panes stopped at a prompt, and the orders that have waited too long on a busy session.
 */

/**
 * THE SCREENS THAT STOP A PANE UNTIL A PERSON ANSWERS, each as the words that must ALL be on the visible screen at once. One phrase alone is
 * not enough -- `git status` prints "working directory clean" in a healthy pane -- so a prompt is its heading AND one of its choices. THESE ARE
 * CODEX'S AND CLAUDE'S WORDS AS THE ROW QUOTES THEM, NOT A CAPTURE: both panes were closed before anyone read them, and a picker cannot be raised on
 * demand here. A reword upstream would be a silent miss, so each prompt is one row here, and the miss is a one-line fix with its test beside it.
 */
export const PROMPT_SCREENS = Object.freeze([
  { name: "Codex's working-directory picker", all: [/working directory/i, /(?:use|resume)[^\n]*(?:session|current) directory/i] },
  { name: "a trust prompt", all: [/do you trust (?:the )?(?:files|contents)/i, /(?:yes,? (?:proceed|continue|trust))|(?:\b1\.\s*yes\b)/i] },
]);

/**
 * The name of the prompt `screen` shows, or `null` for a screen that shows none (an idle pane with no prompt is not raised).
 * @param screen the pane's visible text
 */
export function promptOnScreen(screen: string): string | null {
  return PROMPT_SCREENS.find((p) => p.all.every((pattern) => pattern.test(screen)))?.name ?? null;
}
