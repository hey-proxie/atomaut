/**
 * How a value of the swimlane is written for a reader, and escaped for the page.
 */
export const COST_DECIMALS = 4;
const SHORT_SHA = 7;
export const esc = (text: string) => text.replaceAll('&', "&amp;").replaceAll('<', "&lt;").replaceAll('>', "&gt;").replaceAll('"', "&quot;").replaceAll('\'', "&#39;");
export const short = (sha: string | null) => (sha ?? "?").slice(0, SHORT_SHA);
export const clock = (ms: number) => new Date(ms).toISOString().slice("YYYY-MM-DDT".length, "YYYY-MM-DDTHH:MM:SS".length);
export const stamp = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DDTHH:MM:SS".length).replace("T", " ");
