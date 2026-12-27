/**
 * Reads a worker's declaration against the claim it is made on: whether it is fresh, and whether what it names still holds. Pure: no file, no code host.
 */

/**
 * WHEN THE SESSION'S LAST TURN BEGAN, as far as the wake ledger can say: the newest line that delivered something TO it. The row words freshness as
 * "newer than the worker's last turn end", and a turn ends with its declaration, so the declaration is always a little OLDER than the end it
 * belongs to; the boundary that can be read is the START of the turn, because a prompt delivered to the session is what starts one and nothing
 * else does (nobody is at the terminal). A declaration older than the newest delivery belongs to an earlier turn, which ended before that prompt.
 *
 * A line is `<epochMs>\t<causeKey>[\t<recipient>...]`; a delivery to `session` names it in the recipient field or leads the key with `<session>/`
 * (`nudgeKey`'s and every per-session cause's spelling). The RESET / ESCALATED / VOIDED markers are not deliveries. `null` when none was ever recorded.
 * @param raw the ledger's text
 * @param session the session the ledger is read for
 * @returns the newest delivery's epoch milliseconds, or null when none was recorded
 */
export function lastDeliveredTo(raw: string, session: string): number | null {
  let latest: number | null = null;
  for (const line of raw.split("\n")) {
    const at = deliveredAt(line, session);
    if (at !== null) latest = latest === null ? at : Math.max(latest, at);
  }
  return latest;
}

function deliveredAt(line: string, session: string): number | null {
  const fields = line.trim().split("\t", 3);
  const at = Number(fields[0]);
  if (!Number.isFinite(at) || fields.length < 2 || ["RESET", "ESCALATED", "VOIDED"].includes(fields[1])) return null;
  return fields[1].startsWith(`${session}/`) || fields[2] === session ? at : null;
}
