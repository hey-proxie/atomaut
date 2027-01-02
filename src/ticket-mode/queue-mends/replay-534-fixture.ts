/** The lines of the three `runtime-browser (4)` logs that removed a11ign/announcement-emulator#534 from the merge queue on 1 January 2027, as the runner printed them. */

export const FIRST_LOG = [
  "2027-01-01T13:07:01.0764551Z FAIL: test_shuts_itself (test_a11_1142_after_the_turn.OpenWhileFocused.test_shuts_itself)",
  "2027-01-01T13:07:01.0766783Z   File \"/home/runner/work/announcement-emulator/announcement-emulator/middleware/runtime/test_a11_1142_after_the_turn.py\", line 248, in test_shuts_itself",
  "2027-01-01T13:07:01.0769109Z   File \"/home/runner/work/announcement-emulator/announcement-emulator/middleware/runtime/test_a11_1142_after_the_turn.py\", line 241, in check",
  "2027-01-01T13:07:01.0777895Z Ran 23 tests in 86.409s",
  "2027-01-01T13:07:01.0778293Z FAILED (failures=1)",
  "2027-01-01T13:08:39.2303621Z ##[error]test_a11_1142_after_the_turn: failed",
  "2027-01-01T13:08:39.2368641Z ##[error]Process completed with exit code 1.",
].join("\n");

export const SECOND_LOG = [
  "2027-01-01T14:28:14.3545078Z FAIL: test_shuts_itself (test_a11_1142_after_the_turn.OpenWhileFocused.test_shuts_itself)",
  "2027-01-01T14:28:14.3546602Z   File \"/home/runner/work/announcement-emulator/announcement-emulator/middleware/runtime/test_a11_1142_after_the_turn.py\", line 248, in test_shuts_itself",
  "2027-01-01T14:28:14.3548162Z   File \"/home/runner/work/announcement-emulator/announcement-emulator/middleware/runtime/test_a11_1142_after_the_turn.py\", line 241, in check",
  "2027-01-01T14:28:14.3554037Z FAIL: test_timer (test_a11_1142_after_the_turn.OpenWhileFocused.test_timer)",
  "2027-01-01T14:28:14.3555428Z   File \"/home/runner/work/announcement-emulator/announcement-emulator/middleware/runtime/test_a11_1142_after_the_turn.py\", line 244, in test_timer",
  "2027-01-01T14:28:14.3556898Z   File \"/home/runner/work/announcement-emulator/announcement-emulator/middleware/runtime/test_a11_1142_after_the_turn.py\", line 241, in check",
  "2027-01-01T14:28:14.3562301Z Ran 23 tests in 86.558s",
  "2027-01-01T14:28:14.3562560Z FAILED (failures=2)",
  "2027-01-01T14:29:52.8243777Z ##[error]test_a11_1142_after_the_turn: failed",
  "2027-01-01T14:29:52.8295647Z ##[error]Process completed with exit code 1.",
].join("\n");

export const THIRD_LOG = [
  "2027-01-01T15:50:25.1387331Z FAIL: test_shuts_itself (test_a11_1142_after_the_turn.OpenWhileFocused.test_shuts_itself)",
  "2027-01-01T15:50:25.1388817Z   File \"/home/runner/work/announcement-emulator/announcement-emulator/middleware/runtime/test_a11_1142_after_the_turn.py\", line 248, in test_shuts_itself",
  "2027-01-01T15:50:25.1390536Z   File \"/home/runner/work/announcement-emulator/announcement-emulator/middleware/runtime/test_a11_1142_after_the_turn.py\", line 241, in check",
  "2027-01-01T15:50:25.1396074Z Ran 23 tests in 84.911s",
  "2027-01-01T15:50:25.1396435Z FAILED (failures=1)",
  "2027-01-01T15:52:06.1761691Z ##[error]test_a11_1142_after_the_turn: failed",
  "2027-01-01T15:52:06.1849427Z ##[error]Process completed with exit code 1.",
].join("\n");
