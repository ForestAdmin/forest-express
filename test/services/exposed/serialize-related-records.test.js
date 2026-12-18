const P = require('bluebird');
const RecordCreator = require('../../../src/services/exposed/record-creator');
const RecordGetter = require('../../../src/services/exposed/record-getter');
const RecordSerializer = require('../../../src/services/exposed/record-serializer');
const RecordUpdater = require('../../../src/services/exposed/record-updater');
const RecordsGetter = require('../../../src/services/exposed/records-getter');
const Schemas = require('../../../src/generators/schemas');
const logger = require('../../../src/services/logger');

const user = { id: 1, renderingId: 2 };
const cards = { name: 'cards' };
const holders = { name: 'holders' };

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
        {
          field: 'holderName', type: 'String', isVirtual: true, get: ({ holder }) => holder?.name,
        },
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
    modelsManager: { getModelByName: (name) => ({ cards, holders })[name] },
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
    const params = { timezone: 'Europe/Paris', fields: { cards: 'id,holder,holderName' } };
    const getter = new RecordsGetter(cards, user, params, deps);

    const records = await getter.getAll();
    const served = await getter.serialize(records);

    expect(holdersOf(served)).toStrictEqual([null, '20']);
    expect(served.data.map(({ attributes }) => attributes.holderName)).toStrictEqual([undefined, 'Ann']);
    expect(JSON.stringify(served)).not.toContain('Zed');
    expect(records[0].holder).toMatchObject({ id: 10, name: 'Zed' });
    expect(redactRelatedRecords).toHaveBeenCalledWith(cards, records, user, params);
  });

  it('passes the fields and timezone given to getAll over those of the request', async () => {
    const { deps, redactRelatedRecords } = setup({ records: [shown()] });
    const getter = new RecordsGetter(cards, user, { timezone: 'Europe/Paris' }, deps);

    const records = await getter.getAll({ timezone: 'Asia/Tokyo', fields: { cards: 'holder' } });
    await getter.serialize(records);

    expect(redactRelatedRecords).toHaveBeenCalledWith(cards, records, user, { timezone: 'Asia/Tokyo', fields: { cards: 'holder' } });
  });

  it.each([
    ['in order', [0, 1]],
    ['in reverse order', [1, 0]],
  ])('serializes each list with the parameters it was read with when overlapping reads finish %s', async (name, order) => {
    const { deps, redactRelatedRecords } = setup();
    const finish = [];
    deps.configStore.Implementation.ResourcesGetter = function ResourcesGetter(m, o, { search }) {
      this.perform = () => new Promise((resolve) => {
        finish.push(() => resolve([[shown()], [`${search}Field`]]));
      });
    };
    const decorateForSearch = jest.fn();
    deps.configStore.Implementation.RecordsDecorator = { decorateForSearch };
    const getter = new RecordsGetter(cards, user, { timezone: 'Europe/Paris' }, deps);
    const tokyo = { timezone: 'Asia/Tokyo', search: 'a', fields: { cards: 'id,holderName' } };
    const lima = { timezone: 'America/Lima', search: 'b', fields: { cards: 'id' } };
    const reads = [getter.getAll(tokyo), getter.getAll(lima)];
    finish[order[0]]();
    await reads[order[0]];
    finish[order[1]]();
    const [first, second] = await Promise.all(reads);

    const servedFirst = await getter.serialize(first);
    const servedSecond = await getter.serialize(second);

    expect(redactRelatedRecords).toHaveBeenNthCalledWith(1, cards, first, user, { timezone: 'Asia/Tokyo', fields: tokyo.fields });
    expect(redactRelatedRecords).toHaveBeenNthCalledWith(2, cards, second, user, { timezone: 'America/Lima', fields: lima.fields });
    expect(decorateForSearch).toHaveBeenNthCalledWith(1, first, expect.arrayContaining(['aField']), 'a');
    expect(decorateForSearch).toHaveBeenNthCalledWith(2, second, expect.arrayContaining(['bField']), 'b');
    expect(servedFirst.data[0].attributes.holderName).toBe('Ann');
    expect(servedSecond.data[0].attributes.holderName).toBeUndefined();
  });

  it('serializes a list built from the last read with the parameters of that read', async () => {
    const { deps, redactRelatedRecords } = setup({ records: [hidden(), shown()] });
    const getter = new RecordsGetter(cards, user, { timezone: 'Europe/Paris' }, deps);

    const records = await getter.getAll({ timezone: 'Asia/Tokyo' });
    await getter.serialize(records.slice(1));

    expect(redactRelatedRecords).toHaveBeenCalledWith(cards, [records[1]], user, { timezone: 'Asia/Tokyo', fields: undefined });
  });

  it('returns a bluebird promise', async () => {
    const { deps } = setup();
    const params = { timezone: 'Europe/Paris' };
    const promises = [
      new RecordGetter(cards, user, params, deps).serialize(shown()),
      new RecordSerializer(cards, user, params, deps).serialize(shown()),
    ];

    expect(promises).toStrictEqual([expect.any(P), expect.any(P)]);
    await Promise.all(promises);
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

    expect(served.data).toMatchObject({ id: '1' });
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

      expect(served.data).toMatchObject({ id: '2' });
      expect(holdersOf(served)).toStrictEqual(['20']);
      expect(redactRelatedRecords).toHaveBeenCalledWith(cards, [expect.objectContaining({ id: 2 })], user, { timezone: 'UTC', fields: undefined });
    });

    it('passes the registered model when given only its name', async () => {
      const { deps, redactRelatedRecords } = setup();

      const records = [shown()];

      await new RecordSerializer({ name: 'cards' }, user, null, deps).serialize(records);

      expect(redactRelatedRecords).toHaveBeenCalledWith(cards, records, user, { timezone: 'UTC', fields: undefined });
      expect(redactRelatedRecords.mock.calls[0][0]).toBe(cards);
    });

    it('serves records as given without a user, and warns once per collection', async () => {
      const { deps, redactRelatedRecords } = setup();
      const warn = jest.spyOn(logger, 'warn').mockClear().mockImplementation(() => {});

      const served = await new RecordSerializer(cards, null, null, deps).serialize([hidden()]);
      await new RecordSerializer(cards, null, null, deps).serialize([hidden()]);
      const getter = new RecordGetter(holders, null, { timezone: 'Europe/Paris' }, deps);
      await getter.serialize({ id: 10, name: 'Zed' });
      await getter.serialize({ id: 10, name: 'Zed' });

      expect(holdersOf(served)).toStrictEqual(['10']);
      expect(redactRelatedRecords).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenNthCalledWith(1, 'Records of cards are serialized without a user: pass the user to apply the scopes of related collections.');
      expect(warn).toHaveBeenNthCalledWith(2, 'Records of holders are serialized without a user: pass the user to apply the scopes of related collections.');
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
