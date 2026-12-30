import { act, renderHook } from "@testing-library/react";

import { draftsKey, useDrafts } from "../settings/host-file/use-drafts.ts";
import { cacheKey, clearCached, forgetMisses, readCached, wasMissedAtStart, writeCached } from "./session-cache.ts";
import type { Assertions, StorageGetter } from "./session-cache.types.ts";
import type { ViewConnection } from "./types.ts";

const HERE: ViewConnection = { name: "here", kind: "local" };
const PERSONAL: ViewConnection = { name: "personal", kind: "ssh" };

/**
 * Replaces the tab's `sessionStorage` for one `check`, as a private window or a full store does, and puts it back after.
 * @param storage the storage the tab reads while `check` runs
 * @param check the assertions to run against that storage
 */
function whileStorageIs(storage: StorageGetter, check: Assertions): void {
  const own = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  try {
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: storage });
    check();
  } finally {
    if (own !== undefined) Object.defineProperty(globalThis, "sessionStorage", own);
  }
}

const refusedStorage = (): Storage => {
  throw new Error("SecurityError: storage is disabled");
};

describe("the answers a tab keeps (A11-270)", () => {
  it("gives back the answer kept for a connection and a path, with when it was read", () => {
    const before = Date.now();
    writeCached(PERSONAL, "/api/queue", { entries: [1] });
    const kept = readCached(PERSONAL, "/api/queue");
    expect(kept?.data).toEqual({ entries: [1] });
    expect(kept?.readAt).toBeGreaterThanOrEqual(before);
    expect(kept?.readAt).toBeLessThanOrEqual(Date.now());
  });

  it("keeps one instance's answer from another's, and one path's from another's", () => {
    writeCached(PERSONAL, "/api/queue", { entries: [1] });
    expect(readCached(HERE, "/api/queue")).toBeNull();
    expect(readCached({ name: "personal", kind: "https" }, "/api/queue")).toBeNull();
    expect(readCached(PERSONAL, "/api/tickets")).toBeNull();
    expect(cacheKey(null, "/api/connections")).not.toBe(cacheKey(HERE, "/api/connections"));
  });

  it("gives nothing for a kept value it cannot read: not JSON, or not the shape it writes", () => {
    sessionStorage.setItem(cacheKey(HERE, "/api/config"), "{not json");
    sessionStorage.setItem(cacheKey(HERE, "/api/queue"), JSON.stringify({ data: [] }));
    expect(readCached(HERE, "/api/config")).toBeNull();
    expect(readCached(HERE, "/api/queue")).toBeNull();
  });

  it("works without storage where the browser refuses it: nothing is kept and nothing throws", () => {
    whileStorageIs(refusedStorage, () => {
      expect(() => writeCached(HERE, "/api/queue", { entries: [] })).not.toThrow();
      expect(readCached(HERE, "/api/queue")).toBeNull();
    });
  });

  it("drops the older copy when a newer answer does not fit, so the next page never draws an answer older than the last one read", () => {
    writeCached(HERE, "/api/queue", { entries: ["old"] });
    const real = sessionStorage;
    const full = {
      getItem: (key: string) => real.getItem(key),
      removeItem: (key: string) => real.removeItem(key),
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    } as unknown as Storage;
    whileStorageIs(() => full, () => {
      expect(() => writeCached(HERE, "/api/queue", { entries: ["new"] })).not.toThrow();
      expect(readCached(HERE, "/api/queue")).toBeNull();
    });
  });
});

describe("what a person typed comes before the answers a tab kept (A11-270)", () => {
  it("clearCached drops the kept answers and nothing else the tab holds", () => {
    writeCached(HERE, "/api/queue", { entries: [] });
    sessionStorage.setItem(draftsKey("here"), JSON.stringify({ "tickets.drafts": "x" }));
    clearCached();
    expect(readCached(HERE, "/api/queue")).toBeNull();
    expect(sessionStorage.getItem(draftsKey("here"))).not.toBeNull();
  });

  it("a storage too full for the drafts drops the kept answers to make room, so the staged changes survive a move to another page", () => {
    writeCached(HERE, "/api/queue", { entries: ["large"] });
    const real = sessionStorage;
    const hasKeptAnswers = () => {
      const keys = Array.from({ length: real.length }, (_, index) => real.key(index) ?? "");
      return keys.some((key) => key.startsWith("ticket-mode.read."));
    };
    const full = {
      get length() { return real.length; },
      key: (index: number) => real.key(index),
      getItem: (key: string) => real.getItem(key),
      removeItem: (key: string) => real.removeItem(key),
      setItem: (key: string, value: string) => {
        if (hasKeptAnswers()) throw new Error("QuotaExceededError");
        real.setItem(key, value);
      },
    } as unknown as Storage;
    whileStorageIs(() => full, () => {
      const { result } = renderHook(() => useDrafts("here"));
      act(() => result.current.type("tickets.drafts", "typed"));
      const stored = real.getItem(draftsKey("here")) ?? "{}";
    expect(JSON.parse(stored)).toEqual({ "tickets.drafts": "typed" });
      expect(hasKeptAnswers()).toBe(false);
    });
  });
});

describe("the reads a page load started with nothing kept (HEY-215)", () => {
  beforeEach(forgetMisses);

  it("is a miss when a read finds nothing kept, and no miss when it finds a kept answer", () => {
    writeCached(HERE, "/api/queue", { entries: [] });
    expect(readCached(HERE, "/api/queue")).not.toBeNull();
    expect(wasMissedAtStart()).toBe(false);
    expect(readCached(HERE, "/api/lessons")).toBeNull();
    expect(wasMissedAtStart()).toBe(true);
  });

  it("is cleared by forgetMisses", () => {
    readCached(HERE, "/api/lessons");
    forgetMisses();
    expect(wasMissedAtStart()).toBe(false);
  });
});
