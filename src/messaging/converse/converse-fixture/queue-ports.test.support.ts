/** The two queue ports the cases drive, the fake one and the real modules' functions over a recording herdr, and what either typed. */

import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";

import { readOrNull } from "../../../lib/unreadable.ts";
import { RECIPIENT } from "../../converse.ts";
import type { QueuePort } from "../../converse.types.ts";
import { entries, START } from "./queue-file.test.support.ts";
import type { Delivery, OrderWrite, PromptOrder, QueueOrder } from "./queue-ports.test.support.types.ts";
import { real } from "./real-queue-modules.test.support.ts";
import { scratch } from "./scratch.test.support.ts";

export const DEEP = 10;

/**
 * The real `promptOrQueue`'s herdr, recording what it is told to type (`herdr --session org agent prompt <label> <text>`) and answering nothing else. A standing seat is cleared first, by a `/clear` typed the same way: that is the window being prepared, not the order, so it is not recorded.
 * @param commandArguments the herdr command the port runs: its third to sixth entries are `agent`, `prompt`, the label and the text
 */
export const recordingHerdr = (commandArguments: string[]) => {
  if (commandArguments[2] === "agent" && commandArguments[3] === "prompt" && !commandArguments[5].startsWith("/")) delivered.push({ label: commandArguments[4], text: commandArguments[5] });
  return "";
};
/** A delivery to a `reviewer-<n>` re-points its tree first; the liaison and ceo are not reviewers, and the seam is still given so no git call is ever made here. */
const FAKE_CHECKOUT = { git: () => `${"d".repeat(40)}\n`, exists: () => true, link: () => null, root: "/fake-reviews", repoRoot: "/fake-primary" };

const EXIT = { OK: 0, REFUSED: 1, QUEUED: 2 };
export const NOT_QUEUED_PREFIX = "NOT PROMPTED, AND NOT QUEUED: ";
/** What either port TYPED into a seat (an idle one), in order: the real port's herdr is `recordingHerdr`, the fake's `promptOrQueue` writes here. `harness` empties it. */
export const delivered: Delivery[] = [];
const STANCE: QueuePort["STANCE"] = { DECISION: "decision", FYI: "fyi", UNDECLARED: "undeclared", ORDER: "order" };

/** The fake queue port: what `queueOrLose` does that the module relies on, and nothing more. */
export const fakeQueue = {
  EXIT,
  NOT_QUEUED_PREFIX,
  run: (): string => "",
  /**
   * `prompt:session`'s `promptOrQueue`, reduced to its two branches: an idle (or done) seat is typed into, anything else goes to `queueOrLose`.
   * @param order the order to deliver: the session's label, the text, the sender and the roster
   */
  promptOrQueue(order: PromptOrder): number {
    const seat = readOrNull(order.agents)?.find((agent) => agent.label === order.label);
    if (seat && ["idle", "done"].includes(seat.status)) {
      delivered.push({ label: order.label, text: fakeQueue.attributed(order.text, order.sender) });
      return EXIT.OK;
    }
    return fakeQueue.queueOrLose({ ...order, why: seat ? `"${order.label}" is ${seat.status}` : `no session named "${order.label}"` });
  },
  STANCE,
  attributed: (text: string, sender: string | null): string => `Sent to you by \`${sender}\`:\n\n${text}`,
  handoffId: (session: string, prompt: string): string => `handoff/${session}/${createHash("sha256").update(prompt).digest("hex").slice(0, 8)}`,
  readHandoffs: (path: string) => entries(path),
  queueOrLose(order: QueueOrder): number {
    if (!readOrNull(order.agents)?.some((agent) => agent.label === order.label)) return refuseUnknownSession(order.label);
    if (order.label !== RECIPIENT) return refuseUndeliverable(order.label, order.text);
    const waiting = entries(order.path).filter((entry) => entry.session === order.label).length;
    if (waiting >= DEEP) return refuseDeepQueue(order.label, waiting, order.text);
    appendOrder({ path: order.path, label: order.label, text: order.text, sender: order.sender ?? null });
    process.stderr.write("QUEUED\n");
    return EXIT.QUEUED;
  },
};

function refuseUnknownSession(label: string): number {
  process.stderr.write(`${NOT_QUEUED_PREFIX}no session named "${label}". Fix the name and run it again.\n`);
  return EXIT.REFUSED;
}

function refuseUndeliverable(label: string, text: string): number {
  process.stderr.write(`${NOT_QUEUED_PREFIX}"${label}" is working. THIS ORDER WAS NOT SENT.\nYOUR ORDER, UNCHANGED:\n${text}\n`);
  return EXIT.REFUSED;
}

function refuseDeepQueue(label: string, waiting: number, text: string): number {
  process.stderr.write(`${NOT_QUEUED_PREFIX}"${label}" already has ${waiting} order(s) waiting.\nYOUR REPORT, UNCHANGED:\n${text}\n`);
  return EXIT.REFUSED;
}

function appendOrder({ path, label, text, sender }: OrderWrite): void {
  const prompt = fakeQueue.attributed(text, sender);
  appendFileSync(path, `${JSON.stringify({ id: fakeQueue.handoffId(label, prompt), session: label, prompt, queuedAt: START, decision: false })}\n`);
}

/** The port the real-queue cases drive: the real modules' functions over the recording herdr, or the fake when the real queue does not load. */
export const realQueue = realPort() ?? fakeQueue;

function realPort() {
  if (!("port" in real)) return null;
  const { session, wake } = real.port;
  return {
    promptOrQueue: session.promptOrQueue, run: recordingHerdr, NOT_QUEUED_PREFIX: session.NOT_QUEUED_PREFIX, attributed: session.attributed, EXIT: session.EXIT, STANCE: session.STANCE,
    handoffId: wake.handoffId, readHandoffs: wake.readHandoffs, delivery: { sleep: () => {}, checkout: FAKE_CHECKOUT, contextRoot: scratch }, realPort: true,
  };
}
