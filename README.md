# flakecourt

Windows-first TypeScript skeleton for a flaky-test repair team. **All five roles are stubs** in `src/stubs.ts`. The workflow exercises retries and recovery without calling AI, modifying target code, starting a scheduler, or contacting GitHub or SonarQube. `@future-agi/omega-core` runs five tool steps through `AgentWorkflowRunner`. The Judge → Fixer loop exits on acceptance or after three passes. Omega Memory is a transitive dependency of Core.

## Run in PowerShell

Use Node.js 22.18+ and npm. No tokens or `.env` are required.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd test
npm.cmd start
# Substitute the UUID printed by start:
npm.cmd run resume -- <run-id>
```

The stub Judge has no evidence. Expect three rejections and `Stub: needs-human`, not a verified fix. A completed run can be resumed without repeating the roles. Use one process per run ID.

## Standalone Scout collection

After building, run `npm.cmd run scout -- scout.json`. This runs tests without AI, separate from the five-role stub workflow. Use a trusted config and target checkout: `command` runs in the system shell with your permissions. Example `scout.json`:

```json
{
  "repo": "../target",
  "runner": "vitest",
  "command": "npm test --",
  "runs": 5,
  "timeoutMs": 60000
}
```

`repo` is relative to the config file or absolute. Install the target's dependencies first. Use a single non-watch command that forwards trailing arguments (here the target's `test` script runs `vitest run`). For Jest use `"runner": "jest"` and a command such as `"node node_modules/jest/bin/jest.js --runInBand"`. Scout adds JSON reporter and output flags.

Each completed run appends to the printed `runs/<id>/tests.jsonl` file. Rows contain `testId` (relative file and full test name), `status` (`pass` or `fail`), `durationMs` (null if absent), `error` (short redacted first line or null), `run` (one-based), and `commitSha` (target HEAD before that invocation). Skipped and todo tests have no pass/fail result and are omitted. Keep secrets out of test names.

Assertion failures are observations. A timeout, startup failure, missing or inconsistent report, or no executed tests stops collection with a nonzero exit; earlier runs remain on disk. Timeouts terminate the Windows Job Object or POSIX process group. Scout does not classify flakes or invoke other roles.

## Role contracts

1. **Scout** reruns tests without AI and records failures and total runs.
2. **Diagnoser** will use an Omega agent to name the cause.
3. **Fixer** will run `tirion --prompt` in an isolated Git worktree as a supervised Omega subagent.
4. **Judge** uses no AI. Acceptance requires a reason and explicit passes for enough clean reruns based on the original failure rate, no cheating in the diff, a failing test after deliberately breaking the code, and a passing SonarQube gate for the PR. Missing evidence never passes. Rejection returns the reason to Fixer, with three total attempts.
5. **Reporter** will manage the PR and morning report. The PR must exist before Judge can verify its gate; a future implementation must create or reconcile it before that check. The final report records acceptance or human intervention.

## Recovery and logs

The stub CLI writes `.stub-runs/<id>/run.log` and `checkpoint.json` locally. `runs/` is reserved for real runs. See the [illustrative Omega stub log](examples/stub-run.log).

Following [Omega’s crash recovery guide](https://github.com/future-agi/omega/blob/main/docs/public-docs/how-to/workflows/resume-after-a-crash.md), the runner awaits each `workflow.checkpointed` event while its full checkpoint is flushed to a temporary file and renamed. `runner.resume` continues from the saved frontier; each role is a separate superstep. If killed during the first step before a checkpoint exists, the same run ID starts again at Scout. Never delete the checkpoint to force a retry. Old pre-Omega checkpoints are incompatible.

An interrupted step may execute again. Future adapters must use `Context.key` (run ID, role, attempt) to look up and reuse existing effects before acting, including worktrees, commits and PRs. The checkpoint cannot guarantee exactly-once external actions by itself. Keep credentials out of case data. Logs include UTC timestamps, lifecycle events and short redacted details such as failure counts, causes and rejection reasons. A forced kill cannot log its own stop; the next invocation records the interruption before resuming. Never pass credentials in agent results or exceptions: redaction is a safeguard, not a way to safely process arbitrary secrets.

## Controlled fixture — made by us

`tests/fixtures/controlled-flake.ts` simulates a timing race, not a failure found in another project. Every third run fails deterministically. The unit suite asserts both outcomes so CI stays stable. For a standalone reproduction:

```powershell
$env:FLAKECOURT_FIXTURE_RUN = '1'
npm.cmd run fixture  # passes
$env:FLAKECOURT_FIXTURE_RUN = '3'
npm.cmd run fixture  # intentional assertion failure
Remove-Item Env:FLAKECOURT_FIXTURE_RUN
```

Only the fixture loads optional `.env` settings (see `.env.example`). GitHub Actions installs dependencies, builds and tests on Windows for pushes and pull requests. SonarQube Cloud automatic analysis is separate.

## Omega references

[Crash-safe workflow (39)](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/39-crash-safe-workflow/index.mjs) informs checkpoint boundaries. [Nightly scheduling (41)](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/41-nightly-scheduled-agent/index.mjs) and [CLI supervision (52)](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/52-supervise-cli-subagents/index.mjs) are references for later work.
