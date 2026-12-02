const { init } = require('@forestadmin/context');
const Associations = require('../../src/routes/associations');
const Schemas = require('../../src/generators/schemas');
const auth = require('../../src/services/auth');
const { default: ForbiddenError } = require('../../src/utils/errors/forbidden-error');

jest.mock('../../src/deserializers/resource');

const ResourceDeserializer = require('../../src/deserializers/resource');

const user = { id: 1, renderingId: 2, email: 'user@forestadmin.com' };
const ownersPath = '/forest/owners/:recordId/relationships';

function findRoute(routeRegistrar, routePath) {
  const route = routeRegistrar.mock.calls.find(([registeredPath]) => registeredPath === routePath);
  if (!route) throw new Error(`No route registered at ${routePath}`);
  return route.slice(1);
}

// Runs the handlers the way express does, stopping at the first error or response.
function runRoute(handlers, request) {
  return new Promise((resolve) => {
    const response = {
      status: jest.fn((httpStatus) => ({
        send: (body) => resolve({ httpStatus, body }),
      })),
      send: (body) => resolve({ httpStatus: 200, body }),
    };

    const runFrom = (index) => {
      if (index >= handlers.length) return resolve({ reachedEnd: true });
      return Promise.resolve(handlers[index](request, response, (error) => {
        if (error) return resolve({ error });
        return runFrom(index + 1);
      })).catch((thrown) => resolve({ thrown }));
    };

    runFrom(0);
  });
}

function idsOfFilter(filters) {
  const filter = JSON.parse(filters);
  if (filter.operator === 'in') return filter.value;
  return filter.conditions.map((condition) => condition.conditions
    .map((part) => part.value).join('|'));
}

function setupAssociations({
  editable = ['owners', 'cars', 'passports'],
  deletable = ['owners', 'cars', 'passports'],
  inScope = {
    owners: ['42'],
    cars: ['7', '8'],
    passports: ['5'],
  },
  ownersSchema = {},
} = {}) {
  Schemas.schemas = {
    owners: {
      name: 'owners',
      primaryKeys: ['id'],
      fields: [
        { field: 'id', type: 'Number' },
        { field: 'cars', type: ['Number'], reference: 'cars.id' },
        { field: 'addresses', type: [{ fields: [{ field: 'city', type: 'String' }] }] },
        {
          field: 'company', type: 'Number', reference: 'companies.id', relationship: 'BelongsTo',
        },
        {
          field: 'passport', type: 'Number', reference: 'passports.id', relationship: 'HasOne',
        },
      ],
      ...ownersSchema,
    },
    cars: { name: 'cars', primaryKeys: ['id'], fields: [{ field: 'id', type: 'Number' }] },
    companies: { name: 'companies', primaryKeys: ['id'], fields: [{ field: 'id', type: 'Number' }] },
    passports: { name: 'passports', primaryKeys: ['id'], fields: [{ field: 'id', type: 'Number' }] },
  };

  const models = ['owners', 'cars', 'companies', 'passports'].map((name) => ({ name }));
  const modelsManager = {
    getModels: () => models,
    getModelByName: (name) => models.find((model) => model.name === name),
  };

  const assertCanEdit = jest.fn(async (_user, collectionName) => {
    if (!editable.includes(collectionName)) throw new ForbiddenError();
  });
  const assertCanDelete = jest.fn(async (_user, collectionName) => {
    if (!deletable.includes(collectionName)) throw new ForbiddenError();
  });
  const authorizationService = {
    assertCanEdit,
    assertCanDelete,
    assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
  };

  const countedFilters = [];
  const services = {
    HasManyAssociator: jest.fn(() => ({ perform: () => Promise.resolve() })),
    HasManyDissociator: jest.fn(() => ({ perform: () => Promise.resolve() })),
    BelongsToUpdater: jest.fn(() => ({ perform: () => Promise.resolve() })),
    EmbeddedDocumentUpdater: jest.fn(() => ({ perform: () => Promise.resolve() })),
  };
  const Implementation = {
    getModelName: (model) => model.name,
    ResourcesGetter: jest.fn((model, _opts, params) => ({
      count: async () => {
        countedFilters.push({ collection: model.name, filters: params.filters });
        const ids = idsOfFilter(params.filters).map(String);
        return ids.filter((id) => inScope[model.name].includes(id)).length;
      },
    })),
    ...services,
  };

  init((context) => context
    .addInstance('modelsManager', modelsManager)
    .addInstance('authorizationService', authorizationService)
    .addInstance('actionAuthorizationService', {})
    .addInstance('configStore', { Implementation, lianaOptions: {} })
    .addInstance('logger', { warn: jest.fn(), error: jest.fn() }));

  jest.spyOn(auth, 'ensureAuthenticated').mockImplementation((request, response, next) => next());
  ResourceDeserializer.mockImplementation(function Deserializer(_impl, _model, body) {
    this.perform = () => Promise.resolve({ ...body.data.attributes });
  });

  const app = {
    get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn(),
  };
  new Associations(app, models[0], Implementation, {}, {}).perform();

  return {
    app, assertCanEdit, assertCanDelete, countedFilters, services,
  };
}

const request = ({
  route, recordId = '42', query = {}, body = {}, params = {},
}) => ({
  route: { path: route },
  params: { recordId, ...params },
  query: { timezone: 'Europe/Paris', ...query },
  body,
  user,
});

describe('routes > associations > writes', () => {
  describe('associate (has-many)', () => {
    const route = `${ownersPath}/cars`;
    const body = { data: [{ id: '7', type: 'cars' }, { id: '8', type: 'cars' }] };

    it('associates when the role can edit both collections and every record is in scope', async () => {
      expect.assertions(3);
      const { app, services, countedFilters } = setupAssociations();

      const result = await runRoute(findRoute(app.post, route), request({ route, body }));

      expect(result).toStrictEqual({ httpStatus: 204, body: undefined });
      expect(services.HasManyAssociator).toHaveBeenCalledOnce();
      expect(countedFilters).toStrictEqual([
        { collection: 'owners', filters: JSON.stringify({ field: 'id', operator: 'in', value: ['42'] }) },
        { collection: 'cars', filters: JSON.stringify({ field: 'id', operator: 'in', value: ['7', '8'] }) },
      ]);
    });

    it('associates when the role can edit the associated collection but not the parent one', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations({ editable: ['cars'] });

      const result = await runRoute(findRoute(app.post, route), request({ route, body }));

      expect(result.httpStatus).toBe(204);
      expect(services.HasManyAssociator).toHaveBeenCalledOnce();
    });

    it('answers 403 when the role cannot edit the associated collection', async () => {
      expect.assertions(3);
      const { app, services, assertCanEdit } = setupAssociations({ editable: ['owners', 'passports'] });

      const result = await runRoute(findRoute(app.post, route), request({ route, body }));

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(assertCanEdit).toHaveBeenCalledWith(user, 'cars');
      expect(services.HasManyAssociator).not.toHaveBeenCalled();
    });

    it('answers 404 when the parent record is outside the scope', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, recordId: '43', body }),
      );

      expect(result.error.status).toBe(404);
      expect(services.HasManyAssociator).not.toHaveBeenCalled();
    });

    it('answers 403 when one associated record is outside the scope', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, body: { data: [{ id: '7' }, { id: '9' }] } }),
      );

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(services.HasManyAssociator).not.toHaveBeenCalled();
    });

    it('counts a repeated associated id once', async () => {
      expect.assertions(3);
      const { app, services, countedFilters } = setupAssociations();

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, body: { data: [{ id: '7' }, { id: '7' }] } }),
      );

      expect(result.httpStatus).toBe(204);
      expect(countedFilters[1]).toStrictEqual({
        collection: 'cars',
        filters: JSON.stringify({ field: 'id', operator: 'in', value: ['7'] }),
      });
      expect(services.HasManyAssociator).toHaveBeenCalledOnce();
    });

    it.each([
      ['no body', undefined],
      ['data that is not an array', { data: { id: '7' } }],
      ['an id that is an object', { data: [{ id: { $gt: '' } }] }],
    ])('answers 403 on %s', async (_label, invalidBody) => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, body: invalidBody }),
      );

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(services.HasManyAssociator).not.toHaveBeenCalled();
    });
    it('associates nothing without counting on an empty data', async () => {
      expect.assertions(2);
      const { app, countedFilters } = setupAssociations();

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, body: { data: [] } }),
      );

      expect(result.httpStatus).toBe(204);
      expect(countedFilters.map(({ collection }) => collection)).toStrictEqual(['owners']);
    });
  });

  describe('dissociate (has-many)', () => {
    const route = `${ownersPath}/cars`;
    const legacyBody = { data: [{ id: '7', type: 'cars' }] };
    const idsBody = { data: { attributes: { ids: ['7', '8'], collection_name: 'cars' } } };

    it('dissociates when the role can edit the associated collection and every record is in scope', async () => {
      expect.assertions(3);
      const { app, services, assertCanDelete } = setupAssociations();

      const result = await runRoute(
        findRoute(app.delete, route),
        request({ route, body: idsBody }),
      );

      expect(result).toStrictEqual({ httpStatus: 204, body: undefined });
      expect(services.HasManyDissociator).toHaveBeenCalledOnce();
      expect(assertCanDelete).not.toHaveBeenCalled();
    });

    it('answers 403 when the role cannot edit the associated collection', async () => {
      expect.assertions(3);
      const { app, services, assertCanEdit } = setupAssociations({ editable: ['owners'] });

      const result = await runRoute(
        findRoute(app.delete, route),
        request({ route, body: legacyBody }),
      );

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(assertCanEdit).toHaveBeenCalledWith(user, 'cars');
      expect(services.HasManyDissociator).not.toHaveBeenCalled();
    });

    it('dissociates when the role can edit the associated collection but not the parent one', async () => {
      expect.assertions(1);
      const { app } = setupAssociations({ editable: ['cars'] });

      const result = await runRoute(
        findRoute(app.delete, route),
        request({ route, body: legacyBody }),
      );

      expect(result.httpStatus).toBe(204);
    });

    it('answers 404 when the parent record is outside the scope', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.delete, route),
        request({ route, recordId: '43', body: legacyBody }),
      );

      expect(result.error.status).toBe(404);
      expect(services.HasManyDissociator).not.toHaveBeenCalled();
    });

    it.each([
      ['a legacy body', { data: [{ id: '9' }] }],
      ['selected ids', { data: { attributes: { ids: ['7', '9'] } } }],
    ])('answers 403 when a record of %s is outside the scope', async (_label, outOfScopeBody) => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.delete, route),
        request({ route, body: outOfScopeBody }),
      );

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(services.HasManyDissociator).not.toHaveBeenCalled();
    });

    it('does not count a select-all, which the scoped related list resolves', async () => {
      expect.assertions(2);
      const { app, countedFilters } = setupAssociations();

      const result = await runRoute(
        findRoute(app.delete, route),
        request({ route, body: { data: { attributes: { all_records: true } } } }),
      );

      expect(result.error).toBeUndefined();
      expect(countedFilters.map(({ collection }) => collection)).toStrictEqual(['owners']);
    });

    describe('with delete', () => {
      it.each(['true', '0', 'false'])('answers 403 when the role cannot delete the associated collection (delete=%s)', async (deleteFlag) => {
        expect.assertions(3);
        const { app, services, assertCanDelete } = setupAssociations({ deletable: ['owners'] });

        const result = await runRoute(
          findRoute(app.delete, route),
          request({ route, query: { delete: deleteFlag }, body: legacyBody }),
        );

        expect(result.error).toBeInstanceOf(ForbiddenError);
        expect(assertCanDelete).toHaveBeenCalledWith(user, 'cars');
        expect(services.HasManyDissociator).not.toHaveBeenCalled();
      });

      it('answers 403 and deletes nothing when a record is outside the associated scope', async () => {
        expect.assertions(2);
        const { app, services } = setupAssociations();

        const result = await runRoute(
          findRoute(app.delete, route),
          request({ route, query: { delete: 'true' }, body: { data: [{ id: '7' }, { id: '9' }] } }),
        );

        expect(result.error).toBeInstanceOf(ForbiddenError);
        expect(services.HasManyDissociator).not.toHaveBeenCalled();
      });

      it('deletes when the role can delete the associated collection and the records are in scope', async () => {
        expect.assertions(2);
        const { app, services } = setupAssociations();

        const result = await runRoute(
          findRoute(app.delete, route),
          request({ route, query: { delete: 'true' }, body: legacyBody }),
        );

        expect(result.httpStatus).toBe(204);
        expect(services.HasManyDissociator).toHaveBeenCalledOnce();
      });
    });
  });

  describe('belongs-to update', () => {
    const route = `${ownersPath}/company`;

    it('updates when the role can edit the parent and the parent is in scope', async () => {
      expect.assertions(3);
      const { app, services, countedFilters } = setupAssociations();

      const result = await runRoute(
        findRoute(app.put, route),
        request({ route, body: { data: { id: '3', type: 'companies' } } }),
      );

      expect(result.httpStatus).toBe(204);
      expect(services.BelongsToUpdater).toHaveBeenCalledOnce();
      expect(countedFilters.map(({ collection }) => collection)).toStrictEqual(['owners']);
    });

    it('answers 403 when the role cannot edit the parent collection', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations({ editable: ['cars'] });

      const result = await runRoute(
        findRoute(app.put, route),
        request({ route, body: { data: { id: '3' } } }),
      );

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(services.BelongsToUpdater).not.toHaveBeenCalled();
    });

    it('answers 404 when the parent record is outside the scope', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.put, route),
        request({ route, recordId: '43', body: { data: null } }),
      );

      expect(result.error.status).toBe(404);
      expect(services.BelongsToUpdater).not.toHaveBeenCalled();
    });

    describe('of a has-one relationship', () => {
      const hasOneRoute = `${ownersPath}/passport`;

      it('answers 403 when the role cannot edit the linked collection', async () => {
        expect.assertions(3);
        const { app, services, assertCanEdit } = setupAssociations({ editable: ['owners', 'cars'] });

        const result = await runRoute(
          findRoute(app.put, hasOneRoute),
          request({ route: hasOneRoute, body: { data: { id: '5' } } }),
        );

        expect(result.error).toBeInstanceOf(ForbiddenError);
        expect(assertCanEdit).toHaveBeenCalledWith(user, 'passports');
        expect(services.BelongsToUpdater).not.toHaveBeenCalled();
      });

      it('answers 403 when the linked record is outside its scope', async () => {
        expect.assertions(2);
        const { app, services } = setupAssociations();

        const result = await runRoute(
          findRoute(app.put, hasOneRoute),
          request({ route: hasOneRoute, body: { data: { id: '6' } } }),
        );

        expect(result.error).toBeInstanceOf(ForbiddenError);
        expect(services.BelongsToUpdater).not.toHaveBeenCalled();
      });

      it('links when the role can edit the linked collection but not the parent one', async () => {
        expect.assertions(2);
        const { app, services } = setupAssociations({ editable: ['passports'] });

        const result = await runRoute(
          findRoute(app.put, hasOneRoute),
          request({ route: hasOneRoute, body: { data: { id: '5' } } }),
        );

        expect(result.httpStatus).toBe(204);
        expect(services.BelongsToUpdater).toHaveBeenCalledOnce();
      });

      it('unlinks without counting a linked record', async () => {
        expect.assertions(2);
        const { app, countedFilters } = setupAssociations();

        const result = await runRoute(
          findRoute(app.put, hasOneRoute),
          request({ route: hasOneRoute, body: { data: null } }),
        );

        expect(result.httpStatus).toBe(204);
        expect(countedFilters.map(({ collection }) => collection)).toStrictEqual(['owners']);
      });
    });
  });

  describe('embedded document update', () => {
    const route = `${ownersPath}/addresses/:recordIndex`;
    const body = { data: { attributes: { city: 'Paris' } } };

    it('updates when the role can edit the parent and the parent is in scope', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.put, route),
        request({ route, body, params: { recordIndex: '0' } }),
      );

      expect(result.httpStatus).toBe(204);
      expect(services.EmbeddedDocumentUpdater).toHaveBeenCalledOnce();
    });

    it('answers 403 when the role cannot edit the parent collection', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations({ editable: [] });

      const result = await runRoute(
        findRoute(app.put, route),
        request({ route, body, params: { recordIndex: '0' } }),
      );

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(services.EmbeddedDocumentUpdater).not.toHaveBeenCalled();
    });

    it('answers 404 when the parent record is outside the scope', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.put, route),
        request({
          route, recordId: '43', body, params: { recordIndex: '0' },
        }),
      );

      expect(result.error.status).toBe(404);
      expect(services.EmbeddedDocumentUpdater).not.toHaveBeenCalled();
    });
  });

  describe('on a smart collection', () => {
    it('checks the permissions but counts no record', async () => {
      expect.assertions(3);
      const route = `${ownersPath}/cars`;
      const { app, countedFilters, assertCanEdit } = setupAssociations({
        ownersSchema: { isVirtual: true },
      });

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, recordId: '43', body: { data: [{ id: '7' }] } }),
      );

      expect(result.httpStatus).toBe(204);
      expect(assertCanEdit).toHaveBeenCalledWith(user, 'cars');
      expect(countedFilters.map(({ collection }) => collection)).toStrictEqual(['cars']);
    });
  });

  describe('with a composite primary key', () => {
    it('counts the packed parent id on each key', async () => {
      expect.assertions(2);
      const route = `${ownersPath}/cars`;
      const { app, countedFilters } = setupAssociations({
        ownersSchema: { primaryKeys: ['id', 'region'] },
        inScope: { owners: ['42|eu'], cars: ['7'] },
      });

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, recordId: '42|eu', body: { data: [{ id: '7' }] } }),
      );

      expect(result.httpStatus).toBe(204);
      expect(countedFilters[0]).toStrictEqual({
        collection: 'owners',
        filters: JSON.stringify({
          aggregator: 'or',
          conditions: [{
            aggregator: 'and',
            conditions: [
              { field: 'id', operator: 'equal', value: '42' },
              { field: 'region', operator: 'equal', value: 'eu' },
            ],
          }],
        }),
      });
    });
  });
});
