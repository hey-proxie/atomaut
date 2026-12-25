/**
 * What the code host says of a person's hold on one pull request (HEY-305).
 *
 * @module
 */
import { personHoldOf } from "../../holds/person-hold.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { PersonHoldRead } from "./person-read.types.ts";

/** Read the person's hold on the pull request at `url` through `context`. */
export async function readPersonHold(context: PoolContext, url: string): Promise<PersonHoldRead> {
  if (context.codeHost.readPullRecord === undefined) return "untold";
  const record = await context.codeHost.readPullRecord(url);
  if (record === null) return "unread";
  const { state, head, holdEvents } = record;
  if (state !== "open") return { state, hold: null };
  return holdEvents === undefined ? "untold" : { state, hold: personHoldOf({ events: holdEvents, head, own: await ownAccounts(context) }) };
}

/**
 * The accounts that are the board's: the login the board of `context` acts as, and its roles' (`board-accounts.ts`). That module is imported only here, not at the top: it reads the host declaration's module, which on a host with no readable declaration, or one with no `primary`, throws as it
 * loads and would stop such a board from starting. A host like that declares no roles, so the board's own login is the whole answer.
 * @param context the board's pool context
 */
async function ownAccounts(context: PoolContext): Promise<string[]> {
  const self = context.ownLogin.value;
  const loaded = await attemptAsync(() => import("../../board/board-accounts.ts"));
  const declared = loaded.ok ? loaded.value.boardAccounts() : [];
  return self === null ? declared : [self, ...declared];
}
