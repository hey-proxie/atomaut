/**
 * Whether a pane's shell resolves `claude` to the seat wrapper, reported as a note and never as a failure.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type { HostConfig } from "../shipped-unit-texts-and-declarations.ts";
import type { Finding } from "./finding-types.ts";
import { seatWrapperDirectory } from "./identity-files-findings.ts";

/**
 * WHETHER A PANE'S SHELL REACHES THE SEAT WRAPPER (a11ign#4823), reported and NEVER a failure, for `compileCacheNotes`'s reason: the remedy is
 * the PATH in a person's dotfile, which `host:install` must not edit. A wrapper that is installed and shadowed is the vacuous form of this
 * guard (every comparison of its bytes is clean and no seat is switched), so the resolution itself is read. `resolve` is `null` for "could not
 * be asked", which is its own reading and never "resolved to something else".
 * @param [deps] @returns {Finding[]}
 * @param deps.host the HostConfig
 * @param deps.seatDir the string
 * @param deps.resolve `resolve` is `null` for "could not be asked", which is its own reading and never "resolved to something else".
 */
export function seatWrapperNotes({ host, seatDir, resolve = zshResolvesClaude }: { host?: HostConfig; seatDir?: string; resolve?: () => string | null; } = {}): Finding[] {
  const target = join(seatDir ?? seatWrapperDirectory({ host }), "claude");
  const found = resolve();
  if (found === target) return [];
  const reading = found === null ? "could not be asked what `claude` resolves to" : `resolves \`claude\` to ${found}`;
  return [{ unit: target, problem: "A PANE'S SHELL MAY NOT RUN THE claude SEAT WRAPPER",
    detail: `\`zsh -c 'command -v claude'\` ${reading}, not the wrapper, so a restored standing seat starts without \`--settings\` and keeps its `
      + "auto-memory. Not a failure, and `host:install` will not change it: the directory must come before `~/.local/bin` in the PATH `~/.zshenv` sets." }];
}

/** What a pane's shell resolves `claude` to: `zsh -c` reads `~/.zshenv`, where the PATH is set. `null` when it could not be asked. @returns {string | null} */
function zshResolvesClaude(): string | null {
  try {
    return execFileSync("zsh", ["-c", "command -v claude"], { encoding: "utf8", timeout: 10_000 }).trim() || null;
  } catch {
    return null;
  }
}
