// @ts-check
/**
 * Why a check is red, read from its job's log: the failing tests' names, the first and last lines of each error message, the test files that left something in their temporary directory, the `::error` lines and the `VERDICT` lines, and for a log that names no test the last lines
 * before the step failed. Cut to a size that fits an answer, with anything that looks like a token hidden first. PURE.
 */
import { redactLeaks, stripAnsi } from "../pane-screen/pane-redact.ts";
import type { ExcerptLimits, Failure } from "./log-excerpt.types.ts";
import type { LeakPattern } from "../pane-screen/pane-redact.types.ts";

/** The shapes of a credential, hidden in every excerpt. */
const TOKEN_PATTERNS: readonly LeakPattern[] = [
  { name: "private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/ },
  { name: "token", pattern: /\b(?:gh[pousr]_|github_pat_|glpat-|npm_|lin_api_|xox[abprs]-|sk-)[A-Za-z0-9_-]{16,}/ },
  { name: "token", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}|\b\d{8,10}:[A-Za-z0-9_-]{35}\b/ },
  { name: "token", pattern: /\beyJ[\w-]+\.[\w-]+\.[\w-]+/ },
  { name: "token", pattern: /\b(?:Bearer|Basic|token) +[A-Za-z0-9._~+/=-]{12,}/ },
  { name: "secret", pattern: /(?<=(?:token|secret|password|passwd|api[_-]?key|authorization)["']?\s*[=:]\s*["']?)[^\s"',;[]{6,}/i },
  { name: "credential in a URL", pattern: /(?<=:\/\/)[^\s/@:]*:[^\s/@]+(?=@)/ },
];

const TIMESTAMP = /^\u{FEFF}?\d{4}-\d\d-\d\dT[\d:.]+Z ?/u;
const REPORT_HEADING = /^### \[F\d+\] (.+)$/;
const FAIL_LINE = /^\s*FAIL\s+(\S.* > .+)$/;
const REPORT_MESSAGE = /^\s*"message": (".*"),?$/;
const END_OF_FAILURE = /^(?:##|VERDICT\b|\s*FAIL\s|\s*Test Files\b)/;
const ERROR_LINE = /^##\[error\]|::error\b/;
/** What `private-temporary.ts` prints when test files left something in their temporary directory, which fails a run whose tests all passed. */
const LEFTOVER_LINE = /^private-tmp: \d+ test file|^\s+\S.* left \d+ in its TMPDIR: /;
const EXIT_LINE = /^##\[error\]Process completed with exit code/;

/** The most lines of a failure that are read, and of a message shown at each end. */
const READ_LINES = 60;
const MESSAGE_ENDS = 4;
const ERROR_ENDS = 5;
const TAIL_LINES = 25;
const LINE_CHARS = 300;

/**
 * The excerpt of the job log `log` within `limits`, or an empty string for a log with nothing to show. PURE.
 * @param log the job's log
 * @param limits the size and the leak patterns
 * @param limits.chars the most characters answered
 * @param limits.patterns the leak patterns hidden beside the token shapes
 */
export function logExcerpt(log: string, { chars, patterns }: ExcerptLimits): string {
  const lines = log.split("\n").map((line) => stripAnsi(line.replace(TIMESTAMP, "")).trimEnd());
  const { text } = redactLeaks(sections(lines).join("\n"), [...TOKEN_PATTERNS, ...patterns]);
  return cutMiddle(text.split("\n").map(clipped).join("\n"), chars);
}

/**
 * The excerpt's lines before they are redacted and cut. PURE.
 * @param lines the log's lines
 */
function sections(lines: readonly string[]): string[] {
  const failures = failuresOf(lines);
  const verdicts = lines.filter((line) => line.startsWith("VERDICT"));
  const found = failures.length === 0 ? [] : [`failing tests (${failures.length}):`, ...failures.map(({ name }) => `- ${name}`), ...failures.flatMap(messageLines)];
  return [...found, ...leftoverLines(lines), ...errorLines(lines), ...verdicts, ...(failures.length === 0 ? tailLines(lines) : [])];
}

/**
 * The test files that left something behind, as the run named them: with every test passed, that is why it is red. PURE.
 * @param lines the log's lines
 */
const leftoverLines = (lines: readonly string[]): readonly string[] => bothEnds(lines.filter((line) => LEFTOVER_LINE.test(line)), ERROR_ENDS);

/** The failing tests `lines` name, each once. PURE. */
function failuresOf(lines: readonly string[]): Failure[] {
  const found = new Map<string, readonly string[]>();
  const named = lines.flatMap((line, at) => namedFailureAt(lines, at, line));
  for (const failure of named) {
    const held = found.get(failure.name);
    if (held === undefined || held.length === 0) found.set(failure.name, failure.message);
  }
  return [...found].map(([name, message]) => ({ name, message }));
}

/**
 * The failing test that `line`, the line at `at` in `lines`, names, with its message: none when the line names no failure. PURE.
 * @param lines the log's lines
 * @param at the index of the line
 */
function namedFailureAt(lines: readonly string[], at: number, line: string): Failure[] {
  const reported = REPORT_HEADING.exec(line);
  const failed = reported ?? FAIL_LINE.exec(line);
  if (failed === null) return [];
  const body = bodyAfter(lines, at);
  return [{ name: failed[1], message: (reported === null ? plainMessage : reportMessage)(body) }];
}

/**
 * The lines after `lines[at]` that belong to its failure. PURE.
 * @param lines the log's lines
 * @param at the index of the line that names the failure
 */
function bodyAfter(lines: readonly string[], at: number): readonly string[] {
  const rest = lines.slice(at + 1, at + 1 + READ_LINES);
  const end = rest.findIndex((line) => END_OF_FAILURE.test(line));
  return end === -1 ? rest : rest.slice(0, end);
}

/**
 * The error message lines of a plain `FAIL` block: what it says, without blank lines and stack frames. PURE.
 * @param body the lines of the failure's block
 */
const plainMessage = (body: readonly string[]): string[] => body.filter((line) => line.trim() !== "" && !/^\s*at /.test(line));

/**
 * The error message lines of a full report's block, decoded from its JSON `message` fields. PURE.
 * @param body the lines of the failure's block
 */
function reportMessage(body: readonly string[]): string[] {
  return body.flatMap((line) => {
    const quoted = REPORT_MESSAGE.exec(line)?.[1];
    return quoted === undefined ? [] : decoded(quoted).split("\n").filter((part) => part.trim() !== "");
  });
}

/** The string the JSON text `quoted` holds, or the text itself when it is cut or malformed. PURE. */
function decoded(quoted: string): string {
  try {
    return String(JSON.parse(quoted));
  } catch {
    return quoted;
  }
}

/** `lines` with its middle left out when it has more than `each` lines at both ends. PURE. */
const bothEnds = (lines: readonly string[], each: number): readonly string[] =>
  (lines.length <= each * 2 ? lines : [...lines.slice(0, each), "…", ...lines.slice(-each)]);

/**
 * A failure's name over the ends of its message, or nothing for a failure with no message. PURE.
 * @param failure one failing test
 * @param failure.name the failing test
 * @param failure.message the lines of its error
 */
const messageLines = ({ name, message }: Failure): string[] =>
  (message.length === 0 ? [] : [`${name}:`, ...bothEnds(message, MESSAGE_ENDS).map((line) => `  ${line}`)]);

/**
 * The `::error` lines, without the runner's line for the exit code, which names no reason. PURE.
 * @param lines the log's lines
 */
const errorLines = (lines: readonly string[]): readonly string[] => bothEnds(lines.filter((line) => ERROR_LINE.test(line) && !EXIT_LINE.test(line)), ERROR_ENDS);

/**
 * The last lines before the step failed, or the log's last lines when it does not say where that was. PURE.
 * @param lines the log's lines
 */
function tailLines(lines: readonly string[]): string[] {
  const failed = lines.findIndex((line) => EXIT_LINE.test(line));
  const before = lines.slice(0, failed === -1 ? lines.length : failed).filter((line) => line.trim() !== "" && !line.startsWith("##["));
  return before.length === 0 ? [] : ["last lines before the step failed:", ...before.slice(-TAIL_LINES)];
}

const clipped = (line: string): string => (line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS - 1)}…` : line);

/** `text` within `chars`, its start and its end kept, since the reason printed last is usually the real one. PURE. */
function cutMiddle(text: string, chars: number): string {
  if (text.length <= chars) return text;
  const note = `\n[… ${text.length - chars} or more characters cut …]\n`;
  const start = Math.floor((chars - note.length) / 2);
  return `${text.slice(0, start)}${note}${text.slice(text.length - (chars - note.length - start))}`;
}
