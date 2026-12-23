const { inject } = require('@forestadmin/context');
const { default: ForbiddenError } = require('../utils/errors/forbidden-error');

const END_USER_TAG_PREFIX = 'endUser.';

function namesEndUser(tags) {
  const keys = Array.isArray(tags) ? tags.map((tag) => tag?.key) : Object.keys(tags || {});
  return keys.some((key) => typeof key === 'string' && key.startsWith(END_USER_TAG_PREFIX));
}

// What the client answers for a scope naming an end user when the token has none.
function matchesNoRecord(scope) {
  return scope?.aggregator === 'or' && scope.conditions.length === 0;
}

// For routes answering with data no scope can filter.
function refuseEndUser(collectionName) {
  return async (request, response, next) => {
    try {
      const { user } = request;
      // The authentication of the route answers.
      if (!user) return next();

      if (namesEndUser(user.tags)
        || matchesNoRecord(await inject().scopeManager.getScopeForUser(user, collectionName))) {
        throw new ForbiddenError('This route does not serve end users.');
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = refuseEndUser;
