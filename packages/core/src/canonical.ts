/**
 * Deterministic RFC 8785 (JCS) compatible JSON canonicalizer.
 * Pure JavaScript with zero Node-specific dependencies so it produces
 * byte-identical output in Node.js and browser WebCrypto environments.
 */

function compareUtf16(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function serializeValue(value: unknown, seen: Set<object>): string {
  if (value === null) {
    return 'null';
  }

  const valueType = typeof value;

  if (valueType === 'boolean') {
    return value ? 'true' : 'false';
  }

  if (valueType === 'number') {
    if (!Number.isFinite(value as number)) {
      throw new TypeError(`Cannot canonicalize non-finite number: ${String(value)}`);
    }
    if (Object.is(value, -0)) {
      return '0';
    }
    return JSON.stringify(value);
  }

  if (valueType === 'string') {
    return JSON.stringify(value);
  }

  if (valueType === 'bigint') {
    throw new TypeError('Cannot canonicalize BigInt value');
  }

  if (valueType === 'undefined' || valueType === 'function' || valueType === 'symbol') {
    return 'null';
  }

  const obj = value as Record<string, unknown>;

  if (typeof (obj as { toJSON?: unknown }).toJSON === 'function') {
    const jsonVal = (obj as { toJSON: () => unknown }).toJSON();
    return serializeValue(jsonVal, seen);
  }

  if (seen.has(obj)) {
    throw new TypeError('Cannot canonicalize circular structure');
  }
  seen.add(obj);

  try {
    if (Array.isArray(obj)) {
      const items = obj.map((item) => {
        if (
          item === undefined ||
          typeof item === 'function' ||
          typeof item === 'symbol'
        ) {
          return 'null';
        }
        return serializeValue(item, seen);
      });
      return `[${items.join(',')}]`;
    }

    const keys = Object.keys(obj).sort(compareUtf16);
    const pairs: string[] = [];

    for (const key of keys) {
      const prop = obj[key];
      if (
        prop === undefined ||
        typeof prop === 'function' ||
        typeof prop === 'symbol'
      ) {
        continue;
      }
      pairs.push(`${JSON.stringify(key)}:${serializeValue(prop, seen)}`);
    }

    return `{${pairs.join(',')}}`;
  } finally {
    seen.delete(obj);
  }
}

export function canonicalizeJson(value: unknown): string {
  if (value === undefined) {
    throw new TypeError('Cannot canonicalize top-level undefined value');
  }
  return serializeValue(value, new Set<object>());
}
