const { init, inject } = require('@forestadmin/context');
const auth = require('../../src/services/auth');
const { default: ForbiddenError } = require('../../src/utils/errors/forbidden-error');
const { default: NotFoundError } = require('../../src/utils/errors/not-found-error');
const Schemas = require('../../src/generators/schemas');

const RecordsGetter = require('../../src/services/exposed/records-getter');
const Resources = require('../../src/routes/resources');
const ResourceSerializer = require('../../src/serializers/resource');
const ResourceDeserializer = require('../../src/deserializers/resource');

jest.mock('../../src/services/exposed/records-getter.js');
jest.mock('../../src/serializers/resource');
jest.mock('../../src/deserializers/resource');

/**
 * Those tests are not super useful.
 *
 * They check that Implementation.ResourceUpdater() and Implementation.ResourcesRemover
 * are called with the proper parameters to avoid new regressions when the interface
 * between forest-express and the dependent packages changes.
 */
const user = { id: 1, renderingId: 2, email: 'user@forestadmin.com' };

function executeMiddleware(middleware, request) {
  return new Promise((resolve) => {
    middleware(request, {}, (error) => resolve(error));
  });
}

// Runs a route's middlewares in order, without its handler, stopping at the first error.
async function runGuards(route, request) {
  const middlewares = route.slice(1, -1);
  for (let index = 0; index < middlewares.length; index += 1) {
    // eslint-disable-next-line no-await-in-loop
    const error = await executeMiddleware(middlewares[index], request);
    if (error) return { error };
  }
  return { passed: true };
}

function setupCsvRoute({ canBrowse = true, canExport = true } = {}) {
  const allowedIf = (allowed) => jest.fn(() => (allowed
    ? Promise.resolve()
    : Promise.reject(new ForbiddenError())));
  const assertCanBrowse = allowedIf(canBrowse);
  const assertCanExport = allowedIf(canExport);
  const app = {
    get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn(),
  };

  init((context) => context
    .addInstance('configStore', {
      Implementation: { getModelName: () => 'books' },
      lianaOptions: {},
    })
    .addInstance('authorizationService', {
      assertCanBrowse,
      assertCanExport,
      assertCanExecuteSegmentQuery: jest.fn(() => Promise.resolve()),
    })
    .addInstance('actionAuthorizationService', {})
    .addInstance('logger', { warn: jest.fn(), error: jest.fn() }));
  jest.spyOn(auth, 'ensureAuthenticated').mockImplementation((request, response, next) => next());

  new Resources(app, { name: 'book' }, inject()).perform();
  const csvRoute = app.get.mock.calls.find(([routePath]) => routePath === '/forest/books.csv');
  const request = {
    route: { path: '/forest/books.csv' }, params: {}, query: {}, user,
  };

  return {
    csvRoute, request, assertCanBrowse, assertCanExport,
  };
}

describe('routes > resources', () => {
  describe('csv route', () => {
    it('answers 403 when the role cannot browse the collection, even with export', async () => {
      expect.assertions(3);
      const { csvRoute, request, assertCanBrowse } = setupCsvRoute({ canBrowse: false });

      const result = await runGuards(csvRoute, request);

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(result.error.status).toBe(403);
      expect(assertCanBrowse).toHaveBeenCalledWith(user, 'books', null);
    });

    it('answers 403 when the role can browse but cannot export the collection', async () => {
      expect.assertions(3);
      const { csvRoute, request, assertCanExport } = setupCsvRoute({ canExport: false });

      const result = await runGuards(csvRoute, request);

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(result.error.status).toBe(403);
      expect(assertCanExport).toHaveBeenCalledWith(user, 'books');
    });

    it('reaches the csv handler when the role can browse and export the collection', async () => {
      expect.assertions(3);
      const {
        csvRoute, request, assertCanBrowse, assertCanExport,
      } = setupCsvRoute();

      const result = await runGuards(csvRoute, request);

      expect(result).toStrictEqual({ passed: true });
      expect(assertCanBrowse).toHaveBeenCalledWith(user, 'books', null);
      expect(assertCanExport).toHaveBeenCalledWith(user, 'books');
    });
  });

  describe('.update', () => {
    it('should work when all parameters are valid', async () => {
      // Mock app state
      const app = {};
      const model = { name: 'book' };
      const record = { id: 1, title: 'MyTitle' };
      const serialized = { data: { id: '1', type: 'books' } };

      // Mock configStore
      const resourceUpdaterPerform = jest.fn(() => Promise.resolve());
      const configStore = {
        Implementation: {
          getModelName: jest.fn(() => 'books'),
          ResourceUpdater: jest.fn(() => ({ perform: resourceUpdaterPerform })),
        },
      };
      init((context) => context.addInstance('configStore', configStore));

      // Mock deserializer / serializer
      ResourceDeserializer.mockImplementation(function MyResourceDeserializer() {
        this.perform = () => Promise.resolve(record);
      });
      ResourceSerializer.mockImplementation(function MyResourceSerializer() {
        this.perform = () => Promise.resolve(serialized);
      });

      // Mock express
      const next = jest.fn();
      const req = {
        params: { recordId: '1' },
        query: { timezone: 'Europe/Paris' },
        user: { renderingId: 1 },
      };
      const res = { send: jest.fn() };
      res.status = () => res;
      res.send.mockReturnValue(res);

      // Test
      const subject = new Resources(app, model, inject());
      await subject.update(req, res, next);

      expect(configStore.Implementation.getModelName)
        .toHaveBeenCalledWith(model);

      expect(configStore.Implementation.ResourceUpdater)
        .toHaveBeenCalledWith(model, { timezone: 'Europe/Paris', recordId: '1' }, record, req.user);

      expect(resourceUpdaterPerform).toHaveBeenCalledWith();
      expect(res.send).toHaveBeenCalledWith(serialized);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('.delete', () => {
    it('should work when all parameters are valid', async () => {
      // Mock app state
      const app = {};
      const model = { name: 'book' };

      // Mock configStore
      const resourceRemoverPerform = jest.fn();
      const configStore = {
        Implementation: {
          getModelName: jest.fn(() => 'books'),
          ResourcesRemover: jest.fn(() => ({ perform: resourceRemoverPerform })),
        },
      };
      init((context) => context.addInstance('configStore', configStore));

      // Mock RecordsGetter
      const recordsGetterGetRecords = jest
        .spyOn(RecordsGetter.prototype, 'getIdsFromRequest')
        .mockImplementation(() => [1, 2, 3]);

      // Mock express
      const next = jest.fn();
      const req = { query: { timezone: 'Europe/Paris', ids: '1,2,3' }, user: { renderingId: 1 } };
      const res = { }; // eslint-disable-line sonarjs/prefer-object-literal
      res.status = () => res;
      res.send = () => res;

      // Test
      const subject = new Resources(app, model, inject());
      await subject.removeMany(req, res, next);

      expect(RecordsGetter).toHaveBeenCalledWith(model, req.user, req.query);
      expect(recordsGetterGetRecords).toHaveBeenCalledWith(req);

      expect(configStore.Implementation.getModelName)
        .toHaveBeenCalledWith(model);

      expect(configStore.Implementation.ResourcesRemover)
        .toHaveBeenCalledWith(model, req.query, [1, 2, 3], req.user);

      expect(resourceRemoverPerform).toHaveBeenCalledWith();
    });

    it('should remove nothing on a select-all through a parent outside the scope', async () => {
      const model = { name: 'books' };
      const parentModel = { name: 'authors' };
      Schemas.schemas = {
        books: { name: 'books', primaryKeys: ['id'], fields: [] },
        authors: { name: 'authors', primaryKeys: ['id'], fields: [] },
      };
      const configStore = {
        lianaOptions: {},
        Implementation: {
          getModelName: jest.fn(({ name }) => name),
          // The parent's count within the user's scope: author 42 is outside it.
          ResourcesGetter: jest.fn(() => ({ count: async () => 0 })),
          HasManyGetter: jest.fn(),
          ResourcesRemover: jest.fn(),
        },
      };
      const modelsManager = { getModelByName: jest.fn(() => parentModel) };
      init((context) => context
        .addInstance('configStore', configStore)
        .addInstance('modelsManager', modelsManager));

      const ActualRecordsGetter = jest.requireActual('../../src/services/exposed/records-getter');
      RecordsGetter.mockImplementationOnce((...args) => new ActualRecordsGetter(...args));

      const next = jest.fn();
      const req = {
        query: { timezone: 'Europe/Paris' },
        user,
        body: {
          data: {
            attributes: {
              all_records: true,
              parent_collection_name: 'authors',
              parent_collection_id: '42',
              parent_association_name: 'books',
            },
          },
        },
      };

      const subject = new Resources({}, model, inject());
      await subject.removeMany(req, {}, next);

      expect(next).toHaveBeenCalledWith(new NotFoundError('The authors #42 does not exist.'));
      expect(configStore.Implementation.ResourcesGetter).toHaveBeenCalledWith(
        parentModel,
        {},
        { filters: JSON.stringify({ field: 'id', operator: 'in', value: ['42'] }), timezone: 'Europe/Paris' },
        user,
      );
      expect(configStore.Implementation.HasManyGetter).not.toHaveBeenCalled();
      expect(configStore.Implementation.ResourcesRemover).not.toHaveBeenCalled();
    });

    it('should forward the error of a selection it cannot read, removing nothing', async () => {
      const model = { name: 'book' };
      const configStore = {
        Implementation: {
          getModelName: jest.fn(() => 'books'),
          ResourcesRemover: jest.fn(),
        },
      };
      init((context) => context.addInstance('configStore', configStore));

      const error = new Error('The authors #42 does not exist.');
      jest.spyOn(RecordsGetter.prototype, 'getIdsFromRequest').mockRejectedValue(error);

      const next = jest.fn();
      const req = { query: { timezone: 'Europe/Paris' }, user: { renderingId: 1 } };

      const subject = new Resources({}, model, inject());
      await subject.removeMany(req, {}, next);

      expect(next).toHaveBeenCalledWith(error);
      expect(configStore.Implementation.ResourcesRemover).not.toHaveBeenCalled();
    });
  });

  describe('when a handler fails', () => {
    const model = { name: 'book' };
    const req = {
      params: { recordId: '1' },
      query: { timezone: 'Europe/Paris' },
      user: { renderingId: 1 },
      body: {},
    };

    function setupResources(implementation) {
      init((context) => context.addInstance('configStore', {
        Implementation: { getModelName: jest.fn(() => 'books'), ...implementation },
        lianaOptions: {},
      }));
      return new Resources({}, model, inject());
    }

    it('hands the error of the csv export to next', async () => {
      const error = new Error('exporter unavailable');
      const subject = setupResources({ ResourcesExporter: jest.fn(() => { throw error; }) });
      const next = jest.fn();

      await subject.exportCSV(req, {}, next);

      expect(next).toHaveBeenCalledOnceWith(error);
    });

    it('hands the error of a failed csv export to next', async () => {
      const error = new Error('export failed');
      const subject = setupResources({
        ResourcesExporter: jest.fn(() => ({ perform: () => Promise.reject(error) })),
      });
      const next = jest.fn();
      const response = { setHeader: jest.fn(), write: jest.fn() };

      await subject.exportCSV({
        ...req,
        query: { filename: 'books', header: 'id', fields: { books: 'id' } },
      }, response, next);

      expect(next).toHaveBeenCalledOnceWith(error);
    });

    it('hands the error of the record removal to next', async () => {
      const error = new Error('remover unavailable');
      const subject = setupResources({ ResourceRemover: jest.fn(() => { throw error; }) });
      const next = jest.fn();

      await subject.remove(req, {}, next);

      expect(next).toHaveBeenCalledOnceWith(error);
    });

    it('hands the error of a record update it cannot read to next', async () => {
      const error = new Error('body unreadable');
      const subject = setupResources({ ResourceUpdater: jest.fn() });
      ResourceDeserializer.mockImplementation(function FailingDeserializer() {
        this.perform = () => Promise.reject(error);
      });
      const next = jest.fn();

      await subject.update(req, {}, next);

      expect(next).toHaveBeenCalledOnceWith(error);
    });

    it('hands the error of a record update that fails to save to next', async () => {
      const error = new Error('update failed');
      const subject = setupResources({
        ResourceUpdater: jest.fn(() => ({ perform: () => Promise.reject(error) })),
      });
      ResourceDeserializer.mockImplementation(function Deserializer() {
        this.perform = () => Promise.resolve({ id: 1 });
      });
      const next = jest.fn();

      await subject.update(req, {}, next);

      expect(next).toHaveBeenCalledOnceWith(error);
    });
  });
});
