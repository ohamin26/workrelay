import { createHash } from 'node:crypto';
import type { Part } from './contract.js';
export function digest(raw:string|Buffer) {
  return createHash('sha256').update(raw).digest('hex');
}

// One extractor per input kind. Only opaque IDs and digests cross the scheduler.
export function extract(kind: Part['kind'], text:string) {
  switch (kind) {
    case 'source': return text.match(/^export\b/gm)?.length ?? 0;
    case 'test': return text.match(/\btest\(/g)?.length ?? 0;
    case 'docs': return text.match(/^#+ /gm)?.length ?? 0;
    default: throw Error('Unsupported input');
  }
}

export function fingerprint(part: Part, bytes:Buffer) {
  return digest(JSON.stringify([part.id, part.kind, digest(bytes), extract(part.kind, bytes.toString())]));
}
