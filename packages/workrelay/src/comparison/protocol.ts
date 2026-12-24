export type Engine = 'ts' | 'tg';
export type Phase = 'start' | 'verify' | 'feedback' | 'repair' | 'approval' | 'review' | 'verified' | 'stopped';
export type Outcome = 'waiting' | 'verified' | 'stopped';
export type Step = Exclude<Phase, 'verified' | 'stopped'>;
export type Context = {
  directory: string;
  runId: string;
  version: 1 | 2;
  initial: 'start' | 'verify';
  reference: () => string | null;
  beforeFirstSave: () => void;
  step: (phase: Step, reference?: string) => Promise<Phase>;
};
export type Drive = (context: Context) => Promise<Outcome>;
