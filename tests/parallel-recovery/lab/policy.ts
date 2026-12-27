import type { Part } from './contract.js';

// A v1 wait and its target must remain resumable by the v2 executable.
export function joinable(version: number, parts: Part[]) {
  if (version !== 1 && version !== 2) throw Error('Unknown rule');
  return parts.some(p => p.kind === 'source') &&
    parts.filter(p => p.kind === 'test').length >= (version === 1 ? 1 : 2);
}

export function versionFor(pin?: {version?:number}) {
  return !pin ? {version:2} : pin.version === undefined ? {} : {version:pin.version};
}
