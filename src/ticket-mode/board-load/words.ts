/** module: the board's own load in words (HEY-274), for the board's sidebar and `board_status` alike -- PURE */
import type { BoardLoadView } from "./board-load.types.ts";
import type { BoardShare } from "./share.types.ts";

const BYTES_PER_MB = 1_000_000;

/** `bytes` in megabytes, to one decimal place. PURE. */
export const megabytes = (bytes: number): string => `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;

/** `share`, from 0 to 1, as whole percents. PURE. */
export const percent = (share: number): string => `${Math.round(share * 100)}%`;

/**
 * The last whole minute in one line: what the board wrote, where that can be read, and the longest its loop was held. PURE.
 *
 * @param load the board's load
 */
export function minuteText(load: Pick<BoardLoadView, "minutes">): string {
  const last = load.minutes.at(-1);
  if (last === undefined) return "Board writes: first reading in under a minute";
  const block = `ongest loop block ${delayText(last.blockMs)}`;
  return last.writtenBytes === null ? `L${block}` : `Board writes ${megabytes(last.writtenBytes)}/min; l${block}`;
}

/** A delay of `ms` in words: whole ms below a second, seconds with one decimal place from a second up. PURE. */
export function delayText(ms: number): string {
  const whole = Math.round(ms);
  return whole < 1000 ? `${whole} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/**
 * The board's share of the host's disk writes and CPU, for the pressure line: what can be read of it, or nothing. PURE.
 *
 * @param share the board's share, or null when it is not known yet
 */
export function shareWords(share: BoardShare | null = null): string[] {
  const { disk = null, cpu = null } = share ?? {};
  const parts = [
    ...(disk === null ? [] : [`${percent(disk.ofWrites)} of disk writes (${megabytes(disk.writtenPerSecond)}/s)`]),
    ...(cpu === null ? [] : [`${percent(cpu)} of CPU used`]),
  ];
  return parts.length === 0 ? [] : [`the board's share: ${parts.join(", ")}`];
}
