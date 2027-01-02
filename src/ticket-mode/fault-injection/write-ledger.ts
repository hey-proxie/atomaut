// @ts-check
/**
 * The record of every write the board makes to the fixture's tracker and code host, with the ticket and its purpose, so a scenario sees an action made twice.
 * A purpose names the state the write answers (the head, the run's attempt, the removals so far), so a write repeated because the world changed is not a second one.
 * A call that refused, or that changed nothing, is not a write.
 */
import type { ExternalWrite, MoveAnswer, PullAnswers, Purposes, RecordedOperation, Recording, StackRequest } from "./write-ledger.types.ts";

/** The key a ticket-less write is recorded under, such as a rerun of several pull requests' runs. */
const NO_TICKET = "no ticket";

/**
 * Records in `writes` what each operation of `fake` named by `purposes` was for, once it has answered. The operations are replaced on `fake` itself, which keeps its own reads of itself whole.
 * @param fake the fake whose writes are recorded
 * @param purposes what each writing operation's call was for
 * @param writes the record, appended to
 */
export function recordWrites(fake: object, purposes: Purposes, writes: ExternalWrite[]): void {
  const members = fake as Record<string, unknown>;
  for (const [name, purposeOf] of Object.entries(purposes)) {
    if (members[name] !== undefined) members[name] = recorded(members[name] as RecordedOperation, { fake, purposeOf, writes });
  }
}

/**
 * The operation, noting what each answered call was for.
 * @param operation the fake's own operation
 * @param recording what recording it takes
 * @param recording.fake the fake it is called on
 * @param recording.purposeOf what its call was for
 * @param recording.writes the record
 */
function recorded(operation: RecordedOperation, { fake, purposeOf, writes }: Recording): RecordedOperation {
  return (...operationArguments) => {
    const note = (answer: unknown): unknown => {
      const write = purposeOf(answer, operationArguments);
      if (write !== null) writes.push(write);
      return answer;
    };
    const answer = operation.apply(fake, operationArguments);
    return answer instanceof Promise ? noteLater(answer, note) : note(answer);
  };
}

const noteLater = async (answer: Promise<unknown>, note: RecordedOperation): Promise<unknown> => note(await answer);

const wrote = (key: unknown, purpose: string): ExternalWrite => ({ key: String(key), purpose });

/** The tracker's writes. Each takes the ticket's key first. */
export function trackerPurposes(): Purposes {
  return { ...movePurposes(), ...textPurposes() };
}

/** The state moves. A restore ends the move it undoes, so a move made again after it is a new one: the count of restores is part of the move's purpose. */
function movePurposes(): Purposes {
  const restores = new Map<unknown, number>();
  const moveOf = (key: unknown): string => `move to its working state after ${restores.get(key) ?? 0} restores`;
  return {
    moveToWorkingState: (answer, [key]) => ((answer as MoveAnswer).moved === null ? null : wrote(key, moveOf(key))),
    restoreState: (_answer, [key]) => {
      restores.set(key, (restores.get(key) ?? 0) + 1);
      return null;
    },
  };
}

/** The tracker's writes of a ticket, its text and its files. */
function textPurposes(): Purposes {
  return {
    complete: (_answer, [key]) => wrote(key, "complete"),
    comment: (_answer, [key, body]) => wrote(key, `comment: ${String(body)}`),
    attachPlan: (_answer, [key, files]) => wrote(key, `attach plan: ${String(files)}`),
    createTicket: (_answer, [input]) => wrote(NO_TICKET, `create ticket: ${JSON.stringify(input)}`),
    updateTicketText: (_answer, [key, text]) => wrote(key, `update text: ${JSON.stringify(text)}`),
  };
}

/**
 * The code host's writes, each named by the pull request or the runs it was made on.
 * @param answers what the ledger reads of the pull requests
 * @param answers.keyOf whose a pull request is
 * @param answers.stateOf which state of it a write answers
 */
export function codeHostPurposes(answers: PullAnswers): Purposes {
  return { ...runPurposes(answers), ...pullPurposes(answers) };
}

/**
 * The writes on the runs of checks.
 * @param answers what the ledger reads of the pull requests
 * @param answers.keyOf whose a pull request is
 * @param answers.stateOf which state of it a write answers
 */
function runPurposes({ keyOf, stateOf }: PullAnswers): Purposes {
  const onRuns = (urls: unknown, action: string): ExternalWrite => {
    const [first = ""] = urls as string[];
    return wrote(keyOf(first), `${action} ${String(urls)} at ${stateOf(first)}`);
  };
  return {
    rerunFailedChecks: (_answer, [urls]) => onRuns(urls, "rerun failed checks"),
    rerunRuns: (_answer, [urls]) => onRuns(urls, "rerun runs"),
    cancelRuns: (_answer, [urls]) => onRuns(urls, "cancel runs"),
  };
}

/**
 * The writes on a pull request.
 * @param answers what the ledger reads of the pull requests
 * @param answers.keyOf whose a pull request is
 * @param answers.stateOf which state of it a write answers
 */
function pullPurposes({ keyOf, stateOf }: PullAnswers): Purposes {
  const onPull = (url: unknown, action: string): ExternalWrite => wrote(keyOf(String(url)), `${action} ${String(url)} at ${stateOf(String(url))}`);
  return {
    updateBranch: (_answer, [url]) => onPull(url, "update branch"),
    closePull: (_answer, [url]) => onPull(url, "close"),
    commentOnPull: (_answer, [url, body]) => onPull(url, `comment "${String(body)}"`),
    holdFromQueue: (_answer, [url, isOn]) => onPull(url, isOn === true ? "hold from the merge queue" : "release to the merge queue"),
    labelHoldReason: (_answer, [url, change]) => onPull(url, `label the reason of its hold ${JSON.stringify(change)}`),
    requestStackMerge: (_answer, [request]) => onPull(addressOf(request as StackRequest), "ask to merge"),
  };
}

const addressOf = ({ repo, number }: StackRequest): string => `https://github.com/${repo}/pull/${number}`;
