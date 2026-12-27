"use strict";
/*
 * HEY-487: the preload every Node process of a session loads through NODE_OPTIONS (ADR 0037). It makes browser profiles in the session's memory folder under /dev/shm
 * instead of the drive, and leaves everything else where it was asked for. Each failure of the memory path means the drive: it never throws in place of mkdtemp and never makes the memory folder.
 *
 * COMMONJS, NO IMPORT OUTSIDE NODE AND NO NEWER SYNTAX: it is copied out of the tool and loaded by whatever Node a repository runs.
 */
const fs = require("fs");
const path = require("path");
const moduleApi = require("module");

const BROWSER_PROFILES = ["playwright_chromiumdev_profile-", "playwright_firefoxdev_profile-", "playwright_webkitdev_profile-"];
/* The file the board writes in a memory folder that is over its share. */
const FULL_MARKER = ".full";
const FREE_SHARE_NEEDED = 0.25;
const AVAILABLE_NEEDED = 4 * 1024 * 1024 * 1024;

function isBrowserProfile(name) {
  return BROWSER_PROFILES.some(function (prefix) {
    return name.indexOf(prefix) === 0;
  });
}

/* The memory prefix that `prefix` is moved to, or null for one that stays where it is. */
function movedPrefix(prefix, environment) {
  const folder = environment.ATOMAUT_MEMORY_FOLDER;
  const temporary = environment.ATOMAUT_SESSION_TMPDIR;
  if (!folder || !temporary || typeof prefix !== "string") return null;
  const cut = prefix.lastIndexOf(path.sep);
  if (cut === -1) return null;
  const name = prefix.slice(cut + 1);
  if (path.resolve(prefix.slice(0, cut) || path.sep) !== path.resolve(temporary) || !isBrowserProfile(name)) return null;
  return folder + path.sep + name;
}

const liveReads = {
  isFolder: function (folder) {
    return fs.statSync(folder).isDirectory();
  },
  freeShare: function (folder) {
    const stats = fs.statfsSync(folder);
    return stats.bavail / stats.blocks;
  },
  availableBytes: function () {
    const line = /^MemAvailable:\s+(\d+) kB/m.exec(fs.readFileSync("/proc/meminfo", "utf8"));
    return Number(line[1]) * 1024;
  },
  isFull: function (folder) {
    return fs.existsSync(path.join(folder, FULL_MARKER));
  },
};

function isThere(folder, reads) {
  try {
    return reads.isFolder(folder);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/* Why the memory folder takes no new folder now, or null when it does. */
function roomRefusal(folder, reads) {
  if (!isThere(folder, reads)) return "the memory folder is missing";
  if (reads.isFull(folder)) return "this run's memory folder is over its share of 1 GB";
  if (reads.freeShare(folder) < FREE_SHARE_NEEDED) return "the memory filesystem has less than 25% free";
  if (reads.availableBytes() < AVAILABLE_NEEDED) return "the host has less than 4 GB of memory available";
  return null;
}

/* What to do with one call: the prefix to make in memory (`moved`), or why it stays on the drive (`reason`), or neither for a folder that is none of ours. */
function planFor(prefix, environment, reads) {
  try {
    const moved = movedPrefix(prefix, environment);
    if (moved === null) return { moved: null, reason: null };
    const reason = roomRefusal(environment.ATOMAUT_MEMORY_FOLDER, reads);
    return reason === null ? { moved: moved, reason: null } : { moved: null, reason: reason };
  } catch (error) {
    return { moved: null, reason: String((error && error.message) || error) };
  }
}

/*
 * Wraps the mkdtemp functions of `target` (node:fs, or a stand-in). `say` gets the one sentence a process says when a folder it would have moved stays on the drive.
 */
function install(target, options) {
  const environment = options.environment;
  const reads = options.reads || liveReads;
  let isSaid = false;

  function fellBack(prefix, reason) {
    if (isSaid) return;
    isSaid = true;
    options.say("atomaut: " + prefix + " is on the drive, not in memory: " + reason);
  }

  function plan(prefix) {
    const planned = planFor(prefix, environment, reads);
    if (planned.reason !== null) fellBack(prefix, planned.reason);
    return planned.moved;
  }

  /* A form that returns or throws at once: mkdtempSync and mkdtempDisposableSync. */
  function wrapSync(original) {
    return function (prefix) {
      const rest = Array.prototype.slice.call(arguments, 1);
      const moved = plan(prefix);
      if (moved === null) return original.apply(this, [prefix].concat(rest));
      try {
        return original.apply(this, [moved].concat(rest));
      } catch (error) {
        fellBack(prefix, error.message);
        return original.apply(this, [prefix].concat(rest));
      }
    };
  }

  /* A form that returns a promise: promises.mkdtemp and promises.mkdtempDisposable. */
  function wrapPromise(original) {
    return function (prefix) {
      const self = this;
      const rest = Array.prototype.slice.call(arguments, 1);
      const moved = plan(prefix);
      if (moved === null) return original.apply(self, [prefix].concat(rest));
      return original.apply(self, [moved].concat(rest)).catch(function (error) {
        fellBack(prefix, error.message);
        return original.apply(self, [prefix].concat(rest));
      });
    };
  }

  /* The callback form. */
  function wrapCallback(original) {
    return function (prefix) {
      const self = this;
      const rest = Array.prototype.slice.call(arguments, 1);
      const callback = rest[rest.length - 1];
      const moved = typeof callback === "function" ? plan(prefix) : null;
      if (moved === null) return original.apply(self, [prefix].concat(rest));
      const before = rest.slice(0, -1);
      return original.apply(self, [moved].concat(before, function (error, made) {
        if (!error) return callback(null, made);
        fellBack(prefix, error.message);
        return original.apply(self, [prefix].concat(rest));
      }));
    };
  }

  function wrap(owner, name, wrapper) {
    if (typeof owner[name] === "function") owner[name] = wrapper(owner[name]);
  }

  wrap(target, "mkdtemp", wrapCallback);
  wrap(target, "mkdtempSync", wrapSync);
  wrap(target, "mkdtempDisposableSync", wrapSync);
  wrap(target.promises, "mkdtemp", wrapPromise);
  wrap(target.promises, "mkdtempDisposable", wrapPromise);
}

module.exports = { install: install, movedPrefix: movedPrefix, roomRefusal: roomRefusal };

/* Loaded by NODE_OPTIONS in a session that has a memory folder. ES modules see the wrappers only after the sync. */
if (process.env.ATOMAUT_MEMORY_FOLDER && process.env.ATOMAUT_SESSION_TMPDIR) {
  try {
    install(fs, {
      environment: process.env,
      say: function (line) {
        process.stderr.write(line + "\n");
      },
    });
    if (moduleApi.syncBuiltinESMExports) moduleApi.syncBuiltinESMExports();
  } catch (error) {
    process.stderr.write("atomaut: folders stay on the drive: " + error.message + "\n");
  }
}
