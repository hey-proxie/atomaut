/** PURE, and a leaf: the dialog reader it builds on imports nothing. */
import { HINT_LINES, isFrame, OUTPUT_MARK, paneLines, readDialogLines } from "../../sessions/pane-dialog-read.ts";
import type { PanePrompt, Block, ToolBox, ToolWarningText, BlockState, TakeLine, ToolWarning, TakenNotice } from "./safety-prompt.types.ts";

/** The longest command quoted: a pasted script is cut. */
const COMMAND_CHARS = 200;
/** The longest first line the board shows for a prompt it does not recognise. */
const FIRST_LINE_CHARS = 120;
/** The most characters of an unrecognised dialog's text the board logs (A11-496): enough for its question and choices, not a screen of the agent's output. */
export const DIALOG_TEXT_CHARS = 1000;

/** The choice of the resume menu the board picks. */
export const RESUME_SUMMARY = "Resume from summary";
const RESUME_FULL = "Resume full session as-is";
const QUESTION = /^Do you want to\b/;
/** The choice older Claude Code draws for No: `No, and tell Claude what to do differently (esc)`. */
const NO_CHOICE_ESC = /^No\b.*\(esc\)$/i;
/** The choice Claude Code 2.1.310 draws for No: exactly `No`. It is a safety prompt's only inside a tool's ruled box, because the start dialogs' No means exit (`No, exit`). The start dialogs, which the pool answers Yes first (`pool-start.ts`), are never read as safety prompts here. */
const NO_CHOICE = /^No$/i;
/**
 * The heading of the box a tool asks about: `Bash command`, `Edit file`. The command is under it. A subagent's tool call adds ` · from the <name> agent`, and `<name>` is kept.
 * Claude Code 2.1.348 draws `ctrl+x r to report unwanted prompt` at the right of a background agent's heading (HEY-139).
 */
const TOOL_HEADING = /^(?:Bash command|(?:Edit|Create|Write|Read|Update|Delete) files?|Fetch|Web fetch|Web search|Tool use)(?: · from the (.+?) agent)?(?:\s+ctrl\+x r to report unwanted prompt)?$/i;
/** A line that is only a dashed rule, which 2.1.310 draws above and below the command. */
const RULE = /^[╌╍┄┅┈┉╎╏\s]+$/;
/** The line 2.1.310 adds to a dialog that has sat a while ("automatically deny"), and 2.1.337 ("automatically block", A11-509): it is neither the command nor the warning. */
const AUTO_DENY_NOTICE = /^⚠.*?automatically (?:deny|block)/i;
/** The words the notice ends with, in both wordings: a narrow pane wraps it over several lines. */
const NOTICE_END = /unattended session\b/i;
/** The most lines a narrow pane wraps the notice into. */
const NOTICE_LINES = 4;
/** The time the notice names, as `M:SS`. */
const NOTICE_TIME = /\bin (\d+):(\d{2})\b/;
/** The time a notice whose own cannot be read counts as: the longest one seen. */
const UNREAD_NOTICE_MS = 2 * 60_000;
/** The warning Claude Code gives for an `rm` on a path built from a variable that could be empty. */
export const EMPTY_VARIABLE_WARNING = /possibly-empty variable/i;
/** The warning Claude Code gives for an `rm` on a path it cannot resolve before the command runs, such as `*` after `cd "$S/x"` (A11-209). */
const UNRESOLVABLE_TARGET_WARNING = /statically-unresolvable target/i;
/** The warning Claude Code gives for a command its bash parser cannot read, such as zsh's `${(f)…}` (A11-509): 2.1.337's wording, and the older one. */
const PARSE_WARNING = /can't be sure it read this command the way the shell will|the shell may read it differently than it was parsed/i;
/** The first words of the warnings Claude Code gives an `rm` it calls dangerous, which are what a prompt read by its text starts from (HEY-139). */
const DANGEROUS_RM_WARNING = /^Dangerous rm operation on (?:possibly-empty variable|statically-unresolvable target)/i;
/** The first words of {@link PARSE_WARNING}'s two wordings: a command too long for the pane has no heading on screen, so its prompt is read by its text too (HEY-471). Anchored, so that output quoting the warning is not one. */
const PARSE_WARNING_START = /^(?:Claude Code can't be sure it read this command the way the shell will|This command could not be checked for dangerous rm operations: the shell may read it differently)/i;
/** The lines a dangerous `rm`'s prompt ends with, when it is read by its text: its question, its two choices, and a key hint that may be wrapped. */
const FOOT_QUESTION = /^Do you want to proceed\?$/;
const FOOT_YES = /^(?:[›❯▶➤]\s*)?(?:1[.)]\s+)?Yes$/;
const FOOT_NO = /^(?:[›❯▶➤]\s*)?(?:2[.)]\s+)?No(?:\s+\(esc\))?$/;
const KEY_HINT_START = /^(?:tab to amend|esc to cancel)\b/i;
const CANCEL_HINT = /\besc to cancel\b/i;
/** The heading whose command may hold blank lines, so it runs to the rule that closes it. Another tool's is one block: an edit's blank diff line must not make the diff its command. */
const COMMAND_HEADING = /^Bash command\b/i;

/**
 * The question of every Claude Code trust dialog: the start dialog's ("a project", "is" in 2.1.336) and the one `--add-dir` and `/cd` raise since 2.1.326 ("a directory"). It starts its
 * line, after only the dialog's own lead-in: a command, a description or an agent's output that quotes it does not. A start trust dialog the pool does not answer (not its own folder, or out of answers) reads as a trust prompt.
 */
const TRUST_QUESTION = /^(?:This session hasn't worked here before\.\s+|Quick safety check:\s+)?is this a (?:project|directory) you created or one you trust\?/i;
/** The heading the directory is drawn under, on its own line or the next: `--add-dir`'s, `/cd`'s, and the one for a session that moved. */
const NEW_DIRECTORY = /^(?:Adding a new directory|Moving to a new directory|Now in a new directory):\s*(.*)$/;

const squeeze = (lines: readonly string[]): string => lines.join(" ").replaceAll(/\s+/g, " ").trim().slice(0, COMMAND_CHARS);

/** The lines of a dialog wrapped in more than four paragraph lines are not all in its paragraph: they are the lines above it, back to the rule Claude Code draws on top of a dialog. */
const BOX_LINES = 12;

/**
 * The sentence the card shows for a trust prompt (A11-468). PURE.
 * @param directory the directory the dialog names, or null when it names none
 */
export const trustSentence = (directory: string | null): string => `Claude Code is asking to trust ${directory ?? "a directory"}: answer it in the terminal`;

/**
 * What a running agent's pane shows, or null when it shows no prompt (or could not be read): the dialog on it, and for a dangerous `rm` also the prompt its fixed text shows. Claude Code asks a person before some commands even with permissions bypassed,
 * and nobody answers on an unattended run, so the pool answers No to a safety prompt. PURE.
 * @param pane the agent's pane text, or null when it could not be read
 */
export function readSafetyPrompt(pane: string | null): PanePrompt | null {
  if (pane === null) return null;
  const read = dialogPrompt(pane);
  if (read !== null && read.kind !== "unrecognised") return read;
  return promptByText(pane) ?? read;
}

/**
 * What the dialog reader makes of the text `pane`, or null when it finds no dialog on it. PURE.
 * @param pane the agent's pane text
 */
function dialogPrompt(pane: string): PanePrompt | null {
  const read = readDialogLines(pane);
  if (read === null) return null;
  const { dialog, paragraph, above } = read;
  const firstLine = paragraph[0].slice(0, FIRST_LINE_CHARS);
  const safety = safetyPromptOf(read, firstLine);
  if (safety !== null) return safety;
  if (isResumeMenu(dialog.choices)) return { kind: "resume-menu", firstLine };
  return trustPrompt([...dialogBox(above), ...paragraph]) ?? unrecognisedPrompt(read);
}

/**
 * A dialog the board cannot classify, with its text for the log, and the time it says Claude Code will block the request by itself in, when its own lines say so. PURE.
 * `dialog` tells one such dialog from another: its own lines with the notice and the blank lines taken out, so that a falling countdown, or a notice that goes away, leaves it the same.
 * @param read the dialog as the reader found it
 */
function unrecognisedPrompt(read: NonNullable<ReturnType<typeof readDialogLines>>): PanePrompt {
  const { dialog, paragraph, above } = read;
  const own = [...dialogBox(above), ...paragraph];
  const { blocksInMs } = takeNotice(own);
  return {
    kind: "unrecognised",
    firstLine: (takeNotice(paragraph).rest[0] ?? paragraph[0]).slice(0, FIRST_LINE_CHARS),
    text: [...own, ...dialog.choices].join("\n").slice(0, DIALOG_TEXT_CHARS),
    dialog: [...steadyLines([...above, ...paragraph]), ...dialog.choices].join("\n"),
    ...(blocksInMs === undefined ? {} : { blocksInMs }),
  };
}

/** The dialog's own lines among `lines`, with the notice and the blank lines taken out. PURE. */
const steadyLines = (lines: readonly string[]): readonly string[] => dialogBox(takeNotice(lines).rest.filter((line) => line !== ""));

/**
 * `lines` without Claude Code's notice that it will block the request by itself, and the time that notice names, when there is one: the last, nearest the question. PURE.
 * @param lines the lines to read
 */
function takeNotice(lines: readonly string[]): TakenNotice {
  const at = lines.findLastIndex((_line, from) => noticeAt(lines, from) !== null);
  const notice = at === -1 ? null : noticeAt(lines, at);
  if (notice === null) return { rest: [...lines] };
  return { rest: [...lines.slice(0, at), ...lines.slice(at + notice.length)], blocksInMs: timeNamed(notice.join(" ")) };
}

/**
 * The lines of the notice that starts at `lines[at]`, or null when none does: up to its last words, or a line that is not its own. PURE.
 * @param lines the lines to read
 * @param at where the notice would start
 */
function noticeAt(lines: readonly string[], at: number): string[] | null {
  if (!lines[at].startsWith("⚠")) return null;
  const notice = [lines[at]];
  const below = lines.slice(at + 1, at + NOTICE_LINES);
  for (const line of below) {
    if (NOTICE_END.test(notice.join(" ")) || isPastNotice(line)) break;
    notice.push(line);
  }
  return AUTO_DENY_NOTICE.test(notice.join(" ")) ? notice : null;
}

/** Whether `line` cannot be the wrapped rest of a notice: blank, another warning, or the question. PURE. */
const isPastNotice = (line: string): boolean => line === "" || line.startsWith("⚠") || QUESTION.test(line);

/** The time the text of a `notice` names, in milliseconds. PURE. */
function timeNamed(notice: string): number {
  const named = NOTICE_TIME.exec(notice);
  return named === null ? UNREAD_NOTICE_MS : (Number(named[1]) * 60 + Number(named[2])) * 1000;
}

/** Claude Code's question before it resumes a large session (HEY-398), told by its two choices: its heading and its third choice are not relied on, only that its `choices` hold both. PURE. */
const isResumeMenu = (choices: readonly string[]): boolean => [RESUME_SUMMARY, RESUME_FULL].every((start) => choices.some((choice) => choice.startsWith(start)));

function safetyPromptOf(read: NonNullable<ReturnType<typeof readDialogLines>>, firstLine: string): PanePrompt | null {
  const { dialog, paragraph, above } = read;
  const asked = paragraph.findIndex((line) => QUESTION.test(line));
  if (asked === -1) return null;
  const { boxed, ...what } = whatIsAsked(above, paragraph.slice(0, asked));
  const declinable = dialog.choices.some((choice) => NO_CHOICE_ESC.test(choice)) || (boxed && dialog.choices.some((choice) => NO_CHOICE.test(choice)));
  return declinable ? { kind: "safety", ...what, firstLine } : null;
}

/**
 * A dangerous `rm` or unreadable-command prompt in the text `pane` that the dialog reader could not read, by its fixed text (HEY-139, HEY-471): the warning, then the question, its two choices and the key hint at the foot of the
 * pane, however the box above them is drawn. A question menu, or output that quotes a prompt, does not end that way. The command is the one under the tool heading, or "" when none is on screen. PURE.
 * @param pane the agent's pane text
 */
function promptByText(pane: string): PanePrompt | null {
  const lines = paneLines(pane).map((line) => line.trim());
  const asked = lines.findLastIndex((line) => FOOT_QUESTION.test(line));
  if (asked === -1 || !isMenuAtFoot(lines.slice(asked + 1))) return null;
  const above = lines.slice(0, asked);
  const warning = warningByText(above);
  if (warning === undefined) return null;
  const { command = "", agent } = toolBox(blocksOf(above)) ?? {};
  return { kind: "safety", command, warning, firstLine: lines[asked], ...(agent === undefined ? {} : { agent }) };
}

/**
 * Whether `under`, the lines below a question, are its `Yes` and `No` choices and the key hint, and nothing else. PURE.
 * @param under the lines below the question
 */
function isMenuAtFoot(under: readonly string[]): boolean {
  const [yes = "", no = "", ...hint] = under.filter((line) => line !== "" && !isFrame(line) && !RULE.test(line));
  return FOOT_YES.test(yes) && FOOT_NO.test(no) && isKeyHint(hint);
}

/**
 * Whether `lines` are one key hint that offers Esc, as a narrow pane may wrap it. PURE.
 * @param lines the lines to test
 */
function isKeyHint(lines: readonly string[]): boolean {
  const hint = lines.join(" ");
  return lines.length <= HINT_LINES && KEY_HINT_START.test(hint) && CANCEL_HINT.test(hint) && !OUTPUT_MARK.test(hint);
}

/**
 * The dangerous-`rm` or unreadable-command warning that ends the lines `above` the question: the whole of their last block, since a pane wraps it. Undefined when that block is neither. PURE.
 * @param above the lines above the question
 */
function warningByText(above: readonly string[]): string | undefined {
  const last = blocksOf(takeNotice(above).rest).at(-1);
  const text = squeeze(last?.lines ?? []);
  return DANGEROUS_RM_WARNING.test(text) || PARSE_WARNING_START.test(text) ? text : undefined;
}

/**
 * The dialog's own lines above its paragraph: those under the last frame line, or the last {@link BOX_LINES} when none is on screen. Never the agent's output above the dialog, which may
 * quote any question. PURE.
 * @param above the lines above the dialog's paragraph
 */
function dialogBox(above: readonly string[]): readonly string[] {
  const top = above.findLastIndex((line) => isFrame(line));
  return above.slice(top === -1 ? -BOX_LINES : top + 1);
}

/**
 * The command and the warning of a prompt, and the subagent that raised it, from the lines `above` the question and the lines of its paragraph before it, `preface`. The command is the block under the
 * tool's heading, and the warning is the text between it and the question: the blocks after the command, and `preface`. A pane whose heading is not on screen has no command to name: the block nearest the question stands for it,
 * with no warning. `boxed` is whether the heading is the top of a box drawn with a dashed rule under it, which is what makes a bare `No` a safety prompt's.
 * @param above the lines above the question
 * @param preface the lines of the question's paragraph before it
 */
function whatIsAsked(above: readonly string[], preface: readonly string[]): ToolWarning {
  const blocks = blocksOf(above);
  const box = toolBox(blocks);
  if (box === null) return { command: squeeze(blocks.at(-1)?.lines ?? []), warning: squeeze(preface), boxed: false };
  const { after, ...what } = box;
  const warned = takeNotice([...after, ...preface]).rest;
  return { ...what, warning: squeeze(warned) };
}

/**
 * The box under the last tool heading among `blocks`, or null when no heading is on screen. 2.1.310 puts a description under the heading, closed by a dashed rule, and the command between two
 * rules: then the description is not the command, and what lies between the rules is: every block of it for a Bash command, which may hold blank lines (HEY-139). One rule only closes the command itself.
 * @param blocks the blocks of the lines above the question
 */
function toolBox(blocks: readonly Block[]): ToolBox | null {
  const heading = blocks.findLastIndex((block) => TOOL_HEADING.test(block.lines[0]));
  if (heading === -1) return null;
  const beside = blocks[heading].lines.slice(1);
  const boxed = blocks[heading].ruled;
  const closing = closingRule(blocks, heading);
  const isInline = closing < 0 && beside.length > 0;
  const last = isInline ? heading : Math.max(closing, heading + 1);
  const command = isInline ? beside : blocks.slice(heading + 1, last + 1).flatMap((block) => block.lines);
  const agent = TOOL_HEADING.exec(blocks[heading].lines[0])?.[1];
  return { command: squeeze(command), after: blocks.slice(last + 1).flatMap((block) => block.lines), boxed, ...(agent === undefined ? {} : { agent }) };
}

/**
 * Which of `blocks` the second dashed rule of the box headed at `heading` closes: the end of its command. -1 when the box has not both rules. PURE.
 * @param blocks the blocks of the lines above the question
 * @param heading the index of the tool heading's block
 */
function closingRule(blocks: readonly Block[], heading: number): number {
  if (!blocks[heading].ruled) return -1;
  const reach = COMMAND_HEADING.test(blocks[heading].lines[0]) ? blocks.length : heading + 2;
  return blocks.slice(0, reach).findIndex((block, at) => at > heading && block.ruled);
}

/**
 * The lines above the question in blocks, nearest the question last. The block a dashed rule here would close is the last one with lines, while at most one blank line has followed it.
 * @param above the lines above the question
 */
function blocksOf(above: readonly string[]): Block[] {
  const blocks: Block[] = [{ lines: [], ruled: false }];
  let open: Block | undefined;
  let blanks = 0;
  for (const line of above) {
    if (open !== undefined && blanks <= 1 && RULE.test(line)) open.ruled = true;
    ({ open, blanks } = takeBlockLine({ blocks, line, open, blanks }));
  }
  return blocks.filter((block) => block.lines.length > 0);
}

function takeBlockLine({ blocks, line, open, blanks }: TakeLine): BlockState {
  if (line === "" || isFrame(line) || RULE.test(line)) blocks.push({ lines: [], ruled: false });
  else blocks.at(-1)?.lines.push(line);
  const current = blocks.at(-1);
  return { open: line === "" ? open : (current !== undefined && current.lines.length > 0 ? current : undefined), blanks: line === "" ? blanks + 1 : 0 };
}

/**
 * A trust prompt, when the dialog's own lines ask Claude Code's trust question, with the directory they name. Null for any other dialog. PURE.
 * @param box the dialog's own lines
 */
function trustPrompt(box: readonly string[]): PanePrompt | null {
  if (box.every((line) => !TRUST_QUESTION.test(line))) return null;
  const directory = askedDirectory(box);
  return { kind: "trust", dir: directory, firstLine: trustSentence(directory) };
}

/**
 * The directory a trust dialog names: the text after its heading, or the lines under it, joined, since a pane wraps a long path. A path holds no space here, so the first line that does
 * (the question) ends it, as does a blank line after it. Null when the pane shows no heading or nothing under it. PURE.
 * @param lines the dialog's own lines
 */
function askedDirectory(lines: readonly string[]): string | null {
  const heading = lines.findLastIndex((line) => NEW_DIRECTORY.test(line));
  if (heading === -1) return null;
  const inline = NEW_DIRECTORY.exec(lines[heading])?.[1].trim() ?? "";
  const parts = directoryParts(inline, lines.slice(heading + 1));
  return parts.length === 0 ? null : parts.join("");
}

/**
 * The parts a new-directory prompt names: its inline text, then each line the steps take. PURE.
 * @param inline the text named on the heading's own line
 * @param below the lines after the heading
 */
function directoryParts(inline: string, below: readonly string[]): string[] {
  const parts = inline === "" ? [] : [inline];
  for (const line of below) {
    if (directoryStep(line, parts.length) === "take") parts.push(line);
    else if (directoryStep(line, parts.length) === "stop") break;
  }
  return parts;
}

function directoryStep(line: string, taken: number): "skip" | "take" | "stop" {
  if (line === "" && taken === 0) return "skip";
  return line === "" || /\s/.test(line) || isFrame(line) ? "stop" : "take";
}

const GUARD_ADVICE = 'Guard variable paths with ${VAR:?}, for example rm -rf "${DIR:?}/x", run it again that way, and carry on.';
const EXPLICIT_PATH_ADVICE = 'Name an explicit path guarded with ${VAR:?}, for example rm -rf "${S:?}/x", never a bare * after cd, run it again that way, and carry on.';
const PARSE_ADVICE = "Claude Code could not parse the command, so rewrite it in plain bash that zsh also reads, with no zsh-only syntax such as `${(f)…}`, `${=…}`, `*(.)` or `=(…)`: "
  + "read a file list with `xargs -d '\\n' cmd < file` or a `while IFS= read -r` loop, run it again that way, and carry on. "
  + "If the call wrote files with a long heredoc, write them with the Write or Edit tool or in a call of their own, then run the tests in another.";
const SUBAGENT_ADVICE = "Subagents follow the same rules on an unattended run: tell your subagent, or run the command yourself, guarded.";

/**
 * How the message names the main agent's own command. PURE.
 * @param command the main agent's command, or an empty string when none is on screen
 */
const ownCommand = (command: string): string => (command === "" ? "your last command" : `your command \`${command}\``);

/**
 * The one message that tells the agent what was refused and why. A rewrite in plain bash for the parse warning, guard advice for the empty-variable warning, an explicit guarded path for the unresolvable-target one, and "another way"
 * for any other prompt. PURE. The warning is quoted when there is one, and the command is named. A subagent's prompt names the subagent and says it follows the same rules (A11-209).
 * @param given the command, its warning, and the subagent that ran it when one did
 * @param given.command the command the prompt asked about
 * @param given.warning the warning the prompt gave, or an empty string
 * @param given.agent the subagent that ran the command, when one did
 */
export function declineMessage({ command, warning, agent }: ToolWarningText): string {
  const named = agent === undefined ? ownCommand(command) : subagentCommand(command, agent);
  const why = warning === "" ? "." : `: "${warning}".`;
  return `The board answered No to a Claude Code safety prompt on ${named}${why} Nobody answers prompts on an unattended run. ${adviceFor(warning)}${agent === undefined ? "" : ` ${SUBAGENT_ADVICE}`}`;
}

/**
 * How the message names a command one of the main agent's subagents ran. PURE.
 * @param command the command, or an empty string when none is on screen
 * @param agent the subagent's name
 */
function subagentCommand(command: string, agent: string): string {
  const ranBy = `your \`${agent}\` subagent ran`;
  return command === "" ? `the last command ${ranBy}` : `the command \`${command}\` that ${ranBy}`;
}

/**
 * The advice for the warning: rewrite in plain bash a command that could not be parsed, guard a path that could be empty, name an explicit path where one cannot be resolved, and "another
 * way" for any other prompt. PURE.
 * @param warning the warning the prompt gave
 */
function adviceFor(warning: string): string {
  if (PARSE_WARNING.test(warning)) return PARSE_ADVICE;
  if (EMPTY_VARIABLE_WARNING.test(warning)) return GUARD_ADVICE;
  return UNRESOLVABLE_TARGET_WARNING.test(warning) ? EXPLICIT_PATH_ADVICE : "Do it another way that raises no prompt, and carry on.";
}
