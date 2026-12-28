/** HEY-489: the worker's own faults in Python, under unittest */
import { test } from "node:test";

import { assertLines, bareRepository, checked, faultsFile } from "./own-forms.e2e.test.support.ts";

const LIMITS = `LIMIT = 5


def is_small(n):
    return n < LIMIT


def name():
    return "a"
`;
const TESTS = `import unittest

from limits import is_small


class Limits(unittest.TestCase):
    def test_small(self):
        self.assertTrue(is_small(1))
        self.assertFalse(is_small(9))
`;

test("HEY-489: a Python fault is caught, two of one length are each judged on their own text, and one that does not load or parse is never caught", async () => {
  const faults = faultsFile([
    ["another name", "limits.py", '"a"', '"b"'],
    ["the comparison turned", "limits.py", "n < LIMIT", "n > LIMIT"],
    ["does not load", "limits.py", "LIMIT = 5", "LIMIT = MISSING"],
    ["does not parse", "limits.py", "def name():", "def name(:"],
  ]);
  const root = bareRepository({ "limits.py": LIMITS, "test_limits.py": TESTS }, { "faults.json": faults });
  const { report } = await checked(root, ["--faults", "faults.json", "--", "python3", "-m", "unittest", "discover"]);
  assertLines(report, "| limits.py:9 | another name | NOT CAUGHT |", "| limits.py:5 | the comparison turned | caught (exit 1) |",
    "| limits.py:1 | does not load | NOT RUN: the run failed before any test started |", "| limits.py:8 | does not parse | NOT RUN: the faulty text does not parse |",
    "4 faults, 2 tried, 1 caught, 1 not caught, 2 not reached.");
});
