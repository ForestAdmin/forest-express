const P = require('bluebird');
const { inject } = require('@forestadmin/context');
const ResourceSerializer = require('../../serializers/resource');
const ParamsFieldsDeserializer = require('../../deserializers/params-fields');
const recordsToServe = require('./records-to-serve');

class RecordSerializer {
  constructor(model, user, query, { configStore, modelsManager } = inject()) {
    if (!model) {
      throw new Error('RecordSerializer initialization error: missing first argument "model"');
    }
    if (!(model instanceof Object)) {
      throw new Error('RecordSerializer initialization error: "model" argument should be an object (ex: `{ name: "myModel" }`)');
    }
    if (!model.modelName) {
      model.modelName = model.name;
    }

    this.model = model;
    this.user = user;
    this.configStore = configStore;
    this.modelsManager = modelsManager;
    this.query = query;
  }

  serialize(records, meta = null) {
    return P.resolve(recordsToServe(this, this.model, records, this.user, this.query))
      .then((served) => new ResourceSerializer(
        this.configStore.Implementation,
        this.model,
        served,
        this.configStore.integrator,
        meta,
        null,
        null,
        this.query?.fields ? new ParamsFieldsDeserializer(this.query.fields).perform() : null,
      ).perform());
  }
}

module.exports = RecordSerializer;
