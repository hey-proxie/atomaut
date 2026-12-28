# A set-aside compile-cache folder is emptied in inode order, while the disk is calm (HEY-509)

The janitor empties a `.prune-doomed-` folder in batches sorted by inode number, stops while `io full avg10` is 2 or more, writes a progress line, and no longer stops after 40 minutes of each hour.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/compile-cache/inode-order.test.ts src/compile-cache/shipped.test.ts
```
