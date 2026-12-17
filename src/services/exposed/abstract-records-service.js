const P = require('bluebird');
const { inject } = require('@forestadmin/context');
const ResourceSerializer = require('../../serializers/resource');
const recordsToServe = require('./records-to-serve');

class AbstractRecordService {
  constructor(model, user, params, { configStore, modelsManager } = inject()) {
    if (!params.timezone) throw new Error('Missing timezone in parameters');

    this.model = model;
    this.user = user;
    this.params = params;
    this.readParams = params;
    this.configStore = configStore;
    this.modelsManager = modelsManager;
    this.excludesScope = false;
  }

  get Implementation() {
    return this.configStore.Implementation;
  }

  get lianaOptions() {
    return this.configStore.lianaOptions;
  }

  get integrator() {
    return this.configStore.integrator;
  }

  serialize(records, meta = null) {
    // Read before waiting for the liana: another read may replace them meanwhile.
    const { fieldsSearched, searchValue, fieldsPerModel } = this;

    return P.resolve(recordsToServe(this, this.model, records, this.user, this.readParams))
      .then((served) => new ResourceSerializer(
        this.Implementation,
        this.model,
        served,
        this.integrator,
        meta,
        fieldsSearched,
        searchValue,
        fieldsPerModel,
      ).perform());
  }
}

module.exports = AbstractRecordService;
