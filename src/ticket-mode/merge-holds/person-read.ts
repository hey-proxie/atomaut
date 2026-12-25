/**
 * What the code host says of a person's hold on one pull request (HEY-305).
 *
 * @module
 */
import { personHoldOf } from "../../holds/person-hold.ts";
import type { PersonHold } from "../../holds/person-hold.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";

/**
 * The pull request's state and the person's hold on it; or `unread` when the code host could not be asked, so what was last known stands; or `untold` when this code host gives no events of a pull request (contract 4.14), so it never says.
 */
export type PersonHoldRead = Readonly<{ state: PullRecord["state"]; hold: PersonHold | null }> | "unread" | "untold";

/** Read the person's hold on the pull request at `url` through `ctx`. */
export async function readPersonHold(ctx: PoolContext, url: string): Promise<PersonHoldRead> {
  if (ctx.codeHost.readPullRecord === undefined) return "untold";
  const record = await ctx.codeHost.readPullRecord(url);
  if (record === null) return "unread";
  const { state, head, holdEvents } = record;
  if (state !== "open") return { state, hold: null };
  return holdEvents === undefined ? "untold" : { state, hold: personHoldOf({ events: holdEvents, head, own: await ownAccounts(ctx) }) };
}

/**
 * The accounts that are the board's: the login the board of `ctx` acts as, and its roles' (`board-accounts.ts`). That module is imported only here, not at the top: it reads the host declaration's module, which on a host with no readable declaration, or one with no `primary`, throws as it
 * loads and would stop such a board from starting. A host like that declares no roles, so the board's own login is the whole answer.
 */
async function ownAccounts(ctx: PoolContext): Promise<string[]> {
  const self = ctx.ownLogin.value;
  const declared = await import("../../board/board-accounts.ts").then((accounts) => accounts.boardAccounts(), () => []);
  return self === null ? declared : [self, ...declared];
}
