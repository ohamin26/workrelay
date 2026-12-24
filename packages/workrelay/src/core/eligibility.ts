import { join } from 'node:path';
import { InvalidInput, present } from '../storage/files.js';
import { resolveDestination } from './destination.js';
import { type Destination, type Intake, validateDestination } from './intake.js';
import type { Binding } from './route.js';
import { type VerificationRun, ensureLatest, feedbackStopFilename } from './runs.js';

export function validateBranch(destination: Destination, head: string): void {
  validateDestination(destination.target, head, 'Working branch');
  if (head === destination.base) throw new InvalidInput('The working branch and PR base must differ.');
}

// Advisory during status inspection. Callers performing handoff or merge
// must hold the shared task lock when applying the gate.
export function localPrerequisites(intake: Intake, completed: VerificationRun, execution: Binding): Destination {
  ensureLatest(intake, completed);
  if (present(join(intake.records, feedbackStopFilename(intake, completed.run)))) {
    throw new InvalidInput('Resolve the feedback stop and record a new verification run before handoff.');
  }
  if (!/^[0-9a-f]{40}$/.test(completed.revision)) {
    throw new InvalidInput('The completed verification run must name a GitHub commit (40 lowercase hex characters).');
  }
  const destination = resolveDestination(intake);
  if (!destination) throw new InvalidInput('This intake has no explicitly selected destination.');
  if (execution.owner === 'registered-session') {
    if (!execution.session) throw new InvalidInput('A registered execution binding needs its original session.');
    validateBranch(destination, execution.session.branch);
  }
  return destination;
}
