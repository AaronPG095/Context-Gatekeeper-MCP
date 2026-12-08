// The imported fields follow https://github.com/scip-code/scip/blob/main/scip.proto.
export interface ScipRelationship {
  symbol: string;
  isReference?: boolean;
  isImplementation?: boolean;
  isTypeDefinition?: boolean;
  isDefinition?: boolean;
}

export interface ScipSymbol {
  symbol: string;
  displayName?: string;
  kind?: number | string;
  documentation?: string[];
  signatureDocumentation?: { text?: string };
  relationships?: ScipRelationship[];
}

export interface ScipOccurrence {
  symbol?: string;
  symbolRoles?: number;
  range?: number[];
  enclosingRange?: number[];
}

export interface ScipDocument {
  relativePath: string;
  language?: string;
  text?: string;
  positionEncoding?: number | string;
  occurrences?: ScipOccurrence[];
  symbols?: ScipSymbol[];
}

type Field = [number, number | Buffer];

function* fields(bytes: Buffer): Generator<Field> {
  let cursor = 0;
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 64n && cursor < bytes.length; shift += 7n) {
      const byte = bytes[cursor++];
      value |= BigInt(byte & 127) << shift;
      if (byte < 128) return value;
    }
    throw new Error('Invalid SCIP protobuf varint');
  };
  while (cursor < bytes.length) {
    const tag = Number(varint());
    const number = tag >>> 3;
    const wire = tag & 7;
    if (!number) throw new Error('Invalid SCIP protobuf tag');
    if (wire === 0) {
      yield [number, Number(BigInt.asIntN(32, varint()))];
      continue;
    }
    const length = wire === 2 ? Number(varint()) : wire === 1 ? 8 : wire === 5 ? 4 : -1;
    if (length < 0 || length > bytes.length - cursor) throw new Error('Invalid SCIP protobuf field');
    if (wire === 2) yield [number, bytes.subarray(cursor, cursor + length)];
    cursor += length;
  }
}

function packed(value: Field[1]): number[] {
  if (typeof value === 'number') return [value];
  const result: number[] = [];
  let current = 0;
  let shift = 0;
  for (const byte of value) {
    current |= (byte & 127) << shift;
    shift += 7;
    if (byte < 128) {
      result.push(current);
      current = shift = 0;
    } else if (shift >= 35) throw new Error('Invalid SCIP packed range');
  }
  if (shift) throw new Error('Truncated SCIP packed range');
  return result;
}

function typedRange(bytes: Buffer, multiLine: boolean): number[] {
  const range = multiLine ? [0, 0, 0, 0] : [0, 0, 0];
  for (const [id, value] of fields(bytes)) {
    if (id <= range.length && typeof value === 'number') range[id - 1] = value;
  }
  return range;
}

function occurrence(bytes: Buffer): ScipOccurrence {
  const result: ScipOccurrence = {};
  const range: number[] = [];
  const enclosingRange: number[] = [];
  for (const [id, value] of fields(bytes)) {
    if (id === 1) range.push(...packed(value));
    if (id === 7) enclosingRange.push(...packed(value));
    if (typeof value === 'number') {
      if (id === 3) result.symbolRoles = value;
    } else {
      if (id === 2) result.symbol = value.toString();
      if (id === 8 || id === 9) result.range = typedRange(value, id === 9);
      if (id === 10 || id === 11) result.enclosingRange = typedRange(value, id === 11);
    }
  }
  result.range ??= range;
  result.enclosingRange ??= enclosingRange;
  return result;
}

function symbolInfo(bytes: Buffer): ScipSymbol {
  const result: ScipSymbol = { symbol: '', documentation: [], relationships: [] };
  for (const [id, value] of fields(bytes)) {
    if (typeof value === 'number') {
      if (id === 5) result.kind = value;
    } else if (id === 4) {
      const relation: ScipRelationship = { symbol: '' };
      for (const [key, field] of fields(value)) {
        if (key === 1 && Buffer.isBuffer(field)) relation.symbol = field.toString();
        if (key === 2) relation.isReference = field === 1;
        if (key === 3) relation.isImplementation = field === 1;
        if (key === 4) relation.isTypeDefinition = field === 1;
        if (key === 5) relation.isDefinition = field === 1;
      }
      result.relationships!.push(relation);
    } else {
      if (id === 1) result.symbol = value.toString();
      if (id === 3) result.documentation!.push(value.toString());
      if (id === 6) result.displayName = value.toString();
      if (id === 7) {
        for (const [key, field] of fields(value)) {
          if (key === 5 && Buffer.isBuffer(field)) result.signatureDocumentation = { text: field.toString() };
        }
      }
    }
  }
  return result;
}

export function decodeScip(bytes: Buffer): ScipDocument[] {
  const documents: ScipDocument[] = [];
  for (const [id, value] of fields(bytes)) {
    if (id !== 2 || !Buffer.isBuffer(value)) continue;
    const occurrences: ScipOccurrence[] = [];
    const symbols: ScipSymbol[] = [];
    const document: ScipDocument = { relativePath: '', occurrences, symbols };
    for (const [key, field] of fields(value)) {
      if (typeof field === 'number') {
        if (key === 6) document.positionEncoding = field;
      } else {
        if (key === 1) document.relativePath = field.toString();
        if (key === 2) occurrences.push(occurrence(field));
        if (key === 3) symbols.push(symbolInfo(field));
        if (key === 4) document.language = field.toString();
        if (key === 5) document.text = field.toString();
      }
    }
    documents.push(document);
  }
  if (!documents.length && bytes[0] !== 10) throw new Error('Expected a SCIP index');
  return documents;
}
