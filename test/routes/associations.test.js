const { init } = require('@forestadmin/context');
const Associations = require('../../src/routes/associations');
const Schemas = require('../../src/generators/schemas');
const auth = require('../../src/services/auth');
const { default: ForbiddenError } = require('../../src/utils/errors/forbidden-error');
const { default: NotFoundError } = require('../../src/utils/errors/not-found-error');

jest.mock('../../src/serializers/resource');

const ResourceSerializer = require('../../src/serializers/resource');

const user = { id: 1, renderingId: 2, email: 'user@forestadmin.com' };
const segmentQuery = 'select id from cars';
// The field name differs from the related collection's, so a check on the wrong one fails.
const relatedPath = '/forest/owners/:recordId/relationships/vehicles';

const buildRequest = ({ query = {}, body } = {}) => ({
  route: { path: relatedPath },
  params: { recordId: '42' },
  query,
  body,
  user,
});

function executeMiddleware(middleware, request) {
  return new Promise((resolve) => {
    middleware(request, {}, (error) => resolve(error));
  });
}

function findRoute(routeRegistrar, routePath) {
  return routeRegistrar.mock.calls.find(([registeredPath]) => registeredPath === routePath);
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

function setupAssociations({
  canExecuteSegmentQuery = true, canBrowse = true, canExport = true, ownersInScope = ['42'],
} = {}) {
  Schemas.schemas = {
    owners: {
      name: 'owners',
      primaryKeys: ['id'],
      fields: [
        { field: 'id', type: 'Number' },
        { field: 'vehicles', type: ['Number'], reference: 'cars.id' },
      ],
    },
    cars: { name: 'cars', primaryKeys: ['id'] },
  };

  const assertCanExecuteSegmentQuery = jest.fn(() => (canExecuteSegmentQuery
    ? Promise.resolve()
    : Promise.reject(new ForbiddenError())));

  const allowedIf = (allowed) => jest.fn(() => (allowed
    ? Promise.resolve()
    : Promise.reject(new ForbiddenError())));
  const assertCanBrowse = allowedIf(canBrowse);
  const assertCanExport = allowedIf(canExport);

  const carsModel = { name: 'cars' };
  const ownersModel = { name: 'owners' };
  const serializedRecords = { data: [{ id: '7', type: 'cars' }] };

  const counts = [];
  const Implementation = {
    getModelName: jest.fn((model) => model.name),
    HasManyGetter: jest.fn(() => ({ perform: () => Promise.resolve([[], null]) })),
    HasManyDissociator: jest.fn(() => ({ perform: () => Promise.resolve() })),
    ResourcesExporter: jest.fn(),
    // Counts the owners an id filter names within the user's scope on owners.
    ResourcesGetter: jest.fn((model, _opts, params) => ({
      count: async () => {
        counts.push({ collection: model.name, filters: JSON.parse(params.filters) });
        const { value } = JSON.parse(params.filters);
        return [].concat(value).map(String).filter((id) => ownersInScope.includes(id)).length;
      },
    })),
  };

  const app = {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  };

  init((context) => context
    .addInstance('modelsManager', {
      getModels: () => [carsModel],
      getModelByName: (name) => [carsModel, ownersModel].find((m) => m.name === name),
    })
    .addInstance('configStore', { Implementation, lianaOptions: {} })
    .addInstance('authorizationService', {
      assertCanExecuteSegmentQuery, assertCanBrowse, assertCanExport,
    })
    .addInstance('actionAuthorizationService', {})
    .addInstance('logger', { warn: jest.fn(), error: jest.fn() }));

  ResourceSerializer.mockImplementation(function Serializer() {
    this.perform = () => Promise.resolve(serializedRecords);
  });

  jest.spyOn(auth, 'ensureAuthenticated').mockImplementation((request, response, next) => next());

  new Associations(app, ownersModel, Implementation, {}, {}).perform();

  return {
    app,
    assertCanExecuteSegmentQuery,
    assertCanBrowse,
    assertCanExport,
    Implementation,
    carsModel,
    ownersModel,
    serializedRecords,
    counts,
  };
}

describe('routes > associations', () => {
  describe('has-many related routes', () => {
    it('registers the segment query middleware on the csv, list, count and delete routes', () => {
      expect.assertions(9);

      const { app } = setupAssociations();

      expect(app.get).toHaveBeenCalledTimes(3);
      expect(findRoute(app.get, `${relatedPath}.csv`)).toHaveLength(7);
      expect(findRoute(app.get, relatedPath)).toHaveLength(6);
      expect(findRoute(app.get, `${relatedPath}/count`)).toHaveLength(6);
      expect(findRoute(app.delete, relatedPath)).toHaveLength(7);
      expect(app.delete).toHaveBeenCalledTimes(1);
      expect(findRoute(app.post, relatedPath)).toHaveLength(7);
      expect(findRoute(app.put, `${relatedPath}/:recordIndex`)).toHaveLength(5);
      expect(typeof findRoute(app.get, relatedPath).at(-3)).toBe('function');
    });

    it('checks the segment query permission of the related collection on the list route', async () => {
      expect.assertions(2);

      const { app, assertCanExecuteSegmentQuery } = setupAssociations();
      const segmentQueryMiddleware = findRoute(app.get, relatedPath).at(-3);

      const error = await executeMiddleware(
        segmentQueryMiddleware,
        buildRequest({ query: { segmentQuery } }),
      );

      expect(error).toBeUndefined();
      expect(assertCanExecuteSegmentQuery).toHaveBeenCalledOnceWith(user, 'cars', segmentQuery);
    });

    it('refuses the list route with a 403 before the getter is built', async () => {
      expect.assertions(3);

      const { app, Implementation } = setupAssociations({ canExecuteSegmentQuery: false });
      const segmentQueryMiddleware = findRoute(app.get, relatedPath).at(-3);

      const error = await executeMiddleware(
        segmentQueryMiddleware,
        buildRequest({ query: { segmentQuery } }),
      );

      expect(error).toBeInstanceOf(ForbiddenError);
      expect(error.status).toBe(403);
      expect(Implementation.HasManyGetter).not.toHaveBeenCalled();
    });

    it('checks the segment query permission of the related collection on the count route', async () => {
      expect.assertions(2);

      const { app, assertCanExecuteSegmentQuery } = setupAssociations();
      const segmentQueryMiddleware = findRoute(app.get, `${relatedPath}/count`).at(-3);

      const error = await executeMiddleware(
        segmentQueryMiddleware,
        buildRequest({ query: { segmentQuery } }),
      );

      expect(error).toBeUndefined();
      expect(assertCanExecuteSegmentQuery).toHaveBeenCalledOnceWith(user, 'cars', segmentQuery);
    });

    it('refuses the csv export route with a 403 when the segment is not allowed', async () => {
      expect.assertions(2);

      const { app, assertCanExecuteSegmentQuery } = setupAssociations(
        { canExecuteSegmentQuery: false },
      );
      const segmentQueryMiddleware = findRoute(app.get, `${relatedPath}.csv`).at(-3);

      const error = await executeMiddleware(
        segmentQueryMiddleware,
        buildRequest({ query: { segmentQuery } }),
      );

      expect(error).toBeInstanceOf(ForbiddenError);
      expect(assertCanExecuteSegmentQuery).toHaveBeenCalledOnceWith(user, 'cars', segmentQuery);
    });

    it('checks the segment query permission of the related collection on the dissociate route', async () => {
      expect.assertions(2);

      const { app, assertCanExecuteSegmentQuery } = setupAssociations();
      const segmentQueryMiddleware = findRoute(app.delete, relatedPath)[2];

      const error = await executeMiddleware(
        segmentQueryMiddleware,
        buildRequest({
          body: {
            data: {
              attributes: {
                all_records: true,
                all_records_subset_query: { segmentQuery },
              },
            },
          },
        }),
      );

      expect(error).toBeUndefined();
      expect(assertCanExecuteSegmentQuery).toHaveBeenCalledOnceWith(user, 'cars', segmentQuery);
    });

    it('refuses the dissociate route with a 403 before the dissociator is built', async () => {
      expect.assertions(3);

      const { app, Implementation } = setupAssociations({ canExecuteSegmentQuery: false });
      const segmentQueryMiddleware = findRoute(app.delete, relatedPath)[2];

      const error = await executeMiddleware(
        segmentQueryMiddleware,
        buildRequest({
          body: {
            data: {
              attributes: {
                all_records: true,
                all_records_subset_query: { segmentQuery },
              },
            },
          },
        }),
      );

      expect(error).toBeInstanceOf(ForbiddenError);
      expect(error.status).toBe(403);
      expect(Implementation.HasManyDissociator).not.toHaveBeenCalled();
    });

    it('reaches the list handler when the segment is allowed', async () => {
      expect.assertions(3);

      const {
        app, Implementation, carsModel, ownersModel, serializedRecords,
      } = setupAssociations();
      const [
        , authMiddleware, browseMiddleware, segmentQueryMiddleware, parentScopeMiddleware,
        listHandler,
      ] = findRoute(app.get, relatedPath);
      const request = buildRequest({ query: { segmentQuery } });
      const response = { send: jest.fn() };

      await new Promise((resolve) => { authMiddleware(request, response, resolve); });
      await new Promise((resolve) => { browseMiddleware(request, response, resolve); });
      await new Promise((resolve) => { segmentQueryMiddleware(request, response, resolve); });
      await new Promise((resolve) => { parentScopeMiddleware(request, response, resolve); });
      await listHandler(request, response, jest.fn());

      expect(Implementation.HasManyGetter).toHaveBeenCalledOnce();
      expect(Implementation.HasManyGetter).toHaveBeenCalledWith(
        ownersModel,
        carsModel,
        {},
        expect.objectContaining({ recordId: '42', associationName: 'vehicles', segmentQuery }),
        user,
      );
      expect(response.send).toHaveBeenCalledOnceWith(serializedRecords);
    });
  });
  describe('has-many related reads', () => {
    const readRoutes = [
      ['csv', `${relatedPath}.csv`],
      ['list', relatedPath],
      ['count', `${relatedPath}/count`],
    ];

    it.each(readRoutes)('answers 403 on the related %s route when the role cannot browse the related collection', async (_label, routePath) => {
      expect.assertions(3);
      const { app, assertCanBrowse } = setupAssociations({ canBrowse: false });

      const result = await runGuards(findRoute(app.get, routePath), buildRequest());

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(result.error.status).toBe(403);
      expect(assertCanBrowse).toHaveBeenCalledWith(user, 'cars', null);
    });

    it('answers 403 on the related csv route when the role cannot export the related collection', async () => {
      expect.assertions(3);
      const { app, assertCanExport } = setupAssociations({ canExport: false });

      const result = await runGuards(findRoute(app.get, `${relatedPath}.csv`), buildRequest());

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(result.error.status).toBe(403);
      expect(assertCanExport).toHaveBeenCalledWith(user, 'cars');
    });

    it('reaches the related csv handler when the role can browse and export the related collection', async () => {
      expect.assertions(3);
      const { app, assertCanBrowse, assertCanExport } = setupAssociations();

      const result = await runGuards(findRoute(app.get, `${relatedPath}.csv`), buildRequest());

      expect(result).toStrictEqual({ passed: true });
      expect(assertCanBrowse).toHaveBeenCalledWith(user, 'cars', null);
      expect(assertCanExport).toHaveBeenCalledWith(user, 'cars');
    });

    it.each(readRoutes.slice(1))('reaches the related %s handler with browse alone on the related collection', async (_label, routePath) => {
      expect.assertions(3);
      const { app, assertCanBrowse, assertCanExport } = setupAssociations({ canExport: false });

      const result = await runGuards(findRoute(app.get, routePath), buildRequest());

      expect(result).toStrictEqual({ passed: true });
      expect(assertCanBrowse).toHaveBeenCalledWith(user, 'cars', null);
      expect(assertCanExport).not.toHaveBeenCalled();
    });

    it.each(readRoutes)('answers 404 on the related %s route when the parent record is outside the scope', async (_label, routePath) => {
      expect.assertions(3);
      const { app, counts } = setupAssociations({ ownersInScope: ['43'] });

      const result = await runGuards(findRoute(app.get, routePath), buildRequest());

      expect(result.error).toBeInstanceOf(NotFoundError);
      expect(result.error.status).toBe(404);
      expect(counts).toStrictEqual([
        { collection: 'owners', filters: { field: 'id', operator: 'in', value: ['42'] } },
      ]);
    });

    it.each(readRoutes)('reaches the related %s handler when the parent record is in the scope', async (_label, routePath) => {
      expect.assertions(2);
      const { app, counts } = setupAssociations({ ownersInScope: ['42'] });

      const result = await runGuards(findRoute(app.get, routePath), buildRequest());

      expect(result).toStrictEqual({ passed: true });
      expect(counts).toStrictEqual([
        { collection: 'owners', filters: { field: 'id', operator: 'in', value: ['42'] } },
      ]);
    });

    it.each(readRoutes)('answers 403 on the related %s route before reading the parent record when the role cannot browse', async (_label, routePath) => {
      expect.assertions(2);
      const { app, counts } = setupAssociations({ canBrowse: false, ownersInScope: [] });

      const result = await runGuards(findRoute(app.get, routePath), buildRequest());

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(counts).toStrictEqual([]);
    });

    it.each(readRoutes)('reaches the related %s handler without reading a virtual parent collection', async (_label, routePath) => {
      expect.assertions(2);
      const { app, counts } = setupAssociations({ ownersInScope: [] });
      Schemas.schemas.owners.isVirtual = true;

      const result = await runGuards(findRoute(app.get, routePath), buildRequest());

      expect(result).toStrictEqual({ passed: true });
      expect(counts).toStrictEqual([]);
    });
  });

  describe('has-many related csv export', () => {
    it('hands the error to next when the exporter cannot be built', async () => {
      const { app, Implementation } = setupAssociations();
      const error = new Error('exporter unavailable');
      jest.spyOn(Implementation, 'ResourcesExporter').mockImplementation(() => { throw error; });
      const next = jest.fn();

      await findRoute(app.get, `${relatedPath}.csv`).at(-1)(buildRequest(), {}, next);

      expect(next).toHaveBeenCalledOnceWith(error);
    });

    it('hands the error to next when the export fails', async () => {
      const { app, Implementation } = setupAssociations();
      const error = new Error('export failed');
      Implementation.ResourcesExporter.mockImplementation(() => ({
        perform: () => Promise.reject(error),
      }));
      const next = jest.fn();
      const response = { setHeader: jest.fn(), write: jest.fn() };
      const request = buildRequest({
        query: { filename: 'cars', header: 'id', fields: { cars: 'id' } },
      });

      await findRoute(app.get, `${relatedPath}.csv`).at(-1)(request, response, next);

      expect(next).toHaveBeenCalledOnceWith(error);
    });
  });
});
