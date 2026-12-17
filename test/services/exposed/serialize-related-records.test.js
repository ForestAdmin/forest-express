const RecordCreator = require('../../../src/services/exposed/record-creator');
const RecordGetter = require('../../../src/services/exposed/record-getter');
const RecordSerializer = require('../../../src/services/exposed/record-serializer');
const RecordUpdater = require('../../../src/services/exposed/record-updater');
const RecordsGetter = require('../../../src/services/exposed/records-getter');
const Schemas = require('../../../src/generators/schemas');
const logger = require('../../../src/services/logger');

const user = { id: 1, renderingId: 2 };
const cards = { name: 'cards' };

// A liana hiding the holder named Zed, on a copy of the card.
const hideZed = async (model, records) => records
  .map((record) => (record.holder?.name === 'Zed' ? { ...record, holder: null } : record));

function setup({ redactRelatedRecords = jest.fn(hideZed), records = [] } = {}) {
  Schemas.schemas = {
    cards: {
      name: 'cards',
      idField: 'id',
      primaryKeys: ['id'],
      fields: [
        { field: 'id', type: 'Number' },
        { field: 'holder', type: 'Number', reference: 'holders.id' },
      ],
    },
    holders: {
      name: 'holders',
      idField: 'id',
      primaryKeys: ['id'],
      fields: [{ field: 'id', type: 'Number' }, { field: 'name', type: 'String' }],
    },
    smartCards: {
      name: 'smartCards', idField: 'id', primaryKeys: ['id'], fields: [{ field: 'id', type: 'Number' }],
    },
  };
  const service = (result) => function Service() {
    this.perform = async () => result;
  };
  const deps = {
    configStore: {
      Implementation: {
        getModelName: (model) => model.name,
        getLianaName: () => 'forest-express-mongoose',
        getOrmVersion: () => '7.0.0',
        ResourceGetter: service(records[0]),
        ResourcesGetter: service([records, []]),
        ResourceCreator: service(records[0]),
        ResourceUpdater: service(records[0]),
        redactRelatedRecords,
      },
      lianaOptions: {},
    },
    modelsManager: { getModelByName: (name) => (name === 'cards' ? cards : undefined) },
  };
  return { deps, redactRelatedRecords };
}

const hidden = () => ({ id: 1, holder: { id: 10, name: 'Zed' } });
const shown = () => ({ id: 2, holder: { id: 20, name: 'Ann' } });
const holdersOf = ({ data }) => [data].flat()
  .map(({ relationships }) => relationships.holder.data?.id ?? null);

describe('services › exposed › serialize related records', () => {
  it('serves a list with the related records the liana keeps, and leaves the records read unchanged', async () => {
    const { deps, redactRelatedRecords } = setup({ records: [hidden(), shown()] });
    const params = { timezone: 'Europe/Paris', fields: { cards: 'id,holder' } };
    const getter = new RecordsGetter(cards, user, params, deps);

    const records = await getter.getAll();
    const served = await getter.serialize(records);

    expect(holdersOf(served)).toStrictEqual([null, '20']);
    expect(JSON.stringify(served)).not.toContain('Zed');
    expect(records[0].holder).toMatchObject({ id: 10, name: 'Zed' });
    expect(redactRelatedRecords).toHaveBeenCalledWith(cards, records, user, { timezone: 'Europe/Paris', fields: { cards: 'id,holder' } });
  });

  it('passes the fields and timezone given to getAll over those of the request', async () => {
    const { deps, redactRelatedRecords } = setup({ records: [shown()] });
    const getter = new RecordsGetter(cards, user, { timezone: 'Europe/Paris' }, deps);

    const records = await getter.getAll({ timezone: 'Asia/Tokyo', fields: { cards: 'holder' } });
    await getter.serialize(records);

    expect(redactRelatedRecords).toHaveBeenCalledWith(cards, records, user, { timezone: 'Asia/Tokyo', fields: { cards: 'holder' } });
  });

  it.each([
    ['RecordGetter', RecordGetter, (service) => service.get(1)],
    ['RecordCreator', RecordCreator, (service) => service.create({})],
    ['RecordUpdater', RecordUpdater, (service) => service.update({}, 1)],
  ])('serves the record of a %s the same way', async (name, Service, read) => {
    const { deps, redactRelatedRecords } = setup({ records: [hidden()] });
    const service = new Service(cards, user, { timezone: 'Europe/Paris' }, deps);

    const record = await read(service);
    const served = await service.serialize(record, { count: 1 });

    expect(holdersOf(served)).toStrictEqual([null]);
    expect(served.meta).toStrictEqual({ count: 1 });
    expect(record.holder).toMatchObject({ id: 10, name: 'Zed' });
    expect(redactRelatedRecords).toHaveBeenCalledWith(cards, [record], user, { timezone: 'Europe/Paris', fields: undefined });
  });

  it('serves related records as read with a liana that does not select them', async () => {
    const { deps } = setup({ redactRelatedRecords: null });
    const service = new RecordGetter(cards, user, { timezone: 'Europe/Paris' }, deps);

    expect(holdersOf(await service.serialize(hidden()))).toStrictEqual(['10']);
  });

  it('serves an empty list without asking the liana', async () => {
    const { deps, redactRelatedRecords } = setup();
    const getter = new RecordsGetter(cards, user, { timezone: 'Europe/Paris' }, deps);

    expect((await getter.serialize([])).data).toStrictEqual([]);
    expect(redactRelatedRecords).not.toHaveBeenCalled();
  });

  it('fails when the liana fails, rather than serving the records as read', async () => {
    const { deps } = setup({ redactRelatedRecords: async () => { throw new Error('unavailable'); } });
    const service = new RecordGetter(cards, user, { timezone: 'Europe/Paris' }, deps);

    await expect(service.serialize(hidden())).rejects.toThrow('unavailable');
  });

  describe('with a RecordSerializer', () => {
    it('serves the related records the liana keeps when given the user', async () => {
      const { deps, redactRelatedRecords } = setup();
      const query = { timezone: 'Europe/Paris', fields: { cards: 'id,holder' } };
      const records = [hidden(), shown()];

      const served = await new RecordSerializer(cards, user, query, deps).serialize(records);

      expect(holdersOf(served)).toStrictEqual([null, '20']);
      expect(redactRelatedRecords).toHaveBeenCalledWith(cards, records, user, query);
    });

    it('reads the scopes in UTC when given no query', async () => {
      const { deps, redactRelatedRecords } = setup();

      const served = await new RecordSerializer(cards, user, undefined, deps).serialize(shown());

      expect(holdersOf(served)).toStrictEqual(['20']);
      expect(redactRelatedRecords).toHaveBeenCalledWith(cards, [expect.objectContaining({ id: 2 })], user, { timezone: 'UTC', fields: undefined });
    });

    it('passes the registered model when given only its name', async () => {
      const { deps, redactRelatedRecords } = setup();

      await new RecordSerializer({ name: 'cards' }, user, null, deps).serialize([shown()]);

      expect(redactRelatedRecords.mock.calls[0][0]).toBe(cards);
    });

    it('serves records as given without a user, and warns once per collection', async () => {
      const { deps, redactRelatedRecords } = setup();
      const warn = jest.spyOn(logger, 'warn').mockClear().mockImplementation(() => {});

      const served = await new RecordSerializer(cards, null, null, deps).serialize([hidden()]);
      await new RecordSerializer(cards, null, null, deps).serialize([hidden()]);

      expect(holdersOf(served)).toStrictEqual(['10']);
      expect(redactRelatedRecords).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/RecordSerializer.*cards.*user/));
    });

    it.each([['with', user], ['without', null]])('serves a smart collection as given %s a user, without a warning', async (name, givenUser) => {
      const { deps, redactRelatedRecords } = setup();
      const warn = jest.spyOn(logger, 'warn').mockClear().mockImplementation(() => {});

      const served = await new RecordSerializer({ name: 'smartCards' }, givenUser, null, deps).serialize([{ id: 1 }]);

      expect(served.data).toHaveLength(1);
      expect(redactRelatedRecords).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
