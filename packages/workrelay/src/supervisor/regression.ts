import { InvalidInput } from '../storage/files.js';
import { criteriaId, record, shareablePath, type RepairProof } from './guidance.js';

const OUTCOMES = ['pass', 'fail', 'unknown'] as const;
const KEYS = ['criterion', 'baseline', 'candidate', 'control'];
const REPAIR_KEYS = ['path', 'head', 'candidateSha256', 'controlSha256'];
const ADVICE = {
  detected_regression: 'The existing test caught the defect and passed after only the cause was restored. ' +
    'Fix the cause and rerun the existing tests unchanged. Add coverage only for an approved requirement or a demonstrated gap.',
  coverage_or_test_problem: 'Check the existing test and its coverage. Change the test only to fix a demonstrated test ' +
    'issue or meet an approved requirement.',
  inconclusive: 'Confirm the cause using the existing tests first. Add or change a test only if required by the ' +
    'approved criteria or if the existing tests leave a demonstrated gap.',
};
type Outcome = (typeof OUTCOMES)[number];
export type RegressionObservation = {
  criterion: string;
  baseline: Outcome;
  candidate: Outcome;
  control: Outcome;
  repair?: RepairProof;
};

function hex(value: unknown, length: number): value is string {
  return typeof value === 'string' && value.length === length && /^[0-9a-f]+$/.test(value);
}

function validRepair(value: unknown): value is RepairProof {
  if (!record(value) || Object.keys(value).length !== REPAIR_KEYS.length ||
      !REPAIR_KEYS.every(key => Object.hasOwn(value, key))) return false;
  return shareablePath(value.path) && hex(value.head, 40) &&
    hex(value.candidateSha256, 64) && hex(value.controlSha256, 64) && value.candidateSha256 !== value.controlSha256;
}

function failingCriterion(id: unknown, checks: unknown[]): id is string {
  if (!criteriaId(id) || !Array.isArray(checks)) return false;
  const matching = checks.filter(check => record(check) && check.id === id);
  return matching.length === 1 && record(matching[0]) && matching[0].status === 'fail';
}

// These independent validator outcomes guide the next repair. They provide
// neither a verification result nor authorization to edit or hand off.
export function validateRegression(value: unknown, requiredChecks: unknown[]): RegressionObservation | null {
  if (value === null || value === undefined) return null;
  if (!record(value) || !KEYS.every(key => Object.hasOwn(value, key)) ||
      !Object.keys(value).every(key => key === 'repair' || KEYS.includes(key)) ||
      !failingCriterion(value.criterion, requiredChecks)) {
    throw new InvalidInput('Invalid regression observations.');
  }
  const baseline = OUTCOMES.find(outcome => outcome === value.baseline);
  const candidate = OUTCOMES.find(outcome => outcome === value.candidate);
  const control = OUTCOMES.find(outcome => outcome === value.control);
  if (!baseline || !candidate || !control) throw new InvalidInput('Invalid regression observations.');
  const observation: RegressionObservation = { criterion: value.criterion, baseline, candidate, control };
  if (Object.hasOwn(value, 'repair')) {
    if (!validRepair(value.repair)) throw new InvalidInput('Invalid regression observations.');
    observation.repair = value.repair;
  }
  return observation;
}

export function regressionGuidance(observation: RegressionObservation | null, confirmed = false) {
  if (!observation) return null;
  const { criterion, baseline, candidate, control } = observation;
  const classification = baseline === 'fail' && candidate === 'fail' && control === 'pass'
    ? 'detected_regression'
    : baseline === 'pass' || control === 'fail' ? 'coverage_or_test_problem' : 'inconclusive';
  const advice = confirmed && classification === 'detected_regression'
    ? 'Reuse the existing tests. Add coverage only for an approved requirement or a demonstrated gap.'
    : ADVICE[classification];
  return { criterion, classification, advice };
}
