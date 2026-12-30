// @ts-check

/** The most of one reply, or of a section of the plan, the prompt quotes: a longer text is cut and says so, and the reviewer reads the rest on the pull request. */
export const REPLY_LIMIT = 4000;
export const PLAN_LIMIT = 8000;

export const cut = (text: string, limit: number): string => (text.length > limit ? `${text.slice(0, limit)}\n[cut: ${text.length - limit} more characters on the pull request]` : text);
export const indented = (text: string): string => text.split("\n").map((line) => `  ${line}`).join("\n");
