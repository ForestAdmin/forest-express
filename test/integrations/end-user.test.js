const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { init } = require('@forestadmin/context');
const IntegrationChecker = require('../../src/integrations');
const Schemas = require('../../src/generators/schemas');
const auth = require('../../src/services/auth');
const errorHandler = require('../../src/services/exposed/error-handler');

jest.mock('../../src/middlewares/ip-whitelist', () => () => (req, res, next) => (
  req.headers['x-blocked-ip']
    ? next(Object.assign(new Error('IP address rejected'), { status: 403 }))
    : next()
));

const ROUTES_PER_INTEGRATION = {
  closeio: 5, intercom: 3, layer: 3, mixpanel: 1, stripe: 14,
};

describe('integrations > end users', () => {
  const model = { name: 'users' };
  const Implementation = {
    getModelName: (aModel) => aModel.name,
    Stripe: {
      getCustomer: async () => ({ id: 1, stripeId: 'cus_1' }),
    },
  };
  const NO_RECORD = { aggregator: 'or', conditions: [] };

  function setup({ tags, scope = null, authenticated = true } = {}) {
    auth.initAuth({ envSecret: 'env-secret' });
    Schemas.schemas = { users: { fields: [] } };
    const user = { id: 7, renderingId: 1, tags };
    const listCharges = jest.fn((query, callback) => callback(null, { total_count: 0, data: [] }));
    const scopeManager = { getScopeForUser: jest.fn().mockResolvedValue(scope) };

    init((context) => context
      .addInstance('modelsManager', () => ({ getModels: () => ({ users: model }) }))
      .addInstance('actionAuthorizationService', () => ({}))
      .addInstance('scopeManager', () => scopeManager));

    const app = express();
    app.use(bodyParser.json());
    app.use((req, res, next) => {
      if (authenticated) req.user = user;
      next();
    });

    const mapping = ['users.stripeId'];
    const integrations = {
      closeio: { apiKey: 'key', closeio: () => ({}), mapping },
      intercom: { accessToken: 'token', intercom: { Client: jest.fn() }, mapping },
      layer: { serverApiToken: 'token', appId: 'app', mapping },
      mixpanel: {
        apiKey: 'key', apiSecret: 'secret', mixpanel: jest.fn(), mapping,
      },
      stripe: { apiKey: 'key', stripe: () => ({ charges: { list: listCharges } }), mapping },
    };
    new IntegrationChecker({ integrations }, Implementation).defineRoutes(app, model);
    app.use(errorHandler());

    // eslint-disable-next-line no-underscore-dangle
    const routes = app._router.stack
      .filter((layer) => layer.route)
      .map(({ route }) => ({
        method: Object.keys(route.methods)[0],
        path: route.path.replace(/:\w+/g, '1'),
      }));

    return {
      app, routes, listCharges, scopeManager, user,
    };
  }

  it.each([
    ['a list', [{ key: 'endUser.id', value: '42' }]],
    ['a plain object', { 'endUser.id': '42' }],
    ['a list whose value is blank', [{ key: 'endUser.id', value: ' ' }]],
  ])('answers 403 on every integration route to a token naming an end user in %s', async (_, tags) => {
    expect.assertions(2);
    const { app, routes } = setup({ tags });

    const statuses = await Promise.all(
      routes.map(async ({ method, path }) => (await request(app)[method](path)).status),
    );

    expect(routes).toHaveLength(
      Object.values(ROUTES_PER_INTEGRATION).reduce((sum, count) => sum + count),
    );
    expect(statuses).toStrictEqual(routes.map(() => 403));
  });

  it('reads nothing from the integration for a token naming an end user', async () => {
    expect.assertions(1);
    const { app, listCharges } = setup({ tags: { 'endUser.id': '42' } });

    await request(app).get('/forest/users_stripe_payments');

    expect(listCharges).not.toHaveBeenCalled();
  });

  it('answers 403 when the scope of the collection matches no record', async () => {
    expect.assertions(3);
    const {
      app, listCharges, scopeManager, user,
    } = setup({ scope: NO_RECORD });

    const response = await request(app).get('/forest/users/1/stripe_payments');

    expect(response.status).toBe(403);
    expect(listCharges).not.toHaveBeenCalled();
    expect(scopeManager.getScopeForUser).toHaveBeenCalledWith(user, 'users');
  });

  it.each([
    ['no tag', undefined, null],
    ['null tags', null, null],
    ['malformed tags', [null, { value: '1' }], null],
    ['other tags', [{ key: 'region', value: 'eu' }], null],
    ['a scope naming no end user', undefined, { field: 'region', operator: 'equal', value: 'eu' }],
    ['a scope of alternatives', undefined, {
      aggregator: 'or', conditions: [{ field: 'region', operator: 'equal', value: 'eu' }],
    }],
  ])('still serves a user with %s', async (_, tags, scope) => {
    expect.assertions(2);
    const { app, listCharges } = setup({ tags, scope });

    const response = await request(app).get('/forest/users/1/stripe_payments');

    expect(response.status).toBe(200);
    expect(listCharges).toHaveBeenCalledWith(
      expect.objectContaining({ customer: 'cus_1' }),
      expect.any(Function),
    );
  });

  it('answers with the error met while reading the scope', async () => {
    expect.assertions(2);
    const { app, listCharges, scopeManager } = setup();
    scopeManager.getScopeForUser.mockRejectedValue(new Error('unreachable'));

    const response = await request(app).get('/forest/users/1/stripe_payments');

    expect(response.status).toBe(500);
    expect(listCharges).not.toHaveBeenCalled();
  });

  it('leaves an unauthenticated request to the authentication', async () => {
    expect.assertions(1);
    const { app } = setup({ authenticated: false });

    const response = await request(app).get('/forest/users_stripe_payments');

    expect(response.status).toBe(401);
  });

  it('asks a user whose token has an old format to login again', async () => {
    expect.assertions(2);
    const { app, scopeManager, user } = setup();
    user.type = 'users';

    const response = await request(app).get('/forest/users_stripe_payments');

    expect(response.status).toBe(401);
    expect(scopeManager.getScopeForUser).not.toHaveBeenCalled();
  });

  it('rejects a blocked IP before reading the scope', async () => {
    expect.assertions(2);
    const { app, scopeManager } = setup();

    const response = await request(app).get('/forest/users_stripe_payments').set('x-blocked-ip', '1');

    expect(response.status).toBe(403);
    expect(scopeManager.getScopeForUser).not.toHaveBeenCalled();
  });
});
