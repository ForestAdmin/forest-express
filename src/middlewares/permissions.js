const { inject } = require('@forestadmin/context');
const { parameterize } = require('../utils/string');
const Schemas = require('../generators/schemas');
const QueryDeserializer = require('../deserializers/query');
const RecordsGetter = require('../services/exposed/records-getter');
const RecordGetter = require('../services/exposed/record-getter');
const { default: UnprocessableError } = require('../utils/errors/unprocessable-error');
const { default: NotFoundError } = require('../utils/errors/not-found-error');
const errorHandler = require('../services/exposed/error-handler');
const RecordsCounter = require('../services/exposed/records-counter').default;
const { SINGLE_RECORD_ONLY, isSelectionAllowed } = require('../utils/single-record-selection');
const {
  hasForgedRequesterId,
  unwrapSignedApprovalRequest,
  assertCanTriggerOrApproveCustomAction,
} = require('./custom-action-request');

const PACKED_NULL = 'null';
const INTEGER_PATTERN = /^-?\d+$/;
const DEFAULT_TIMEZONE = 'UTC';

function timezoneOf(request) {
  return request.query?.timezone ?? DEFAULT_TIMEZONE;
}

// A numeric key part must read as the same integer whichever way the datasource parses it.
function isReadableKeyPart(value, type) {
  return value === null || type !== 'Number' || INTEGER_PATTERN.test(String(value));
}

// A record's id packed as the datasources read it, its keys joined by '|', a NULL part as 'null'.
function packId(primaryKeys, record) {
  return primaryKeys.map((key) => record[key] ?? PACKED_NULL).join('|');
}

// The filter matching packed ids on the collection's keys, or null when one cannot be matched.
function buildIdsFilter(primaryKeys, ids, fields = []) {
  const typeOf = (key) => fields.find((field) => field.field === key)?.type;

  if (primaryKeys.length === 1) {
    const [key] = primaryKeys;
    const isScalar = (id) => typeof id === 'string' || Number.isFinite(id);
    if (!ids.every((id) => isScalar(id) && isReadableKeyPart(id, typeOf(key)))) return null;

    return JSON.stringify({ field: key, operator: 'in', value: ids });
  }

  // Composite ids pack a NULL part as the string 'null', which the datasources unpack to null.
  const unpack = (id) => (typeof id === 'string' ? id.split('|') : [])
    .map((part) => (part === PACKED_NULL ? null : part));
  const isWellFormed = (parts) => parts.length === primaryKeys.length
    && parts.every((part, index) => isReadableKeyPart(part, typeOf(primaryKeys[index])));

  const unpackedIds = ids.map(unpack);
  if (!unpackedIds.every(isWellFormed)) return null;

  return JSON.stringify({
    aggregator: 'or',
    conditions: unpackedIds.map((parts) => ({
      aggregator: 'and',
      conditions: parts.map((value, index) => ({
        field: primaryKeys[index], operator: 'equal', value,
      })),
    })),
  });
}

// A smart collection, or one the agent does not expose, has no scope to restrict a write by.
function hasNoScope(collectionName) {
  const schema = Schemas.schemas[collectionName];
  return !schema || schema.isVirtual;
}

class PermissionMiddlewareCreator {
  constructor(collectionName) {
    this.collectionName = collectionName;
    const {
      authorizationService, actionAuthorizationService, modelsManager, logger,
    } = inject();

    /** @private @readonly @type {import('../services/models-manager')} */
    this.modelsManager = modelsManager;

    /** @private @readonly @type {import('../services/authorization/authorization').default} */
    this.authorizationService = authorizationService;

    /**
     * @private @readonly @type {import('../services/authorization/action-authorization').default}
     * */
    this.actionAuthorizationService = actionAuthorizationService;

    /**
     * @private @readonly}
     */
    this.logger = logger;
  }

  _getSmartAction(request) {
    const smartActionEndpoint = `${request.baseUrl}${request.path}`;
    const smartActionHTTPMethod = request.method;

    const smartAction = Schemas.schemas[this.collectionName].actions.find((action) => {
      const endpoint = action.endpoint && !action.endpoint.startsWith('/') ? `/${action.endpoint}` : action.endpoint || `/forest/actions/${parameterize(action.name)}`;
      const method = action.httpMethod || 'POST';

      return endpoint === smartActionEndpoint && method === smartActionHTTPMethod;
    });

    if (!smartAction) {
      throw new Error(`Impossible to retrieve the smart action at endpoint ${smartActionEndpoint} and method ${smartActionHTTPMethod}`);
    }

    return smartAction;
  }

  // generate a middleware that will check that ids provided by the request exist
  // within the registered scope
  _ensureRecordIdsInScope(hookAction = null) {
    return async (request, response, next) => {
      try {
        const { isVirtual } = Schemas.schemas[this.collectionName];

        // Smart collections does not have the scope feature
        if (isVirtual) {
          return next();
        }

        const attributes = new QueryDeserializer(request.body?.data?.attributes ?? {}).perform();
        const outOfScope = () => response.status(400)
          .send({ error: 'Smart Action: target records are out of scope' });

        const { ids } = attributes;
        if (ids === undefined || ids === null) {
          const action = hookAction ?? this._getSmartAction(request);
          const isGlobal = action.type === 'global' || action.global === true;
          return attributes.allRecords === true || isGlobal ? next() : outOfScope();
        }
        if (!Array.isArray(ids)) return outOfScope();

        // Counted on a select-all too: the handler and the hooks still receive these ids raw.
        const distinctIds = [...new Set(ids)];
        if (!distinctIds.length) return next();

        const inScope = await this._countInScope(this.collectionName, distinctIds, request);
        return inScope === distinctIds.length ? next() : outOfScope();
      } catch (error) {
        this.logger?.error(`Smart Action: failed to evaluate permissions: ${error?.stack ?? error}`);
        return response.status(500).send({ error: 'Smart Action: failed to evaluate permissions' });
      }
    };
  }

  /**
   * @param honorsSelection the route resolves a record selection (bulk delete, dissociate, smart
   *        action) rather than filtering on the querystring. An explicit id selection pins the
   *        records, so neither `ResourcesRemover`, `HasManyDissociator` nor the action filter ever
   *        applies the segment — refusing it would refuse a query that does not run. Iso
   *        agent-nodejs and forest-rails, which both leave the segment out of such a selection.
   */
  async _assertSegmentQueryAllowed(request, { honorsSelection = false } = {}) {
    const attributes = new QueryDeserializer(request.body?.data?.attributes ?? {}).perform();

    if (honorsSelection && RecordsGetter.isExplicitIdSelection(attributes)) return;

    const { query: { segmentQuery = null } = {} } = request;
    const bodySegmentQuery = RecordsGetter.getSelectionSegmentQuery(attributes);

    await Promise.all([...new Set([segmentQuery, bodySegmentQuery])].filter(Boolean).map(
      (segment) => this.authorizationService.assertCanExecuteSegmentQuery(
        request.user,
        this.collectionName,
        segment,
      ),
    ));
  }

  list() {
    return async (request, response, next) => {
      try {
        const { query: { segmentQuery = null } = {} } = request;
        await this.authorizationService
          .assertCanBrowse(request.user, this.collectionName, segmentQuery);

        next();
      } catch (error) {
        next(error);
      }
    };
  }

  export() {
    return async (request, response, next) => {
      try {
        await this.authorizationService.assertCanExport(request.user, this.collectionName);
        await this._assertSegmentQueryAllowed(request);
        next();
      } catch (error) {
        next(error);
      }
    };
  }

  segmentQuery({ honorsSelection = false } = {}) {
    return async (request, _response, next) => {
      try {
        await this._assertSegmentQueryAllowed(request, { honorsSelection });
        next();
      } catch (error) {
        next(error);
      }
    };
  }

  details() {
    return async (request, response, next) => {
      try {
        await this.authorizationService.assertCanRead(request.user, this.collectionName);
        next();
      } catch (error) {
        next(error);
      }
    };
  }

  create() {
    return async (request, response, next) => {
      try {
        await this.authorizationService.assertCanAdd(request.user, this.collectionName);
        next();
      } catch (error) {
        next(error);
      }
    };
  }

  update() {
    return async (request, response, next) => {
      try {
        await this.authorizationService.assertCanEdit(request.user, this.collectionName);
        next();
      } catch (error) {
        next(error);
      }
    };
  }

  delete() {
    return async (request, response, next) => {
      try {
        await this.authorizationService.assertCanDelete(request.user, this.collectionName);
        await this._assertSegmentQueryAllowed(request, { honorsSelection: true });
        next();
      } catch (error) {
        next(error);
      }
    };
  }

  smartAction() {
    return [
      async (request, response, next) => {
        // We forbid requester_id from default request as it's only retrieved from
        // signed_approval_request
        if (hasForgedRequesterId(request)) {
          return next(new UnprocessableError());
        }

        try {
          unwrapSignedApprovalRequest(this.actionAuthorizationService, request);
        } catch (error) {
          return next(error);
        }

        return next();
      },

      async (request, response, next) => {
        try {
          const { primaryKeys, isVirtual } = Schemas.schemas[this.collectionName];
          const smartAction = this._getSmartAction(request);
          if (!isSelectionAllowed(smartAction, request.body?.data?.attributes)) {
            throw new UnprocessableError(SINGLE_RECORD_ONLY);
          }
          await this._assertSegmentQueryAllowed(request, { honorsSelection: true });
          const actionName = smartAction.name;

          let filters;
          let model;
          // Smart collections does not support the conditional feature
          if (!isVirtual) {
            model = this.modelsManager.getModelByName(this.collectionName);

            const getter = new RecordsGetter(model, request.user, request.query);

            const ids = await getter.getIdsFromRequest(request);

            filters = primaryKeys.length === 1
              ? { field: primaryKeys[0], operator: 'in', value: ids }
              : {
                aggregator: 'or',
                conditions: ids.map((compositeId) => ({
                  aggregator: 'and',
                  /**
                 * See line 108 src/services/exposed/records-getter.js
                 * @fixme It could either be - or |
                */
                  conditions: compositeId.split(/-|\|/).map((id, index) => ({
                    field: primaryKeys[index], operator: 'equal', value: id,
                  })),
                })),
              };
          }

          const canPerformCustomActionParams = {
            user: request.user,
            customActionName: actionName,
            collectionName: this.collectionName,
            filterForCaller: filters,
            recordsCounterParams: {
              model,
              user: request.user,
              timezone: request.query.timezone,
            },
          };

          await assertCanTriggerOrApproveCustomAction(
            this.actionAuthorizationService,
            request,
            canPerformCustomActionParams,
          );

          next();
        } catch (error) {
          next(error);
        }
      },

      this._ensureRecordIdsInScope(),

      // Some old agents can have some code that is not correctly handling errors
      // To prevent this, we make sure that errors related to smart action rights
      // are correctly handled
      errorHandler({ logger: this.logger }),
    ];
  }

  /**
   * Guards the form hooks (`load`, `change`) of a smart action with the checks its execution
   * passes before reading a record: the role may trigger it, and the selection is in scope.
   */
  smartActionHook(action) {
    return [
      async (request, response, next) => {
        try {
          await this.actionAuthorizationService.assertCanRequestCustomActionParameters({
            user: request.user,
            customActionName: action.name,
            collectionName: this.collectionName,
          });
          await this._assertSegmentQueryAllowed(request, { honorsSelection: true });

          next();
        } catch (error) {
          next(error);
        }
      },
      this._ensureRecordIdsInScope(action),
      errorHandler({ logger: this.logger }),
    ];
  }

  async _countInScope(collectionName, ids, request) {
    const { primaryKeys, fields } = Schemas.schemas[collectionName];
    const filters = buildIdsFilter(primaryKeys, ids, fields);
    if (!filters) return 0;

    const counter = new RecordsCounter(
      this.modelsManager.getModelByName(collectionName),
      request.user,
      { filters, timezone: timezoneOf(request) },
    );

    return counter.count();
  }

  // The ids, in their order, that name a record within the user's scope on the collection.
  async _keepInScope(collectionName, ids, request) {
    if (hasNoScope(collectionName)) return ids;

    // An id no record can have is left out, so it does not take the others down with it.
    const { primaryKeys, fields } = Schemas.schemas[collectionName];
    const countable = [...new Set(ids)].filter((id) => buildIdsFilter(primaryKeys, [id], fields));
    const kept = new Set(await this._inScopeIds(collectionName, countable, request));

    return ids.filter((id) => kept.has(id));
  }

  // Halves a batch whose count falls short, one count at a time, so a few ids outside the scope
  // cost a few counts whatever the size of the batch.
  async _inScopeIds(collectionName, distinctIds, request) {
    if (!distinctIds.length) return [];

    const count = await this._countInScope(collectionName, distinctIds, request);
    if (count === distinctIds.length) return distinctIds;
    if (count === 0 || distinctIds.length === 1) return [];

    const middle = Math.ceil(distinctIds.length / 2);
    const head = await this._inScopeIds(collectionName, distinctIds.slice(0, middle), request);
    const tail = await this._inScopeIds(collectionName, distinctIds.slice(middle), request);

    return [...head, ...tail];
  }

  /**
   * Asserts the permissions a relationship write needs, iso agent-nodejs v2.
   *
   * @param getRequirements (request) => ({ edit: collection names, delete: collection names })
   */
  relationshipPermissions(getRequirements) {
    return async (request, response, next) => {
      try {
        const { edit = [], delete: remove = [] } = getRequirements(request);

        await Promise.all([
          ...edit.map((name) => this.authorizationService.assertCanEdit(request.user, name)),
          ...remove.map((name) => this.authorizationService.assertCanDelete(request.user, name)),
        ]);

        next();
      } catch (error) {
        next(error);
      }
    };
  }

  // The record the URL names must be within the user's scope, as when reading it.
  requireRecordInScope() {
    return async (request, response, next) => {
      try {
        const { recordId } = request.params;
        const kept = await this._keepInScope(this.collectionName, [recordId], request);
        if (!kept.length) throw new NotFoundError(`The ${this.collectionName} #${recordId} does not exist.`);

        return next();
      } catch (error) {
        return next(error);
      }
    };
  }

  /**
   * Restricts a write to the linked records within the user's scope on their collection, iso
   * agent-nodejs v2: the others are left as they are, and nothing is written when none is left.
   *
   * @param readIds (request) => the linked ids, or null when the route resolves them under scope
   * @param writeIds (request, ids) => void, puts the kept ids back in the request
   */
  keepLinkedInScope(linkedCollectionName, { readIds, writeIds }) {
    return async (request, response, next) => {
      try {
        const ids = readIds(request);
        if (ids === null) return next();

        const kept = await this._keepInScope(linkedCollectionName, ids, request);
        if (!kept.length) return response.status(204).send();

        writeIds(request, kept);
        return next();
      } catch (error) {
        return next(error);
      }
    };
  }

  // The packed id of the record the has-one links to the record the URL names, or null, read
  // without the scope of the linked collection.
  async _hasOneLinkedId(associationName, linkedCollectionName, request) {
    const getter = new RecordGetter(
      this.modelsManager.getModelByName(this.collectionName),
      request.user,
      { timezone: timezoneOf(request) },
    );
    const record = await getter.get(request.params.recordId);

    const linked = record?.[associationName];
    if (!linked) return null;

    return packId(Schemas.schemas[linkedCollectionName].primaryKeys, linked);
  }

  /**
   * A has-one write both unlinks the record linked so far and links the new one, each restricted
   * by the user's scope on the linked collection. Unlike agent-nodejs v2, a record linked so far
   * outside the scope stays linked and nothing is written, since the setter would unlink it.
   */
  hasOneInScope(associationName, linkedCollectionName) {
    return async (request, response, next) => {
      try {
        const newId = request.body?.data?.id ?? null;
        if (hasNoScope(linkedCollectionName)) return next();

        if (!hasNoScope(this.collectionName)) {
          const linkedId = await this
            ._hasOneLinkedId(associationName, linkedCollectionName, request);
          if (linkedId !== null && String(linkedId) === String(newId)) {
            return response.status(204).send();
          }

          // The record linked so far stays linked when outside the scope.
          const keepsLinked = linkedId !== null
            && !(await this._keepInScope(linkedCollectionName, [linkedId], request)).length;
          if (keepsLinked) return response.status(204).send();
        }

        if (newId !== null
          && !(await this._keepInScope(linkedCollectionName, [newId], request)).length) {
          request.body = { ...request.body, data: null };
        }

        return next();
      } catch (error) {
        return next(error);
      }
    };
  }

  stats() {
    return async (request, response, next) => {
      try {
        await this.authorizationService
          .assertCanRetrieveChart({
            user: request.user,
            chartRequest: request.body,
          });
        next();
      } catch (error) {
        next(error);
      }
    };
  }
}

module.exports = PermissionMiddlewareCreator;
