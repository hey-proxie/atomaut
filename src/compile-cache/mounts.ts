// @ts-check
/**
 * Whether the mount that holds the compile cache records reads (HEY-320).
 * @module
 */
import { readFileSync, realpathSync } from "node:fs";

type Mount = Readonly<{ point: string; options: readonly string[] }>;

/** `/proc/self/mountinfo`, or null on a host without it. */
export function readMountInfo(): string | null {
  try {
    return readFileSync("/proc/self/mountinfo", "utf8");
  } catch {
    return null;
  }
}

/**
 * Whether the mount that holds `path`, by `mountInfo`, records reads: false only when its options say `noatime`.
 * The deepest mount wins, and of two at one point the later, which is mounted over the earlier: a stable sort keeps their order. PURE.
 */
export function recordsReads(mountInfo: string | null, path: string): boolean {
  const holding = (mountInfo ?? "").split("\n").map(mountOf).filter((mount) => holds(mount.point, path));
  const deepest = holding.sort((left, right) => left.point.length - right.point.length).at(-1);
  return !deepest?.options.includes("noatime");
}

/** The mount point and options of one `line` of `mountinfo`, which writes a space in a path as `\040`. PURE. */
function mountOf(line: string): Mount {
  const fields = line.split(" ");
  const point = (fields[4] ?? "").replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 8)));
  return { point, options: (fields[5] ?? "").split(",") };
}

/** Whether the mount at `point` holds `path`. PURE. */
function holds(point: string, path: string): boolean {
  return point === "/" || (point !== "" && (path === point || path.startsWith(`${point}/`)));
}

/** `path` with its links resolved, so the mount is the one that holds the files; `path` itself when it is not there. */
export function resolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}
