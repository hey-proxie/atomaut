The board database's checkpoint thread can be ended with a signal the caller awaits (`QueueDatabase.closeWithThread`, `QueueFiles.close`), and every database the thread's test ends is ended that way, so its folder is no longer removed while the thread's connection is still open (HEY-544). The load that only asks an exported database whether it was exported now opens it with no thread.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue-store/checkpoint-thread.test.ts src/ticket-mode/queue-store/files.test.ts src/ticket-mode/queue-store/export-command.test.ts
```

Consumer-declaration: none -- no host file key, contract or stored file changes.
