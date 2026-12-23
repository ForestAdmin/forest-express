const { getCapabilities } = require('../../src/services/capabilities-getter');

// The operators the Forest Gateway synthesizes for a Node liana that serves no capabilities route,
// per column type: the route must answer the same, so a caller sees no change when it appears.
const STRING_OPERATORS = ['blank', 'equal', 'not_equal', 'present', 'in', 'contains', 'not_contains', 'ends_with', 'starts_with'];
const NUMBER_OPERATORS = ['blank', 'equal', 'not_equal', 'present', 'in', 'greater_than', 'less_than'];
const DATEONLY_OPERATORS = [
  'blank', 'equal', 'not_equal', 'present', 'today', 'yesterday', 'previous_x_days_to_date',
  'previous_week', 'previous_week_to_date', 'previous_month', 'previous_month_to_date',
  'previous_quarter', 'previous_quarter_to_date', 'previous_year', 'previous_year_to_date', 'past',
  'future', 'previous_x_days', 'before', 'after',
];
const DATE_OPERATORS = [...DATEONLY_OPERATORS, 'before_x_hours_ago', 'after_x_hours_ago'];
const TIME_OPERATORS = ['blank', 'equal', 'not_equal', 'present', 'less_than', 'greater_than'];
const EQUALITY_OPERATORS = ['blank', 'equal', 'not_equal', 'present', 'in'];
const POINT_OPERATORS = ['blank', 'equal', 'not_equal', 'present'];

function column(field, type, extra = {}) {
  return {
    field, type, isFilterable: true, isSortable: true, isVirtual: false, reference: null, ...extra,
  };
}

function published(name, fields) {
  return { name, fields };
}

const V1_AGGREGATION_CAPABILITIES = {
  supportGroups: true, supportedDateOperations: ['Year', 'Month', 'Week', 'Day'],
};

function fieldsOf(result, collectionName) {
  return result.collections.find((collection) => collection.name === collectionName).fields;
}

describe('services > capabilities-getter', () => {
  describe('agentCapabilities', () => {
    it('answers as supported only the flags both lianas honour', () => {
      expect(getCapabilities([], []).agentCapabilities).toStrictEqual({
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
      });
    });

    it('announces no native query connection', () => {
      expect(getCapabilities([], []).nativeQueryConnections).toStrictEqual([]);
    });
  });

  describe('which collections are answered', () => {
    const collections = [
      published('users', [column('id', 'Number')]),
      published('books', [column('id', 'Number')]),
    ];

    it('answers only the requested collections the agent published, in published order', () => {
      const result = getCapabilities(collections, ['books', 'users']);

      expect(result.collections.map(({ name }) => name)).toStrictEqual(['users', 'books']);
    });

    it('leaves out a requested name the agent did not publish', () => {
      const result = getCapabilities(collections, ['users', 'secrets']);

      expect(result.collections).toStrictEqual([{
        name: 'users',
        fields: [{
          name: 'id', type: 'Number', operators: NUMBER_OPERATORS, isGroupable: true,
        }],
        aggregationCapabilities: V1_AGGREGATION_CAPABILITIES,
      }]);
    });

    it('answers no collection when collectionNames is missing', () => {
      expect(getCapabilities(collections, undefined).collections).toStrictEqual([]);
    });

    it('answers no collection when collectionNames is not an array', () => {
      expect(getCapabilities(collections, 'users').collections).toStrictEqual([]);
    });

    it('ignores a requested name that is not a string', () => {
      const result = getCapabilities(collections, [{ toString: () => 'users' }, 42]);

      expect(result.collections).toStrictEqual([]);
    });

    it('skips a published entry that is not a collection', () => {
      const result = getCapabilities([null, ...collections], ['users']);

      expect(result.collections.map(({ name }) => name)).toStrictEqual(['users']);
    });

    it('answers a collection that publishes no fields with an empty field list', () => {
      const result = getCapabilities([{ name: 'empty' }], ['empty']);

      expect(result.collections).toStrictEqual([{
        name: 'empty',
        fields: [],
        aggregationCapabilities: { supportGroups: false, supportedDateOperations: ['Year', 'Month', 'Week', 'Day'] },
      }]);
    });
  });

  describe('operators by column type', () => {
    it.each([
      ['String', STRING_OPERATORS],
      ['Number', NUMBER_OPERATORS],
      ['Date', DATE_OPERATORS],
      ['Dateonly', DATEONLY_OPERATORS],
      ['Time', TIME_OPERATORS],
      ['Timeonly', TIME_OPERATORS],
      ['Boolean', EQUALITY_OPERATORS],
      ['Enum', EQUALITY_OPERATORS],
      ['Json', EQUALITY_OPERATORS],
      ['Uuid', EQUALITY_OPERATORS],
      ['Binary', EQUALITY_OPERATORS],
      ['Point', POINT_OPERATORS],
    ])('answers the operators the Gateway synthesizes for a %s column', (type, operators) => {
      const result = getCapabilities([published('items', [column('value', type)])], ['items']);

      expect(fieldsOf(result, 'items')).toStrictEqual([{
        name: 'value', type, operators, isGroupable: true,
      }]);
    });

    it('answers no operator on a column published as not filterable', () => {
      const result = getCapabilities(
        [published('items', [column('title', 'String', { isFilterable: false })])],
        ['items'],
      );

      expect(fieldsOf(result, 'items')).toStrictEqual([{
        name: 'title', type: 'String', operators: [], isGroupable: true,
      }]);
    });

    it('answers no operator on an array column, keeping its published type', () => {
      const result = getCapabilities([published('items', [column('tags', ['String'])])], ['items']);

      expect(fieldsOf(result, 'items')).toStrictEqual([{
        name: 'tags', type: ['String'], operators: [], isGroupable: true,
      }]);
    });

    it('answers no operator on a column of an unknown type', () => {
      const result = getCapabilities([published('items', [column('shape', 'Polygon')])], ['items']);

      expect(fieldsOf(result, 'items')).toStrictEqual([{
        name: 'shape', type: 'Polygon', operators: [], isGroupable: true,
      }]);
    });

    it('answers no operator on a type named like an Object prototype member', () => {
      const result = getCapabilities([published('items', [column('odd', 'constructor')])], ['items']);

      expect(fieldsOf(result, 'items')).toStrictEqual([{
        name: 'odd', type: 'constructor', operators: [], isGroupable: true,
      }]);
    });

    it('answers the operators of a filterable smart field, which cannot be grouped by', () => {
      const result = getCapabilities(
        [published('items', [column('fullName', 'String', { isVirtual: true })])],
        ['items'],
      );

      expect(fieldsOf(result, 'items')).toStrictEqual([{
        name: 'fullName', type: 'String', operators: STRING_OPERATORS, isGroupable: false,
      }]);
    });
  });

  describe('sorting', () => {
    it('marks a column published as not sortable with sortable false', () => {
      const result = getCapabilities(
        [published('items', [column('title', 'String', { isSortable: false })])],
        ['items'],
      );

      expect(fieldsOf(result, 'items')).toStrictEqual([
        {
          name: 'title', type: 'String', operators: STRING_OPERATORS, isGroupable: true, sortable: false,
        },
      ]);
    });
  });

  describe('aggregations', () => {
    it('supports groups and the date groupings both lianas chart by', () => {
      const result = getCapabilities([published('items', [column('id', 'Number')])], ['items']);

      expect(result.collections[0].aggregationCapabilities)
        .toStrictEqual(V1_AGGREGATION_CAPABILITIES);
    });

    it('supports no group when every field is a smart field', () => {
      const result = getCapabilities(
        [published('items', [column('fullName', 'String', { isVirtual: true })])],
        ['items'],
      );

      expect(result.collections[0].aggregationCapabilities.supportGroups).toBe(false);
    });

    it('supports groups when a stored field sits beside a smart one', () => {
      const result = getCapabilities(
        [published('items', [
          column('fullName', 'String', { isVirtual: true }),
          column('title', 'String'),
        ])],
        ['items'],
      );

      expect(result.collections[0].aggregationCapabilities.supportGroups).toBe(true);
    });
  });

  describe('relations', () => {
    it('answers a BelongsTo relation as ManyToOne, with no operator', () => {
      const result = getCapabilities(
        [published('books', [column('author', 'Number', { relationship: 'BelongsTo', reference: 'authors.id' })])],
        ['books'],
      );

      expect(fieldsOf(result, 'books')).toStrictEqual([{ name: 'author', type: 'ManyToOne', isGroupable: true }]);
    });

    it('marks a BelongsTo relation published as not sortable with sortable false', () => {
      const result = getCapabilities(
        [published('books', [column('author', 'Number', { relationship: 'BelongsTo', isSortable: false })])],
        ['books'],
      );

      expect(fieldsOf(result, 'books')).toStrictEqual([{
        name: 'author', type: 'ManyToOne', isGroupable: true, sortable: false,
      }]);
    });

    it('marks a smart BelongsTo relation as not groupable', () => {
      const result = getCapabilities(
        [published('books', [column('author', 'Number', { relationship: 'BelongsTo', isVirtual: true })])],
        ['books'],
      );

      expect(fieldsOf(result, 'books')).toStrictEqual([{ name: 'author', type: 'ManyToOne', isGroupable: false }]);
    });

    it.each(['HasMany', 'HasOne', 'BelongsToMany'])('leaves out a %s relation', (relationship) => {
      const result = getCapabilities(
        [published('authors', [column('id', 'Number'), column('books', ['Number'], { relationship })])],
        ['authors'],
      );

      expect(fieldsOf(result, 'authors')).toStrictEqual([{
        name: 'id', type: 'Number', operators: NUMBER_OPERATORS, isGroupable: true,
      }]);
    });
  });

  it('leaves out a published field that has no name', () => {
    const result = getCapabilities(
      [published('items', [{ type: 'String' }, null, column('id', 'Number')])],
      ['items'],
    );

    expect(fieldsOf(result, 'items')).toStrictEqual([{
      name: 'id', type: 'Number', operators: NUMBER_OPERATORS, isGroupable: true,
    }]);
  });
});
