import type { Team } from './types.js';

// STUBS ONLY. No tools, models, network calls, or claims of real evidence.
export const stubs: Team = {
  Scout: async () => undefined, // deterministic test reruns, no AI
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
