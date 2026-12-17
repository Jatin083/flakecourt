# flakecourt

Windows-first TypeScript skeleton for a flaky-test repair team. **Scout runs real test commands without AI.** Diagnoser, Fixer, Judge and Reporter are still stubs in `src/stubs.ts`. `@future-agi/omega-core` runs five tool steps through `AgentWorkflowRunner`. The Judge → Fixer loop exits on acceptance or after three passes. Omega Memory is a transitive dependency of Core.

## Run in PowerShell

Use Node.js 22.18+ and npm. No tokens or `.env` are required.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd test
npm.cmd start -- examples/scout-fixture.json
# Substitute the UUID printed by start:
npm.cmd run resume -- <run-id>
```

Scout reports all flaky tests. The single-case workflow takes the first reported test; with no flakes it goes straight to Reporter with `no-flakes`. The stub Judge has no evidence. For the labelled fixture expect three rejections and `Workflow: needs-human`, not a verified fix. A completed run can be resumed without repeating the roles. Use one process per run ID.

## Standalone Scout collection

After building, run `npm.cmd run scout -- scout.json`. This runs just Scout. Use `npm.cmd run scout -- resume <run-id>` to continue it, or `npm.cmd run resume -- <run-id>` for the full Omega workflow. Use a trusted config and target checkout: `command` runs in the system shell with your permissions. Example `scout.json`:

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

Assertion failures are observations. A timeout, startup failure, missing or inconsistent report, or no executed tests stops collection with a nonzero exit; earlier runs remain on disk. Timeouts terminate the Windows Job Object or POSIX process group. Scout writes `flakes.json` and prints one entry for each test that both passed and failed on the **same commit**. `runs` counts observations of that test at that SHA, and `failureRate` is `failures / runs` (0–1). Always-failing tests are not flakes.

## Role contracts

1. **Scout** reruns tests without AI and records failures and total runs.
2. **Diagnoser** will use an Omega agent to name the cause.
3. **Fixer** will run `tirion --prompt` in an isolated Git worktree as a supervised Omega subagent.
4. **Judge** uses no AI. Acceptance requires a reason and explicit passes for enough clean reruns based on the original failure rate, no cheating in the diff, a failing test after deliberately breaking the code, and a passing SonarQube gate for the PR. Missing evidence never passes. Rejection returns the reason to Fixer, with three total attempts.
5. **Reporter** will manage the PR and morning report. The PR must exist before Judge can verify its gate; a future implementation must create or reconcile it before that check. The final report records acceptance or human intervention.

## Recovery and logs

Inside `runs/<id>/`, Scout saves the resolved config in `scout.json` and atomically replaces `scout-progress.json` after flushing each run to `tests.jsonl`. Resume uses the saved config, removes any uncommitted tail and restarts at the first unfinished run. For example, interruption during run 150 keeps runs 1–149. Run numbers are exposed to the target as `FLAKECOURT_SCOUT_RUN`. Only resume a trusted local directory: the saved command will execute again. Do not put credentials in it.

The full workflow also writes `run.log` and Omega's `checkpoint.json`. The [historical stub log](examples/stub-run.log) predates real collection.

Following [Omega’s crash recovery guide](https://github.com/future-agi/omega/blob/main/docs/public-docs/how-to/workflows/resume-after-a-crash.md), the runner awaits each `workflow.checkpointed` event while its full checkpoint is flushed to a temporary file and renamed. `runner.resume` continues from the saved frontier; each role is a separate superstep. If killed during the first step before a checkpoint exists, the same run ID starts again at Scout. Never delete the checkpoint to force a retry. Old pre-Omega checkpoints are incompatible.

An interrupted step may execute again. Future adapters must use `Context.key` (run ID, role, attempt) to look up and reuse existing effects before acting, including worktrees, commits and PRs. The checkpoint cannot guarantee exactly-once external actions by itself. Keep credentials out of case data. Logs include UTC timestamps, lifecycle events and short redacted details such as failure counts, causes and rejection reasons. A forced kill cannot log its own stop; the next invocation records the interruption before resuming. Never pass credentials in agent results or exceptions: redaction is a safeguard, not a way to safely process arbitrary secrets.

## Controlled fixture — made by us

`tests/fixtures/controlled-flake.ts` simulates a timing race, not a failure found in another project. Every third run fails deterministically. The unit suite asserts both outcomes so CI stays stable. To measure it through Scout, run `npm.cmd run scout -- examples/scout-fixture.json`. Its opt-in Vitest config executes the labelled test six times, separately from normal CI. For a standalone reproduction:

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
