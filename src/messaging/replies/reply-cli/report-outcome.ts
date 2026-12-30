/** What became of the text, said on the two streams, sent or dry run. */
import { prepareReply } from "../reply.ts";
import type { PrepareOptions, SendOutcome } from "../reply.types.ts";
import type { CheckedOutcome, OutputStreams, RefusedOutcome } from "../reply-cli.types.ts";
import { EXIT } from "./exit-codes.ts";

/**
 * Everything `send` does short of the provider and the ledger: the same checks, the same readers.
 * Returns the exit code
 * @param text the text to check
 * @param dependencies the readers, the clock and the limits the check uses
 * @param streams the functions that write the output and error lines
 * @param streams.out the function that writes an output line
 * @param streams.err the function that writes an error line
 */
export async function dryRun(text: string, dependencies: PrepareOptions, { out, err }: OutputStreams): Promise<number> {
  const prepared = await prepareReply(text, dependencies);
  if (prepared.outcome === "refused") return report({ ...prepared }, { out, err });
  for (const line of dryRunLines(prepared)) out(line);
  return EXIT.ok;
}

/**
 * Returns the exit code
 * @param result the outcome of the send
 * @param streams the functions that write the output and error lines
 * @param streams.out the function that writes an output line
 * @param streams.err the function that writes an error line
 */
export function report(result: SendOutcome, { out, err }: OutputStreams): number {
  if (result.outcome === "sent") {
    out(`chairman:reply: sent ${result.messageRef}`);
    return EXIT.ok;
  }
  if (result.outcome === "refused") {
    for (const line of refusalLines(result)) err(line);
    return EXIT.refused;
  }
  err(`chairman:reply: FAILED, the provider did not deliver it: ${result.error}`);
  return EXIT.failed;
}

/**
 * Returns one line per problem, then the corrected text when the readers' values make it pass, then the sendable text
 * @param refusal the refused outcome of the send
 * @param refusal.problems the problems found with the text
 * @param refusal.sendable the text that could be sent instead, when there is one
 * @param refusal.corrected the corrected text, when the readers' values make it pass
 */
function refusalLines({ problems, sendable, corrected }: RefusedOutcome): string[] {
  const lines = problems.map(({ placeholder, reason }) => `chairman:reply: REFUSED ${placeholder === null ? "(free text)" : placeholder}: ${reason}`);
  if (corrected !== undefined) lines.push(`chairman:reply: corrected, send this instead (every fact in it is re-read when it goes): ${corrected}`);
  if (sendable !== undefined) lines.push(`chairman:reply: sendable instead: ${sendable}`);
  return lines;
}

/**
 * What `--dry-run` prints for a text that WOULD send: the text as it would go, then what each placeholder resolved to.
 * @param prepared the checked text
 * @param prepared.text the text as it would go
 * @param prepared.values what each placeholder resolved to
 */
function dryRunLines({ text, values }: CheckedOutcome): string[] {
  const resolved = Object.entries(values).map(([placeholder, value]) => `chairman:reply:   ${placeholder} = ${value}`);
  return ["chairman:reply: dry run, would send:", text, ...resolved, "chairman:reply: dry run: nothing was sent and nothing was written to the ledger"];
}
