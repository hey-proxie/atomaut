/**
 * The deep-queue refusal exists because one session reads every row, claim and close-out and is never between tasks, and delivering faster would clear work in progress.
 * A declared decision is never refused at any depth, because a ruling or stop-the-line gets more urgent in a deep queue, not less.
 * A refused clear still sends the prompt, because an expensive session is strictly better than an undelivered order.
 * An unreadable queue is reported rather than thrown, because a thrown read would turn a queued order into a crash that sends its author back to retrying.
 * `null` from the roster means herdr did not answer, not that no session exists, so typing blind would hide the real cause.
 * The autonomy-footer scan is recursive because a module split into a directory of its own keeps its files under that directory.
 * A caller scripting this command must tell send-it-again from the-listener-has-it, so exit 1 is the only code that means somebody has to act.
 * A typo for an unknown session is never queued, because a queue delivers with nobody watching and the author is still at the terminal to fix it.
 * The depth note exists because a queued order's confirmation says nothing about whether anyone will read it; a session's first order gets none, as one author, one reviewer and one draft needs no note.
 * Both sides of the refusal threshold are pinned, because an off-by-one would refuse the ninth report anybody sends.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { EXIT } from "../../prompt-session/exit-codes.ts";
import { DEEP_QUEUE, deepQueueRefusal, queueDepth, queueDepthNote } from "../../prompt-session/queue-depth-refusals.ts";
import { queueOrLose } from "../../prompt-session/queue-order.ts";
import { queueable } from "../../prompt-session/queue-write.ts";
import { attributed, resolveSender, senderName } from "../../prompt-session/sender-identity.ts";
import { NEEDS_DECISION_FLAG } from "../../prompt-session/stance-declaration.ts";
import { clearThenPrompt as settlingClearThenPrompt, deliveredText } from "../../prompt-session/terminal-prompt.ts";
import { main as promptSession } from "../../sessions/prompt-session-program.ts";
import { addressed } from "../../ticket-mode/seat-prompt/delivered-text.ts";
import { handoffOrder } from "../../ticket-mode/seat-prompt/handoff-batch.ts";
import { readHandoffs } from "../../ticket-mode/seat-prompt/handoff-queue.ts";
import { promptable } from "../../ticket-mode/seat-prompt/seat-delivery.ts";
import { readLoadedRules } from "../documentation/rules-files.ts";
import type { QuietRun, RunBody, StderrCapture } from "../index.types.ts";
import type { AgedOrderQueue, ClearThenPromptCall, StderrStream, TemporaryDirectoryBody } from "./prompt-session.types.ts";
/**
 * A test that is not about the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay.
 */
const noSettle = () => {};
/**
 * A session is cleared before every order it is delivered, and a raw `agent prompt` skips that clear, so every order goes through this function.
 *
 * @param call the parts of one clear and prompt
 * @param call.run the function that sends one herdr call and returns its output
 * @param call.label the session to clear and prompt
 * @param call.text the order's text
 * @param call.options the sender of the order, and any other settings
 */
const clearThenPrompt = ({ run, label, text, options }: ClearThenPromptCall) =>
  settlingClearThenPrompt(run, { label, text }, { ...options, sleep: noSettle });


const agents = [{ label: "reviewer", status: "idle" }, { label: "reviewer-2", status: "working" },
  { label: "ceo", status: "done" }, { label: "worker-judge", status: "blocked" }, { label: "liaison", status: "working" }];

test("only a session between tasks may be prompted", () => {
  assert.equal(promptable("reviewer", agents), null, "idle is between tasks");
  assert.equal(promptable("ceo", agents), null, "and so is done");
});

test("a WORKING session is refused, because a prompt types into a live turn", () => {
  assert.match(String(promptable("reviewer-2", agents)), /is working.*idle or done/s);
  assert.match(String(promptable("worker-judge", agents)), /is blocked/,
    "blocked is herdr's own refusal, not a state that becomes promptable by being typed at");
});

test("an unknown session names what herdr does know, rather than failing blind", () => {
  assert.match(String(promptable("reviewr", agents)), /no session named "reviewr"/);
  assert.match(String(promptable("reviewr", agents)), /reviewer, reviewer-2, ceo, worker-judge/);
});

test("a refused agent read is refused, never treated as an empty roster", () => {
  assert.match(String(promptable("reviewer", null)), /could not ask herdr/);
});

test("THE CLEAR COMES FIRST, and the order of the two calls is the whole point", () => {
  const calls: string[][] = [];
  assert.equal(clearThenPrompt({ run: (a: string[]) => { calls.push(a); return ""; }, label: "reviewer", text: "Draft #1 …",
    options: { sender: "worker-5" } }), null);
  const verbs = calls.map((a) => a.slice(2).join(" "));
  assert.equal(verbs[0], "agent prompt reviewer /clear", "the clear must be the FIRST thing sent");
  assert.equal(verbs.at(-1), `agent prompt reviewer ${deliveredText({ label: "reviewer", text: "Draft #1 …", sender: "worker-5" })}`,
    "and the order the last");
  assert.ok(verbs.some((v) => v.startsWith("agent wait")), "with the settle between them");
});

test("a refused CLEAR still delivers the prompt, and says so", () => {
  let isSent = false;
  const run = (commandArguments: string[]) => {
    if (commandArguments.includes("/clear")) throw new Error("no socket");
    if (commandArguments.some((x) => x.includes("Draft #2"))) isSent = true;
    return "";
  };
  assert.match(String(clearThenPrompt({ run, label: "reviewer", text: "Draft #2" })), /clear refused/);
  assert.equal(isSent, true, "the prompt went anyway -- a refused clear is not a refused wake");
});

/**
 * A herdr runner that clears fine and refuses every prompt.
 *
 * @param commandArguments the herdr arguments of one call
 */
const refusesThePrompt = (commandArguments: string[]) => {
  if (commandArguments.includes("/clear")) return "";
  if (commandArguments[2] === "agent" && commandArguments[3] === "prompt") throw new Error("agent_blocked");
  return "";
};

test("a refused PROMPT is reported, never reported as delivered", () => {
  assert.match(String(clearThenPrompt({ run: refusesThePrompt, label: "reviewer", text: "Draft #3" })), /prompt refused: agent_blocked/);
});

test("the exit codes distinguish a LOST order from a QUEUED one", () => {
  assert.deepEqual(EXIT, { OK: 0, REFUSED: 1, QUEUED: 2 });
});

test("A REFUSED PROMPT IS WRITTEN TO THE QUEUE, and the file is the one the drain reads", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "nested", "prompt-session-handoffs");
    const { value, err } = withStderr(() => queueOrLose({ sender: null, label: "liaison", text: "The merge queue is stopped.",
      why: '"liaison" is working', agents, path,
    }));

    assert.equal(value, EXIT.QUEUED, "a busy session is a deferral, not a failure");
    const queued = readHandoffs(path);
    assert.equal(queued.length, 1, "the order the author wrote is in the queue");
    assert.equal(queued[0].session, "liaison");
    assert.equal(queued[0].prompt, attributed("The merge queue is stopped.", null),
      "what the author typed, byte-for-byte, behind the line saying who asked (#2344)");
    assert.ok(Number.isFinite(queued[0].queuedAt), "with the time it started waiting");
    assert.match(err, /QUEUED handoff\/liaison\//, "and the author is told which order was kept");
    assert.match(err, /DO NOT RETRY/,
      "because this command clears its target: a retry that wins the race wipes work in progress");
  });
});

test("the same order queued twice is ONE order, not two prompts for one draft", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    const send = () => withStderr(() => queueOrLose({ sender: null, label: "liaison", text: "Draft #1963 (odd)", why: "is working", agents, path,
    }));
    send();
    send();
    assert.equal(readHandoffs(path).length, 1);
  });
});

test("a session the org does not know is NOT queued -- nothing would ever deliver it", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    const { value, err } = withStderr(() => queueOrLose({ sender: null, label: "reviewr", text: "Draft #1963", why: 'no session named "reviewr"', agents, path,
    }));
    assert.equal(value, EXIT.REFUSED);
    assert.equal(existsSync(path), false, "and no file was created to hold it");
    assert.match(err, /NOT QUEUED/);
    assert.match(err, /author error/);
  });
});

/**
 * A real directory, removed afterwards whatever `body` does.
 *
 * @param body the code to run inside the directory, given its path
 */
function inTemporaryDirectory(body: TemporaryDirectoryBody): void {
  const directory = mkdtempSync(join(tmpdir(), "prompt-session-"));
  try {
    body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Run `body` with stderr captured, and hand back what it wrote.
 *
 * `queueOrLose` reports on stderr by design -- it is a CLI's refusal path -- and a test that let it
 * through would bury the suite's own output in the very messages it is asserting about.
 *
 * @param body the code to run while stderr is captured
 */
function withStderr<T>(body: RunBody<T>): QuietRun<T> {
  const captured = captureStderr();
  try {
    return { value: body(), err: captured.text() };
  } finally {
    captured.restore();
  }
}

function captureStderr(): StderrCapture {
  const original = process.stderr.write.bind(process.stderr);
  let error = "";
  (process.stderr as unknown as StderrStream).write = (s: string) => {
    error += s; return true;
  };
  return { text: () => error, restore: () => { (process.stderr as unknown as { write: typeof original }).write = original; } };
}

test("a queue that cannot be written says the order is LOST, and exits so", () => {
  inTemporaryDirectory((directory) => {
    const blocker = join(directory, "blocked");
    writeFileSync(blocker, "not a directory");
    const { value, err } = withStderr(() => queueOrLose({
      label: "liaison", text: "Draft #1963", why: "is working", agents,
      sender: null, path: join(blocker, "q"),
    }));
    assert.equal(value, EXIT.REFUSED, "never QUEUED -- nothing holds this order");
    assert.match(err, /THIS ORDER IS LOST/);
  });
});

test("a failed ROSTER READ queues, because 'could not ask' is not 'no such session'", () => {
  assert.equal(queueable("reviewer", { unreadable: "could not ask herdr" }), true,
    "herdr not answering says nothing about whether reviewer exists; the next tick can ask again");
  assert.equal(queueable("reviewer-2", agents), true, "busy now, free later");
  assert.equal(queueable("worker-judge", agents), true,
    "blocked is a state a human clears -- the order should be waiting when they do");
  assert.equal(queueable("reviewr", agents), false, "a name herdr does know it does not have");
});

test("A DEEP QUEUE IS SAID TO THE AUTHOR, with the count and the oldest wait", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    const now = Date.now();
    writeFileSync(path, Array.from({ length: 9 }, (_, index) => JSON.stringify({
      id: `handoff/liaison/${index}`, session: "liaison", prompt: `report ${index}`,
      queuedAt: now - (10 - index) * 60 * 60_000,
    })).join("\n") + "\n");

    const { value, err } = withStderr(() => queueOrLose({ sender: null, label: "liaison", text: "completion report on #2102", why: "is working",
      agents: [{ label: "liaison", status: "working" }], path,
    }));

    assert.equal(value, EXIT.QUEUED, "the order is still queued -- this note changes no outcome");
    assert.equal(readHandoffs(path).length, 10, "the positive control: it really is on disk, tenth");
    assert.match(err, /QUEUE DEPTH: this is order 10 waiting for "liaison"/);
    assert.match(err, /oldest has waited 10\.0h/);
    assert.match(err, /put it on the row where the org can see it/,
      "and it names the mechanism that does not depend on the target ever being idle");
  });
});

test("THE CONTROL: the FIRST order for a session gets no depth note", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    const { err } = withStderr(() => queueOrLose({ sender: null, label: "liaison", text: "Draft #1963 (odd)", why: "is working",
      agents: [{ label: "liaison", status: "working" }], path,
    }));
    assert.equal(readHandoffs(path).length, 1, "the control: one order, which is the ordinary case");
    assert.match(err, /QUEUED handoff\/liaison\//, "still told their order is held");
    assert.doesNotMatch(err, /QUEUE DEPTH/);
  });
});

test("a queue that cannot be read back is a DIAGNOSTIC, never a lost order", () => {
  assert.match(queueDepthNote("liaison", "/dev/null/nope/q"), /could not read/);
  assert.match(queueDepthNote("liaison", "/dev/null/nope/q"), /Your order is written; this note is not/);
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    writeFileSync(path, '{"session":"reviewer"}\n');
    assert.match(queueDepthNote("liaison", path), /could not read/,
      "a malformed line is reported here and thrown by the delivery, where it costs only its own orders");
  });
});

/**
 * A queue of `count` orders for the liaison, the oldest `oldestHours` old.
 *
 * @param orders the orders to write
 * @param orders.path the file the orders are written to
 * @param orders.count how many orders are written
 * @param orders.oldestHours the age of the oldest order, in hours
 */
function queueOf({ path, count, oldestHours }: AgedOrderQueue): void {
  const session = "liaison";
  const now = Date.now();
  writeFileSync(path, Array.from({ length: count }, (_unused, index) => JSON.stringify({
    id: `handoff/${session}/${index}`, session, prompt: `report ${index}`,
    queuedAt: now - (oldestHours - (index * oldestHours) / count) * 60 * 60_000,
  })).join("\n") + "\n");
}

test("AT THE THRESHOLD the order is REFUSED, and the refusal names depth, oldest wait and the remedy", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    queueOf({ path, count: DEEP_QUEUE, oldestHours: 8 });

    const { value, err } = withStderr(() => queueOrLose({ sender: null, label: "liaison", text: "Merged #2158; row closed out.", why: "is working",
      agents: [{ label: "liaison", status: "working" }], path,
    }));

    assert.equal(value, EXIT.REFUSED, "non-zero -- nothing holds this order, and the author must act");
    assert.match(err, /already has 10 order\(s\) waiting/, "the DEPTH, as the row asks");
    assert.match(err, /oldest has waited 8\.0h/, "the OLDEST PENDING AGE, as the row asks");
    assert.match(err, /WRITE IT ON THE ROW/, "the REMEDY, as the row asks");
    assert.match(err, /--needs-decision/, "and the declaration that gets past it");
    assert.equal(readHandoffs(path).length, DEEP_QUEUE, "the refused order was NOT appended");
    assert.equal(readHandoffs(path).some((h) => h.prompt.includes("2158")), false);
  });
});

test("AND THE REFUSAL DOES NOT SWALLOW THE REPORT -- the text comes back, because stdin holds no copy", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    queueOf({ path, count: DEEP_QUEUE + 5, oldestHours: 3 });
    const text = "Claimed #2167 on branch agent/queue-depth-refusal-2167.";
    const { err } = withStderr(() => queueOrLose({ sender: null, label: "liaison", text, why: "is working",
      agents: [{ label: "liaison", status: "working" }], path,
    }));
    assert.ok(err.includes(text), "the report is printed back verbatim, for the author to paste on the row");
  });
});

test("THE SECOND DIRECTION: an order DECLARING a decision still queues at the same depth", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    queueOf({ path, count: DEEP_QUEUE, oldestHours: 8 });

    const { value, err } = withStderr(() => queueOrLose({ sender: null, label: "liaison", text: "STOP THE LINE: main is red at 60e8784ce.", why: "is working",
      agents: [{ label: "liaison", status: "working" }], path, stance: "decision",
    }));

    assert.equal(value, EXIT.QUEUED, "declared a decision -- it is held, not refused");
    const queued = readHandoffs(path);
    assert.equal(queued.length, DEEP_QUEUE + 1, "and it is ON DISK, which is the assertion that matters");
    assert.equal(queued.at(-1)?.prompt, attributed("STOP THE LINE: main is red at 60e8784ce.", null));
    assert.match(err, /QUEUE DEPTH: this is order 11/,
      "still told what it joined -- the declaration buys a place in the queue, not silence about it");
  });
});

test("ONE ORDER BELOW THE THRESHOLD still queues, so the boundary is pinned on both sides", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    queueOf({ path, count: DEEP_QUEUE - 1, oldestHours: 8 });
    const { value, err } = withStderr(() => queueOrLose({ sender: null, label: "liaison", text: "completion report", why: "is working",
      agents: [{ label: "liaison", status: "working" }], path,
    }));
    assert.equal(value, EXIT.QUEUED);
    assert.equal(readHandoffs(path).length, DEEP_QUEUE, "the positive control: it really was appended");
    assert.doesNotMatch(err, /NOT PROMPTED, AND NOT QUEUED/);
    assert.match(err, /QUEUE DEPTH: this is order 10/, "#2102's note is what a queue under the bar gets");
  });
});

/** A depth of `waiting` orders for the product manager, the oldest eight hours old. */
const atDepth = (waiting: number) => ({ session: "product-manager", waiting, oldestMs: 8 * 3_600_000, stale: waiting });

test("the threshold decision is PURE, and it is the measurement that picked 10", () => {
  assert.equal(DEEP_QUEUE, 10);
  const order = { label: "product-manager", text: "report", decision: false };
    assert.equal(deepQueueRefusal(atDepth(DEEP_QUEUE - 1), order), null, "under the bar queues");
  assert.ok(deepQueueRefusal(atDepth(DEEP_QUEUE), order), "at the bar refuses");
  assert.ok(deepQueueRefusal(atDepth(DEEP_QUEUE + 45), order), "and above it");
  assert.equal(deepQueueRefusal(atDepth(DEEP_QUEUE + 45), { ...order, decision: true }), null,
    "and a declared decision is never refused, at any depth");
  assert.equal(deepQueueRefusal(undefined, order), null,
    "a target with nothing waiting is not in the backlog at all, and must not read as deep");
});

test("A DEPTH THAT CANNOT BE READ NEVER REFUSES -- 'could not ask' is not 'too deep'", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    writeFileSync(path, '{"session":"liaison"}\n');
    const { mine, unreadable } = queueDepth("liaison", path);
    assert.equal(mine, undefined);
    assert.match(String(unreadable), /missing id\/session\/prompt/, "the cause is carried, not swallowed");
    assert.equal(deepQueueRefusal(mine, { label: "liaison", text: "r", decision: false }), null,
      "an unmeasurable queue must not refuse an order");
  });
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    queueOf({ path, count: 3, oldestHours: 1 });
    const { mine, unreadable } = queueDepth("liaison", path);
    assert.equal(unreadable, undefined);
    assert.equal(mine?.waiting, 3);
  });
});

test("the flag the rules file tells an author to type is the flag this command accepts", async () => {
  assert.equal(NEEDS_DECISION_FLAG, "--needs-decision");
  const entry = new URL("../../sessions/prompt-session.ts", import.meta.url);
  const typed = (flag: string) => inProcess(asProgram(entry, [flag, "", "no seat is named"], promptSession));
  const mistyped = await typed("--needs-decisions");
  assert.deepEqual([mistyped.status, /unknown flag --needs-decisions/.test(mistyped.stderr)], [2, true], "CONTROL: the unknown-flag guard runs here");
  await assert.rejects(typed(NEEDS_DECISION_FLAG), /^CommandStopError: usage: pnpm run prompt:session/, "the flag passes the guard, and the missing seat is what is refused");
  const rules = readLoadedRules();
  assert.ok(rules.includes(NEEDS_DECISION_FLAG),
    "and the loaded rules name it, so the refusal quotes a rule that exists");
  assert.ok(rules.includes("ROW WRITE"), "with the routing change itself stated, not just its flag");
});

test("the loaded rules are the host project's, and an absent or empty rule set is refused rather than read as \"\"", () => {
  assert.ok(readLoadedRules().length > 0, "the host project's rules directory is found and not empty");
  inTemporaryDirectory((directory) => {
    assert.throws(() => readLoadedRules(directory), /no rules files under/, "an empty directory is refused");
    assert.throws(() => readLoadedRules(join(directory, "absent")), /ENOENT/, "a missing directory is refused");
  });
});

const workspaces = [{ workspace_id: "w3", label: "worker-5" }, { workspace_id: "w1", label: "ceo" },
  { workspace_id: "w7", label: "" }];

function assertUnknownSenderDelivered(id: string | undefined, why: string): void {
  const sender = senderName(workspaces, id);
  assert.equal(sender, null, why);
  const got = firstMessage("reviewer", "Draft #9", sender);
  assert.match(got, /could not identify/, `${why}: named as unknown`);
  assert.ok(!/worker-5|`ceo`, through/.test(got.split("Draft #9", 1)[0].split("could not identify", 2)[1]),
    "and not given another session's name");
  assert.ok(got.includes("Draft #9"), "the order was still delivered");
}

/**
 * What the cleared session was actually typed, as its FIRST (and only) prompt after the clear.
 * A clear wipes the session's context, so this one message is all it knows of who it is and who asked.
 *
 * @param label the session that is cleared and prompted
 * @param text the order's text
 * @param sender the name of the session that asked, or null when it is unknown
 */
function firstMessage(label: string, text: string, sender: string | null): string {
  const prompts: string[] = [];
  const run = (commandArguments: string[]) => {
    if (commandArguments[2] === "agent" && commandArguments[3] === "prompt" && commandArguments[5] !== "/clear") prompts.push(commandArguments[5]);
    return "";
  };
  assert.equal(clearThenPrompt({ run, label, text, options: sender === null ? {} : { sender } }), null);
  assert.equal(prompts.length, 1, "the positive control: exactly one prompt reached the session");
  return prompts[0];
}

test("THE FIRST MESSAGE says who the session is and who asked, the asker resolved from the workspace id", () => {
  const sender = senderName(workspaces, "w3");
  assert.equal(sender, "worker-5");
  const got = firstMessage("reviewer", "Draft #9 (odd) is ready.", sender);
  assert.match(got, /^You are `reviewer`, an org session in this repository\./, "its own label, first");
  assert.match(got, /Sent to you by `worker-5`/, "and who asked");
  assert.ok(got.includes("Draft #9 (odd) is ready."), "and the order itself");
});

test("THE TEXT IS `addressed`'s OWN OUTPUT -- the one function, compared, not a copy", () => {
  const got = firstMessage("reviewer", "Draft #9", "worker-5");
  assert.equal(got, addressed({ session: "reviewer", prompt: attributed("Draft #9", "worker-5") }, "reviewer"));
});

test("there is ONE copy of the autonomy footer in the atomaut sources (with its positive control)", () => {
  const sentence = "ENDING YOUR TURN WITH A QUESTION IS THE SAME AS STOPPING";
  const directory = new URL("../../", import.meta.url);
  const holders = readdirSync(directory, { recursive: true, encoding: "utf8" }).filter((f) => /\.(mjs|ts)$/.test(f) && !/\.test\.(mjs|ts)$/.test(f))
    .filter((f) => readFileSync(new URL(f, directory), "utf8").includes(sentence));
  assert.deepEqual(holders, ["ticket-mode/seat-prompt/delivered-text.ts"],
    "the control: the module that writes a delivered order holds it (in `ticket-mode/seat-prompt/`), so an empty result would mean the scan is blind, not that it is unique");
});

test("BOTH DIRECTIONS: a caller the roster does not list is named unknown, never another session, and is delivered", () => {
  for (const [id, why] of [["w99", "an id herdr does not list"], [undefined, "no workspace id at all"],
    ["w7", "a listed id with no label"]] as const) {
    assertUnknownSenderDelivered(id, why);
  }
});

test("the sender is resolved from herdr's workspace list, and a failed read is unknown, not a failure", () => {
  const list = JSON.stringify({ result: { workspaces } });
  const calls: string[][] = [];
  assert.equal(resolveSender((a: string[]) => { calls.push(a); return list; }, "w1"), "ceo");
  assert.deepEqual(calls, [["--session", "org", "workspace", "list"]]);
  assert.equal(resolveSender(() => { throw new Error("no socket"); }, "w1"), null);
  assert.equal(resolveSender(() => "not json", "w1"), null);
  assert.equal(resolveSender(() => list, undefined), null, "no id, no read");
});

test("THE QUEUED PATH carries the sender, and the entry the listener delivers names who asked", () => {
  inTemporaryDirectory((directory) => {
    const path = join(directory, "q");
    withStderr(() => queueOrLose({ label: "liaison", text: "Draft #9 (odd)", why: "is working", agents,
      path, sender: "worker-5" }));
    const queued = readHandoffs(path);
    assert.equal(queued.length, 1, "the control: the order is queued");
    assert.match(queued[0].prompt, /Sent to you by `worker-5`/, "the sender is on the queue entry");
    const delivered = addressed(handoffOrder(queued[0]), "liaison");
    assert.match(delivered, /Sent to you by `worker-5`/, "and survives the listener's delivery");
    assert.match(delivered, /^You are `liaison`/);
  });
});

test("REGRESSION: an order to `ceo` carries ceo's own escalation route, not product-manager's", () => {
  const got = firstMessage("ceo", "State reading.", "product-manager");
  assert.match(got, /^You are `ceo`/);
  assert.match(got, /message `the chairman on the row itself -- no session can message them`/);
  assert.ok(!got.includes("message `product-manager`"), "the route is not product-manager's");
  assert.match(firstMessage("reviewer", "x", "ceo"), /message `product-manager`/, "the control: others keep it");
});
