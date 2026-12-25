/** Test support: what `retry-queue.test.ts` and `retry-queue.e2e.test.ts` share. */
import type { EnvironmentBody } from "./retry-queue.types.ts";
/** Lays `environment` over this process's environment and answers what it was. */
export const setEnvironment = (environment: Record<string, string>): NodeJS.ProcessEnv => {
  const saved = { ...process.env };
  Object.assign(process.env, environment);
  return saved;
};
/** Puts each name of `environment` back to what `saved` held. */
export const restoreEnvironment = (environment: Record<string, string>, saved: NodeJS.ProcessEnv): void => {
  for (const key of Object.keys(environment)) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
};
/** Runs `body` with `environment` laid over this process's environment. */
export const withEnvironment = (environment: Record<string, string>, body: EnvironmentBody): void => {
  const saved = setEnvironment(environment);
  try {
    body();
  } finally {
    restoreEnvironment(environment, saved);
  }
};
