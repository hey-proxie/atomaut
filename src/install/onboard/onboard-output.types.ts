/** The output of one onboard run: the lines a step writes, as done, failed, a warning, or a note. */
export type OnboardOutput = Readonly<{
  /** Whether the internal lines (the commands, the plugin names, each service) are shown. */
  verbose: boolean;
  /**
   * `  ✓ label`, then each detail indented, only with `--verbose`.
   * A label says what the step did in setup words, never in the machine's. The words a person does not need go in the details, which only `--verbose` shows.
   * @param label the step's name, in setup words
   * @param details the internal lines under the label, shown only with `--verbose`
   */
  done(label: string, ...details: readonly string[]): void;
  /**
   * `  ✗ label`, then the fix indented. Counted as a step that needs fixing.
   * The fix says what to do, not what went wrong inside.
   * @param label the step's name, in setup words
   * @param fix what to do to make the step work
   */
  failed(label: string, fix: string): void;
  /**
   * `  ✗ label`, then a pointer to the ✗ line above it that says what to fix. Not counted again: that line was.
   * @param label the step's name, in setup words
   */
  failedAbove(label: string): void;
  /**
   * `  ! label`, then the fix indented: something worth doing that does not make the machine incomplete. Not counted.
   * @param label the step's name, in setup words
   * @param fix what to do to make the step work
   */
  warning(label: string, fix: string): void;
  /**
   * A plain line, always shown.
   * @param text the line to show
   */
  note(text: string): void;
  /**
   * A line shown only with `--verbose`.
   * @param text the line to show
   */
  detail(text: string): void;
  /**
   * How many ✗ lines were counted. The closing line uses it to say how many steps need fixing.
   */
  failures(): number;
  /**
   * The closing line when the machine is set up, in bold green.
   * @param text the closing line
   */
  succeeded(text: string): void;
  /**
   * The closing line when it is not, in bold red.
   * @param text the closing line
   */
  incomplete(text: string): void;
}>;

/** The settings of an onboard run's output: whether the internal lines show, and whether lines are painted. */
export type OutputOptions = Readonly<{ verbose: boolean; color: boolean }>;

/** Where the output lines are written: the console-like object each line goes to. */
export type Sink = Pick<Console, "log">;
/** Paints a text in a style, or leaves it plain when colour is off. */
export type Paint = (style: string, text: string) => string;
/** The lines that carry a mark: a step done, failed, a warning, or a pointer to the failure above. */
export type MarkedLines = Pick<OnboardOutput, "done" | "failed" | "warning" | "failedAbove">;
/** What the line writers share: the sink, the paint, and whether internal lines show. */
export type Painted = Readonly<{ sink: Sink; paint: Paint; verbose: boolean }>;
/** The lines that carry no mark: notes, details, and the closing line. */
export type PlainLines = Pick<OnboardOutput, "note" | "detail" | "succeeded" | "incomplete">;

/** The settings a test of the output picks: whether the internal lines show, and whether colour is on. */
export type OutputChoices = { verbose?: boolean; color?: boolean };
