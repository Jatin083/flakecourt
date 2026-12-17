import type { FlakyTest } from './scout-report.ts';

export type Evidence = 'passed' | 'failed' | 'missing';
export interface Checks {
  cleanRerunsFromOriginalFailureRate: Evidence;
  noCheatingInDiff: Evidence;
  failsOnDeliberateBreak: Evidence;
  pullRequestQualityGate: Evidence;
}
export interface Judgment {
  accepted: boolean;
  reason: string;
  checks: Checks;
}
export interface CaseData {
  sample?: FlakyTest;
  cause?: string;
  revision?: string;
  judgment?: Judgment;
  outcome?: 'accepted' | 'needs-human' | 'no-flakes';
}
export interface Context {
  // External effects must be reconciled by this stable key before retrying.
  key: string;
  attempt: number;
  data: Readonly<CaseData>;
}
type Step<T> = (context: Context) => Promise<T>;
export interface Team {
  Scout: Step<FlakyTest[]>;
  Diagnoser: Step<CaseData['cause']>;
  Fixer: Step<CaseData['revision']>;
  Judge: Step<Judgment>;
  Reporter: Step<void>;
}
export type Role = keyof Team;
