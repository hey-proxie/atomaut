/** Test support: the spelling of the runtime loader that `no-loader.test.ts` bans and the acceptance check's test compares itself with. */

/** A line that loads TypeScript through `tsx`, as a flag (`--import tsx`, `--import=tsx`, `--loader tsx`) or a runner (`tsx file.ts`, `pnpm exec tsx`). */
export const NAMES_TSX = /(--import[= ]|--loader[= ]|\bexec\s+|\bnpx\s+|^|\s)tsx\b/;
