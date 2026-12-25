import type { MarkedLines, OnboardOutput, OutputOptions, Paint, Painted, PlainLines, Sink } from "./onboard-output.types.ts";

const ESCAPE = "\u{1B}";
const GREEN = `${ESCAPE}[32m`;
const RED = `${ESCAPE}[31m`;
const YELLOW = `${ESCAPE}[33m`;
const BOLD = `${ESCAPE}[1m`;
const RESET = `${ESCAPE}[0m`;

const INDENT = " ".repeat(4);
const FIX_ABOVE = "Fix the step above, then run `atomaut onboard` again.";
/**
 * `text` as lines, each indented under the ✓ or ✗ line it belongs to.
 * @param text the lines to indent, separated by newlines
 */
const indented = (text: string): string[] => text.split("\n").map((line) => `${INDENT}${line}`);

/**
 * The output of one onboard run, over `sink`. The marks are ✓ and ✗ in every terminal; colour is only for a terminal that wants it, and `NO_COLOR` turns it off, as in install.sh.
 * @param sink the console-like object each line is written to
 * @param options the run's settings: whether the internal lines are shown, and whether the lines are painted in colour
 */
export function onboardOutput(sink: Sink, options: OutputOptions): OnboardOutput {
  const lines = outputLines(sink, options);
  let failed = 0;
  return {
    ...lines,
    failed(label, fix) {
      failed += 1;
      lines.failed(label, fix);
    },
    failures: () => failed,
  };
}

function outputLines(sink: Sink, { verbose, color }: OutputOptions): Omit<OnboardOutput, "failures"> {
  const paint: Paint = (style, text) => (color ? `${style}${text}${RESET}` : text);
  return { verbose, ...markedLines({ sink, paint, verbose }), ...plainLines({ sink, paint, verbose }) };
}

function markedLines({ sink, paint, verbose }: Painted): MarkedLines {
  const failed = markedWithFix(sink, paint(RED, "✗"));
  return {
    done(label, ...details) {
      sink.log(`  ${paint(GREEN, "✓")} ${label}`);
      if (verbose) logDetails(sink, details);
    },
    failed,
    warning: markedWithFix(sink, paint(YELLOW, "!")),
    failedAbove: (label) => failed(label, FIX_ABOVE),
  };
}

const markedWithFix = (sink: Sink, mark: string) => (label: string, fix: string): void => {
  sink.log(`  ${mark} ${label}`);
  if (fix !== "") for (const line of indented(fix)) sink.log(line);
};

function logDetails(sink: Sink, details: readonly string[]): void {
  const shown = details.filter((each) => each !== "");
  for (const detail of shown) for (const line of indented(detail)) sink.log(line);
}

function plainLines({ sink, paint, verbose }: Painted): PlainLines {
  return {
    note: (text) => sink.log(text),
    detail(text) {
      if (verbose) sink.log(text);
    },
    succeeded: (text) => sink.log(paint(`${BOLD}${GREEN}`, text)),
    incomplete: (text) => sink.log(paint(`${BOLD}${RED}`, text)),
  };
}
