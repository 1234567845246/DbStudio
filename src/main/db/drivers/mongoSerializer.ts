import { Binary, Decimal128, Long, ObjectId, Timestamp } from 'mongodb';

export function serializeBsonValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof ObjectId) return { $oid: value.toHexString() };
  if (value instanceof Decimal128) return { $numberDecimal: value.toString() };
  if (value instanceof Long) return { $numberLong: value.toString() };
  if (value instanceof Timestamp) {
    return { $timestamp: { t: value.getHighBitsUnsigned(), i: value.getLowBitsUnsigned() } };
  }
  if (value instanceof Binary) {
    return { $binary: { base64: value.toString('base64'), subType: value.sub_type } };
  }
  if (value instanceof Date) return { $date: value.toISOString() };
  if (Array.isArray(value)) return value.map(serializeBsonValue);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      out[key] = serializeBsonValue(nested);
    }
    return out;
  }
  return value;
}

export function serializeMongoDocument(
  document: Record<string, unknown>,
): Record<string, unknown> {
  return serializeBsonValue(document) as Record<string, unknown>;
}
