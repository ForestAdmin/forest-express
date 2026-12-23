/* eslint-disable jest/prefer-expect-assertions */
const { init } = require('@forestadmin/context');
const PermissionMiddlewareCreator = require('../../src/middlewares/permissions');
const { default: ActionAuthorizationService } = require('../../src/services/authorization/action-authorization');

const Schemas = require('../../src/generators/schemas');
const { default: UnprocessableError } = require('../../src/utils/errors/unprocessable-error');
const { default: BadRequestError } = require('../../src/utils/errors/bad-request-error');
const { default: NotFoundError } = require('../../src/utils/errors/not-found-error');

const buildRequest = (attributes) => ({
  query: { timezone: 'Europe/Paris' }, body: { data: { attributes } },
});

function executeMiddleware(middleware, request, response) {
  return new Promise((resolve, reject) => {
    middleware(request, response, (error) => {
      if (error) { reject(error); } else { resolve(); }
    });
  });
}

describe('middlewares > permissions', () => {
  const defaultDependencies = {
    modelsManager: {},
  };

  const createPermissionMiddlewareCreator = (collectionName, dependencies) => {
    const dependencyNames = Object.keys(dependencies);
    init((context) => dependencyNames.reduce((contextAccumulator, name) =>
      contextAccumulator.addInstance(name, () => dependencies[name]), context));
    return new PermissionMiddlewareCreator(collectionName);
  };

  describe('list', () => {
    it('should call canBrowse to ensure the user as the right permissions', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanBrowse: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .list()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanBrowse).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanBrowse).toHaveBeenCalledWith(
        request.user,
        collectionName,
        null,
      );

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should throw HTTP error 403 on rejected canBrowse', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const error = new Error('Forbidden');
      const authorizationService = {
        assertCanBrowse: jest.fn().mockRejectedValue(error),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 }, query: { segmentQuery: 'segmentQuery' } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .list()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanBrowse).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanBrowse).toHaveBeenCalledWith(
        request.user,
        collectionName,
        'segmentQuery',
      );

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(error);
    });
  });

  describe('export', () => {
    it('should call canExport to ensure the user as the right permissions', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanExport: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .export()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExport).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanExport).toHaveBeenCalledWith(
        request.user,
        collectionName,
      );

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should throw HTTP error 403 on rejected canExport', async () => {
      expect.assertions(3);

      const collectionName = 'Sith';

      const error = new Error();
      const authorizationService = {
        assertCanExport: jest.fn().mockRejectedValue(error),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .export()(request, null, next))
        .toResolve();

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(error);
    });

    it('should check the segment query permission when the query string carries one', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanExport: jest.fn().mockResolvedValue(),
        assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = {
        user: { renderingId: 20 },
        query: { segmentQuery: 'select id from sith' },
      };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .export()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledWith(request.user, collectionName, 'select id from sith');
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should refuse the export when the user cannot execute the segment query', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const error = new Error('Forbidden');
      const authorizationService = {
        assertCanExport: jest.fn().mockResolvedValue(),
        assertCanExecuteSegmentQuery: jest.fn().mockRejectedValue(error),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = {
        user: { renderingId: 20 },
        query: { segmentQuery: 'select id from sith' },
      };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .export()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledWith(request.user, collectionName, 'select id from sith');
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(error);
    });
  });

  describe('details', () => {
    it('should call canRead to ensure the user as the right permissions', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanRead: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .details()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanRead).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanRead).toHaveBeenCalledWith(
        request.user,
        collectionName,
      );

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should throw HTTP error 403 on rejected canRead', async () => {
      expect.assertions(3);

      const collectionName = 'Sith';

      const error = new Error();
      const authorizationService = {
        assertCanRead: jest.fn().mockRejectedValue(error),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .details()(request, null, next))
        .toResolve();

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(error);
    });
  });

  describe('create', () => {
    it('should call canAdd to ensure the user as the right permissions', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanAdd: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .create()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanAdd).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanAdd).toHaveBeenCalledWith(
        request.user,
        collectionName,
      );

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should throw HTTP error 403 on rejected canAdd', async () => {
      expect.assertions(3);

      const collectionName = 'Sith';

      const error = new Error();
      const authorizationService = {
        assertCanAdd: jest.fn().mockRejectedValue(error),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .create()(request, null, next))
        .toResolve();

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(error);
    });
  });

  describe('update', () => {
    it('should call canEdit to ensure the user as the right permissions', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanEdit: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .update()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanEdit).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanEdit).toHaveBeenCalledWith(
        request.user,
        collectionName,
      );

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should throw HTTP error 403 on rejected canBrowse', async () => {
      expect.assertions(3);

      const collectionName = 'Sith';

      const error = new Error();
      const authorizationService = {
        assertCanEdit: jest.fn().mockRejectedValue(error),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .update()(request, null, next))
        .toResolve();

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(error);
    });
  });

  describe('delete', () => {
    it('should call canDelete to ensure the user as the right permissions', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanDelete: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .delete()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanDelete).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanDelete).toHaveBeenCalledWith(
        request.user,
        collectionName,
      );

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should throw HTTP error 403 on rejected canDelete', async () => {
      expect.assertions(3);

      const collectionName = 'Sith';

      const error = new Error();
      const authorizationService = {
        assertCanDelete: jest.fn().mockRejectedValue(error),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .delete()(request, null, next))
        .toResolve();

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(error);
    });

    it('should check the segment query permission when the body carries one', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanDelete: jest.fn().mockResolvedValue(),
        assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = {
        user: { renderingId: 20 },
        query: {},
        body: {
          data: {
            attributes: {
              all_records: true,
              all_records_subset_query: { segmentQuery: 'select id from sith' },
            },
          },
        },
      };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .delete()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledWith(request.user, collectionName, 'select id from sith');
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should refuse the delete when the user cannot execute the body segment query', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const error = new Error('Forbidden');
      const authorizationService = {
        assertCanDelete: jest.fn().mockResolvedValue(),
        assertCanExecuteSegmentQuery: jest.fn().mockRejectedValue(error),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = {
        user: { renderingId: 20 },
        query: {},
        body: {
          data: {
            attributes: {
              all_records: true,
              all_records_subset_query: { segmentQuery: 'select id from sith' },
            },
          },
        },
      };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .delete()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledWith(request.user, collectionName, 'select id from sith');
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(error);
    });

    it('should not check the segment query permission when the body carries no segment', async () => {
      expect.assertions(4);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanDelete: jest.fn().mockResolvedValue(),
        assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = {
        user: { renderingId: 20 },
        query: {},
        body: { data: { attributes: { ids: ['1'] } } },
      };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .delete()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should not check the querystring segment when the delete targets explicit ids', async () => {
      expect.assertions(4);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanDelete: jest.fn().mockResolvedValue(),
        assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = {
        user: { renderingId: 20 },
        query: { segmentQuery: 'select id from sith' },
        body: { data: { attributes: { ids: ['1'], all_records: false } } },
      };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .delete()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should not check the body segment when the delete targets explicit ids', async () => {
      expect.assertions(4);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanDelete: jest.fn().mockResolvedValue(),
        assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = {
        user: { renderingId: 20 },
        query: {},
        body: {
          data: {
            attributes: {
              ids: ['1'],
              all_records: false,
              all_records_subset_query: { segmentQuery: 'select id from sith' },
            },
          },
        },
      };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .delete()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });
  });

  describe('segmentQuery', () => {
    const buildSegmentRequest = ({ query = {}, body } = {}) => ({
      user: { renderingId: 20 },
      query,
      body,
    });

    it('should check the permission for a segment from the query string', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = buildSegmentRequest({ query: { segmentQuery: 'select id from sith' } });
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .segmentQuery()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledWith(request.user, collectionName, 'select id from sith');
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should check the permission for a segment from the request body', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = buildSegmentRequest({
        body: {
          data: {
            attributes: {
              all_records: true,
              all_records_subset_query: { segmentQuery: 'select id from sith' },
            },
          },
        },
      });
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .segmentQuery()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledWith(request.user, collectionName, 'select id from sith');
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should forward the error when the user cannot execute the segment query', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const error = new Error('Forbidden');
      const authorizationService = {
        assertCanExecuteSegmentQuery: jest.fn().mockRejectedValue(error),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = buildSegmentRequest({ query: { segmentQuery: 'select id from sith' } });
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .segmentQuery()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledWith(request.user, collectionName, 'select id from sith');
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(error);
    });

    it('should skip both sources on an explicit id selection when the route resolves one', async () => {
      expect.assertions(4);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = buildSegmentRequest({
        query: { segmentQuery: 'select id from sith' },
        body: {
          data: {
            attributes: {
              ids: ['1'],
              all_records: false,
              all_records_subset_query: { segmentQuery: 'select id from sith' },
            },
          },
        },
      });
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .segmentQuery({ honorsSelection: true })(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should still check the querystring segment on an explicit selection when the route filters on it', async () => {
      expect.assertions(5);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = buildSegmentRequest({
        query: { segmentQuery: 'select id from sith' },
        body: { data: { attributes: { ids: ['1'], all_records: false } } },
      });
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .segmentQuery()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledWith(request.user, collectionName, 'select id from sith');
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should not check the permission when neither the query string nor the body carries a segment', async () => {
      expect.assertions(4);

      const collectionName = 'Sith';

      const authorizationService = {
        assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = buildSegmentRequest({ body: { data: [{ id: 1 }] } });
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .segmentQuery()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanExecuteSegmentQuery).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });
  });

  describe('smartAction', () => {
    const defaultAttributes = {
      collection_name: 'users',
      values: {},
      ids: [],
      all_records: false,
      smart_action_id: 'users-action@@@bulk',
      attributesProp: 'attributesProp',
    };
    // eslint-disable-next-line jest/no-hooks
    beforeEach(() => {
      Schemas.schemas = {
        users: {
          name: 'users',
          idField: 'id',
          primaryKeys: ['id'],
          isCompositePrimary: false,
          actions: [{
            name: 'known-action',
          }],
        },
      };
    });

    describe('smart action permissions', () => {
      function setupSmartAction({ requestAttributes = defaultAttributes } = {}) {
        const modelsManager = {
          getModelByName: jest.fn().mockReturnValue({ name: 'users' }),
        };
        // Used by RecordsGetter
        const configStore = {
          Implementation: {
            getModelName: jest.fn().mockReturnValue('users'),
            ResourcesGetter: jest.fn().mockImplementation(() => ({
              perform: jest.fn().mockResolvedValue([[]]),
            })),
            HasManyGetter: jest.fn(),
          },
        };
        const actionAuthorizationService = {
          verifySignedActionParameters: jest.fn(),
          assertCanApproveCustomAction: jest.fn(),
          assertCanTriggerCustomAction: jest.fn(),
        };
        const authorizationService = {
          assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue(),
        };

        const request = buildRequest(requestAttributes);
        request.baseUrl = '/forest';
        request.path = '/actions/known-action';
        request.method = 'POST';
        request.user = { id: 30 };

        const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', {
          ...defaultDependencies,
          actionAuthorizationService,
          authorizationService,
          modelsManager,
          configStore,
        });

        return {
          smartActionActionApprovalRequestData: permissionMiddlewareCreator.smartAction()[0],
          smartActionPermission: permissionMiddlewareCreator.smartAction()[1],
          smartActionRecordIds: permissionMiddlewareCreator.smartAction()[2],
          request,
          actionAuthorizationService,
          authorizationService,
          configStore,
          modelsManager,
        };
      }

      describe('when the request contains requester_id', () => {
        it('should reject with UnprocessableError (prevent forged request)', async () => {
          const {
            smartActionActionApprovalRequestData,
            request,
            actionAuthorizationService,
          } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              requester_id: 666,
              signed_approval_request: 'signed',
            },
          });

          await expect(
            executeMiddleware(smartActionActionApprovalRequestData, request, {}),
          ).rejects.toThrow(UnprocessableError);

          expect(actionAuthorizationService.verifySignedActionParameters).not.toHaveBeenCalled();
        });
      });

      describe('when the request is an approval', () => {
        it('should get the signed parameters and change body', async () => {
          const {
            smartActionActionApprovalRequestData,
            request,
            actionAuthorizationService,
          } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              signed_approval_request: 'signed',
            },
          });

          const legitParams = {
            data: {
              attributes: {
                ...defaultAttributes,
                requester_id: 42,
              },
            },
          };

          actionAuthorizationService.verifySignedActionParameters.mockReturnValue(legitParams);

          await executeMiddleware(smartActionActionApprovalRequestData, request, {});

          expect(actionAuthorizationService.verifySignedActionParameters).toHaveBeenCalledWith(
            'signed',
          );

          expect(request.body).toBe(legitParams);
        });

        it('should hand the error to next when the signed parameters do not verify', async () => {
          const {
            smartActionActionApprovalRequestData,
            request,
            actionAuthorizationService,
          } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              signed_approval_request: 'tampered',
            },
          });
          const originalBody = request.body;
          const verificationError = new BadRequestError('Invalid signed action parameters');
          actionAuthorizationService.verifySignedActionParameters.mockImplementation(() => {
            throw verificationError;
          });
          const next = jest.fn();

          await smartActionActionApprovalRequestData(request, {}, next);

          expect(next).toHaveBeenCalledWith(verificationError);
          expect(request.body).toBe(originalBody);
        });

        it('should resolve when authorized to perform', async () => {
          const { smartActionPermission, request, actionAuthorizationService } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              ids: ['1', '2'],
              requester_id: 42,
              // At this stage signed_approval_request is no more on the request body!
            },
          });

          await expect(
            executeMiddleware(smartActionPermission, request, {}),
          ).resolves.toBeUndefined();

          expect(actionAuthorizationService.assertCanApproveCustomAction)
            .toHaveBeenCalledOnceWith({
              collectionName: 'users',
              customActionName: 'known-action',
              recordsCounterParams: {
                model: { name: 'users' },
                timezone: 'Europe/Paris',
                user: { id: 30 },
              },
              filterForCaller: { field: 'id', operator: 'in', value: ['1', '2'] },
              requesterId: 42,
              user: { id: 30 },
            });
        });

        it('should throw an error if the user is not authorized', async () => {
          const { smartActionPermission, request, actionAuthorizationService } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              requester_id: 42,
              // At this stage signed_approval_request is no more on the request body!
            },
          });

          const error = new Error('Not authorized');
          actionAuthorizationService.assertCanApproveCustomAction.mockRejectedValue(error);

          await expect(
            executeMiddleware(smartActionPermission, request, {}),
          ).rejects.toBe(error);

          expect(actionAuthorizationService.assertCanApproveCustomAction).toHaveBeenCalledOnce();
        });

        // The shape forestadmin-server signs: the selection was frozen into explicit record ids
        // when the request was created, and all_records_subset_query is always null, so an
        // approval carries no segment of its own.
        it('should not check any segment on the approval payload the server signs', async () => {
          const {
            smartActionPermission, request, actionAuthorizationService, authorizationService,
          } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              requester_id: 42,
              ids: ['1'],
              all_records: false,
              all_records_subset_query: null,
            },
          });

          await expect(
            executeMiddleware(smartActionPermission, request, {}),
          ).resolves.toBeUndefined();

          expect(authorizationService.assertCanExecuteSegmentQuery).not.toHaveBeenCalled();
          expect(actionAuthorizationService.assertCanApproveCustomAction)
            .toHaveBeenCalledOnceWith({
              collectionName: 'users',
              customActionName: 'known-action',
              recordsCounterParams: {
                model: { name: 'users' },
                timezone: 'Europe/Paris',
                user: { id: 30 },
              },
              filterForCaller: { field: 'id', operator: 'in', value: ['1'] },
              requesterId: 42,
              user: { id: 30 },
            });
        });

        // The signed payload replaces the body, never the querystring, so this is the one segment
        // an approver still controls. The frozen selection drops it before it can be run.
        it('should ignore a segment an approver appends to the querystring', async () => {
          const {
            smartActionPermission, request, actionAuthorizationService, authorizationService,
          } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              requester_id: 42,
              ids: ['1'],
              all_records: false,
              all_records_subset_query: null,
            },
          });
          request.query.segmentQuery = 'select id from users';

          await expect(
            executeMiddleware(smartActionPermission, request, {}),
          ).resolves.toBeUndefined();

          expect(authorizationService.assertCanExecuteSegmentQuery).not.toHaveBeenCalled();
          expect(actionAuthorizationService.assertCanApproveCustomAction).toHaveBeenCalledOnce();
        });
      });

      describe('when the request is a trigger', () => {
        it('should check the segment query permission on the body segment', async () => {
          const {
            smartActionPermission, request, actionAuthorizationService, authorizationService,
          } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              all_records: true,
              all_records_subset_query: { segmentQuery: 'select id from users' },
            },
          });

          await expect(
            executeMiddleware(smartActionPermission, request, {}),
          ).resolves.toBeUndefined();

          expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledTimes(1);
          expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledWith(request.user, 'users', 'select id from users');
          expect(actionAuthorizationService.assertCanTriggerCustomAction)
            .toHaveBeenCalledOnceWith({
              collectionName: 'users',
              customActionName: 'known-action',
              recordsCounterParams: {
                model: { name: 'users' },
                timezone: 'Europe/Paris',
                user: { id: 30 },
              },
              filterForCaller: { field: 'id', operator: 'in', value: [] },
              user: { id: 30 },
            });
        });

        it('should not check the body segment when the trigger targets explicit ids', async () => {
          const {
            smartActionPermission, request, actionAuthorizationService, authorizationService,
          } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              ids: ['1'],
              all_records_subset_query: { segmentQuery: 'select id from users' },
            },
          });

          await expect(
            executeMiddleware(smartActionPermission, request, {}),
          ).resolves.toBeUndefined();

          expect(authorizationService.assertCanExecuteSegmentQuery).not.toHaveBeenCalled();
          expect(actionAuthorizationService.assertCanTriggerCustomAction)
            .toHaveBeenCalledOnceWith({
              collectionName: 'users',
              customActionName: 'known-action',
              recordsCounterParams: {
                model: { name: 'users' },
                timezone: 'Europe/Paris',
                user: { id: 30 },
              },
              filterForCaller: { field: 'id', operator: 'in', value: ['1'] },
              user: { id: 30 },
            });
        });

        it('should refuse the trigger before loading records when the user cannot execute the body segment', async () => {
          const {
            smartActionPermission, request, actionAuthorizationService, authorizationService,
            configStore,
          } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              all_records: true,
              all_records_subset_query: { segmentQuery: 'select id from users' },
            },
          });

          const error = new Error('Forbidden');
          authorizationService.assertCanExecuteSegmentQuery.mockRejectedValue(error);

          await expect(
            executeMiddleware(smartActionPermission, request, {}),
          ).rejects.toBe(error);

          expect(configStore.Implementation.ResourcesGetter).not.toHaveBeenCalled();
          expect(actionAuthorizationService.assertCanTriggerCustomAction).not.toHaveBeenCalled();
        });
        describe('on a select-all through a parent', () => {
          const selectAllOfParent = {
            ...defaultAttributes,
            all_records: true,
            parent_collection_name: 'teams',
            parent_collection_id: '7',
            parent_association_name: 'members',
          };

          function setupParent({ parentInScope }) {
            Schemas.schemas.teams = { name: 'teams', primaryKeys: ['id'], fields: [] };
            const setup = setupSmartAction({ requestAttributes: selectAllOfParent });
            setup.modelsManager.getModelByName.mockImplementation((name) => ({ name }));
            setup.configStore.Implementation.ResourcesGetter.mockImplementation(() => ({
              count: async () => (parentInScope ? 1 : 0),
            }));
            setup.configStore.Implementation.HasManyGetter.mockImplementation(() => ({
              perform: async () => [[{ id: '1' }, { id: '2' }]],
            }));
            return setup;
          }

          it('should refuse a parent outside the scope as not found, before reading its records', async () => {
            const {
              smartActionPermission, request, actionAuthorizationService, configStore,
            } = setupParent({ parentInScope: false });

            await expect(executeMiddleware(smartActionPermission, request, {}))
              .rejects.toThrow(new NotFoundError('The teams #7 does not exist.'));

            expect(configStore.Implementation.HasManyGetter).not.toHaveBeenCalled();
            expect(actionAuthorizationService.assertCanTriggerCustomAction).not.toHaveBeenCalled();
          });

          it('should trigger on the related records of a parent within the scope', async () => {
            const {
              smartActionPermission, request, actionAuthorizationService, configStore,
            } = setupParent({ parentInScope: true });

            await expect(executeMiddleware(smartActionPermission, request, {}))
              .resolves.toBeUndefined();

            expect(configStore.Implementation.ResourcesGetter).toHaveBeenCalledOnceWith(
              { name: 'teams' },
              {},
              {
                filters: JSON.stringify({ field: 'id', operator: 'in', value: ['7'] }),
                timezone: 'Europe/Paris',
              },
              { id: 30 },
            );
            expect(configStore.Implementation.HasManyGetter).toHaveBeenCalledOnceWith(
              { name: 'teams' },
              { name: 'users' },
              undefined,
              {
                timezone: 'Europe/Paris',
                sort: 'id',
                page: { number: 1, size: 4000 },
                restrictFieldsOnRootModel: true,
                fields: { users: 'id' },
                recordId: '7',
                associationName: 'members',
              },
              { id: 30 },
            );
            expect(actionAuthorizationService.assertCanTriggerCustomAction)
              .toHaveBeenCalledOnceWith({
                collectionName: 'users',
                customActionName: 'known-action',
                recordsCounterParams: {
                  model: { name: 'users' },
                  timezone: 'Europe/Paris',
                  user: { id: 30 },
                },
                filterForCaller: { field: 'id', operator: 'in', value: ['1', '2'] },
                user: { id: 30 },
              });
          });
        });

        it('should check that the user is authorized to trigger', async () => {
          const { smartActionPermission, request, actionAuthorizationService } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              ids: ['1', '2'],
            },
          });

          await executeMiddleware(smartActionPermission, request, {});

          expect(actionAuthorizationService.assertCanTriggerCustomAction)
            .toHaveBeenCalledOnceWith({
              collectionName: 'users',
              customActionName: 'known-action',
              recordsCounterParams: {
                model: { name: 'users' },
                timezone: 'Europe/Paris',
                user: { id: 30 },
              },
              filterForCaller: { field: 'id', operator: 'in', value: ['1', '2'] },
              user: { id: 30 },
            });
        });

        it('should handle the error if the user is not authorized', async () => {
          const { smartActionPermission, request, actionAuthorizationService } = setupSmartAction();

          const error = new Error('Not authorized');
          actionAuthorizationService.assertCanTriggerCustomAction.mockRejectedValue(error);

          await expect(
            executeMiddleware(smartActionPermission, request, {}),
          ).rejects.toBe(error);

          expect(actionAuthorizationService.assertCanTriggerCustomAction).toHaveBeenCalledOnce();
        });
      });

      describe('with a single-record action', () => {
        // eslint-disable-next-line jest/no-hooks
        beforeEach(() => {
          Schemas.schemas.users.actions = [{ name: 'known-action', type: 'single' }];
        });

        it.each([
          ['two ids', { ids: ['1', '2'] }],
          ['no id', { ids: [] }],
          ['a select-all', { ids: ['1'], all_records: true }],
        ])('should refuse %s before checking permissions', async (_, selection) => {
          const {
            smartActionPermission, request, actionAuthorizationService, modelsManager,
          } = setupSmartAction({ requestAttributes: { ...defaultAttributes, ...selection } });

          await expect(executeMiddleware(smartActionPermission, request, {}))
            .rejects.toThrow(new UnprocessableError('This action can only be triggered on one record at a time.'));

          expect(modelsManager.getModelByName).not.toHaveBeenCalled();
          expect(actionAuthorizationService.assertCanTriggerCustomAction).not.toHaveBeenCalled();
        });

        it('should refuse to approve a request naming several ids', async () => {
          const { smartActionPermission, request, actionAuthorizationService } = setupSmartAction({
            requestAttributes: { ...defaultAttributes, ids: ['1', '2'], requester_id: 42 },
          });

          await expect(executeMiddleware(smartActionPermission, request, {}))
            .rejects.toThrow(UnprocessableError);

          expect(actionAuthorizationService.assertCanApproveCustomAction).not.toHaveBeenCalled();
        });

        it('should check permissions on exactly one id', async () => {
          const { smartActionPermission, request, actionAuthorizationService } = setupSmartAction({
            requestAttributes: { ...defaultAttributes, ids: ['1'] },
          });

          await expect(executeMiddleware(smartActionPermission, request, {}))
            .resolves.toBeUndefined();

          expect(actionAuthorizationService.assertCanTriggerCustomAction)
            .toHaveBeenCalledOnceWith({
              collectionName: 'users',
              customActionName: 'known-action',
              recordsCounterParams: {
                model: { name: 'users' },
                timezone: 'Europe/Paris',
                user: { id: 30 },
              },
              filterForCaller: { field: 'id', operator: 'in', value: ['1'] },
              user: { id: 30 },
            });
        });
      });

      describe('with a composite pk', () => {
        it('should create the right filter', async () => {
          Schemas.schemas = {
            users: {
              name: 'users',
              idField: 'forestCompositePrimary',
              primaryKeys: ['bookId', 'authorId'],
              isCompositePrimary: true,
              actions: [{
                name: 'known-action',
              }],
            },
          };

          const {
            smartActionPermission, request, actionAuthorizationService, modelsManager,
          } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
              ids: ['1-1', '2|2'],
            },
          });

          await executeMiddleware(smartActionPermission, request, {});

          expect(modelsManager.getModelByName).toHaveBeenCalledOnce();

          expect(actionAuthorizationService.assertCanTriggerCustomAction)
            .toHaveBeenCalledOnceWith({
              collectionName: 'users',
              customActionName: 'known-action',
              recordsCounterParams: {
                model: { name: 'users' },
                timezone: 'Europe/Paris',
                user: { id: 30 },
              },
              filterForCaller: {
                aggregator: 'or',
                conditions: [
                  { aggregator: 'and', conditions: [{ field: 'bookId', operator: 'equal', value: '1' }, { field: 'authorId', operator: 'equal', value: '1' }] },
                  { aggregator: 'and', conditions: [{ field: 'bookId', operator: 'equal', value: '2' }, { field: 'authorId', operator: 'equal', value: '2' }] }],
              },
              user: { id: 30 },
            });
        });
      });

      describe('with a virtual collection (SmartCollection)', () => {
        it('should not calculate filter nor retrieve model', async () => {
          Schemas.schemas = {
            users: {
              name: 'users',
              idField: 'id',
              isVirtual: true,
              actions: [{
                name: 'known-action',
              }],
            },
          };

          const {
            smartActionPermission, request, actionAuthorizationService, modelsManager,
          } = setupSmartAction({
            requestAttributes: {
              ...defaultAttributes,
            },
          });

          await executeMiddleware(smartActionPermission, request, {});

          expect(modelsManager.getModelByName).not.toHaveBeenCalledOnce();

          expect(actionAuthorizationService.assertCanTriggerCustomAction)
            .toHaveBeenCalledOnceWith({
              collectionName: 'users',
              customActionName: 'known-action',
              recordsCounterParams: {
                model: undefined,
                timezone: 'Europe/Paris',
                user: { id: 30 },
              },
              filterForCaller: undefined,
              user: { id: 30 },
            });
        });
      });
    });

    describe('_ensureRecordIdsInScope', () => {
      const defaultResponse = {};
      const defaultRecordIdsInScopeAttributes = {
        collection_name: 'users',
        values: {},
        ids: [],
        all_records: false,
        smart_action_id: 'users-action@@@bulk',
      };

      const getDependencies = () => ({
        ...defaultDependencies,
        modelsManager: {
          getModelByName: jest.fn().mockReturnValue({ name: 'users' }),
        },
        // Used by RecordsCounter
        configStore: {
          Implementation: {
            getModelName: jest.fn().mockReturnValue('users'),
            ResourcesGetter: jest.fn().mockImplementation(() => ({ count: () => 3 })),
          },
        },
      });

      it('should return a middleware', () => {
        expect.assertions(1);

        const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', defaultDependencies);
        const middleware = permissionMiddlewareCreator._ensureRecordIdsInScope({});
        expect(typeof middleware).toBe('function');
      });

      describe('with a simple pk', () => {
        // eslint-disable-next-line jest/no-hooks
        beforeEach(() => {
          Schemas.schemas = {
            users: {
              name: 'users',
              idField: 'id',
              primaryKeys: ['id'],
              isCompositePrimary: false,
            },
          };
        });

        it('should call next() when selecting all records', async () => {
          expect.assertions(2);

          const request = buildRequest({ ...defaultRecordIdsInScopeAttributes, all_records: true });
          const next = jest.fn();

          const dependencies = getDependencies();
          const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', dependencies);
          const middleware = permissionMiddlewareCreator._ensureRecordIdsInScope();
          await middleware(request, defaultResponse, next);

          expect(next).toHaveBeenCalledTimes(1);
          expect(next).toHaveBeenCalledWith();
        });

        it('answers 400 on the execute route of a bulk action sent without ids', async () => {
          Schemas.schemas = {
            users: {
              name: 'users',
              idField: 'id',
              primaryKeys: ['id'],
              isCompositePrimary: false,
              actions: [{ name: 'known-action', type: 'bulk' }],
            },
          };
          const request = buildRequest({ collection_name: 'users', all_records: false });
          Object.assign(request, { baseUrl: '/forest', path: '/actions/known-action', method: 'POST' });
          const statusReturnValue = { send: jest.fn() };
          const response = { status: jest.fn().mockReturnValue(statusReturnValue) };
          const next = jest.fn();

          const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', getDependencies());
          await permissionMiddlewareCreator.smartAction()[2](request, response, next);

          expect(response.status).toHaveBeenCalledOnceWith(400);
          expect(next).not.toHaveBeenCalled();
        });

        it('counts the ids of the execute route when all_records is not the boolean true', async () => {
          expect.assertions(2);

          Schemas.schemas = {
            users: {
              name: 'users', idField: 'id', primaryKeys: ['id'], isCompositePrimary: false,
            },
          };

          const request = buildRequest({
            ...defaultRecordIdsInScopeAttributes, ids: ['1', '2'], all_records: 'true',
          });
          const next = jest.fn();
          const statusReturnValue = { send: jest.fn() };
          const response = { status: jest.fn().mockReturnValue(statusReturnValue) };

          const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', getDependencies());
          await permissionMiddlewareCreator.smartAction()[2](request, response, next);

          expect(response.status).toHaveBeenCalledOnceWith(400);
          expect(next).not.toHaveBeenCalled();
        });

        it('should call next() when speficied records are allowed', async () => {
          expect.assertions(3);

          const request = buildRequest({ ...defaultRecordIdsInScopeAttributes, ids: ['1', '2', '3'] });
          const next = jest.fn();
          const response = { status: jest.fn() };

          const dependencies = getDependencies();
          const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', dependencies);
          const middleware = permissionMiddlewareCreator._ensureRecordIdsInScope();
          await middleware(request, response, next);

          expect(response.status).not.toHaveBeenCalled();
          expect(next).toHaveBeenCalledTimes(1);
          expect(next).toHaveBeenCalledWith();
        });

        it('should raise a 400 http response when one of the specified records are not allowed', async () => {
          expect.assertions(5);

          const request = buildRequest({ ...defaultRecordIdsInScopeAttributes, ids: ['1', '2'] });
          const next = jest.fn();
          const statusReturnValue = { send: jest.fn() };
          const response = { status: jest.fn().mockReturnValue(statusReturnValue) };

          const dependencies = getDependencies();
          const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', dependencies);
          const middleware = permissionMiddlewareCreator._ensureRecordIdsInScope();
          await middleware(request, response, next);

          expect(response.status).toHaveBeenCalledTimes(1);
          expect(response.status).toHaveBeenCalledWith(400);
          expect(statusReturnValue.send).toHaveBeenCalledTimes(1);
          expect(statusReturnValue.send).toHaveBeenCalledWith({
            error: 'Smart Action: target records are out of scope',
          });
          expect(next).not.toHaveBeenCalled();
        });
      });

      describe('with a composite pk', () => {
        // eslint-disable-next-line jest/no-hooks
        beforeEach(() => {
          Schemas.schemas = {
            users: {
              name: 'users',
              idField: 'forestCompositePrimary',
              primaryKeys: ['bookId', 'authorId'],
              isCompositePrimary: true,
            },
          };
        });

        it('should call next() when selecting all records', async () => {
          expect.assertions(2);

          const request = buildRequest({ ...defaultRecordIdsInScopeAttributes, all_records: true });
          const next = jest.fn();

          const dependencies = getDependencies();
          const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', dependencies);
          const middleware = permissionMiddlewareCreator._ensureRecordIdsInScope();
          await middleware(request, defaultResponse, next);

          expect(next).toHaveBeenCalledTimes(1);
          expect(next).toHaveBeenCalledWith();
        });

        it('should call next() when speficied records are allowed', async () => {
          expect.assertions(5);

          const request = buildRequest({ ...defaultRecordIdsInScopeAttributes, ids: ['1|1', '2|1', '3|1'] });
          const next = jest.fn();
          const response = { status: jest.fn() };

          const dependencies = getDependencies();
          const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', dependencies);
          const middleware = permissionMiddlewareCreator._ensureRecordIdsInScope();
          await middleware(request, response, next);

          const matchKeys = (bookId, authorId) => ({
            aggregator: 'and',
            conditions: [
              { field: 'bookId', operator: 'equal', value: bookId },
              { field: 'authorId', operator: 'equal', value: authorId },
            ],
          });
          expect(dependencies.configStore.Implementation.ResourcesGetter).toHaveBeenCalledTimes(1);
          expect(dependencies.configStore.Implementation.ResourcesGetter).toHaveBeenCalledWith(
            { name: 'users' },
            undefined,
            {
              filters: JSON.stringify({
                aggregator: 'or',
                conditions: [matchKeys('1', '1'), matchKeys('2', '1'), matchKeys('3', '1')],
              }),
              timezone: 'Europe/Paris',
            },
            undefined,
          );
          expect(response.status).not.toHaveBeenCalled();
          expect(next).toHaveBeenCalledTimes(1);
          expect(next).toHaveBeenCalledWith();
        });

        it('should raise a 400 http response when one of the specified records are not allowed', async () => {
          expect.assertions(5);

          const request = buildRequest({ ...defaultRecordIdsInScopeAttributes, ids: ['1|2', '2|1'] });
          const next = jest.fn();
          const statusReturnValue = { send: jest.fn() };
          const response = { status: jest.fn().mockReturnValue(statusReturnValue) };

          const dependencies = getDependencies();
          const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', dependencies);
          const middleware = permissionMiddlewareCreator._ensureRecordIdsInScope();
          await middleware(request, response, next);

          expect(response.status).toHaveBeenCalledTimes(1);
          expect(response.status).toHaveBeenCalledWith(400);
          expect(statusReturnValue.send).toHaveBeenCalledTimes(1);
          expect(statusReturnValue.send).toHaveBeenCalledWith({
            error: 'Smart Action: target records are out of scope',
          });
          expect(next).not.toHaveBeenCalled();
        });
      });

      describe('with a smart collection', () => {
        it('should call next() since no scope can be configured', async () => {
          expect.assertions(2);

          Schemas.schemas = {
            users: {
              name: 'users',
              idField: 'id',
              primaryKeys: ['id'],
              isVirtual: true,
            },
          };

          const request = buildRequest({ ...defaultRecordIdsInScopeAttributes, ids: ['1'] });
          const next = jest.fn();

          const dependencies = getDependencies();
          const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', dependencies);
          const middleware = permissionMiddlewareCreator._ensureRecordIdsInScope();
          await middleware(request, defaultResponse, next);

          expect(next).toHaveBeenCalledTimes(1);
          expect(next).toHaveBeenCalledWith();
        });
      });
    });

    describe('when the action requires an approval', () => {
      const users = [
        { id: '1', status: 'live', inScope: true },
        { id: '2', status: 'live', inScope: true },
        { id: '3', status: 'live', inScope: false },
      ];
      const liveCondition = { field: 'status', operator: 'equal', value: 'live' };
      const outOfScopeBody = { error: 'Smart Action: target records are out of scope' };

      function matches(record, filter) {
        if (filter.aggregator === 'and') {
          return filter.conditions.every((condition) => matches(record, condition));
        }
        return filter.operator === 'in'
          ? filter.value.includes(record[filter.field])
          : record[filter.field] === filter.value;
      }

      function setupApproval({
        attributes,
        action = { name: 'known-action', type: 'bulk' },
        isVirtual = false,
        canTrigger = true,
        condition = null,
        signedAttributes = null,
        failsToCount = false,
      }) {
        Schemas.schemas = {
          users: {
            name: 'users', idField: 'id', primaryKeys: ['id'], isVirtual, actions: [action],
          },
        };
        const permissionService = {
          canTriggerCustomAction: jest.fn().mockResolvedValue(canTrigger),
          canApproveCustomAction: jest.fn().mockResolvedValue(true),
          doesTriggerCustomActionRequiresApproval: jest.fn().mockResolvedValue(true),
          getConditionalTriggerCondition: jest.fn().mockResolvedValue(null),
          getConditionalApproveCondition: jest.fn().mockResolvedValue(null),
          getConditionalRequiresApprovalCondition: jest.fn().mockResolvedValue(condition),
          getConditionalApproveConditions: jest.fn()
            .mockResolvedValue(condition ? new Map([[9, condition]]) : null),
          getRoleIdsAllowedToApproveWithoutConditions: jest.fn().mockResolvedValue([7, 8]),
        };
        const verifySignedActionParameters = jest.fn()
          .mockReturnValue({ data: { attributes: signedAttributes } });
        const inScopeUsers = users.filter(({ inScope }) => inScope);

        const middlewares = createPermissionMiddlewareCreator('users', {
          actionAuthorizationService: new ActionAuthorizationService({
            forestAdminClient: { permissionService, verifySignedActionParameters },
          }),
          authorizationService: { assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue() },
          logger: { error: jest.fn() },
          modelsManager: { getModelByName: jest.fn().mockReturnValue({ name: 'users' }) },
          configStore: {
            Implementation: {
              getModelName: jest.fn().mockReturnValue('users'),
              ResourcesGetter: jest.fn().mockImplementation((model, options, { filters }) => ({
                perform: async () => [inScopeUsers],
                count: async ({ excludesScope }) => {
                  if (failsToCount) throw new Error('count failed');
                  return (excludesScope ? users : inScopeUsers)
                    .filter((record) => matches(record, JSON.parse(filters))).length;
                },
              })),
            },
          },
        }).smartAction();

        const request = {
          ...buildRequest(attributes),
          baseUrl: '/forest',
          path: '/actions/known-action',
          method: 'POST',
          user: { id: 30 },
        };

        // Resolves with what the caller receives, or 'handler' when the action may run.
        // Each middleware must either answer or call next, once.
        async function run() {
          const send = jest.fn();
          const response = { status: jest.fn().mockReturnValue({ send }) };
          const [errorMiddleware, ...checks] = [...middlewares].reverse();

          // eslint-disable-next-line no-restricted-syntax
          for (const check of checks.reverse()) {
            const next = jest.fn();
            // eslint-disable-next-line no-await-in-loop
            await check(request, response, next);
            expect(send.mock.calls.length + next.mock.calls.length).toBe(1);
            const [error] = next.mock.calls[0] ?? [];
            if (error) errorMiddleware(error, request, response, jest.fn());
            if (send.mock.calls.length) {
              return { status: response.status.mock.calls[0][0], body: send.mock.calls[0][0] };
            }
          }
          return 'handler';
        }

        return { run, request, verifySignedActionParameters };
      }

      const approvalRequired = (roleIdsAllowedToApprove) => ({
        status: 403,
        body: {
          errors: [{
            status: 403,
            detail: 'This action requires to be approved.',
            name: 'CustomActionRequiresApprovalError',
            data: { roleIdsAllowedToApprove },
          }],
        },
      });

      describe.each([
        ['for every record', null, [7, 8]],
        ['under a condition on the records', liveCondition, [7, 8, 9]],
      ])('%s', (_, condition, roleIds) => {
        it('answers 400 when the selected record is outside the caller scope', async () => {
          const { run } = setupApproval({ attributes: { ids: ['3'] }, condition });

          await expect(run()).resolves.toStrictEqual({ status: 400, body: outOfScopeBody });
        });

        it('answers 400 when one of the selected records is outside the caller scope', async () => {
          const { run } = setupApproval({ attributes: { ids: ['1', '3'] }, condition });

          await expect(run()).resolves.toStrictEqual({ status: 400, body: outOfScopeBody });
        });

        it('asks for the approval of the allowed roles when every record is in the caller scope', async () => {
          const { run } = setupApproval({ attributes: { ids: ['1', '2'] }, condition });

          await expect(run()).resolves.toStrictEqual(approvalRequired(roleIds));
        });
      });

      it('answers 500 when the scope of the records cannot be read', async () => {
        const { run } = setupApproval({ attributes: { ids: ['1'] }, failsToCount: true });

        await expect(run()).resolves.toStrictEqual({
          status: 500, body: { error: 'Smart Action: failed to evaluate permissions' },
        });
      });

      it('answers 403 without the trigger permission, whatever the scope of the record', async () => {
        const { run } = setupApproval({ attributes: { ids: ['3'] }, canTrigger: false });

        await expect(run()).resolves.toStrictEqual({
          status: 403,
          body: {
            errors: [{
              status: 403,
              detail: "You don't have permission to trigger this action.",
              name: 'CustomActionTriggerForbiddenError',
            }],
          },
        });
      });

      it('runs an approved request on the signed records, in the approver scope', async () => {
        const signedAttributes = { ids: ['1', '2'], requester_id: 42 };
        const { run, request, verifySignedActionParameters } = setupApproval({
          attributes: { ids: ['3'], signed_approval_request: 'signed' }, signedAttributes,
        });

        await expect(run()).resolves.toBe('handler');
        expect(verifySignedActionParameters).toHaveBeenCalledWith('signed');
        expect(request.body).toStrictEqual({ data: { attributes: signedAttributes } });
      });

      it('answers 400 to an approved request on a record outside the approver scope', async () => {
        const { run } = setupApproval({
          attributes: { ids: ['1'], signed_approval_request: 'signed' },
          signedAttributes: { ids: ['3'], requester_id: 42 },
        });

        await expect(run()).resolves.toStrictEqual({ status: 400, body: outOfScopeBody });
      });

      it('asks for the approval of a global action', async () => {
        const { run } = setupApproval({
          attributes: {}, action: { name: 'known-action', type: 'global' },
        });

        await expect(run()).resolves.toStrictEqual(approvalRequired([7, 8]));
      });

      it('asks for the approval of a select-all', async () => {
        const { run } = setupApproval({ attributes: { all_records: true } });

        await expect(run()).resolves.toStrictEqual(approvalRequired([7, 8]));
      });

      it('asks for the approval of an action on a smart collection', async () => {
        const { run } = setupApproval({ attributes: { ids: ['3'] }, isVirtual: true });

        await expect(run()).resolves.toStrictEqual(approvalRequired([7, 8]));
      });
    });

    it('should generate an array of middlewares', () => {
      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(
        'users',
        { ...defaultDependencies },
      );

      const smartActionPermissionMiddlewares = permissionMiddlewareCreator
        .smartAction({ name: 'users' });

      expect(smartActionPermissionMiddlewares).toHaveLength(4);
      expect(typeof smartActionPermissionMiddlewares[0]).toBe('function');
      expect(typeof smartActionPermissionMiddlewares[1]).toBe('function');
      expect(typeof smartActionPermissionMiddlewares[2]).toBe('function');
      expect(typeof smartActionPermissionMiddlewares[3]).toBe('function');
    });
  });

  describe('smartActionHook', () => {
    const recordAction = { name: 'known-action', type: 'bulk' };
    const hookAttributes = {
      collection_name: 'users',
      ids: ['1', '2'],
      all_records: false,
    };

    function expectCountedIds(ResourcesGetter, request, ids) {
      expect(ResourcesGetter).toHaveBeenCalledTimes(1);
      expect(ResourcesGetter).toHaveBeenCalledWith(
        { name: 'users' },
        undefined,
        {
          filters: JSON.stringify({ field: 'id', operator: 'in', value: ids }),
          timezone: 'Europe/Paris',
        },
        request.user,
      );
    }

    function setupSmartActionHook({
      body = { data: { attributes: hookAttributes } },
      count = 2,
      isVirtual = false,
      canRequest = jest.fn().mockResolvedValue(),
      primaryKeys = ['id'],
      countError = null,
      action = recordAction,
      fields = [],
      query = { timezone: 'Europe/Paris' },
    } = {}) {
      Schemas.schemas = {
        users: {
          name: 'users',
          idField: 'id',
          primaryKeys,
          isCompositePrimary: primaryKeys.length > 1,
          isVirtual,
          fields,
          actions: [action],
        },
      };
      const resourcesCount = jest.fn().mockResolvedValue(count);
      if (countError) resourcesCount.mockRejectedValue(countError);
      const logger = { error: jest.fn() };
      const ResourcesGetter = jest.fn().mockImplementation(() => ({ count: resourcesCount }));
      const actionAuthorizationService = { assertCanRequestCustomActionParameters: canRequest };
      const authorizationService = { assertCanExecuteSegmentQuery: jest.fn().mockResolvedValue() };
      const permissionMiddlewareCreator = createPermissionMiddlewareCreator('users', {
        ...defaultDependencies,
        actionAuthorizationService,
        authorizationService,
        logger,
        modelsManager: { getModelByName: jest.fn().mockReturnValue({ name: 'users' }) },
        configStore: {
          Implementation: {
            getModelName: jest.fn().mockReturnValue('users'),
            ResourcesGetter,
          },
        },
      });

      const request = { query, body, user: { id: 30 } };
      const send = jest.fn();
      const response = { status: jest.fn().mockReturnValue({ send }) };
      const [checkPermission, checkScope] = permissionMiddlewareCreator.smartActionHook(action);

      async function run() {
        const permissionNext = jest.fn();
        await checkPermission(request, response, permissionNext);
        if (permissionNext.mock.calls.length !== 1 || permissionNext.mock.calls[0].length) {
          return { stoppedAt: 'permission', next: permissionNext };
        }
        const scopeNext = jest.fn();
        await checkScope(request, response, scopeNext);
        return { stoppedAt: scopeNext.mock.calls.length ? null : 'scope', next: scopeNext };
      }

      return {
        run,
        request,
        response,
        send,
        resourcesCount,
        ResourcesGetter,
        logger,
        actionAuthorizationService,
        authorizationService,
      };
    }

    it('checks that the user role may trigger the action before the hook runs', async () => {
      const { run, request, actionAuthorizationService } = setupSmartActionHook();

      const { stoppedAt, next } = await run();

      expect(actionAuthorizationService.assertCanRequestCustomActionParameters)
        .toHaveBeenCalledOnceWith({
          user: request.user,
          customActionName: 'known-action',
          collectionName: 'users',
        });
      expect(stoppedAt).toBeNull();
      expect(next).toHaveBeenCalledWith();
    });

    it('stops with the permission error when the user role may not trigger the action', async () => {
      const error = new Error('Forbidden');
      const { run, resourcesCount } = setupSmartActionHook({
        canRequest: jest.fn().mockRejectedValue(error),
      });

      const { stoppedAt, next } = await run();

      expect(stoppedAt).toBe('permission');
      expect(next).toHaveBeenCalledOnceWith(error);
      expect(resourcesCount).not.toHaveBeenCalled();
    });

    it('answers 400 when a selected record is outside the user scope', async () => {
      const { run, response, send } = setupSmartActionHook({ count: 1 });

      const { stoppedAt, next } = await run();

      expect(stoppedAt).toBe('scope');
      expect(next).not.toHaveBeenCalled();
      expect(response.status).toHaveBeenCalledOnceWith(400);
      expect(send).toHaveBeenCalledOnceWith({
        error: 'Smart Action: target records are out of scope',
      });
    });

    it('goes on when every selected record is in the user scope', async () => {
      const {
        run, request, response, ResourcesGetter,
      } = setupSmartActionHook({ count: 2 });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBeNull();
      expectCountedIds(ResourcesGetter, request, ['1', '2']);
      expect(response.status).not.toHaveBeenCalled();
    });

    it('answers 400 on a select-all whose explicit ids fall outside the user scope', async () => {
      const {
        run, request, response, ResourcesGetter,
      } = setupSmartActionHook({
        count: 1,
        body: { data: { attributes: { ...hookAttributes, all_records: true } } },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBe('scope');
      expectCountedIds(ResourcesGetter, request, ['1', '2']);
      expect(response.status).toHaveBeenCalledOnceWith(400);
    });

    it('counts each repeated id once', async () => {
      const { run, request, ResourcesGetter } = setupSmartActionHook({
        count: 1,
        body: { data: { attributes: { ...hookAttributes, ids: ['1', '1'] } } },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBeNull();
      expectCountedIds(ResourcesGetter, request, ['1']);
    });

    it('answers 400 when a record action carries null ids outside a select-all', async () => {
      const { run, response, resourcesCount } = setupSmartActionHook({
        body: { data: { attributes: { ...hookAttributes, ids: null } } },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBe('scope');
      expect(resourcesCount).not.toHaveBeenCalled();
      expect(response.status).toHaveBeenCalledOnceWith(400);
    });

    it('goes on with no ids on a select-all', async () => {
      const { run, resourcesCount } = setupSmartActionHook({
        body: { data: { attributes: { collection_name: 'users', all_records: true } } },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBeNull();
      expect(resourcesCount).not.toHaveBeenCalled();
    });

    it('answers 500 and logs the stack when the count fails on a circular error', async () => {
      const countError = new Error('boom');
      countError.self = countError;
      const { run, response, logger } = setupSmartActionHook({ countError });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBe('scope');
      expect(logger.error).toHaveBeenCalledOnceWith(
        `Smart Action: failed to evaluate permissions: ${countError.stack}`,
      );
      expect(response.status).toHaveBeenCalledOnceWith(500);
    });

    it('answers 400 without counting when the selected ids are not a list', async () => {
      const { run, response, resourcesCount } = setupSmartActionHook({
        body: { data: { attributes: { ...hookAttributes, ids: { 0: '1' } } } },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBe('scope');
      expect(resourcesCount).not.toHaveBeenCalled();
      expect(response.status).toHaveBeenCalledOnceWith(400);
    });

    it('answers 400 without counting when a composite id lacks a key part', async () => {
      const { run, response, resourcesCount } = setupSmartActionHook({
        primaryKeys: ['a', 'b'],
        body: { data: { attributes: { ...hookAttributes, ids: ['1', '2|3'] } } },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBe('scope');
      expect(resourcesCount).not.toHaveBeenCalled();
      expect(response.status).toHaveBeenCalledOnceWith(400);
    });

    it.each([
      ['a nested list', ['1', ['2', '3']]],
      ['an object', ['1', { id: '2' }]],
      ['null', ['1', null]],
    ])('answers 400 without counting when a selected id is %s', async (_, ids) => {
      const { run, response, resourcesCount } = setupSmartActionHook({
        body: { data: { attributes: { ...hookAttributes, ids } } },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBe('scope');
      expect(resourcesCount).not.toHaveBeenCalled();
      expect(response.status).toHaveBeenCalledOnceWith(400);
    });

    it('answers 400 without counting when an id of a numeric key is not an integer', async () => {
      const { run, response, resourcesCount } = setupSmartActionHook({
        fields: [{ field: 'id', type: 'Number' }],
        body: { data: { attributes: { ...hookAttributes, ids: ['1', '1e3'] } } },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBe('scope');
      expect(resourcesCount).not.toHaveBeenCalled();
      expect(response.status).toHaveBeenCalledOnceWith(400);
    });

    it('counts integer ids of a numeric key, sent as strings or numbers', async () => {
      const { run, request, ResourcesGetter } = setupSmartActionHook({
        fields: [{ field: 'id', type: 'Number' }],
        body: { data: { attributes: { ...hookAttributes, ids: ['-1', 2] } } },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBeNull();
      expectCountedIds(ResourcesGetter, request, ['-1', 2]);
    });

    it('matches a NULL part of a composite id as null', async () => {
      const { run, request, ResourcesGetter } = setupSmartActionHook({
        count: 1,
        primaryKeys: ['a', 'b'],
        fields: [{ field: 'a', type: 'Number' }, { field: 'b', type: 'Number' }],
        body: { data: { attributes: { ...hookAttributes, ids: ['1|null'] } } },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBeNull();
      expect(ResourcesGetter).toHaveBeenCalledTimes(1);
      expect(ResourcesGetter).toHaveBeenCalledWith(
        { name: 'users' },
        undefined,
        {
          filters: JSON.stringify({
            aggregator: 'or',
            conditions: [{
              aggregator: 'and',
              conditions: [
                { field: 'a', operator: 'equal', value: '1' },
                { field: 'b', operator: 'equal', value: null },
              ],
            }],
          }),
          timezone: 'Europe/Paris',
        },
        request.user,
      );
    });

    it('counts in UTC when the request carries no timezone', async () => {
      const { run, request, ResourcesGetter } = setupSmartActionHook({ query: {} });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBeNull();
      expect(ResourcesGetter).toHaveBeenCalledTimes(1);
      expect(ResourcesGetter).toHaveBeenCalledWith(
        { name: 'users' },
        undefined,
        {
          filters: JSON.stringify({ field: 'id', operator: 'in', value: ['1', '2'] }),
          timezone: 'UTC',
        },
        request.user,
      );
    });

    it('does not check the segment of an explicit id selection', async () => {
      const { run, authorizationService } = setupSmartActionHook({
        body: {
          data: {
            attributes: {
              ...hookAttributes,
              all_records_subset_query: { segmentQuery: 'select id from users' },
            },
          },
        },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBeNull();
      expect(authorizationService.assertCanExecuteSegmentQuery).not.toHaveBeenCalled();
    });

    it('checks the segment of a select-all and does not count its records', async () => {
      const {
        run, request, resourcesCount, authorizationService,
      } = setupSmartActionHook({
        body: {
          data: {
            attributes: {
              ...hookAttributes,
              ids: [],
              all_records: true,
              all_records_subset_query: { segmentQuery: 'select id from users' },
            },
          },
        },
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBeNull();
      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanExecuteSegmentQuery).toHaveBeenCalledWith(request.user, 'users', 'select id from users');
      expect(resourcesCount).not.toHaveBeenCalled();
    });

    it('counts the selected ids against the scope when all_records is not the boolean true', async () => {
      const {
        run, request, response, ResourcesGetter,
      } = setupSmartActionHook({
        count: 1,
        body: { data: { attributes: { ...hookAttributes, all_records: 'true' } } },
      });

      const { stoppedAt } = await run();

      expectCountedIds(ResourcesGetter, request, ['1', '2']);
      expect(stoppedAt).toBe('scope');
      expect(response.status).toHaveBeenCalledOnceWith(400);
    });

    it('answers 400 when the hook body of a record action carries no selection', async () => {
      const { run, response, resourcesCount } = setupSmartActionHook({ body: {} });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBe('scope');
      expect(resourcesCount).not.toHaveBeenCalled();
      expect(response.status).toHaveBeenCalledOnceWith(400);
    });

    it('goes on with no record to check when a global action hook carries no selection', async () => {
      const { run, response, resourcesCount } = setupSmartActionHook({
        body: {},
        action: { name: 'known-action', type: 'global' },
      });

      const { stoppedAt, next } = await run();

      expect(stoppedAt).toBeNull();
      expect(next).toHaveBeenCalledWith();
      expect(resourcesCount).not.toHaveBeenCalled();
      expect(response.status).not.toHaveBeenCalled();
    });

    it('checks the role but counts no record on a smart collection', async () => {
      const {
        run, request, resourcesCount, actionAuthorizationService,
      } = setupSmartActionHook({
        isVirtual: true,
        count: 0,
      });

      const { stoppedAt } = await run();

      expect(stoppedAt).toBeNull();
      expect(actionAuthorizationService.assertCanRequestCustomActionParameters)
        .toHaveBeenCalledOnceWith({
          user: request.user,
          customActionName: 'known-action',
          collectionName: 'users',
        });
      expect(resourcesCount).not.toHaveBeenCalled();
    });
  });

  describe('stats', () => {
    it('should call assertCanRetrieveChart to ensure the user as the right permissions', async () => {
      const collectionName = 'Sith';

      const chartRequest = {
        type: 'Value',
        filter: null,
        aggregate: 'Count',
        aggregate_field: 'price',
        collection: 'books',
      };

      const authorizationService = {
        assertCanRetrieveChart: jest.fn().mockResolvedValue(),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 }, body: chartRequest };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .stats()(request, null, next))
        .toResolve();

      expect(authorizationService.assertCanRetrieveChart).toHaveBeenCalledTimes(1);
      expect(authorizationService.assertCanRetrieveChart).toHaveBeenCalledWith({
        user: request.user,
        chartRequest,
      });

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
    });

    it('should throw HTTP error 403 on rejected assertCanRetrieveChart', async () => {
      expect.assertions(3);

      const collectionName = 'Sith';

      const error = new Error();
      const authorizationService = {
        assertCanRetrieveChart: jest.fn().mockRejectedValue(error),
      };

      const permissionMiddlewareCreator = createPermissionMiddlewareCreator(collectionName, {
        ...defaultDependencies,
        authorizationService,
      });

      const request = { user: { renderingId: 20 }, body: { not: 'OK' } };
      const next = jest.fn();

      await expect(permissionMiddlewareCreator
        .stats()(request, null, next))
        .toResolve();

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(error);
    });
  });
});
