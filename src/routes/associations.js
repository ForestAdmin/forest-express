const { inject } = require('@forestadmin/context');
const _ = require('lodash');
const nodePath = require('path');
const SchemaUtil = require('../utils/schema');
const auth = require('../services/auth');
const path = require('../services/path');
const ResourceSerializer = require('../serializers/resource');
const Schemas = require('../generators/schemas');
const CSVExporter = require('../services/csv-exporter');
const ResourceDeserializer = require('../deserializers/resource');
const ParamsFieldsDeserializer = require('../deserializers/params-fields');
const RecordsGetter = require('../services/exposed/records-getter');
const PermissionMiddlewareCreator = require('../middlewares/permissions');
const QueryDeserializer = require('../deserializers/query');
const { default: BadRequestError } = require('../utils/errors/bad-request-error');
const { timezoneOf } = require('../utils/request-timezone');

module.exports = function Associations(app, model, Implementation, integrator, opts) {
  const { modelsManager } = inject();
  const modelName = Implementation.getModelName(model);
  const schema = Schemas.schemas[modelName];

  function getAssociationField(associationName) {
    const field = _.find(schema.fields, { field: associationName });
    if (field && field.reference) {
      return field.reference.split('.')[0];
    }
    return null;
  }

  function getAssociation(request) {
    const pathSplit = request.route.path.split('/');
    let associationName = pathSplit[pathSplit.length - 1];

    if (nodePath.extname(associationName) === '.csv') {
      associationName = nodePath.basename(associationName, '.csv');
    } else if (associationName === 'count') {
      associationName = pathSplit[pathSplit.length - 2];
    }

    return { associationName };
  }

  function getContext(request) {
    const association = getAssociation(request);
    const params = _.extend(request.query, request.params, association);
    const models = modelsManager.getModels();
    const associationField = getAssociationField(params.associationName);
    const associationModel = _.find(models, (refModel) =>
      Implementation.getModelName(refModel) === associationField);

    return { params, associationModel };
  }

  function list(request, response, next) {
    const { params, associationModel } = getContext(request);
    const fieldsPerModel = new ParamsFieldsDeserializer(params.fields).perform();

    return new Implementation.HasManyGetter(model, associationModel, opts, params, request.user)
      .perform()
      .then(([records, fieldsSearched]) => new ResourceSerializer(
        Implementation,
        associationModel,
        records,
        integrator,
        null,
        fieldsSearched,
        params.search,
        fieldsPerModel,
      ).perform())
      .then((records) => response.send(records))
      .catch(next);
  }

  function count(request, response, next) {
    const { params, associationModel } = getContext(request);

    return new Implementation.HasManyGetter(model, associationModel, opts, params, request.user)
      .count()
      .then((recordsCount) => response.send({ count: recordsCount }))
      .catch(next);
  }

  async function exportCSV(request, response, next) {
    try {
      const { params, associationModel } = getContext(request);

      const recordsExporter = new Implementation.ResourcesExporter(
        model,
        opts,
        params,
        associationModel,
        request.user,
      );
      return await new CSVExporter(
        params,
        response,
        Implementation.getModelName(associationModel),
        recordsExporter,
      ).perform();
    } catch (e) {
      return next(e);
    }
  }

  // The ids of the records a has-many write links, or null when the route resolves them itself.
  function readLinkedIds(request) {
    const { data } = request.body ?? {};
    if (Array.isArray(data)) return data.map((record) => record?.id);

    const attributes = new QueryDeserializer(data?.attributes ?? {}).perform();
    if (RecordsGetter.isExplicitIdSelection(attributes)) {
      if (!Array.isArray(attributes.ids)) throw new BadRequestError('The selected ids must be a list.');
      return attributes.ids;
    }

    // A select-all is resolved by the scoped related list of the record the URL names.
    return null;
  }

  function add(request, response, next) {
    const params = _.extend(request.params, getAssociation(request));
    const data = request.body;
    const models = modelsManager.getModels();
    const associationField = getAssociationField(params.associationName);
    const associationModel = _.find(
      models,
      (innerModel) => Implementation.getModelName(innerModel) === associationField,
    );

    return new Implementation.HasManyAssociator(
      model,
      associationModel,
      opts,
      params,
      data,
    )
      .perform()
      .then(() => { response.status(204).send(); })
      .catch(next);
  }

  // A select-all lists the related records of the record the URL names, whatever the body says.
  function selectAllOfUrlParent(request, params) {
    return {
      body: {
        data: {
          attributes: {
            ...request.body.data.attributes,
            parent_collection_name: modelName,
            parent_collection_id: params.recordId,
            parent_association_name: params.associationName,
          },
        },
      },
    };
  }

  async function remove(request, response, next) {
    try {
      const { params, associationModel } = getContext(request);
      const { data } = request.body ?? {};

      // The HasManyDissociator reads the legacy shape, `data` listing the records.
      let body;
      if (Array.isArray(data)) {
        body = request.body;
      } else if (data?.attributes) {
        const ids = readLinkedIds(request)
          ?? await new RecordsGetter(associationModel, request.user, request.query)
            .getIdsFromRequest(selectAllOfUrlParent(request, params));

        body = { data: ids.map((id) => ({ id })) };
      }

      await new Implementation.HasManyDissociator(
        model,
        associationModel,
        opts,
        params,
        body,
      ).perform();

      return response.status(204).send();
    } catch (error) {
      return next(error);
    }
  }

  // A liana that says so restricts a has-one write to the user's scope itself, as the v2 agent
  // does; otherwise the has-one route's middlewares do, as far as the setter lets them.
  const lianaScopesHasOne = Implementation.BelongsToUpdater?.restrictsHasOneToScope === true;

  function update(request, response, next) {
    const params = _.extend(request.params, getAssociation(request));
    const data = request.body;
    const models = modelsManager.getModels();
    const associationField = getAssociationField(params.associationName);
    const associationModel = _.find(
      models,
      (innerModel) => Implementation.getModelName(innerModel) === associationField,
    );
    const { relationship } = _.find(schema.fields, { field: params.associationName }) ?? {};
    const scopeContext = lianaScopesHasOne && relationship === 'HasOne'
      ? [{ user: request.user, timezone: timezoneOf(request) }]
      : [];

    return new Implementation.BelongsToUpdater(
      model,
      associationModel,
      opts,
      params,
      data,
      ...scopeContext,
    )
      .perform()
      .then(() => { response.status(204).send(); })
      .catch(next);
  }

  function updateEmbeddedDocument(association) {
    return (request, response, next) =>
      new ResourceDeserializer(Implementation, model, request.body, false)
        .perform()
        .then((record) => new Implementation
          .EmbeddedDocumentUpdater(
            model,
            { ...request.params, timezone: timezoneOf(request) },
            association,
            record,
            request.user,
          )
          .perform())
        .then(() => response.status(204).send())
        .catch(next);
  }

  const recordPermissions = new PermissionMiddlewareCreator(modelName);

  // Handlers read the legacy shape, `data` listing the linked records.
  function writeLinkedIds(request, ids) {
    const { data } = request.body;
    const kept = new Set(ids);

    request.body = {
      ...request.body,
      data: Array.isArray(data)
        ? data.filter((record) => kept.has(record?.id))
        : ids.map((id) => ({ id })),
    };
  }

  function keepHasManyLinkedInScope(associationName, permissionMiddlewareCreator, readIds) {
    // An embedded has-many has no related collection, so no scope of its own.
    const relatedModelName = getAssociationField(associationName);
    if (!relatedModelName) return (request, response, next) => next();

    return permissionMiddlewareCreator.keepLinkedInScope(relatedModelName, {
      readIds,
      writeIds: writeLinkedIds,
    });
  }

  this.perform = () => {
    // NOTICE: HasMany associations routes
    _.each(SchemaUtil.getHasManyAssociations(schema), (association) => {
      const relatedModelName = getAssociationField(association.field) || modelName;
      const permissionMiddlewareCreator = new PermissionMiddlewareCreator(relatedModelName);
      const keepLinkedInScope = (readIds) => keepHasManyLinkedInScope(
        association.field,
        permissionMiddlewareCreator,
        readIds,
      );

      // Reading related records takes the related collection's own permissions, iso the v2 agent,
      // and a parent the user can read, as the record route does.
      app.get(
        path.generate(`${modelName}/:recordId/relationships/${association.field}.csv`, opts),
        auth.ensureAuthenticated,
        permissionMiddlewareCreator.list(),
        permissionMiddlewareCreator.export(),
        permissionMiddlewareCreator.segmentQuery(),
        recordPermissions.requireRecordInScope(),
        exportCSV,
      );
      app.get(
        path.generate(`${modelName}/:recordId/relationships/${association.field}`, opts),
        auth.ensureAuthenticated,
        permissionMiddlewareCreator.list(),
        permissionMiddlewareCreator.segmentQuery(),
        recordPermissions.requireRecordInScope(),
        list,
      );
      app.get(
        path.generate(`${modelName}/:recordId/relationships/${association.field}/count`, opts),
        auth.ensureAuthenticated,
        permissionMiddlewareCreator.list(),
        permissionMiddlewareCreator.segmentQuery(),
        recordPermissions.requireRecordInScope(),
        count,
      );
      app.post(
        path.generate(`${modelName}/:recordId/relationships/${association.field}`, opts),
        auth.ensureAuthenticated,
        recordPermissions.relationshipPermissions(() => ({ edit: [relatedModelName] })),
        permissionMiddlewareCreator.segmentQuery(),
        recordPermissions.requireRecordInScope(),
        // Associating has no select-all: a body naming no record links none.
        keepLinkedInScope((request) => readLinkedIds(request) ?? []),
        add,
      );
      // NOTICE: This route only works for embedded has many
      app.put(
        path.generate(`${modelName}/:recordId/relationships/${association.field}/:recordIndex`, opts),
        auth.ensureAuthenticated,
        recordPermissions.relationshipPermissions(() => ({ edit: [modelName] })),
        recordPermissions.requireRecordInScope(),
        updateEmbeddedDocument(association.field),
      );
      app.delete(
        path.generate(`${modelName}/:recordId/relationships/${association.field}`, opts),
        auth.ensureAuthenticated,
        permissionMiddlewareCreator.segmentQuery({ honorsSelection: true }),
        // Same reading of the flag as the dissociators, which delete on any non-empty value.
        recordPermissions.relationshipPermissions((request) => (request.query?.delete
          ? { delete: [relatedModelName] }
          : { edit: [relatedModelName] })),
        recordPermissions.requireRecordInScope(),
        keepLinkedInScope(readLinkedIds),
        remove,
      );
    });

    // NOTICE: belongsTo associations routes
    _.each(SchemaUtil.getBelongsToAssociations(schema), (association) => {
      const relatedModelName = getAssociationField(association.field);
      // A has-one link is written on the linked record, a belongs-to one on this record.
      const guards = association.relationship === 'HasOne'
        ? [
          recordPermissions.relationshipPermissions(() => ({ edit: [relatedModelName] })),
          recordPermissions.requireRecordInScope(),
          ...(lianaScopesHasOne
            ? []
            : [recordPermissions.hasOneInScope(association.field, relatedModelName)]),
        ]
        : [
          recordPermissions.relationshipPermissions(() => ({ edit: [modelName] })),
          recordPermissions.requireRecordInScope(),
          // Unlinking names no record, so only a new link is restricted by the linked scope.
          recordPermissions.keepLinkedInScope(relatedModelName, {
            readIds: (request) => (request.body?.data ? [request.body.data.id] : null),
            writeIds: () => {},
          }),
        ];

      app.put(
        path.generate(`${modelName}/:recordId/relationships/${association.field}`, opts),
        auth.ensureAuthenticated,
        ...guards,
        update,
      );
    });
  };
};
