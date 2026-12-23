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

export type OutputOptions = Readonly<{ verbose: boolean; color: boolean }>;

const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

const INDENT = "    ";
const FIX_ABOVE = "Fix the step above, then run `atomaut onboard` again.";
/**
 * `text` as lines, each indented under the ✓ or ✗ line it belongs to.
 * @param text the lines to indent, separated by newlines
 */
const indented = (text: string): string[] => text.split("\n").map((line) => `${INDENT}${line}`);

/**
 * The output of one onboard run, over `sink`. The marks are ✓ and ✗ in every terminal; colour is only for a terminal that wants it, and `NO_COLOR` turns it off, as in install.sh.
 * @param sink the console-like object each line is written to
 * @param options the run's settings
 * @param options.verbose whether the internal lines are shown
 * @param options.color whether the lines are painted in colour
 */
export function onboardOutput(sink: Pick<Console, "log">, { verbose, color }: OutputOptions): OnboardOutput {
  const paint = (style: string, text: string): string => (color ? `${style}${text}${RESET}` : text);
  let failed = 0;
  return {
    verbose,
    done(label, ...details) {
      sink.log(`  ${paint(GREEN, "✓")} ${label}`);
      if (verbose) for (const detail of details.filter((each) => each !== "")) indented(detail).forEach((line) => sink.log(line));
    },
    failed(label, fix) {
      failed += 1;
      sink.log(`  ${paint(RED, "✗")} ${label}`);
      if (fix !== "") for (const line of indented(fix)) sink.log(line);
    },
    warning(label, fix) {
      sink.log(`  ${paint(YELLOW, "!")} ${label}`);
      if (fix !== "") for (const line of indented(fix)) sink.log(line);
    },
    failedAbove(label) {
      sink.log(`  ${paint(RED, "✗")} ${label}`);
      for (const line of indented(FIX_ABOVE)) sink.log(line);
    },
    note: (text) => sink.log(text),
    detail(text) {
      if (verbose) sink.log(text);
    },
    failures: () => failed,
    succeeded: (text) => sink.log(paint(`${BOLD}${GREEN}`, text)),
    incomplete: (text) => sink.log(paint(`${BOLD}${RED}`, text)),
  };
}
