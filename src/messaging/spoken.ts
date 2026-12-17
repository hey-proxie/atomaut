/** A URL up to its last character that is not sentence punctuation or a closing bracket, so "see https://x.y." keeps its full stop. */
const URLS = /https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]}]/gi;
/** The stamp line(s) a written reply ends with (`reply.ts`), anchored at the end of the text. */
const TRAILING_STAMP = /(?:(?:^|\n)[ \t]*as of \d{2}:\d{2}Z)+\s*$/;
/** A URL with what would be left standing without it: the spaces before it and the brackets around it. Nothing else in a text is touched. */
const URLS_AND_HOLES = new RegExp(`[ \\t]*(?:\\(${URLS.source}\\)|\\[${URLS.source}\\]|<${URLS.source}>|${URLS.source})`, "gi");

/**
 * What the liaison is told of a message that was spoken (HEY-73): its reply will be heard, so it answers for the ear. It belongs to the `spoken` capability (contract 1.2), not to one provider, and
 * travels in the order of each spoken message (`converse.ts`), so it reaches every project's liaison and no written one.
 */
export const SPOKEN_PERSONA: readonly string[] = [
  "This message was spoken, and your reply will be heard, not read. Answer for the ear:",
  "- Short: the answer first, in one to three sentences. Offer more if there is more, and wait to be asked.",
  "- One thing at a time: when the answer is a list (tickets, findings, steps), give the first item and say there are more, then wait. Read out the rest only when asked, one by one.",
  "- No tables, lists, headings, code or markdown. Say it as sentences.",
  "- Read out no paths, file names, URLs, commands or row and pull request numbers. Say what the thing is instead (\"the voice plugin's settings\", \"the pull request for the listener\").",
  "- No time stamps or clock times. Say \"a few minutes ago\" or \"this morning\" if when matters.",
  "- Before you read or check anything, send a one-line reply saying what you are about to check (\"Let me look at the board.\"), then the answer as a second reply. The person hears silence until your first reply. Send that first line in the background (run_in_background) and start the work at once: in the foreground it holds you up for as long as it takes to say. Send the answer in the foreground, on its own, after the work.",
];

/** The line of {@link SPOKEN_PERSONA} that asks for a holding line, which a provider that `acknowledges` each message aloud replaces with {@link ACKNOWLEDGED_LINE}. */
const HOLDING_LINE = SPOKEN_PERSONA.length - 1;
/** What the liaison is told in place of the holding-line rule, when the provider has already acknowledged the message aloud: not to acknowledge it again, and still to say what it is doing before a longer piece of work, which the acknowledgement does not. */
export const ACKNOWLEDGED_LINE = "- The person has already heard this message acknowledged aloud, so do not acknowledge it again. When the answer needs more than one quick lookup, first send a one-line reply naming what you are doing (\"Checking Slack and Linear now.\"), then the answer as a second reply: until you reply, they hear silence and cannot tell you are working. Send that first line in the background (run_in_background) and start the work at once: in the foreground it holds you up for as long as it takes to say. Send the answer in the foreground, on its own, after the work.";

/** The addendum for a spoken message: {@link SPOKEN_PERSONA}, with its holding-line rule replaced by {@link ACKNOWLEDGED_LINE} when the provider `acknowledges` each message itself. */
export function spokenPersona({ acknowledges }: { acknowledges: boolean }): readonly string[] {
  return acknowledges ? SPOKEN_PERSONA.map((line, at) => (at === HOLDING_LINE ? ACKNOWLEDGED_LINE : line)) : SPOKEN_PERSONA;
}

/** `send` as a provider with these `capabilities` is to be handed it: a spoken one gets every text in its spoken form, any other gets it as written. */
export function speaking<Message extends { text: string }, Sent>(capabilities: { spoken?: boolean }, send: (message: Message) => Sent): (message: Message) => Sent {
  return (message) => send(inFormFor(capabilities, message));
}

/** `message` as a provider with these `capabilities` takes it: in its spoken form for a spoken one, unchanged for any other. */
export function inFormFor<Message extends { text: string }>(capabilities: { spoken?: boolean }, message: Message): Message {
  return capabilities.spoken === true ? { ...message, text: spokenForm(message.text) } : message;
}

/** `text` without its URLs and trailing stamp, and without the holes they leave. Empty when there was nothing else to say. */
export function spokenForm(text: string): string {
  return text.replace(URLS_AND_HOLES, "").replace(TRAILING_STAMP, "")
    .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Each URL and trailing stamp `text` still holds, by name; empty for a text that can be spoken. */
export function writtenFormProblems(text: string): string[] {
  const urls = (text.match(URLS) ?? []).map((url) => `the URL ${url}`);
  const stamp = TRAILING_STAMP.exec(text);
  return stamp === null ? urls : [...urls, `the time stamp "${stamp[0].trim()}"`];
}
