/** A line cut to the room it has. */

export const ELLIPSIS = "…";

export function fit(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}${ELLIPSIS}`;
}
