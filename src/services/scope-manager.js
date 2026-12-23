const _ = require('lodash');
const { inject } = require('@forestadmin/context');
const { parseFiltersString } = require('./base-filters-parser');

const LIANA_MATCHING_TEXT_WITH_REGEX = 'forest-express-mongoose';
const TEXT_MATCH_OPERATORS = ['contains', 'not_contains', 'starts_with', 'ends_with'];

function escapeTextMatches(scope) {
  if (scope.aggregator) {
    return { ...scope, conditions: scope.conditions.map(escapeTextMatches) };
  }

  if (!TEXT_MATCH_OPERATORS.includes(scope.operator) || typeof scope.value !== 'string') {
    return scope;
  }

  const value = _.escapeRegExp(scope.value);
  // The `filter` of a smart field is the customer's code and compares the original value.
  return value === scope.value ? scope : { ...scope, value, unescapedValue: scope.value };
}

class ScopeManager {
  constructor({
    forestAdminClient,
    configStore,
  } = inject()) {
    /** @private @readonly @type {import('@forestadmin/forestadmin-client').ForestAdminClient} */
    this.forestAdminClient = forestAdminClient;
    /** @private @readonly @type {import('./config-store')} */
    this.configStore = configStore;
  }

  async appendScopeForUser(existingFilter, user, collectionName) {
    const scopeFilter = await this.getScopeForUser(user, collectionName);

    if (!scopeFilter) return existingFilter || undefined;
    if (!existingFilter) return JSON.stringify(scopeFilter);

    return JSON.stringify({
      aggregator: 'and',
      conditions: [parseFiltersString(existingFilter), scopeFilter],
    });
  }

  async getScopeForUser(user, collectionName, asString = false) {
    if (!user) throw new Error('Missing required user');
    if (!user.renderingId) throw new Error('Missing required renderingId');
    if (!collectionName) throw new Error('Missing required collectionName');

    const scope = await this.forestAdminClient.getScope({
      renderingId: user.renderingId,
      userId: user.id,
      collectionName,
      tokenTags: user.tags,
    });
    const scopeFilters = this._escapeForLiana(scope);

    return asString && !!scopeFilters ? JSON.stringify(scopeFilters) : scopeFilters;
  }

  // forest-express-mongoose reads these values as a regex, so they are escaped to match as text.
  // Drop this if it starts escaping them itself, or they would be escaped twice.
  _escapeForLiana(scope) {
    const lianaName = this.configStore?.Implementation?.getLianaName?.();
    return scope && lianaName === LIANA_MATCHING_TEXT_WITH_REGEX ? escapeTextMatches(scope) : scope;
  }

  // Whether the collection's scope also hides its records reached through a relation.
  // A client that does not read the flag yet reads as not flagged.
  async scopeAppliesToRelatedRecords(user, collectionName) {
    if (!this.forestAdminClient.scopeAppliesToRelatedRecords) return false;

    return this.forestAdminClient.scopeAppliesToRelatedRecords({
      renderingId: user.renderingId,
      collectionName,
    });
  }

  invalidateScopeCache(renderingId) {
    this.forestAdminClient.markScopesAsUpdated(renderingId);
  }
}

module.exports = ScopeManager;
