const { init } = require('@forestadmin/context');
const RecordsGetter = require('../../../src/services/exposed/records-getter');
const Schemas = require('../../../src/generators/schemas');
const addressesSchema = require('../../fixtures/addresses-schema');
const usersSchema = require('../../fixtures/users-schema');
const { default: NotFoundError } = require('../../../src/utils/errors/not-found-error');

init((context) => context);

const collection1 = [{ id: '1', name: 'foo' }, { id: '2', name: 'bar' }, { id: '3', name: 'baz' }];
const collection2 = [{ id: '4', name: 'faa' }, { id: '5', name: 'bor' }, { id: '6', name: 'boz' }];

function getMockedRecordsGetter(
  modelName = null,
  { addressesInScope = ['123'], counts = [], hasManyGetter = jest.fn() } = {},
) {
  const defaultUser = { id: 1, renderingId: 2 };
  const defaultParams = { timezone: 'UTC' };
  const configStore = {
    Implementation: {
      ResourcesGetter(model, _options, params) {
        return {
          perform: () => Promise.resolve([collection1, ['id']]),
          count: async () => {
            const filters = JSON.parse(params.filters);
            counts.push({ collection: model.name, filters, timezone: params.timezone });
            return filters.value.filter((id) => addressesInScope.includes(id)).length;
          },
        };
      },
      HasManyGetter(...args) {
        hasManyGetter(...args);
        return {
          perform: () => Promise.resolve([collection2, ['id']]),
        };
      },
      getModelName(model) {
        return model.name;
      },
    },
  };
  const modelsManager = {
    getModelByName(name) {
      return { name };
    },
  };

  return new RecordsGetter(
    { name: modelName },
    defaultUser,
    defaultParams,
    { configStore, modelsManager },
  );
}

function bodyDataAttributes(attributes) {
  return { body: { data: { attributes } } };
}

describe('services › exposed › records-getter', () => {
  describe('getIdsFromRequest', () => {
    it('should return IDs as is if IDs provided', async () => {
      const request = bodyDataAttributes({ ids: ['1', '2'] });
      const ids = await getMockedRecordsGetter('users').getIdsFromRequest(request);
      expect(ids).toStrictEqual(['1', '2']);
    });

    it('should return all records if areAllRecordsSelected === true', async () => {
      Schemas.schemas = { users: usersSchema };

      const request = bodyDataAttributes({ all_records: true });
      const ids = await getMockedRecordsGetter('users').getIdsFromRequest(request);
      expect(ids).toStrictEqual(['1', '2', '3']);
    });

    it('should return all records but some if there are excluded IDs', async () => {
      Schemas.schemas = { users: usersSchema };

      const request = bodyDataAttributes({ all_records_ids_excluded: ['1', '3'] });
      const ids = await getMockedRecordsGetter('users').getIdsFromRequest(request);
      expect(ids).toStrictEqual(['2']);
    });

    it('should return all records if called from related data', async () => {
      Schemas.schemas = { users: usersSchema, addresses: addressesSchema };

      const request = bodyDataAttributes({
        all_records: true,
        parent_collection_name: 'addresses',
        parent_collection_id: '123',
        parent_association_name: 'inhabitant',
      });

      const ids = await getMockedRecordsGetter('users').getIdsFromRequest(request);
      expect(ids).toStrictEqual(['4', '5', '6']);
    });

    describe('when the selection is the related records of a parent', () => {
      const selectAllOfParent = (parentId) => bodyDataAttributes({
        all_records: true,
        parent_collection_name: 'addresses',
        parent_collection_id: parentId,
        parent_association_name: 'inhabitant',
      });

      it('should count the parent within the scope of its own collection', async () => {
        Schemas.schemas = { users: usersSchema, addresses: addressesSchema };
        const counts = [];

        await getMockedRecordsGetter('users', { counts }).getIdsFromRequest(selectAllOfParent('123'));

        expect(counts).toStrictEqual([{
          collection: 'addresses',
          filters: { field: 'id', operator: 'in', value: ['123'] },
          timezone: 'UTC',
        }]);
      });

      it('should reject a parent outside the scope as not found, before reading its records', async () => {
        Schemas.schemas = { users: usersSchema, addresses: addressesSchema };
        const hasManyGetter = jest.fn();
        const getter = getMockedRecordsGetter('users', { addressesInScope: ['123'], hasManyGetter });

        await expect(getter.getIdsFromRequest(selectAllOfParent('456')))
          .rejects.toThrow(new NotFoundError('The addresses #456 does not exist.'));
        expect(hasManyGetter).not.toHaveBeenCalled();
      });

      it('should not read a virtual parent collection', async () => {
        const virtualAddresses = { ...addressesSchema, isVirtual: true };
        Schemas.schemas = { users: usersSchema, addresses: virtualAddresses };
        const counts = [];

        const ids = await getMockedRecordsGetter('users', { addressesInScope: [], counts })
          .getIdsFromRequest(selectAllOfParent('456'));

        expect(ids).toStrictEqual(['4', '5', '6']);
        expect(counts).toStrictEqual([]);
      });

      it('should not read the parent when ids are selected one by one', async () => {
        Schemas.schemas = { users: usersSchema, addresses: addressesSchema };
        const counts = [];
        const request = bodyDataAttributes({
          ids: ['4'],
          parent_collection_name: 'addresses',
          parent_collection_id: '456',
          parent_association_name: 'inhabitant',
        });

        const ids = await getMockedRecordsGetter('users', { addressesInScope: [], counts })
          .getIdsFromRequest(request);

        expect(ids).toStrictEqual(['4']);
        expect(counts).toStrictEqual([]);
      });
    });
  });

  describe('getAll', () => {
    it('should return all records', async () => {
      Schemas.schemas = { users: usersSchema };
      const expected = collection1;
      const users = await getMockedRecordsGetter('users').getAll({});
      expect(users).toStrictEqual(expected);
    });
  });
});
