const { inject } = require('@forestadmin/context');
const Schemas = require('../generators/schemas');
const RecordsCounter = require('./exposed/records-counter').default;

const PACKED_NULL = 'null';
const INTEGER_PATTERN = /^-?\d+$/;
// A numeric key part must read as the same integer whichever way the datasource parses it.
function isReadableKeyPart(value, type) {
  return value === null || type !== 'Number' || INTEGER_PATTERN.test(String(value));
}

// A record's id packed as the datasources read it, its keys joined by '|', a NULL part as 'null'.
function packId(primaryKeys, record) {
  return primaryKeys.map((key) => record[key] ?? PACKED_NULL).join('|');
}

// The filter matching packed ids on the collection's keys, or null when one cannot be matched.
function buildIdsFilter(primaryKeys, ids, fields = []) {
  const typeOf = (key) => fields.find((field) => field.field === key)?.type;

  if (primaryKeys.length === 1) {
    const [key] = primaryKeys;
    const isScalar = (id) => typeof id === 'string' || Number.isFinite(id);
    if (!ids.every((id) => isScalar(id) && isReadableKeyPart(id, typeOf(key)))) return null;

    return JSON.stringify({ field: key, operator: 'in', value: ids });
  }

  // Composite ids pack a NULL part as the string 'null', which the datasources unpack to null.
  const unpack = (id) => (typeof id === 'string' ? id.split('|') : [])
    .map((part) => (part === PACKED_NULL ? null : part));
  const isWellFormed = (parts) => parts.length === primaryKeys.length
    && parts.every((part, index) => isReadableKeyPart(part, typeOf(primaryKeys[index])));

  const unpackedIds = ids.map(unpack);
  if (!unpackedIds.every(isWellFormed)) return null;

  return JSON.stringify({
    aggregator: 'or',
    conditions: unpackedIds.map((parts) => ({
      aggregator: 'and',
      conditions: parts.map((value, index) => ({
        field: primaryKeys[index], operator: 'equal', value,
      })),
    })),
  });
}

// A smart collection, or one the agent does not expose, has no scope to restrict a write by.
function hasNoScope(collectionName) {
  const schema = Schemas.schemas[collectionName];
  return !schema || schema.isVirtual;
}

// How many of the ids name a record within the user's scope on the collection.
async function countInScope(collectionName, ids, user, timezone, services = inject()) {
  const { primaryKeys, fields } = Schemas.schemas[collectionName];
  const filters = buildIdsFilter(primaryKeys, ids, fields);
  if (!filters) return 0;

  const counter = new RecordsCounter(
    services.modelsManager.getModelByName(collectionName),
    user,
    { filters, timezone },
    services,
  );

  return counter.count();
}

// Halves a batch whose count falls short, one count at a time, so a few ids outside the scope
// cost a few counts whatever the size of the batch.
async function inScopeIds(collectionName, distinctIds, user, timezone, services) {
  if (!distinctIds.length) return [];

  const count = await countInScope(collectionName, distinctIds, user, timezone, services);
  if (count === distinctIds.length) return distinctIds;
  if (count === 0 || distinctIds.length === 1) return [];

  const middle = Math.ceil(distinctIds.length / 2);
  const [head, tail] = [distinctIds.slice(0, middle), distinctIds.slice(middle)];
  const keptHead = await inScopeIds(collectionName, head, user, timezone, services);
  const keptTail = await inScopeIds(collectionName, tail, user, timezone, services);

  return [...keptHead, ...keptTail];
}

// The ids, in their order, that name a record within the user's scope on the collection.
async function keepInScope(collectionName, ids, user, timezone, services = inject()) {
  if (hasNoScope(collectionName)) return ids;

  // An id no record can have is left out, so it does not take the others down with it.
  const { primaryKeys, fields } = Schemas.schemas[collectionName];
  const countable = [...new Set(ids)].filter((id) => buildIdsFilter(primaryKeys, [id], fields));
  const kept = new Set(await inScopeIds(collectionName, countable, user, timezone, services));

  return ids.filter((id) => kept.has(id));
}

module.exports = {
  packId, hasNoScope, countInScope, keepInScope,
};
