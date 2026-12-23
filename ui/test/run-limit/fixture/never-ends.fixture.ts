import { spawn } from "node:child_process";

describe("a page", () => {
  it("fails at once", () => { throw new Error("the page sent no report\nand a second line"); });

  it("fails the same way again", () => { throw new Error("the page sent no report"); });

  it("passes", () => {});

  it("never ends", holdProcessForEver);
});

/** Starts a process that stands for the browser a page test holds open, prints its pid for `run-limit.test.ts`, and never settles. */
async function holdProcessForEver(): Promise<void> {
  const child = spawn("sleep", ["120"], { stdio: "ignore" });
  console.log(`held pid ${child.pid}`);
  await new Promise(() => {});
}
