const RecordUpdater = require('../../../src/services/exposed/record-updater');
const {
  REDACTED_RELATED_PATHS,
  withoutRedactedRelatedPaths,
} = require('../../../src/services/exposed/redacted-related-paths');

const read = (record, paths) => Object.assign(record, { [REDACTED_RELATED_PATHS]: paths });

describe('services › exposed › redacted related paths', () => {
  describe('withoutRedactedRelatedPaths', () => {
    it('passes a record the liana emptied nothing in as it is', () => {
      const record = { status: 'done', beneficiary: null };

      expect(withoutRedactedRelatedPaths(record)).toBe(record);
    });

    it('passes a missing record as it is', () => {
      expect(withoutRedactedRelatedPaths(undefined)).toBeUndefined();
      expect(withoutRedactedRelatedPaths(null)).toBeNull();
    });

    it('leaves out each emptied path and keeps every other field', () => {
      const record = read({ status: 'done', beneficiary: null, account: null }, ['beneficiary']);

      const written = withoutRedactedRelatedPaths(record);

      expect(written).toStrictEqual({ status: 'done', account: null });
      expect(Object.getOwnPropertySymbols(written)).toStrictEqual([]);
    });

    it('leaves the record read untouched', () => {
      const record = read({ status: 'done', meta: { owner: null, label: 'a' } }, ['meta.owner']);

      withoutRedactedRelatedPaths(record);

      expect(record).toStrictEqual(read({ status: 'done', meta: { owner: null, label: 'a' } }, ['meta.owner']));
    });

    it('leaves out a nested path and keeps its siblings', () => {
      const record = read({ meta: { owner: null, label: 'a' } }, ['meta.owner']);

      expect(withoutRedactedRelatedPaths(record)).toStrictEqual({ meta: { label: 'a' } });
    });

    it('still leaves out the emptied paths of a record copied with a changed field', () => {
      const record = read({ status: 'new', beneficiary: null }, ['beneficiary']);

      expect(withoutRedactedRelatedPaths({ ...record, status: 'done' }))
        .toStrictEqual({ status: 'done' });
    });

    it('writes the fields of a document that converts itself to an object', () => {
      const document = read({
        toObject: () => ({ status: 'done', beneficiary: null }),
      }, ['beneficiary']);

      expect(withoutRedactedRelatedPaths(document)).toStrictEqual({ status: 'done' });
    });

    it('writes the values of an instance that holds them apart', () => {
      const instance = read({
        dataValues: { status: 'done', beneficiaryId: null, beneficiary: null },
      }, ['beneficiaryId', 'beneficiary']);

      expect(withoutRedactedRelatedPaths(instance)).toStrictEqual({ status: 'done' });
    });
  });

  describe('recordUpdater', () => {
    it('updates a record read back whole without the related records it emptied', async () => {
      const written = [];
      const configStore = {
        Implementation: {
          ResourceUpdater: function ResourceUpdater(model, params, record) {
            written.push(record);
            return { perform: async () => record };
          },
        },
        lianaOptions: {},
      };
      const updater = new RecordUpdater({ name: 'transactions' }, { id: 1 }, { timezone: 'UTC' }, { configStore, modelsManager: {} });

      await updater.update(read({ amount: 20, beneficiary: null }, ['beneficiary']), 1);

      expect(written).toStrictEqual([{ amount: 20 }]);
    });
  });
});
