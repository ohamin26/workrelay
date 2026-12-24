import { json } from '../storage/files.js';

export class YamlError extends Error {
  constructor() { super('Unsupported or ambiguous YAML configuration.'); }
}

const IGNORED_MULTILINE = Symbol('YAML multiline text');
type Value = null | boolean | number | string | Value[] | typeof IGNORED_MULTILINE | { [key: string]: Value };
type MapValue = { [key: string]: Value };
type Line = { indent: number; text: string };

function failure(): never {
  throw new YamlError();
}

// The legacy configuration uses block mappings and sequences. Keep this
// grammar local to the two configuration readers and reject YAML features
// such as tags, aliases, merge keys and directives.
function scan(text: string, separator: (index: number) => boolean, allowIncomplete = false): number {
  let quote = '';
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote === '"') {
      if (char === '\\') index++;
      else if (char === quote) quote = '';
    } else if (quote === "'") {
      if (char === "'" && text[index + 1] === "'") index++;
      else if (char === quote) quote = '';
    } else if (separator(index)) {
      return index;
    } else if (char === '"' || char === "'") {
      const previous = text[index - 1];
      if (!previous || /[\s:[{,]/.test(previous)) quote = char;
    }
  }
  if (quote) return allowIncomplete ? -2 : failure();
  return -1;
}

function withoutComment(text: string): string {
  const end = scan(text, i => text[i] === '#' && (i === 0 || /\s/.test(text[i - 1]!)));
  return (end === -1 ? text : text.slice(0, end)).trimEnd();
}

function joinQuotedLines(first: string, indent: number, physical: string[], start: number): [string, number] {
  const open = (value: string) => scan(value, i => value[i] === '#' &&
    (i === 0 || /\s/.test(value[i - 1]!)), true) === -2;
  let value = first;
  let index = start;
  let empty = 0;
  while (open(value)) {
    const next = physical[++index];
    if (next === undefined) return failure();
    if (!next.trim()) {
      empty++;
      continue;
    }
    const nextIndent = /^ */.exec(next)![0].length;
    if (nextIndent <= indent || empty) return failure();
    // Psych folds ordinary continuation lines when dumping long quoted paths.
    // Reject explicit multiline breaks rather than reinterpret a path.
    if (value.endsWith('\\')) return failure();
    value = value.trimEnd() + ' ' + next.trimStart();
  }
  return [value, index];
}

function mappingColon(text: string): number {
  return scan(text, i => text[i] === ':' && (i + 1 === text.length || /\s/.test(text[i + 1]!)));
}

function scalar(text: string): Value {
  if (!text) return null;
  if (text.startsWith('"')) {
    try {
      const result: unknown = JSON.parse(text);
      if (typeof result === 'string') return result;
    } catch { /* Invalid quoted scalar. */ }
    return failure();
  }
  if (text.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(text)) return failure();
    return text.slice(1, -1).replaceAll("''", "'");
  }
  if (/^[\[{]/.test(text)) {
    try {
      return json(text, 'YAML flow value') as Value;
    } catch {
      return failure();
    }
  }
  if (/^[!&*%@`>|\]{}]|^[-?:](?:\s|$)|(?:^|\s)[!&*][A-Za-z0-9_]|:\s|:$/.test(text)) return failure();
  if (/^(?:null|~)$/i.test(text)) return null;
  if (/^(?:yes|true|on)$/i.test(text)) return true;
  if (/^(?:no|false|off)$/i.test(text)) return false;
  if (/^[+-]?(?:0|[1-9][0-9]*)$/.test(text)) return Number(text);
  // Psych treats these as non-string values or may require a permitted class.
  if (/^[+-]?(?:[0-9][0-9_]*(?:\.[0-9_]*)?(?:e[+-]?[0-9_]+)?|\.(?:nan|inf|[0-9]+)|0[xbo][0-9a-f_]+)$/i.test(text) ||
      /^\d{4}-\d{1,2}-\d{1,2}(?:\s|T|$)/.test(text)) return failure();
  return text;
}

function sequenceLine(text: string): boolean {
  return /^-(?: |$)/.test(text);
}

class BlockParser {
  private index = 0;
  private marks = new WeakMap<MapValue, Set<string>>();

  constructor(private lines: Line[]) {}

  parse(): Value {
    const first = this.lines[0];
    if (!first || first.indent !== 0) return failure();
    const value = this.block(first.indent, 0);
    if (this.index !== this.lines.length) return failure();
    return value;
  }

  private block(indent: number, depth: number): Value {
    if (depth >= 32) return failure();
    const first = this.lines[this.index];
    if (!first) return failure();
    return sequenceLine(first.text) ? this.sequence(indent, depth) : this.mapping(indent, depth);
  }

  private blockText(parent: number, indicator: string): typeof IGNORED_MULTILINE {
    // Descriptions can be long folded or literal strings in pstack metadata.
    // They are opaque to the routing configuration. A path or name must be a
    // plain or quoted scalar so folding can never change a selected file.
    const parts = /^[>|](?:[+-]?([1-9]?)|([1-9])[+-])$/.exec(indicator);
    if (!parts) return failure();
    const first = this.lines[this.index];
    if (!first || first.indent <= parent) return IGNORED_MULTILINE;
    const width = parts[1] || parts[2];
    const indent = width ? parent + Number(width) : first.indent;
    let next: Line | undefined;
    while ((next = this.lines[this.index]) && next.indent > parent) {
      if (next.indent < indent) return failure();
      this.index++;
    }
    return IGNORED_MULTILINE;
  }

  private wrappedScalar(text: string, parent: number): Value {
    const value = scalar(text);
    let next = this.lines[this.index];
    if (!next || next.indent <= parent || typeof value !== 'string' || /^['"]/.test(text)) return value;

    // Psych can wrap plain strings in archived metadata, including command
    // strings. Parse the continuation as plain text without letting it supply
    // the route's name or path. Quoted path folding is handled separately.
    let joined = text;
    while (next && next.indent > parent) {
      if (sequenceLine(next.text) || mappingColon(next.text) >= 0) return failure();
      joined += ' ' + next.text;
      next = this.lines[++this.index];
    }
    if (typeof scalar(joined) !== 'string') return failure();
    return IGNORED_MULTILINE;
  }

  private entry(map: MapValue, text: string, indent: number, depth: number): void {
    const colon = mappingColon(text);
    if (colon < 0) return failure();
    const key = scalar(text.slice(0, colon).trimEnd());
    if (typeof key !== 'string' || key === '<<') return failure();
    const keys = this.marks.get(map) ?? new Set<string>();
    if (keys.has(key)) return failure();
    keys.add(key);
    this.marks.set(map, keys);
    const value = text.slice(colon + 1).trimStart();
    const next = this.lines[this.index];
    let parsed: Value;
    if (/^[>|]/.test(value)) {
      parsed = this.blockText(indent, value);
    } else if (value) {
      parsed = this.wrappedScalar(value, indent);
    } else if (next && (next.indent > indent || (next.indent === indent && sequenceLine(next.text)))) {
      parsed = this.block(next.indent, depth + 1);
    } else {
      parsed = null;
    }
    Object.defineProperty(map, key, { value: parsed, enumerable: true, writable: true, configurable: true });
  }

  private mapping(indent: number, depth: number, first?: string): MapValue {
    const value: MapValue = Object.create(null);
    if (first !== undefined) this.entry(value, first, indent, depth);
    let next: Line | undefined;
    while ((next = this.lines[this.index]) && next.indent === indent && !sequenceLine(next.text)) {
      this.index++;
      this.entry(value, next.text, indent, depth);
    }
    return value;
  }

  private sequence(indent: number, depth: number): Value[] {
    const values: Value[] = [];
    let next: Line | undefined;
    while ((next = this.lines[this.index]) && next.indent === indent && sequenceLine(next.text)) {
      this.index++;
      const text = next.text.slice(1).trimStart();
      const child = this.lines[this.index];
      if (text && mappingColon(text) >= 0 && !/^[\[{]/.test(text)) {
        values.push(this.mapping(indent + next.text.length - text.length, depth + 1, text));
      } else if (/^[>|]/.test(text)) {
        values.push(this.blockText(indent, text));
      } else if (!text && child && child.indent > indent) {
        values.push(this.block(child.indent, depth + 1));
      } else {
        values.push(this.wrappedScalar(text, indent));
      }
    }
    return values;
  }
}

export function parsePlainYaml(raw: string): Value {
  const trimmed = raw.trim();
  if (/^[\[{]/.test(trimmed)) {
    try {
      return json(trimmed, 'YAML document') as Value;
    } catch {
      return failure();
    }
  }
  // Keep whitespace and comment characters inside multiline metadata.
  const lines: Line[] = [];
  let ended = false;
  let began = false;
  let blockParent: number | null = null;
  const physical = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let index = 0; index < physical.length; index++) {
    const line = physical[index]!;
    const indent = /^ */.exec(line)![0].length;
    const content = line.slice(indent);
    if (blockParent !== null && (!content.trim() || indent > blockParent)) {
      if (content.trim()) lines.push({ indent, text: content });
      continue;
    }
    blockParent = null;
    if (content.startsWith('\t')) return failure();
    const [logical, lastIndex] = joinQuotedLines(content, indent, physical, index);
    index = lastIndex;
    const text = withoutComment(logical);
    if (!text) continue;
    if (indent === 0 && text === '---' && !began && !ended) {
      began = true;
      continue;
    }
    if (indent === 0 && text === '...' && !ended) {
      ended = true;
      continue;
    }
    if (ended || (indent === 0 && text === '---')) return failure();
    began = true;
    lines.push({ indent, text });
    const colon = mappingColon(text);
    if ((colon !== -1 && /^[>|]/.test(text.slice(colon + 1).trimStart())) ||
        (sequenceLine(text) && /^[>|]/.test(text.slice(1).trimStart()))) blockParent = indent;
  }
  return new BlockParser(lines).parse();
}
