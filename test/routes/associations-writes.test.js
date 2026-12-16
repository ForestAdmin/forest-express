const { init } = require('@forestadmin/context');
const Associations = require('../../src/routes/associations');
const Schemas = require('../../src/generators/schemas');
const auth = require('../../src/services/auth');
const { default: ForbiddenError } = require('../../src/utils/errors/forbidden-error');
const { default: NotFoundError } = require('../../src/utils/errors/not-found-error');
const { default: BadRequestError } = require('../../src/utils/errors/bad-request-error');

jest.mock('../../src/deserializers/resource');

const ResourceDeserializer = require('../../src/deserializers/resource');

const user = { id: 1, renderingId: 2, email: 'user@forestadmin.com' };
const ownersPath = '/forest/owners/:recordId/relationships';
const NO_CONTENT = { httpStatus: 204, body: undefined };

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

// Evaluates the filters the middlewares count with on in-memory records.
function matches(record, condition) {
  if (condition.aggregator === 'and') return condition.conditions.every((c) => matches(record, c));
  if (condition.aggregator === 'or') return condition.conditions.some((c) => matches(record, c));

  const value = record[condition.field.split(':')[0]] ?? null;
  switch (condition.operator) {
    case 'in': return condition.value.map(String).includes(String(value));
    case 'equal': return String(value) === String(condition.value);
    case 'not_equal': return String(value) !== String(condition.value);
    default: throw new Error(`Unexpected operator ${condition.operator}`);
  }
}

const defaultRecords = {
  owners: [{ id: '42' }, { id: '43' }],
  cars: [{ id: '7', owner: '42' }, { id: '8', owner: '42' }, { id: '9', owner: '42' }, { id: '11', owner: '43' }],
  companies: [{ id: '3' }],
  passports: [{ id: '5' }, { id: '6' }, { id: '10' }],
};

const defaultScope = {
  owners: ['42'], cars: ['7', '8', '11'], companies: ['3'], passports: ['5', '10'],
};

function setupAssociations({
  editable = ['owners', 'cars', 'passports'],
  deletable = ['owners', 'cars', 'passports'],
  records = defaultRecords,
  inScope = defaultScope,
  ownersSchema = {},
  passportsSchema = {},
  virtual = [],
  excluded = [],
  restrictsHasOneToScope = false,
} = {}) {
  const schema = (name, extra = {}) => ({
    name, primaryKeys: ['id'], fields: [{ field: 'id', type: 'Number' }], isVirtual: virtual.includes(name), ...extra,
  });
  Schemas.schemas = {
    owners: schema('owners', {
      fields: [
        { field: 'id', type: 'Number' },
        { field: 'cars', type: ['Number'], reference: 'cars.id' },
        { field: 'sponsors', type: ['Number'], reference: 'owners.id' },
        { field: 'addresses', type: [{ fields: [{ field: 'city', type: 'String' }] }] },
        {
          field: 'company', type: 'Number', reference: 'companies.id', relationship: 'BelongsTo',
        },
        {
          field: 'passport',
          type: 'Number',
          reference: 'passports.id',
          relationship: 'HasOne',
        },
      ],
      ...ownersSchema,
    }),
    cars: schema('cars'),
    companies: schema('companies'),
    passports: schema('passports', passportsSchema),
  };
  excluded.forEach((name) => delete Schemas.schemas[name]);

  const models = ['owners', 'cars', 'companies', 'passports']
    .filter((name) => !excluded.includes(name))
    .map((name) => ({ name }));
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
  const assertCanExecuteSegmentQuery = jest.fn().mockResolvedValue();
  const authorizationService = { assertCanEdit, assertCanDelete, assertCanExecuteSegmentQuery };

  const counts = [];
  const gets = [];
  const services = {
    HasManyAssociator: jest.fn(() => ({ perform: () => Promise.resolve() })),
    HasManyDissociator: jest.fn(() => ({ perform: () => Promise.resolve() })),
    BelongsToUpdater: jest.fn(() => ({ perform: () => Promise.resolve() })),
    EmbeddedDocumentUpdater: jest.fn(() => ({ perform: () => Promise.resolve() })),
  };
  if (restrictsHasOneToScope) services.BelongsToUpdater.restrictsHasOneToScope = true;
  const Implementation = {
    getModelName: (model) => model.name,
    // The record with its has-one linked record, unscoped on the linked collection like the ORMs.
    ResourceGetter: jest.fn((model, params, requester) => ({
      perform: async () => {
        gets.push({ collection: model.name, recordId: params.recordId, user: requester });
        if (!inScope[model.name].includes(params.recordId)) {
          throw Object.assign(new Error('Not found'), { status: 404 });
        }
        const record = records[model.name].find(({ id }) => id === params.recordId);
        const passport = records.passports.find(({ owner }) => owner === record.id) ?? null;

        return { ...record, passport };
      },
    })),
    ResourcesGetter: jest.fn((model, _opts, params, requester) => ({
      perform: async () => [records[model.name]
        .filter((record) => inScope[model.name].includes(record.id))],
      count: async () => {
        counts.push({ collection: model.name, filters: params.filters, user: requester });
        const { primaryKeys } = Schemas.schemas[model.name];
        const condition = JSON.parse(params.filters);

        return records[model.name]
          .filter((record) => matches(record, condition))
          .filter((record) => inScope[model.name]
            .includes(primaryKeys.map((key) => record[key] ?? 'null').join('|')))
          .length;
      },
    })),
    // The related records of a parent, scoped like the related list.
    HasManyGetter: jest.fn((parentModel, model, _opts, params) => ({
      perform: async () => [records[model.name]
        .filter((record) => parentModel.name === 'owners' && params.associationName === 'cars'
          && record.owner === params.recordId)
        .filter((record) => inScope[model.name].includes(record.id))],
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
    app,
    assertCanEdit,
    assertCanDelete,
    assertCanExecuteSegmentQuery,
    counts,
    gets,
    services,
    Implementation,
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

const relatedOf = {
  cars: 'cars', addresses: null, sponsors: 'owners', company: 'companies', passport: 'passports',
};
// The arguments a relationship service is built with, for a write on owner 42.
const writeOf = (associationName, body) => [
  { name: 'owners' },
  relatedOf[associationName] ? { name: relatedOf[associationName] } : undefined,
  {},
  expect.objectContaining({ recordId: '42', associationName }),
  body,
];
const countedCollections = (counts) => counts.map(({ collection }) => collection);
const countOf = (collection, ids) => ({
  collection, filters: JSON.stringify({ field: 'id', operator: 'in', value: ids }), user,
});

describe('routes > associations > writes', () => {
  describe('associate (has-many)', () => {
    const route = `${ownersPath}/cars`;
    const body = { data: [{ id: '7', type: 'cars' }, { id: '8', type: 'cars' }] };

    it('associates the records in scope with edit on the associated collection only', async () => {
      expect.assertions(3);
      const { app, services, counts } = setupAssociations({ editable: ['cars'] });

      const result = await runRoute(findRoute(app.post, route), request({ route, body }));

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.HasManyAssociator).toHaveBeenCalledWith(...writeOf('cars', body));
      expect(counts).toStrictEqual([
        countOf('owners', ['42']),
        countOf('cars', ['7', '8']),
      ]);
    });

    it('answers 400 and associates nothing when the selected ids are not a list', async () => {
      expect.assertions(3);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, body: { data: { attributes: { ids: '78' } } } }),
      );

      expect(result.error).toBeInstanceOf(BadRequestError);
      expect(result.error.status).toBe(400);
      expect(services.HasManyAssociator).not.toHaveBeenCalled();
    });

    it('answers 403 when the role cannot edit the associated collection', async () => {
      expect.assertions(3);
      const { app, services, assertCanEdit } = setupAssociations({ editable: ['owners'] });

      const result = await runRoute(findRoute(app.post, route), request({ route, body }));

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(assertCanEdit).toHaveBeenCalledWith(user, 'cars');
      expect(services.HasManyAssociator).not.toHaveBeenCalled();
    });

    it('checks the segment query on the associated collection', async () => {
      expect.assertions(3);
      const { app, services, assertCanExecuteSegmentQuery } = setupAssociations();
      assertCanExecuteSegmentQuery.mockRejectedValue(new ForbiddenError());

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, query: { segmentQuery: 'select id from cars' }, body }),
      );

      expect(assertCanExecuteSegmentQuery).toHaveBeenCalledWith(user, 'cars', 'select id from cars');
      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(services.HasManyAssociator).not.toHaveBeenCalled();
    });

    it('answers 404 when the parent record is outside the scope', async () => {
      expect.assertions(3);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, recordId: '43', body }),
      );

      expect(result.error).toBeInstanceOf(NotFoundError);
      expect(result.error.status).toBe(404);
      expect(services.HasManyAssociator).not.toHaveBeenCalled();
    });

    it('passes on a failure to count the associated records', async () => {
      expect.assertions(2);
      const failure = new Error('connection lost');
      const { app, services, Implementation } = setupAssociations();
      const scoped = Implementation.ResourcesGetter.getMockImplementation();
      // The parent record is counted first, then the associated records.
      Implementation.ResourcesGetter
        .mockImplementationOnce(scoped)
        .mockImplementationOnce(() => ({ count: () => Promise.reject(failure) }));

      const result = await runRoute(findRoute(app.post, route), request({ route, body }));

      expect(result.error).toBe(failure);
      expect(services.HasManyAssociator).not.toHaveBeenCalled();
    });

    it('counts once per half of a batch to find the records outside the scope', async () => {
      expect.assertions(2);
      const ids = ['1', '2', '3', '4', '5', '6', '7', '8'];
      const { app, services, counts } = setupAssociations({
        records: { ...defaultRecords, cars: ids.map((id) => ({ id })) },
        inScope: { ...defaultScope, cars: ids.slice(0, 7) },
      });

      await runRoute(
        findRoute(app.post, route),
        request({ route, body: { data: ids.map((id) => ({ id })) } }),
      );

      expect(services.HasManyAssociator).toHaveBeenCalledWith(...writeOf('cars', {
        data: ids.slice(0, 7).map((id) => ({ id })),
      }));
      expect(countedCollections(counts).filter((name) => name === 'cars')).toHaveLength(7);
    });

    it('associates an embedded document without counting it', async () => {
      expect.assertions(3);
      const embeddedRoute = `${ownersPath}/addresses`;
      const { app, services, counts } = setupAssociations();
      const embedded = { data: [{ city: 'Paris' }] };

      const result = await runRoute(
        findRoute(app.post, embeddedRoute),
        request({ route: embeddedRoute, body: embedded }),
      );

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.HasManyAssociator).toHaveBeenCalledWith(...writeOf('addresses', embedded));
      expect(countedCollections(counts)).toStrictEqual(['owners']);
    });

    it('associates only the records in scope', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, body: { data: [{ id: '7', type: 'cars' }, { id: '9', type: 'cars' }] } }),
      );

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.HasManyAssociator).toHaveBeenCalledWith(...writeOf('cars', { data: [{ id: '7', type: 'cars' }] }));
    });

    it.each([
      ['every record is outside the scope', [{ id: '9' }]],
      ['an id is an object', [{ id: { $gt: '' } }]],
      ['the list is empty', []],
      ['the records are not given as a list', { cars: { id: '7' } }],
    ])('writes nothing when %s', async (_label, data) => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(findRoute(app.post, route), request({ route, body: { data } }));

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.HasManyAssociator).not.toHaveBeenCalled();
    });

    it.each([
      ['a missing id', { type: 'cars' }],
      ['a non-numeric id on a numeric key', { id: 'abc' }],
    ])('associates the records in scope beside %s', async (_label, malformed) => {
      expect.assertions(3);
      const { app, services, counts } = setupAssociations();

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, body: { data: [{ id: '7' }, malformed] } }),
      );

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.HasManyAssociator).toHaveBeenCalledWith(...writeOf('cars', { data: [{ id: '7' }] }));
      expect(counts[1]).toStrictEqual(countOf('cars', ['7']));
    });

    it('counts a repeated id once', async () => {
      expect.assertions(2);
      const { app, counts } = setupAssociations();

      await runRoute(
        findRoute(app.post, route),
        request({ route, body: { data: [{ id: '7' }, { id: '7' }] } }),
      );

      expect(counts).toHaveLength(2);
      expect(counts[1].filters).toBe(JSON.stringify({ field: 'id', operator: 'in', value: ['7'] }));
    });

    it('restricts a self-referencing relationship by the collection scope', async () => {
      expect.assertions(2);
      const sponsorsRoute = `${ownersPath}/sponsors`;
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.post, sponsorsRoute),
        request({ route: sponsorsRoute, body: { data: [{ id: '42' }, { id: '43' }] } }),
      );

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.HasManyAssociator).toHaveBeenCalledWith(...writeOf('sponsors', { data: [{ id: '42' }] }));
    });

    it('counts no record of a smart collection', async () => {
      expect.assertions(3);
      const { app, services, counts } = setupAssociations({ virtual: ['cars'] });

      const result = await runRoute(
        findRoute(app.post, route),
        request({ route, body: { data: [{ id: '9' }] } }),
      );

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.HasManyAssociator).toHaveBeenCalledWith(...writeOf('cars', { data: [{ id: '9' }] }));
      expect(countedCollections(counts)).toStrictEqual(['owners']);
    });
  });

  describe('dissociate (has-many)', () => {
    const route = `${ownersPath}/cars`;
    const idsBody = { data: { attributes: { ids: ['7', '8'], collection_name: 'cars' } } };

    it('dissociates with edit on the associated collection, without delete', async () => {
      expect.assertions(3);
      const { app, services, assertCanDelete } = setupAssociations({ editable: ['cars'] });

      const dissociate = request({ route, body: idsBody });
      const result = await runRoute(findRoute(app.delete, route), dissociate);

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.HasManyDissociator).toHaveBeenCalledWith(...writeOf('cars', { data: [{ id: '7' }, { id: '8' }] }));
      expect(assertCanDelete).not.toHaveBeenCalled();
    });

    it('answers 403 when the role cannot edit the associated collection', async () => {
      expect.assertions(3);
      const { app, services, assertCanEdit } = setupAssociations({ editable: ['owners'] });

      const dissociate = request({ route, body: idsBody });
      const result = await runRoute(findRoute(app.delete, route), dissociate);

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(assertCanEdit).toHaveBeenCalledWith(user, 'cars');
      expect(services.HasManyDissociator).not.toHaveBeenCalled();
    });

    it.each([undefined, 'true'])('answers 404 when the parent record is outside the scope (delete=%s)', async (deleteFlag) => {
      expect.assertions(3);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.delete, route),
        request({
          route, recordId: '43', query: { delete: deleteFlag }, body: idsBody,
        }),
      );

      expect(result.error).toBeInstanceOf(NotFoundError);
      expect(result.error.status).toBe(404);
      expect(services.HasManyDissociator).not.toHaveBeenCalled();
    });

    it.each([
      ['a legacy body', { data: [{ id: '7', type: 'cars' }, { id: '9', type: 'cars' }] }, [{ id: '7', type: 'cars' }]],
      ['selected ids', { data: { attributes: { ids: ['7', '9'] } } }, [{ id: '7' }]],
    ])('dissociates only the records of %s in scope', async (_label, body, kept) => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(findRoute(app.delete, route), request({ route, body }));

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.HasManyDissociator).toHaveBeenCalledWith(...writeOf('cars', { data: kept }));
    });

    it('writes nothing when every record is outside the scope', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.delete, route),
        request({ route, body: { data: { attributes: { ids: ['9'] } } } }),
      );

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.HasManyDissociator).not.toHaveBeenCalled();
    });

    it('leaves a select-all to the scoped related list', async () => {
      expect.assertions(3);
      const { app, services, counts } = setupAssociations();
      const body = { data: { attributes: { all_records: true } } };

      const result = await runRoute(findRoute(app.delete, route), request({ route, body }));

      expect(result).toStrictEqual(NO_CONTENT);
      expect(countedCollections(counts)).toStrictEqual(['owners']);
      expect(services.HasManyDissociator).toHaveBeenCalledWith(...writeOf('cars', { data: [{ id: '7' }, { id: '8' }] }));
    });

    it.each([
      ['names no parent', {}],
      ['names another parent', {
        parent_collection_name: 'owners', parent_collection_id: '43', parent_association_name: 'cars',
      }],
    ])('dissociates on a select-all the related records of the URL record when the body %s', async (_label, parent) => {
      expect.assertions(2);
      const { app, services } = setupAssociations();
      const body = { data: { attributes: { all_records: true, ...parent } } };

      const result = await runRoute(
        findRoute(app.delete, route),
        request({ route, query: { delete: 'true' }, body }),
      );

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.HasManyDissociator).toHaveBeenCalledWith(...writeOf('cars', { data: [{ id: '7' }, { id: '8' }] }));
    });

    it('answers 400 and dissociates nothing when the selected ids are not a list', async () => {
      expect.assertions(3);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.delete, route),
        request({ route, body: { data: { attributes: { ids: '78' } } } }),
      );

      expect(result.error).toBeInstanceOf(BadRequestError);
      expect(result.error.status).toBe(400);
      expect(services.HasManyDissociator).not.toHaveBeenCalled();
    });

    it('passes on a failure the dissociation throws', async () => {
      expect.assertions(1);
      const failure = new TypeError('data is undefined');
      const { app, services } = setupAssociations();
      services.HasManyDissociator.mockImplementation(() => ({ perform: () => { throw failure; } }));

      const result = await runRoute(
        findRoute(app.delete, route),
        request({ route, body: { data: { id: '7' } } }),
      );

      expect(result).toStrictEqual({ error: failure });
    });

    describe('with delete', () => {
      it('deletes with delete on the associated collection, without edit', async () => {
        expect.assertions(3);
        const { app, services, assertCanEdit } = setupAssociations({ editable: [], deletable: ['cars'] });

        const result = await runRoute(
          findRoute(app.delete, route),
          request({ route, query: { delete: 'true' }, body: idsBody }),
        );

        expect(result).toStrictEqual(NO_CONTENT);
        expect(services.HasManyDissociator).toHaveBeenCalledWith(...writeOf('cars', { data: [{ id: '7' }, { id: '8' }] }));
        expect(assertCanEdit).not.toHaveBeenCalled();
      });

      it.each(['true', '0', 'false'])('answers 403 when the role cannot delete the associated collection (delete=%s)', async (deleteFlag) => {
        expect.assertions(3);
        const { app, services, assertCanDelete } = setupAssociations({ deletable: ['owners'] });

        const result = await runRoute(
          findRoute(app.delete, route),
          request({ route, query: { delete: deleteFlag }, body: idsBody }),
        );

        expect(result.error).toBeInstanceOf(ForbiddenError);
        expect(assertCanDelete).toHaveBeenCalledWith(user, 'cars');
        expect(services.HasManyDissociator).not.toHaveBeenCalled();
      });

      it('deletes only the records in scope', async () => {
        expect.assertions(2);
        const { app, services } = setupAssociations();

        const result = await runRoute(
          findRoute(app.delete, route),
          request({ route, query: { delete: 'true' }, body: { data: [{ id: '7' }, { id: '9' }] } }),
        );

        expect(result).toStrictEqual(NO_CONTENT);
        expect(services.HasManyDissociator).toHaveBeenCalledWith(...writeOf('cars', { data: [{ id: '7' }] }));
      });
    });
  });

  describe('belongs-to update', () => {
    const route = `${ownersPath}/company`;

    it('updates with edit on the record collection when the record is in scope', async () => {
      expect.assertions(3);
      const { app, services, counts } = setupAssociations({ editable: ['owners'] });

      const result = await runRoute(
        findRoute(app.put, route),
        request({ route, body: { data: { id: '3', type: 'companies' } } }),
      );

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.BelongsToUpdater).toHaveBeenCalledWith(...writeOf('company', { data: { id: '3', type: 'companies' } }));
      expect(counts).toStrictEqual([
        countOf('owners', ['42']),
        countOf('companies', ['3']),
      ]);
    });

    it('answers 403 when the role cannot edit the record collection', async () => {
      expect.assertions(3);
      const { app, services, assertCanEdit } = setupAssociations({ editable: ['companies'] });

      const result = await runRoute(
        findRoute(app.put, route),
        request({ route, body: { data: { id: '3' } } }),
      );

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(assertCanEdit).toHaveBeenCalledWith(user, 'owners');
      expect(services.BelongsToUpdater).not.toHaveBeenCalled();
    });

    it('answers 404 when the record is outside the scope', async () => {
      expect.assertions(3);
      const { app, services } = setupAssociations();

      const result = await runRoute(
        findRoute(app.put, route),
        request({ route, recordId: '43', body: { data: { id: '3' } } }),
      );

      expect(result.error).toBeInstanceOf(NotFoundError);
      expect(result.error.status).toBe(404);
      expect(services.BelongsToUpdater).not.toHaveBeenCalled();
    });

    it('writes nothing when the linked record is outside its scope', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations({ inScope: { ...defaultScope, companies: [] } });

      const result = await runRoute(
        findRoute(app.put, route),
        request({ route, body: { data: { id: '3' } } }),
      );

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.BelongsToUpdater).not.toHaveBeenCalled();
    });

    it('links a record of a collection Forest does not expose without counting it', async () => {
      expect.assertions(3);
      const { app, services, counts } = setupAssociations({ excluded: ['companies'] });

      const result = await runRoute(
        findRoute(app.put, route),
        request({ route, body: { data: { id: '3' } } }),
      );

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.BelongsToUpdater).toHaveBeenCalledWith(
        { name: 'owners' },
        undefined,
        {},
        expect.objectContaining({ recordId: '42', associationName: 'company' }),
        { data: { id: '3' } },
      );
      expect(countedCollections(counts)).toStrictEqual(['owners']);
    });

    it('unlinks without counting a linked record', async () => {
      expect.assertions(3);
      const { app, services, counts } = setupAssociations({
        inScope: { ...defaultScope, companies: [] },
      });

      const unlink = request({ route, body: { data: null } });
      const result = await runRoute(findRoute(app.put, route), unlink);

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.BelongsToUpdater).toHaveBeenCalledWith(...writeOf('company', { data: null }));
      expect(countedCollections(counts)).toStrictEqual(['owners']);
    });

    it('counts the packed id of a composite key on each key', async () => {
      expect.assertions(2);
      const { app, counts } = setupAssociations({
        ownersSchema: { primaryKeys: ['id', 'region'] },
        records: { ...defaultRecords, owners: [{ id: '42', region: 'eu' }] },
        inScope: { ...defaultScope, owners: ['42|eu'] },
      });

      const result = await runRoute(
        findRoute(app.put, route),
        request({ route, recordId: '42|eu', body: { data: { id: '3' } } }),
      );

      expect(result).toStrictEqual(NO_CONTENT);
      expect(counts[0].filters).toBe(JSON.stringify({
        aggregator: 'or',
        conditions: [{
          aggregator: 'and',
          conditions: [
            { field: 'id', operator: 'equal', value: '42' },
            { field: 'region', operator: 'equal', value: 'eu' },
          ],
        }],
      }));
    });

    describe('of a has-one relationship', () => {
      const hasOneRoute = `${ownersPath}/passport`;
      const link = (id) => request({ route: hasOneRoute, body: { data: id ? { id } : null } });
      const linkedTo = (owners) => ({
        ...defaultRecords,
        passports: defaultRecords.passports.map((passport) => ({
          ...passport, owner: owners[passport.id] ?? null,
        })),
      });

      it('answers 403 when the role cannot edit the linked collection', async () => {
        expect.assertions(3);
        const { app, services, assertCanEdit } = setupAssociations({ editable: ['owners'] });

        const result = await runRoute(findRoute(app.put, hasOneRoute), link('5'));

        expect(result.error).toBeInstanceOf(ForbiddenError);
        expect(assertCanEdit).toHaveBeenCalledWith(user, 'passports');
        expect(services.BelongsToUpdater).not.toHaveBeenCalled();
      });

      it('links a record in scope with edit on the linked collection only', async () => {
        expect.assertions(2);
        const { app, services } = setupAssociations({ editable: ['passports'], records: linkedTo({}) });

        const result = await runRoute(findRoute(app.put, hasOneRoute), link('5'));

        expect(result).toStrictEqual(NO_CONTENT);
        expect(services.BelongsToUpdater).toHaveBeenCalledWith(...writeOf('passport', { data: { id: '5' } }));
      });

      it('replaces a linked record in scope', async () => {
        expect.assertions(3);
        const { app, services, gets } = setupAssociations({ records: linkedTo({ 10: '42' }) });

        const result = await runRoute(findRoute(app.put, hasOneRoute), link('5'));

        expect(result).toStrictEqual(NO_CONTENT);
        expect(services.BelongsToUpdater).toHaveBeenCalledWith(...writeOf('passport', { data: { id: '5' } }));
        expect(gets).toStrictEqual([{ collection: 'owners', recordId: '42', user }]);
      });

      it('reads the record linked so far as stored, outside the linked collection scope', async () => {
        expect.assertions(1);
        const { app, Implementation } = setupAssociations({ records: linkedTo({ 10: '42' }) });

        await runRoute(findRoute(app.put, hasOneRoute), link('5'));

        expect(Implementation.ResourceGetter).toHaveBeenCalledWith(
          { name: 'owners' },
          expect.objectContaining({ recordId: '42' }),
          user,
          { redactRelatedRecords: false },
        );
      });

      it('unlinks a record in scope', async () => {
        expect.assertions(2);
        const { app, services } = setupAssociations({ records: linkedTo({ 10: '42' }) });

        const result = await runRoute(findRoute(app.put, hasOneRoute), link(null));

        expect(result).toStrictEqual(NO_CONTENT);
        expect(services.BelongsToUpdater).toHaveBeenCalledWith(...writeOf('passport', { data: null }));
      });

      it('counts the record linked so far on each part of a composite key', async () => {
        expect.assertions(3);
        const { app, services, counts } = setupAssociations({
          passportsSchema: {
            primaryKeys: ['id', 'kind'],
            fields: [{ field: 'id', type: 'Number' }, { field: 'kind', type: 'String' }],
          },
          records: {
            ...defaultRecords,
            passports: [{ id: '5', kind: 'eu', owner: null }, { id: '10', kind: null, owner: '42' }],
          },
          inScope: { ...defaultScope, passports: ['5|eu', '10|null'] },
        });

        const result = await runRoute(findRoute(app.put, hasOneRoute), link('5|eu'));

        expect(result).toStrictEqual(NO_CONTENT);
        expect(services.BelongsToUpdater).toHaveBeenCalledWith(...writeOf('passport', { data: { id: '5|eu' } }));
        expect(counts[1].filters).toBe(JSON.stringify({
          aggregator: 'or',
          conditions: [{
            aggregator: 'and',
            conditions: [
              { field: 'id', operator: 'equal', value: '10' },
              { field: 'kind', operator: 'equal', value: null },
            ],
          }],
        }));
      });

      it('writes nothing when relinking the record linked so far, even outside the scope', async () => {
        expect.assertions(2);
        const { app, services } = setupAssociations({ records: linkedTo({ 6: '42' }) });

        const result = await runRoute(findRoute(app.put, hasOneRoute), link('6'));

        expect(result).toStrictEqual(NO_CONTENT);
        expect(services.BelongsToUpdater).not.toHaveBeenCalled();
      });

      it('only unlinks the record linked so far when the new one is outside the scope', async () => {
        expect.assertions(2);
        const { app, services } = setupAssociations({ records: linkedTo({ 10: '42' }) });

        const result = await runRoute(findRoute(app.put, hasOneRoute), link('6'));

        expect(result).toStrictEqual(NO_CONTENT);
        expect(services.BelongsToUpdater).toHaveBeenCalledWith(...writeOf('passport', { data: null }));
      });

      it.each([
        ['linking another record', '5'],
        ['unlinking', null],
      ])('writes nothing when %s would unlink a record outside the scope', async (_label, id) => {
        expect.assertions(2);
        const { app, services } = setupAssociations({ records: linkedTo({ 6: '42' }) });

        const result = await runRoute(findRoute(app.put, hasOneRoute), link(id));

        expect(result).toStrictEqual(NO_CONTENT);
        expect(services.BelongsToUpdater).not.toHaveBeenCalled();
      });

      it('answers 404 when the parent record is outside the scope', async () => {
        expect.assertions(3);
        const { app, services } = setupAssociations({ records: linkedTo({}) });

        const result = await runRoute(
          findRoute(app.put, hasOneRoute),
          request({ route: hasOneRoute, recordId: '43', body: { data: { id: '5' } } }),
        );

        expect(result.error).toBeInstanceOf(NotFoundError);
        expect(result.error.status).toBe(404);
        expect(services.BelongsToUpdater).not.toHaveBeenCalled();
      });

      it('links a record of a smart collection without reading or counting it', async () => {
        expect.assertions(4);
        const {
          app, services, counts, gets,
        } = setupAssociations({
          virtual: ['passports'], records: linkedTo({}),
        });

        const result = await runRoute(findRoute(app.put, hasOneRoute), link('6'));

        expect(result).toStrictEqual(NO_CONTENT);
        expect(services.BelongsToUpdater).toHaveBeenCalledWith(...writeOf('passport', { data: { id: '6' } }));
        expect(countedCollections(counts)).toStrictEqual(['owners']);
        expect(gets).toStrictEqual([]);
      });

      describe('with a liana that restricts the write to the scope itself', () => {
        const scoped = (options) => setupAssociations({ restrictsHasOneToScope: true, ...options });
        const scopeContext = { user, timezone: 'Europe/Paris' };

        it.each([
          ['links another record', '5', { data: { id: '5' } }],
          ['unlinks', null, { data: null }],
          ['relinks the same record', '6', { data: { id: '6' } }],
        ])('%s while a record outside the scope is linked, leaving that record to the liana', async (_label, id, body) => {
          expect.assertions(3);
          const { app, services, gets } = scoped({ records: linkedTo({ 6: '42' }) });

          const result = await runRoute(findRoute(app.put, hasOneRoute), link(id));

          expect(result).toStrictEqual(NO_CONTENT);
          expect(services.BelongsToUpdater)
            .toHaveBeenCalledWith(...writeOf('passport', body), scopeContext);
          expect(gets).toStrictEqual([]);
        });

        it('passes a new record outside the scope on for the liana to leave unlinked', async () => {
          expect.assertions(3);
          const { app, services, counts } = scoped({ records: linkedTo({ 10: '42' }) });

          const result = await runRoute(findRoute(app.put, hasOneRoute), link('6'));

          expect(result).toStrictEqual(NO_CONTENT);
          expect(services.BelongsToUpdater)
            .toHaveBeenCalledWith(...writeOf('passport', { data: { id: '6' } }), scopeContext);
          expect(countedCollections(counts)).toStrictEqual(['owners']);
        });

        it('reads the timezone as UTC when the request names none', async () => {
          expect.assertions(1);
          const { app, services } = scoped({ records: linkedTo({}) });
          const withoutTimezone = { ...link('5'), query: {} };

          await runRoute(findRoute(app.put, hasOneRoute), withoutTimezone);

          expect(services.BelongsToUpdater).toHaveBeenCalledWith(
            ...writeOf('passport', { data: { id: '5' } }),
            { user, timezone: 'UTC' },
          );
        });

        it('still answers 403 when the role cannot edit the linked collection', async () => {
          expect.assertions(2);
          const { app, services } = scoped({ editable: ['owners'] });

          const result = await runRoute(findRoute(app.put, hasOneRoute), link('5'));

          expect(result.error).toBeInstanceOf(ForbiddenError);
          expect(services.BelongsToUpdater).not.toHaveBeenCalled();
        });

        it('still answers 404 when the parent record is outside the scope', async () => {
          expect.assertions(2);
          const { app, services } = scoped({ records: linkedTo({}) });

          const result = await runRoute(
            findRoute(app.put, hasOneRoute),
            request({ route: hasOneRoute, recordId: '43', body: { data: { id: '5' } } }),
          );

          expect(result.error).toBeInstanceOf(NotFoundError);
          expect(services.BelongsToUpdater).not.toHaveBeenCalled();
        });

        it('passes no scope context on a belongs-to', async () => {
          expect.assertions(1);
          const { app, services } = scoped();
          const companyRoute = `${ownersPath}/company`;

          await runRoute(
            findRoute(app.put, companyRoute),
            request({ route: companyRoute, body: { data: { id: '3' } } }),
          );

          expect(services.BelongsToUpdater)
            .toHaveBeenCalledWith(...writeOf('company', { data: { id: '3' } }));
        });
      });

      it('passes on a failure to read the record linked so far', async () => {
        expect.assertions(2);
        const failure = new Error('connection lost');
        const { app, services, Implementation } = setupAssociations({ records: linkedTo({}) });
        Implementation.ResourceGetter.mockImplementation(() => ({
          perform: () => Promise.reject(failure),
        }));

        const result = await runRoute(findRoute(app.put, hasOneRoute), link('5'));

        expect(result.error).toBe(failure);
        expect(services.BelongsToUpdater).not.toHaveBeenCalled();
      });
    });
  });

  describe('embedded document update', () => {
    const route = `${ownersPath}/addresses/:recordIndex`;
    const body = { data: { attributes: { city: 'Paris' } } };
    const update = (recordId = '42') => request({
      route, recordId, body, params: { recordIndex: '0' },
    });

    it('updates with edit on the record collection when the record is in scope', async () => {
      expect.assertions(3);
      const { app, services, counts } = setupAssociations({ editable: ['owners'] });

      const result = await runRoute(findRoute(app.put, route), update());

      expect(result).toStrictEqual(NO_CONTENT);
      expect(services.EmbeddedDocumentUpdater).toHaveBeenCalledWith(
        { name: 'owners' },
        { recordId: '42', recordIndex: '0' },
        'addresses',
        { city: 'Paris' },
      );
      expect(countedCollections(counts)).toStrictEqual(['owners']);
    });

    it('answers 403 when the role cannot edit the record collection', async () => {
      expect.assertions(2);
      const { app, services } = setupAssociations({ editable: [] });

      const result = await runRoute(findRoute(app.put, route), update());

      expect(result.error).toBeInstanceOf(ForbiddenError);
      expect(services.EmbeddedDocumentUpdater).not.toHaveBeenCalled();
    });

    it('answers 404 when the record is outside the scope', async () => {
      expect.assertions(3);
      const { app, services } = setupAssociations();

      const result = await runRoute(findRoute(app.put, route), update('43'));

      expect(result.error).toBeInstanceOf(NotFoundError);
      expect(result.error.status).toBe(404);
      expect(services.EmbeddedDocumentUpdater).not.toHaveBeenCalled();
    });

    it('counts no record of a smart collection', async () => {
      expect.assertions(2);
      const { app, counts } = setupAssociations({ virtual: ['owners'] });

      const result = await runRoute(findRoute(app.put, route), update('43'));

      expect(result).toStrictEqual(NO_CONTENT);
      expect(counts).toStrictEqual([]);
    });
  });
});
