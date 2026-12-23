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

// The v2 agent's keys, each true only once both Node lianas are known to honour it.
const AGENT_CAPABILITIES = {
  canUseProjectionOnGetOne: false,
  canUseProjectionViaHeader: false,
  canUseProjectionViaHeaderOnList: false,
  canUseMultipleFieldsProjectionOnRelation: false,
  canUseAuditTrail: false,
  canUseAuditTrailTimeline: false,
  canSortAuditTrailTimeline: false,
  checksRelationReadPermissions: false,
  canUseNestedConditionTree: false,
  resolvesEndUserScopes: true,
};

// The time ranges both Node lianas' line charts group dates by.
const SUPPORTED_DATE_OPERATIONS = ['Year', 'Month', 'Week', 'Day'];

// A smart field or relationship is computed by the agent, so the database cannot group by it.
function isGroupable(field) {
  return field.isVirtual !== true;
}

// `sortable` is not in the v2 answer: the Gateway reads it to refuse a sort the liana cannot run.
function withSortability(capability, field) {
  return field.isSortable === false ? { ...capability, sortable: false } : capability;
}

// Only columns and BelongsTo relations carry capabilities, in the v2 agent's shape.
function fieldCapability(field) {
  if (!field || typeof field.field !== 'string') return null;

  if (field.relationship) {
    if (field.relationship !== 'BelongsTo') return null;

    const relation = { name: field.field, type: 'ManyToOne', isGroupable: isGroupable(field) };

    return withSortability(relation, field);
  }

  const column = {
    name: field.field,
    type: field.type,
    operators: operatorsOf(field),
    isGroupable: isGroupable(field),
  };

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
    .map((collection) => {
      const fields = (collection.fields || []).map(fieldCapability).filter(Boolean);

      return {
        name: collection.name,
        fields,
        aggregationCapabilities: {
          supportGroups: fields.some((field) => field.isGroupable),
          supportedDateOperations: [...SUPPORTED_DATE_OPERATIONS],
        },
      };
    });

  return {
    agentCapabilities: { ...AGENT_CAPABILITIES },
    collections,
    nativeQueryConnections: [],
  };
}

module.exports = { getCapabilities };
