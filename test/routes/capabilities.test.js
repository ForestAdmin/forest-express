const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');

const auth = require('../../src/services/auth');
const ipWhitelistService = require('../../src/services/ip-whitelist');
const initCapabilitiesRoutes = require('../../src/routes/capabilities');

const envSecret = Array(65).join('0');

const PUBLISHED_COLLECTIONS = [
  {
    name: 'users',
    fields: [
      {
        field: 'email', type: 'String', isFilterable: true, isSortable: false,
      },
      {
        field: 'company', type: 'Number', relationship: 'BelongsTo', isFilterable: true, isSortable: true,
      },
    ],
  },
  { name: 'invoices', fields: [{ field: 'id', type: 'Number', isFilterable: false }] },
];

const AGENT_CAPABILITIES = {
  canUseProjectionOnGetOne: false,
  canUseProjectionViaHeader: false,
  canUseProjectionViaHeaderOnList: false,
  canUseMultipleFieldsProjectionOnRelation: false,
  canUseAuditTrail: false,
  canUseAuditTrailTimeline: false,
  canSortAuditTrailTimeline: false,
  checksRelationReadPermissions: false,
  canUseNestedConditionTree: false,
  resolvesEndUserScopes: true,
};

const NO_COLLECTION = {
  agentCapabilities: AGENT_CAPABILITIES, collections: [], nativeQueryConnections: [],
};

// The liana's own JWT middleware sets `request.user` from a valid token; this stands in for it.
function createApp({ authenticated = true, publishedCollections = PUBLISHED_COLLECTIONS } = {}) {
  const app = express();
  app.use(bodyParser.json());
  app.use((req, res, next) => {
    if (authenticated) req.user = { id: 1, renderingId: 1 };
    next();
  });
  initCapabilitiesRoutes(app, { configStore: { lianaOptions: {}, publishedCollections } });
  // Express recognises an error handler by its four parameters.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((error, req, res, next) => {
    res.status(error.status || 500).send({ message: error.message });
  });

  return app;
}

describe('routes > capabilities', () => {
  // eslint-disable-next-line jest/no-hooks
  beforeEach(() => {
    auth.initAuth({ envSecret });
    jest.spyOn(ipWhitelistService, 'isIpWhitelistRetrieved').mockReturnValue(true);
    jest.spyOn(ipWhitelistService, 'isIpValid').mockReturnValue(true);
  });

  // eslint-disable-next-line jest/no-hooks
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('#POST /forest/_internal/capabilities', () => {
    it('answers the requested published collection with the v2 contract', async () => {
      const response = await request(createApp())
        .post('/forest/_internal/capabilities')
        .send({ collectionNames: ['users'] });

      expect(response.status).toBe(200);
      expect(response.body).toStrictEqual({
        agentCapabilities: AGENT_CAPABILITIES,
        collections: [
          {
            name: 'users',
            fields: [
              {
                name: 'email',
                type: 'String',
                operators: ['blank', 'equal', 'not_equal', 'present', 'in', 'contains', 'not_contains', 'ends_with', 'starts_with'],
                isGroupable: true,
                sortable: false,
              },
              { name: 'company', type: 'ManyToOne', isGroupable: true },
            ],
            aggregationCapabilities: {
              supportGroups: true, supportedDateOperations: ['Year', 'Month', 'Week', 'Day'],
            },
          },
        ],
        nativeQueryConnections: [],
      });
    });

    it('leaves out an unpublished collection name, revealing nothing about it', async () => {
      const response = await request(createApp())
        .post('/forest/_internal/capabilities')
        .send({ collectionNames: ['secrets'] });

      expect(response.status).toBe(200);
      expect(response.body).toStrictEqual(NO_COLLECTION);
    });

    it('answers no collection to a request without a body', async () => {
      const response = await request(createApp()).post('/forest/_internal/capabilities');

      expect(response.status).toBe(200);
      expect(response.body).toStrictEqual(NO_COLLECTION);
    });

    it('answers 404 while the agent has no published schema, so a caller keeps its fallback', async () => {
      const response = await request(createApp({ publishedCollections: null }))
        .post('/forest/_internal/capabilities')
        .send({ collectionNames: ['users'] });

      expect(response.status).toBe(404);
      expect(response.body).toStrictEqual({});
    });

    it('answers 401 rather than 404 to an unauthenticated caller before any schema', async () => {
      const app = createApp({ authenticated: false, publishedCollections: null });

      const response = await request(app)
        .post('/forest/_internal/capabilities')
        .send({ collectionNames: ['users'] });

      expect(response.status).toBe(401);
    });

    it('answers 401 without an authenticated user, like every other agent route', async () => {
      const response = await request(createApp({ authenticated: false }))
        .post('/forest/_internal/capabilities')
        .send({ collectionNames: ['users'] });

      expect(response.status).toBe(401);
      expect(response.body).toStrictEqual({ message: 'Forest cannot authenticate the user for this request.' });
    });

    it('answers 403 from an IP address outside the whitelist', async () => {
      ipWhitelistService.isIpValid.mockReturnValue(false);
      jest.spyOn(ipWhitelistService, 'retrieve').mockResolvedValue();

      const response = await request(createApp())
        .post('/forest/_internal/capabilities')
        .send({ collectionNames: ['users'] });

      expect(response.status).toBe(403);
      expect(response.body.message).toMatch(/^IP address rejected/);
    });
  });
});
