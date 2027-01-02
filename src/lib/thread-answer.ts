/** The one message a thread of the tool's own answers with, as a promise. */
import { Worker } from "node:worker_threads";

/** What the thread running `script`, given `workerData`, posts back; a thread that fails or ends with no answer rejects. */
export function threadAnswer<T>(script: string, workerData: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(script, { workerData });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", (code) => reject(new Error(`the thread ended with status ${code} and no answer`)));
  });
}
