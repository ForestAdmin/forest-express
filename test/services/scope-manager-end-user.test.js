import createForestAdminClient from '@forestadmin/forestadmin-client';
import nock from 'nock';
import ScopeManager from '../../src/services/scope-manager';

const FOREST_URL = 'https://api.scopes.test';
const RENDERING_ID = 7;
const NO_RECORD = { aggregator: 'or', conditions: [] };

// The client is the real one: only the Forest server is replaced.
describe('services > ScopeManager > scopes naming the end user of the token', () => {
  const customerScope = {
    field: 'customerId', operator: 'equal', value: '{{currentUser.tags.endUser.id}}',
  };
  function setup() {
    nock.cleanAll();
    nock(FOREST_URL)
      .get('/liana/v4/permissions/users')
      .reply(200, [{
        id: 1, email: 'support@forest.test', roleId: 1, tags: { 'endUser.id': 'from-the-record', region: 'eu' },
      }]);
    nock(FOREST_URL)
      .get(`/liana/v4/permissions/renderings/${RENDERING_ID}`)
      .reply(200, {
        team: { id: 1, name: 'Support' },
        stats: [],
        collections: {
          orders: { scope: customerScope, segments: [] },
          customers: {
            scope: {
              aggregator: 'and',
              conditions: [
                { field: 'id', operator: 'equal', value: '{{currentUser.tags.endUser.id}}' },
                { field: 'region', operator: 'equal', value: '{{currentUser.tags.region}}' },
              ],
            },
            segments: [],
          },
        },
      });

    const forestAdminClient = createForestAdminClient({
      envSecret: 'a'.repeat(64),
      forestServerUrl: FOREST_URL,
      logger: () => {},
      instantCacheRefresh: false,
    });
    return new ScopeManager({ forestAdminClient });
  }

  const userWith = (tags) => ({ id: 1, renderingId: RENDERING_ID, tags });

  it.each([
    ['the list a Gateway signs', [{ key: 'endUser.id', value: '42' }]],
    ['a plain object', { 'endUser.id': '42' }],
  ])('resolves the end user from tags given as %s', async (_, tags) => {
    const scope = await setup().getScopeForUser(userWith(tags), 'orders');

    expect(scope).toStrictEqual({ field: 'customerId', operator: 'equal', value: '42' });
  });

  it('reads the end user from the token and every other tag from the Forest user', async () => {
    const tags = [{ key: 'endUser.id', value: '42' }, { key: 'region', value: 'us' }];

    const scope = await setup().getScopeForUser(userWith(tags), 'customers');

    expect(scope).toStrictEqual({
      aggregator: 'and',
      conditions: [
        { field: 'id', operator: 'equal', value: '42' },
        { field: 'region', operator: 'equal', value: 'eu' },
      ],
    });
  });

  it.each([
    ['no tags', undefined],
    ['null tags', null],
    ['an empty list', []],
    ['an empty object', {}],
    ['another tag only', [{ key: 'region', value: 'eu' }]],
    ['a blank end user', [{ key: 'endUser.id', value: ' ' }]],
  ])('matches no record when the token carries %s', async (_, tags) => {
    const scopeManager = setup();

    await expect(scopeManager.getScopeForUser(userWith(tags), 'orders'))
      .resolves.toStrictEqual(NO_RECORD);
    await expect(scopeManager.getScopeForUser(userWith(tags), 'customers'))
      .resolves.toStrictEqual(NO_RECORD);
  });

  it('keeps the request filter next to a scope matching no record', async () => {
    const filter = { field: 'status', operator: 'equal', value: 'paid' };

    const combined = await setup()
      .appendScopeForUser(JSON.stringify(filter), userWith([]), 'orders');

    expect(JSON.parse(combined)).toStrictEqual({ aggregator: 'and', conditions: [filter, NO_RECORD] });
  });

  it('gives concurrent requests of one Forest user the scope of their own end user', async () => {
    const scopeManager = setup();
    const tagLists = [
      [{ key: 'endUser.id', value: '42' }],
      [{ key: 'endUser.id', value: '43' }],
      [],
      [{ key: 'endUser.id', value: '44' }],
    ];

    const scopes = await Promise.all(tagLists
      .map((tags) => scopeManager.getScopeForUser(userWith(tags), 'orders')));

    expect(scopes).toStrictEqual([
      { field: 'customerId', operator: 'equal', value: '42' },
      { field: 'customerId', operator: 'equal', value: '43' },
      NO_RECORD,
      { field: 'customerId', operator: 'equal', value: '44' },
    ]);
  });
});
