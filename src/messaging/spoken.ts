/** A URL up to its last character that is not sentence punctuation or a closing bracket, so "see https://x.y." keeps its full stop. */
const URLS = /https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]}]/gi;
/** The stamp line(s) a written reply ends with (`reply.ts`), anchored at the end of the text. */
const TRAILING_STAMP = /(?:(?:^|\n)[ \t]*as of \d{2}:\d{2}Z)+\s*$/;
/** A URL with what would be left standing without it: the spaces before it and the brackets around it. Nothing else in a text is touched. */
const URLS_AND_HOLES = new RegExp(`[ \\t]*(?:\\(${URLS.source}\\)|\\[${URLS.source}\\]|<${URLS.source}>|${URLS.source})`, "gi");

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
