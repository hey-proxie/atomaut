import type { AsyncGh, Gh } from "../../index.types.ts";

/**
 * {@link readOwnLogin} without holding the process still.
 * @param run the async reader that asks GitHub, through the plugin's `gh`
 */
export async function readOwnLoginAsync(run: AsyncGh): Promise<string | null> {
  try {
    return loginOfAnswer(await run(["api", "user", "--jq", ".login"]));
  } catch {
    return null;
  }
}

/**
 * The login `gh` printed, trimmed, or null when it printed none.
 * @param answer what `gh api user` printed
 */
const loginOfAnswer = (answer: string): string | null => {
  const login = answer.trim();
  return login === "" ? null : login;
};

/** The login of the account `run` acts as, which is the board's workers' own, or null when it cannot be read. */
export function readOwnLogin(run: Gh): string | null {
  try {
    return loginOfAnswer(run(["api", "user", "--jq", ".login"]));
  } catch {
    return null;
  }
}
