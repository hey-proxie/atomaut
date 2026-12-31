/** The command's three verbs, each giving the lines to print and the exit code. */
import { EXIT, RefusalError } from "./exit-codes.ts";
import type { Outcome } from "./list.types.ts";
import type { CommandResult, PerformInput } from "./verbs.types.ts";

export async function performVerb({ watches, verb, positionals, ref }: PerformInput): Promise<CommandResult> {
  if (verb === "list") {
    const rows = watches.list();
    return { lines: rows.length === 0 ? ["nothing is being watched"] : rows.map((row) => `${row.thing}\t${row.label}\tsince ${row.since}\tmessage ${row.messageRef}`), code: EXIT.ok };
  }
  if (verb !== "add" && verb !== "remove") throw new RefusalError("usage: chairman:watch add <row|pr|run|unit> <id> --message=<ref> | list | remove <row|pr|run|unit> <id>");
  const [kind, id] = expectArguments(positionals, 2, `chairman:watch ${verb} <row|pr|run|unit> <id>${verb === "add" ? " --message=<the chairman's message ref>" : ""}`);
  if (verb === "remove") return report(watches.remove({ kind, id }));
  if (ref === undefined || ref === "") throw new RefusalError("--message=<the chairman's message ref> is required");
  return report(await watches.add({ kind, id, ref }));
}

function report(outcome: Outcome): CommandResult {
  return { lines: [outcome.say], code: outcome.outcome === "refused" ? EXIT.refused : EXIT.ok };
}

function expectArguments(positionals: string[], count: number, usage: string): string[] {
  if (positionals.length !== count) throw new RefusalError(`usage: ${usage}`);
  return positionals;
}
