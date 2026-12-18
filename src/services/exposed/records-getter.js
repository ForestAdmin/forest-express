const { pick } = require('lodash');
const { inject } = require('@forestadmin/context');
const ParamsFieldsDeserializer = require('../../deserializers/params-fields');
const QueryDeserializer = require('../../deserializers/query');
const Schemas = require('../../generators/schemas');
const AbstractRecordService = require('./abstract-records-service');
const { keepInScope } = require('../record-scope');
const { default: NotFoundError } = require('../../utils/errors/not-found-error');

class RecordsGetter extends AbstractRecordService {
  static isExplicitIdSelection(attrs) {
    return Boolean(attrs?.allRecords !== true && attrs?.ids);
  }

  static getSelectionSegmentQuery(attrs) {
    if (RecordsGetter.isExplicitIdSelection(attrs)) return null;
    return attrs?.allRecordsSubsetQuery?.segmentQuery || null;
  }

  /**
   * @param extraParams Deprecated. Should be removed for forest-express@10
   */
  async getAll(extraParams = {}) {
    const { ResourcesGetter } = this.Implementation;

    // Load records
    const params = { ...this.params, ...extraParams };
    // Customer code reads related records as stored; only what the agent serves is emptied.
    const getter = new ResourcesGetter(
      this.model,
      this.lianaOptions,
      params,
      this.user,
      { redactRelatedRecords: false },
    );
    const [records, fieldsSearched] = await getter.perform();

    this.lastRead = {
      // For the scopes applied on serialization
      params,
      // For 'meta' generation on serialization (used for search highlighting on the frontend)
      searchValue: params.search,
      fieldsSearched,
      // For smartfield serialization
      fieldsPerModel: new ParamsFieldsDeserializer(params.fields).perform(),
    };
    this.reads.set(records, this.lastRead);
    return records;
  }

  /**
   * Takes a request from a frontend bulk action (bulk smart-action, bulk delete, ...) and
   * returns the list of ids that should be affected.
   *
   * @fixme why are we testing for attrs?.allRecords !== true && attrs.ids to detect "all records"
   *        queries? IMHO this should be only attrs?.allRecords
   *
   * @fixme Composite ids are returned separated by a dash "-".
   *        I am not sure why: those ids won't be compatible with those used in
   *        forest-express-sequelize which are using pipes "|".
   */
  async getIdsFromRequest(request) {
    const { env } = inject();
    const attrs = new QueryDeserializer(request?.body?.data?.attributes ?? {}).perform();
    const idsExcludedAsString = attrs?.allRecordsIdsExcluded?.map?.(String) ?? [];

    // "select all records" is not selected
    if (RecordsGetter.isExplicitIdSelection(attrs)) {
      return attrs.ids;
    }

    if (RecordsGetter._isRelatedSelection(attrs)) await this._requireParentInScope(attrs);

    // Otherwise, query database in a loop to retrieve all ids.
    const ids = [];
    const pageSize = Number(env?.FOREST_IDS_PAGE_SIZE) || 4000;
    for (let pageNo = 1, done = false; !done; pageNo += 1) {
      // eslint-disable-next-line no-await-in-loop
      const records = await this._loadPage(attrs, pageNo, pageSize);
      const recordIds = records
        .map((record) => this._extractPackedPrimaryKey(record))
        .filter((id) => !idsExcludedAsString.includes(String(id)));

      ids.push(...recordIds);
      done = records.length < pageSize;
    }

    return ids;
  }

  /** @private */
  static _isRelatedSelection(attrs) {
    return Boolean(attrs.parentCollectionName && attrs.parentCollectionId
      && attrs.parentAssociationName);
  }

  // The related records of a parent are read only when the user could read that parent.
  /** @private helper function for getIdsFromRequest */
  async _requireParentInScope({ parentCollectionName, parentCollectionId }) {
    const kept = await keepInScope(
      parentCollectionName,
      [parentCollectionId],
      this.user,
      this.params.timezone,
      { configStore: this.configStore, modelsManager: this.modelsManager },
    );

    if (!kept.length) {
      throw new NotFoundError(`The ${parentCollectionName} #${parentCollectionId} does not exist.`);
    }
  }

  /** @private helper function for getIdsFromRequest */
  async _loadPage(attrs, pageNo, pageSize) {
    const { ResourcesGetter, HasManyGetter, getModelName } = this.Implementation;
    const { primaryKeys } = Schemas.schemas[getModelName(this.model)];

    const params = {
      // Drop unwanted params.
      ...pick(this.params, ['timezone']),
      ...pick(attrs.allRecordsSubsetQuery, [
        'filters', 'search', 'searchExtended', 'segment', 'segmentQuery', 'timezone',
      ]),

      // Ideally we would prefer specifying all primary keys but that's not supported.
      sort: primaryKeys[0],
      page: { number: pageNo, size: pageSize },

      // We only need the primary keys
      restrictFieldsOnRootModel: true,
      fields: { [getModelName(this.model)]: primaryKeys.join(',') },
    };

    let loader;
    if (RecordsGetter._isRelatedSelection(attrs)) {
      const parentModel = this.modelsManager.getModelByName(attrs.parentCollectionName);
      params.recordId = attrs.parentCollectionId;
      params.associationName = attrs.parentAssociationName;

      loader = new HasManyGetter(parentModel, this.model, this.lianaOptions, params, this.user);
    } else {
      loader = new ResourcesGetter(this.model, this.lianaOptions, params, this.user);
    }

    return (await loader.perform())[0];
  }

  /** @private helper function for getIdsFromRequest */
  _extractPackedPrimaryKey(record) {
    const { getModelName } = this.Implementation;
    const { primaryKeys } = Schemas.schemas[getModelName(this.model)];

    return primaryKeys.map((primaryKey) => record[primaryKey]).join('-');
  }
}

module.exports = RecordsGetter;
