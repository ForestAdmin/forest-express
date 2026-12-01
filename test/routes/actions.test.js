const { init, inject } = require('@forestadmin/context');
const ActionsRoutes = require('../../src/routes/actions');
const SmartActionHookDeserializer = require('../../src/deserializers/smart-action-hook');
const Schemas = require('../../src/generators/schemas');
const { default: CustomActionTriggerForbiddenError } = require('../../src/services/authorization/errors/custom-action-trigger-forbidden-error');

function initContext(schemas, smartActionHookGetResponse, permissionDependencies = {}) {
  init((context) => Object.entries(permissionDependencies).reduce(
    (accumulator, [name, value]) => accumulator.addInstance(name, () => value),
    context,
  )
    .addInstance('logger', { warn: jest.fn(), error: jest.fn() })
    .addInstance('pathService', {
      generate: jest.fn((path) => path),
      generateForSmartActionCustomEndpoint: jest.fn((path) => path),
    })
    .addInstance('stringUtils', {
      parameterize: jest.fn((name) => name),
    })
    .addInstance('schemasGenerator', () => ({ schemas }))
    .addInstance('smartActionHookService', () => ({ getResponse: smartActionHookGetResponse }))
    .addInstance('smartActionHookDeserializer', () => new SmartActionHookDeserializer())
    .addUsingClass('actions', () => ActionsRoutes)
    .addValue('model', { name: 'users' })
    .addValue('implementation', { getModelName: jest.fn((m) => m.name) })
    .addValue('app', { post: jest.fn() }));
  return inject();
}

async function callHook(hooks, smartActionHookGetResponse, requestBodyDataAttributes, type) {
  const schemas = {
    users: {
      actions: [{
        name: 'send invoice',
        type,
        hooks,
        fields: [{ field: 'invoice number', type: 'String' }],
      }],
    },
  };
  const {
    actions, model, app, logger,
  } = initContext(schemas, smartActionHookGetResponse);

  const body = {
    data: {
      attributes: requestBodyDataAttributes || { ids: [1] },
    },
  };

  const request = { body, query: { timezone: 'Europe/Paris' }, user: { id: 1 } };
  const send = jest.fn((values) => values);
  const response = { status: jest.fn(() => ({ send })) };
  const perform = jest.fn(() => ({ id: 1, name: 'Jane' }));
  const implementation = {
    getModelName: jest.fn((m) => m.name),
    ResourceGetter: jest.fn(() => ({ perform })),
  };

  const schema = schemas[model.name];

  await actions.perform(app, schema, model, implementation, {}, {});

  const callback = app.post.mock.calls[0].at(-1);

  await callback(request, response);

  return {
    send, response, model, implementation, logger, schema, request,
  };
}

describe('routes > actions', () => {
  it('should not create a route when no actions is present', async () => {
    const {
      actions, model, implementation, pathService, app, schemasGenerator,
    } = initContext({ users: {} });

    await actions.perform({}, schemasGenerator[model.name], model, implementation, {}, {});

    expect(pathService.generate).not.toHaveBeenCalled();
    expect(pathService.generateForSmartActionCustomEndpoint).not.toHaveBeenCalled();
    expect(app.post).not.toHaveBeenCalled();
  });

  it('should not create a route actions.hooks.* are missing', async () => {
    const schema = { users: { actions: [{}, {}] } };
    const {
      actions, pathService, model, implementation, app, schemasGenerator,
    } = initContext(schema);

    await actions.perform({}, schemasGenerator[model.name], model, implementation, {}, {});

    expect(pathService.generate).not.toHaveBeenCalled();
    expect(pathService.generateForSmartActionCustomEndpoint).not.toHaveBeenCalled();
    expect(app.post).not.toHaveBeenCalled();
  });

  describe('when action.hooks is present', () => {
    describe('when action.hooks.load is present', () => {
      it('should create a route', async () => {
        const schema = { users: { actions: [{ name: 'send invoice', hooks: { load: jest.fn() } }] } };
        const {
          actions, pathService, stringUtils, model, implementation, app,
        } = initContext(schema);

        await actions.perform(app, schema[model.name], model, implementation, {}, {});

        expect(stringUtils.parameterize).toHaveBeenCalledTimes(1);
        expect(pathService.generate).toHaveBeenCalledTimes(1);
        expect(app.post).toHaveBeenCalledTimes(1);

        const [path] = app.post.mock.calls[0];
        expect(path).toBe('actions/send invoice/hooks/load');
      });

      describe('when calling the route controller', () => {
        it('should call the load hook service', async () => {
          const load = jest.fn();
          const smartActionHookGetResponse = jest.fn();
          const { schema, request } = await callHook({ load }, smartActionHookGetResponse);

          expect(smartActionHookGetResponse).toHaveBeenNthCalledWith(
            1,
            schema.actions[0],
            load,
            [{ field: 'invoice number', type: 'String' }],
            request,
          );
        });

        it('should fail with message when load hook service throws', async () => {
          const load = jest.fn();
          const smartActionHookGetResponse = jest.fn(() => { throw new Error('oops'); });
          const { send, response } = await callHook({ load }, smartActionHookGetResponse);

          expect(response.status).toHaveBeenNthCalledWith(1, 500);
          expect(send).toHaveBeenNthCalledWith(1, { message: 'oops' });
        });

        it('should succeed with the updated fields when load hook service response', async () => {
          const newFields = [{ field: 'invoice number', type: 'String', value: 'hello from load' }];

          const load = jest.fn();
          const smartActionHookGetResponse = jest.fn(() => ({ fields: newFields }));
          const { send, response } = await callHook({ load }, smartActionHookGetResponse);

          expect(response.status).toHaveBeenNthCalledWith(1, 200);
          expect(send).toHaveBeenNthCalledWith(1, { fields: newFields });
        });
      });
    });
    describe('when action.hooks.change is present', () => {
      it('should create a route', async () => {
        const schema = { users: { actions: [{ name: 'send invoice', hooks: { change: { foo: jest.fn() } } }] } };
        const {
          actions, pathService, stringUtils, model, implementation, app,
        } = initContext(schema);

        await actions.perform(app, schema[model.name], model, implementation, {}, {});

        expect(stringUtils.parameterize).toHaveBeenCalledTimes(1);
        expect(pathService.generate).toHaveBeenCalledTimes(1);
        expect(app.post).toHaveBeenCalledTimes(1);

        const [path] = app.post.mock.calls[0];
        expect(path).toBe('actions/send invoice/hooks/change');
      });

      describe('when calling the route controller', () => {
        it('should send undefined to hook service when change field is unreachable', async () => {
          const smartActionHookGetResponse = jest.fn();
          const { schema, request } = await callHook(
            { change: { foo: jest.fn() } },
            smartActionHookGetResponse,
            { ids: [1], fields: [{ field: 'invoice number', type: 'String' }], changed_field: 'this field does not exist' },
          );

          expect(smartActionHookGetResponse).toHaveBeenNthCalledWith(
            1,
            schema.actions[0],
            undefined,
            [{ field: 'invoice number', type: 'String' }],
            request,
            undefined,
          );
        });

        it('should call the change hook service', async () => {
          const smartActionHookGetResponse = jest.fn();
          const field = {
            field: 'foo',
            type: 'String',
            previousValue: 'a',
            value: 'b',
            hook: 'foo',
          };
          const change = { bar: jest.fn(), foo: jest.fn(), baz: jest.fn() };
          const { schema, request } = await callHook(
            { change },
            smartActionHookGetResponse,
            {
              ids: [1],
              fields: [field],
              changed_field: 'foo',
            },
          );

          expect(smartActionHookGetResponse)
            .toHaveBeenNthCalledWith(1, schema.actions[0], change.foo, [field], request, field);
        });

        it('should fail with message when change hook service throws', async () => {
          const smartActionHookGetResponse = jest.fn(() => { throw new Error('oops'); });
          const field = {
            field: 'foo',
            type: 'String',
            previousValue: 'a',
            value: 'b',
          };
          const change = { bar: jest.fn(), foo: jest.fn(), baz: jest.fn() };
          const { send, response } = await callHook(
            { change },
            smartActionHookGetResponse,
            {
              ids: [1],
              fields: [field],
            },
          );

          expect(response.status).toHaveBeenNthCalledWith(1, 500);
          expect(send).toHaveBeenNthCalledWith(1, { message: 'oops' });
        });

        it('should succeed with the updated fields when change hook service response', async () => {
          const newFields = [{
            field: 'invoice number',
            type: 'String',
            value: 'hello from load',
            previousValue: 'a',
          }];

          const smartActionHookGetResponse = jest.fn(() => ({ fields: newFields }));
          const field = {
            field: 'foo',
            type: 'String',
            previousValue: 'a',
            value: 'b',
          };
          const change = { bar: jest.fn(), foo: jest.fn(), baz: jest.fn() };
          const { send, response } = await callHook(
            { change },
            smartActionHookGetResponse,
            {
              ids: [1],
              fields: [field],
            },
          );

          expect(response.status).toHaveBeenNthCalledWith(1, 200);
          expect(send).toHaveBeenNthCalledWith(1, { fields: newFields });
        });
      });
    });
  });
  describe('before running a hook', () => {
    async function runRoute({
      canRequest, count = 1, attributes = { ids: ['1'] }, hooks = { load: jest.fn() },
    }) {
      const schemas = {
        users: {
          name: 'users',
          primaryKeys: ['id'],
          actions: [{ name: 'send invoice', hooks, fields: [] }],
        },
      };
      Schemas.schemas = schemas;
      const smartActionHookGetResponse = jest.fn(() => ({ fields: [] }));
      const { actions, model, app } = initContext(schemas, smartActionHookGetResponse, {
        actionAuthorizationService: { assertCanRequestCustomActionParameters: canRequest },
        authorizationService: { assertCanExecuteSegmentQuery: jest.fn() },
        modelsManager: { getModelByName: jest.fn(() => ({ name: 'users' })) },
        configStore: {
          Implementation: {
            getModelName: jest.fn(() => 'users'),
            ResourcesGetter: jest.fn(() => ({ count: jest.fn().mockResolvedValue(count) })),
          },
        },
      });
      const ensureAuthenticated = jest.fn((request, response, next) => next());

      await actions.perform(app, schemas[model.name], model, {}, {}, { ensureAuthenticated });

      const [, ...handlers] = app.post.mock.calls[0];
      const request = {
        body: { data: { attributes } }, query: { timezone: 'Europe/Paris' }, user: { id: 1 },
      };
      const send = jest.fn();
      const response = { status: jest.fn(() => ({ send })) };

      // Express semantics: an error skips to the next error handler, a handler that does not call
      // `next` ends the chain.
      const runFrom = async (index, error) => {
        const handler = handlers[index];
        if (!handler) return;
        const isErrorHandler = handler.length === 4;
        if (isErrorHandler !== Boolean(error)) {
          await runFrom(index + 1, error);
          return;
        }
        let nextCall;
        const next = (nextError) => { nextCall = { error: nextError }; };
        await (isErrorHandler
          ? handler(error, request, response, next)
          : handler(request, response, next));
        if (nextCall) await runFrom(index + 1, nextCall.error);
      };
      await runFrom(0);

      return {
        smartActionHookGetResponse, response, send, ensureAuthenticated, request, schemas,
      };
    }

    it('runs the hook once the user role may trigger the action and the records are in scope', async () => {
      const canRequest = jest.fn().mockResolvedValue();

      const {
        smartActionHookGetResponse, response, ensureAuthenticated, request, schemas,
      } = await runRoute({ canRequest });

      expect(ensureAuthenticated).toHaveBeenCalledTimes(1);
      expect(ensureAuthenticated).toHaveBeenCalledWith(request, response, expect.any(Function));
      expect(canRequest).toHaveBeenCalledOnceWith({
        user: request.user, customActionName: 'send invoice', collectionName: 'users',
      });
      const [action] = schemas.users.actions;
      expect(smartActionHookGetResponse).toHaveBeenCalledTimes(1);
      expect(smartActionHookGetResponse)
        .toHaveBeenCalledWith(action, action.hooks.load, [], request);
      expect(response.status).toHaveBeenCalledWith(200);
    });

    it('answers 403 on the change hook route when the role may not trigger the action', async () => {
      const canRequest = jest.fn().mockRejectedValue(new CustomActionTriggerForbiddenError());

      const { smartActionHookGetResponse, response } = await runRoute({
        canRequest,
        hooks: { change: { onChange: jest.fn() } },
        attributes: { ids: ['1'], fields: [] },
      });

      expect(smartActionHookGetResponse).not.toHaveBeenCalled();
      expect(response.status).toHaveBeenCalledOnceWith(403);
    });

    it('answers 400 on the change hook route when a selected record is outside the user scope', async () => {
      const canRequest = jest.fn().mockResolvedValue();

      const { smartActionHookGetResponse, response } = await runRoute({
        canRequest,
        count: 1,
        hooks: { change: { onChange: jest.fn() } },
        attributes: { ids: ['1', '2'], fields: [] },
      });

      expect(smartActionHookGetResponse).not.toHaveBeenCalled();
      expect(response.status).toHaveBeenCalledOnceWith(400);
    });

    it('answers 403 without running the hook when the user role may not trigger the action', async () => {
      const canRequest = jest.fn().mockRejectedValue(new CustomActionTriggerForbiddenError());

      const { smartActionHookGetResponse, response } = await runRoute({ canRequest });

      expect(smartActionHookGetResponse).not.toHaveBeenCalled();
      expect(response.status).toHaveBeenCalledOnceWith(403);
    });

    it('answers 400 without running the hook when a selected record is outside the user scope', async () => {
      const canRequest = jest.fn().mockResolvedValue();

      const { smartActionHookGetResponse, response, send } = await runRoute({
        canRequest, count: 1, attributes: { ids: ['1', '2'] },
      });

      expect(smartActionHookGetResponse).not.toHaveBeenCalled();
      expect(response.status).toHaveBeenCalledOnceWith(400);
      expect(send).toHaveBeenCalledOnceWith({ error: 'Smart Action: target records are out of scope' });
    });
  });

  describe('when the action is a single-record action', () => {
    const message = 'This action can only be triggered on one record at a time.';

    it.each([
      ['load', 'two ids', { load: jest.fn() }, { ids: ['1', '2'] }],
      ['load', 'no id', { load: jest.fn() }, { ids: [] }],
      ['load', 'a select-all', { load: jest.fn() }, { ids: ['1'], all_records: true }],
      ['change', 'two ids', { change: { onChange: jest.fn() } }, { ids: ['1', '2'], fields: [] }],
    ])('should refuse the %s hook given %s without calling it', async (_, __, hooks, attributes) => {
      const smartActionHookGetResponse = jest.fn();

      const { send, response } = await callHook(hooks, smartActionHookGetResponse, attributes, 'single');

      expect(response.status).toHaveBeenCalledWith(422);
      expect(send).toHaveBeenCalledWith({ message });
      expect(smartActionHookGetResponse).not.toHaveBeenCalled();
    });

    it('should call the load hook on exactly one id', async () => {
      const smartActionHookGetResponse = jest.fn(() => ({ fields: [] }));

      const { send, response } = await callHook({ load: jest.fn() }, smartActionHookGetResponse, {
        ids: ['1'],
      }, 'single');

      expect(response.status).toHaveBeenCalledWith(200);
      expect(send).toHaveBeenCalledWith({ fields: [] });
      expect(smartActionHookGetResponse).toHaveBeenCalledOnce();
    });
  });
});
