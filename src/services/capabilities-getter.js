const BASE_OPERATORS = ['blank', 'equal', 'not_equal', 'present'];
const EQUALITY_OPERATORS = [...BASE_OPERATORS, 'in'];
const DATEONLY_OPERATORS = [
  ...BASE_OPERATORS,
  'today', 'yesterday', 'previous_x_days_to_date', 'previous_week', 'previous_week_to_date',
  'previous_month', 'previous_month_to_date', 'previous_quarter', 'previous_quarter_to_date',
  'previous_year', 'previous_year_to_date', 'past', 'future', 'previous_x_days', 'before', 'after',
];
const TIME_OPERATORS = [...BASE_OPERATORS, 'less_than', 'greater_than'];

// The operators both Node lianas' filter parsers and the shared date parser honour, per published
// type. A Gateway talking to a release without this route synthesizes this same table, so a caller
// sees no change when the route appears. A Map, so a type named `constructor` finds nothing.
const OPERATORS_BY_TYPE = new Map([
  ['String', [...EQUALITY_OPERATORS, 'contains', 'not_contains', 'ends_with', 'starts_with']],
  ['Number', [...EQUALITY_OPERATORS, 'greater_than', 'less_than']],
  ['Date', [...DATEONLY_OPERATORS, 'before_x_hours_ago', 'after_x_hours_ago']],
  ['Dateonly', DATEONLY_OPERATORS],
  ['Time', TIME_OPERATORS],
  ['Timeonly', TIME_OPERATORS],
  ['Binary', EQUALITY_OPERATORS],
  ['Boolean', EQUALITY_OPERATORS],
  ['Enum', EQUALITY_OPERATORS],
  ['Json', EQUALITY_OPERATORS],
  ['Uuid', EQUALITY_OPERATORS],
  ['Point', BASE_OPERATORS],
]);

function operatorsOf(field) {
  if (field.isFilterable === false || typeof field.type !== 'string') return [];

  return [...(OPERATORS_BY_TYPE.get(field.type) || [])];
}

function withSortability(capability, field) {
  return field.isSortable === false ? { ...capability, sortable: false } : capability;
}

// Only columns and BelongsTo relations carry capabilities, as in the v2 agent.
function fieldCapability(field) {
  if (!field || typeof field.field !== 'string') return null;

  if (field.relationship) {
    if (field.relationship !== 'BelongsTo') return null;

    return withSortability({ name: field.field, type: 'ManyToOne' }, field);
  }

  const column = { name: field.field, type: field.type, operators: operatorsOf(field) };

  return withSortability(column, field);
}

// A v1 liana runs live queries on its first connection and serves no native query route, so it
// announces no connection: a non-empty list would send clients to a route that does not exist.
function getCapabilities(publishedCollections, collectionNames) {
  const requested = new Set(
    (Array.isArray(collectionNames) ? collectionNames : [])
      .filter((name) => typeof name === 'string'),
  );

  const collections = publishedCollections
    .filter((collection) => collection && requested.has(collection.name))
    .map((collection) => ({
      name: collection.name,
      fields: (collection.fields || []).map(fieldCapability).filter(Boolean),
    }));

  return { agentCapabilities: {}, collections, nativeQueryConnections: [] };
}

module.exports = { getCapabilities };
