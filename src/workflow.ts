import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { replace, writeLog, type Event } from './logger.js';
import type { CaseData, Context, Judgment, Role, Team } from './types.js';

interface State {
  next: Role | 'done';
  attempt: number;
  data: CaseData;
  events: Event[];
}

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
  const dir = join(root, id);
  await mkdir(dir, { recursive: true });
  const state: State = { next: 'Scout', attempt: 1, data: {}, events: [] };
  await replace(join(dir, 'checkpoint.json'), JSON.stringify(state));
  return id;
}

async function advance(state: State, role: Role, ctx: Context, team: Team): Promise<Event['status']> {
  const { data } = state;
  switch (role) {
    case 'Scout':
      data.sample = await team.Scout(ctx);
      state.next = 'Diagnoser';
      break;
    case 'Diagnoser':
      data.cause = await team.Diagnoser(ctx);
      state.next = 'Fixer';
      break;
    case 'Fixer':
      data.revision = await team.Fixer(ctx);
      delete data.judgment;
      state.next = 'Judge';
      break;
    case 'Judge': {
      const result = await team.Judge(ctx);
      const accepted = hasProof(result);
      data.judgment = { ...result, accepted, reason: result.accepted && !accepted
        ? 'Incomplete proof or missing reason' : result.reason };
      if (!accepted && state.attempt < 3) {
        state.attempt++;
        state.next = 'Fixer';
      } else {
        data.outcome = accepted ? 'accepted' : 'needs-human';
        state.next = 'Reporter';
      }
      return accepted ? 'accepted' : 'rejected';
    }
    case 'Reporter':
      await team.Reporter(ctx);
      state.next = 'done';
      return data.outcome!;
    default:
      throw new Error('Invalid workflow step');
  }
  return 'completed';
}

export async function resume(root: string, id: string, team: Team) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) throw new Error('Invalid run ID');
  const dir = join(root, id);
  const path = join(dir, 'checkpoint.json');
  const state: State = JSON.parse(await readFile(path, 'utf8'));
  await writeLog(dir, state.events); // repair a crash between checkpoint and log publication
  while (state.next !== 'done') {
    const { next: role, attempt } = state;
    const ctx = { key: `${id}:${role}:${attempt}`, attempt, data: structuredClone(state.data) };
    const save = async (status: Event['status']) => {
      state.events.push({ time: Date.now(), role, attempt, status });
      await replace(path, JSON.stringify(state));
      await writeLog(dir, state.events);
    };
    await save('started');
    let status: Event['status'];
    try {
      status = await advance(state, role, ctx, team);
    } catch {
      await save('interrupted');
      throw new Error('Step interrupted; resume this run');
    }
    await save(status);
  }
  return state.data.outcome;
}
