const logger = require('../logger');
const { timezoneOf } = require('../../utils/request-timezone');

const collectionsWarned = new Set();

/**
 * The records to serialize for a user: those given, or the copies the liana returns where the
 * scope of a related collection applies. The records given are never modified.
 * @param {object} context the config store and the models manager
 * @param {object|object[]} records one record or a list, returned in the same form
 * @param {{timezone?: string, fields?: Record<string, string>}} params the request's parameters
 */
async function recordsToServe({ configStore, modelsManager }, model, records, user, params) {
  const { Implementation } = configStore;
  const list = Array.isArray(records) ? records : [records];
  if (!Implementation.redactRelatedRecords || !records || !list.length) return records;

  // A smart collection has no model, so the liana knows no relation of it.
  const modelName = Implementation.getModelName(model);
  const registeredModel = modelsManager.getModelByName(modelName);
  if (!registeredModel) return records;

  if (!user) {
    if (!collectionsWarned.has(modelName)) {
      collectionsWarned.add(modelName);
      logger.warn(`Records of ${modelName} are serialized without a user: pass the user to apply the scopes of related collections.`);
    }
    return records;
  }

  const served = await Implementation.redactRelatedRecords(registeredModel, list, user, {
    timezone: timezoneOf({ query: params }),
    fields: params?.fields,
  });
  return Array.isArray(records) ? served : served[0];
}

module.exports = recordsToServe;
