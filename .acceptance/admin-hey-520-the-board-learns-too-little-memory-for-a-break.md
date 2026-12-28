The peak learnt for a break check is the most its own scope and its copies' scopes held together at one look (HEY-520), so its bookings after three runs count the copies. The peak of break-check's own lease names no more jobs than the most copies seen at one look.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure/peaks.test.ts src/ticket-mode/jobserver/service.test.ts src/ticket-mode/jobserver/lease-parts.test.ts
```

Mutation: in `commandsOf` (`peaks.ts`), group each scope by its own name and the HEY-520 cases on memory, cores, booking and jobs fail.

Consumer-declaration: none -- no host file key or contract changes.
