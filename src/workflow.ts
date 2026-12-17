import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AgentWorkflowRunner, createOmega, defineWorkflow, toolStep, workflowEdge, workflowLoopEdge,
  type AgentWorkflowCheckpoint, type JsonObject, type ToolDefinition,
} from '@future-agi/omega-core';
import { detail, lastLine, log } from './logger.ts';
import type { CaseData, Context, Judgment, Role, Team } from './types.js';

export function hasProof(result: Judgment): boolean {
  const checks = result.checks;
  return result.accepted === true && Boolean(result.reason?.trim()) &&
    checks?.cleanRerunsFromOriginalFailureRate === 'passed' &&
    checks.noCheatingInDiff === 'passed' &&
    checks.failsOnDeliberateBreak === 'passed' &&
    checks.pullRequestQualityGate === 'passed';
}

export async function createRun(root: string) {
  const id = randomUUID();
  await mkdir(join(root, id), { recursive: true });
  return id;
}

const roles: Role[] = ['Scout', 'Diagnoser', 'Fixer', 'Judge', 'Reporter'];
const maxPasses = 3;
interface Result { attempt: number; data: CaseData }

async function perform(role: Role, team: Team, ctx: Context): Promise<CaseData> {
  const data = structuredClone(ctx.data);
  switch (role) {
    case 'Scout': {
      // The full report stays on disk; the repair workflow handles a single case.
      const [sample] = await team.Scout(ctx);
      return sample ? { sample } : { outcome: 'no-flakes' };
    }
    case 'Diagnoser': return { ...data, cause: await team.Diagnoser(ctx) };
    case 'Fixer': return { ...data, judgment: undefined, revision: await team.Fixer(ctx) };
    case 'Judge': {
      const result = await team.Judge(ctx);
      const accepted = hasProof(result);
      const reason = result.accepted && !accepted ? 'Incomplete proof or missing reason' : result.reason;
      return { ...data, judgment: { ...result, accepted, reason },
        outcome: accepted ? 'accepted' : ctx.attempt === maxPasses ? 'needs-human' : undefined };
    }
    case 'Reporter':
      await team.Reporter(ctx);
      return data;
  }
}

async function load(path: string): Promise<AgentWorkflowCheckpoint | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export function runDirectory(root: string, id: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) throw new Error('Invalid run ID');
  return join(root, id);
}

export async function resume(root: string, id: string, team: Team) {
  const dir = runDirectory(root, id);
  const path = join(dir, 'checkpoint.json');
  const file = join(dir, 'run.log');
  const checkpoint = await load(path);
  // Each serial tool returns its case snapshot. Read the last successful Omega step on restart.
  const steps = checkpoint?.state.steps as { nodeId: Role; status: string; output: { content: Result } }[] | undefined;
  const finished = steps?.filter(step => step.status === 'succeeded') ?? [];
  let prior: Result = finished.at(-1)?.output.content ?? { attempt: 1, data: {} };
  const last = await lastLine(file);
  if (!last && checkpoint) {
    for (const { nodeId, output } of finished) {
      const { attempt, data } = output.content;
      await log(file, `${nodeId} attempt=${attempt} recovered`, detail(nodeId, data));
    }
  }
  if (checkpoint?.phase === 'finished') {
    if (!last?.includes(' Run stopped ')) await log(file, 'Run stopped', `finished: ${prior.data.outcome}`);
    return prior.data.outcome;
  }
  if (last && !last.includes(' Run stopped ')) {
    await log(file, 'Run stopped', 'unexpected interruption detected on restart');
  }
  if (checkpoint || last) await log(file, 'Run resumed', `after superstep ${checkpoint?.superstep ?? 'none'}`);
  else await log(file, 'Run started', 'Flakecourt workflow');

  const tools: ToolDefinition[] = roles.map(role => ({
    name: role, description: `Run ${role}`, inputSchema: { type: 'object' },
    async execute() {
      const attempt = prior.attempt + Number(role === 'Fixer' && !!prior.data.judgment);
      const event = `${role} attempt=${attempt}`;
      const ctx = { key: `${id}:${role}:${attempt}`, attempt, data: structuredClone(prior.data) };
      await log(file, `${event} started`, `test=${ctx.data.sample?.testId ?? 'unavailable'}`);
      try {
        const data = await perform(role, team, ctx);
        const status = role === 'Judge' ? (data.judgment?.accepted ? 'accepted' : 'rejected') : 'completed';
        await log(file, `${event} ${status}`, detail(role, data));
        prior = { attempt, data };
        return JSON.parse(JSON.stringify(prior)) as JsonObject;
      } catch (error) {
        await log(file, `${event} interrupted`, error instanceof Error ? error.message : 'unknown error');
        throw new Error('Step interrupted');
      }
    },
  }));
  const { workflow } = defineWorkflow({
    name: 'Flakecourt', entryNodeIds: ['Scout'], outputNodeId: 'Reporter',
    steps: roles.map(role => toolStep(role, role)),
    edges: [
      workflowEdge('Scout', 'Diagnoser', { condition: { path: 'output.content.data.sample', exists: true } }),
      workflowEdge('Scout', 'Reporter', { kind: 'fallback' }),
      workflowEdge('Diagnoser', 'Fixer'),
      workflowEdge('Fixer', 'Judge'), workflowEdge('Judge', 'Reporter'),
      workflowLoopEdge('Judge', 'Fixer', { maxPasses, until: { path: 'output.content.data.outcome', exists: true } }),
    ],
  });
  const runner = new AgentWorkflowRunner({
    runtime: createOmega({ tools }).runtime,
    async onEvent(event) {
      if (event.kind !== 'workflow.checkpointed' || !event.checkpoint) return;
      try {
        await writeFile(`${path}.tmp`, JSON.stringify(event.checkpoint), { flush: true });
        await rename(`${path}.tmp`, path);
      } catch (error) {
        // Avoid putting the full local path in the log.
        throw new Error(`checkpoint save failed: ${(error as NodeJS.ErrnoException).code ?? 'unknown error'}`);
      }
    },
  });
  const input = { input: { id } };
  try {
    const run = checkpoint
      ? await runner.resume(workflow, input, { checkpoint })
      : await runner.run(workflow, input);
    // Omega can return a failed run rather than throw when checkpoint persistence fails.
    if (run.status !== 'succeeded') {
      const output = run.output;
      const reason = output && typeof output === 'object' && 'error' in output && typeof output.error === 'string'
        ? output.error : 'unfinished';
      throw new Error(`${run.status}: ${reason}`);
    }
  } catch (error) {
    await log(file, 'Run stopped', error instanceof Error ? error.message : 'unknown runner error');
    throw new Error('Step interrupted; resume this run');
  }
  await log(file, 'Run stopped', `succeeded: ${prior.data.outcome}`);
  return prior.data.outcome;
}
