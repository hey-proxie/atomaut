/** Test support: putting `ATOMAUT_HOST` back after a test that names another host file, or none. */
import type { HostNameBody } from "./host-file-migration.types.ts";

/** Runs `body`, which may set or delete `ATOMAUT_HOST`, and puts the variable back after it. */
export async function restoringHostName<Result>(body: HostNameBody<Result>): Promise<Result> {
  const named = process.env.ATOMAUT_HOST;
  try {
    return await body();
  } finally {
    putBack(named);
  }
}

/** Sets `ATOMAUT_HOST` to `named`, or removes it when it was unset: assigning `undefined` would store the word. */
function putBack(named: string | undefined): void {
  if (named === undefined) delete process.env.ATOMAUT_HOST;
  else process.env.ATOMAUT_HOST = named;
}
