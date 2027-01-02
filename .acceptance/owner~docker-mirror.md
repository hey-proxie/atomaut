# The host tests fetch their Docker images from a mirror first

- The `alerts` and `stores` runners ask `mirror.gcr.io` before Docker Hub, and the job fails at once, saying so, when Docker did not take the setting.
- The change reaches every host test, so this pull request's own `host-tests` jobs show it at work.

Acceptance:

```bash
bash -n scripts/host-tests/prepare-runner.sh
```
