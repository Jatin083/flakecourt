import type { Team } from './types.js';

// Scout is real; the remaining four roles still produce no evidence.
export const stubs: Omit<Team, 'Scout'> = {
  Diagnoser: async () => undefined, // Omega agent names the cause
  Fixer: async () => undefined, // Omega supervises tirion --prompt in an isolated worktree
  Judge: async () => ({ // deterministic checks, no AI
    accepted: false,
    reason: 'Stub: no evidence collected',
    checks: {
      cleanRerunsFromOriginalFailureRate: 'missing',
      noCheatingInDiff: 'missing',
      failsOnDeliberateBreak: 'missing',
      pullRequestQualityGate: 'missing',
    },
  }),
  Reporter: async () => {}, // reconcile pull request and morning report
};
