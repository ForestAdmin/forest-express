const { init, inject } = require('@forestadmin/context');
const CSVExporter = require('../../src/services/csv-exporter');
const Schemas = require('../../src/generators/schemas');

init((context) => context.addInstance('configStore', () => ({
  Implementation: {
    Flattener: undefined,
  },
})));

describe('services > csv-exporter', () => {
  const initialiseContext = () => {
    Schemas.schemas.cars = {
      fields: [{
        field: '_id',
      }, {
        field: 'name',
      }],
    };
  };

  describe('handling records to export', () => {
    const fakeResponse = {
      setHeader: () => {},
      write: () => {},
      end: () => {},
    };
    const exportParams = {
      filename: 'cars',
      fields: {
        cars: '_id,name',
      },
      header: '_id,name',
    };
    const mockRecordsExporter = {
      perform: (exporter) => exporter([{}]),
    };

    describe('when implementation supports flatten fields feature', () => {
      it('should flatten records', async () => {
        initialiseContext();
        const { configStore } = inject();
        configStore.Implementation = {
          Flattener: {
            flattenRecordsForExport: jest.fn().mockReturnValue([{}]),
          },
        };

        const csvExporter = new CSVExporter(
          exportParams,
          fakeResponse,
          'cars',
          mockRecordsExporter,
        );

        await csvExporter.perform();

        expect(configStore.Implementation.Flattener.flattenRecordsForExport)
          .toHaveBeenNthCalledWith(1, 'cars', [{}]);
      });
    });

    describe('when implementation does not support flatten fields feature', () => {
      it('should not flatten records', async () => {
        initialiseContext();

        const csvExporter = new CSVExporter(
          exportParams,
          fakeResponse,
          'cars',
          mockRecordsExporter,
        );

        await expect(csvExporter.perform()).toResolve();
      });
    });

    describe('when a field of a related record is exported', () => {
      async function exportOwner(owner, field) {
        Schemas.schemas.cars = { fields: [{ field: '_id' }, { field: 'owner' }] };
        inject().configStore.Implementation = { Flattener: undefined };
        const write = jest.fn();

        await new CSVExporter(
          { filename: 'cars', header: '_id,owner', fields: { cars: '_id,owner', owner: field } },
          { ...fakeResponse, write },
          'cars',
          { perform: (exporter) => exporter([{ _id: 1, owner }]) },
        ).perform();

        return write.mock.calls[1][0];
      }

      it('should write its value', async () => {
        await expect(exportOwner({ id: 7, companyId: 3 }, 'companyId')).resolves.toBe('1,3\n');
      });

      it.each([null, 0, false, ''])('should leave the cell blank when the field holds %p', async (companyId) => {
        await expect(exportOwner({ id: 7, companyId }, 'companyId')).resolves.toBe('1,\n');
      });

      it.each([[{ _id: 7 }, 'id'], [{ id: 7 }, 'companyId']])('should write the id of %p when it does not hold %p', async (owner, field) => {
        await expect(exportOwner(owner, field)).resolves.toBe('1,7\n');
      });

      it('should leave the cell blank when there is no related record', async () => {
        await expect(exportOwner(null, 'companyId')).resolves.toBe('1,\n');
      });
    });
  });
});
