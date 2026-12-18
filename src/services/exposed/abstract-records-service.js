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
    // What each list was read with, and the last read for a list customer code built from it.
    this.reads = new WeakMap();
    this.lastRead = { params };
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
    const read = this.reads.get(records) ?? this.lastRead;

    return P.resolve(recordsToServe(this, this.model, records, this.user, read.params))
      .then((served) => new ResourceSerializer(
        this.Implementation,
        this.model,
        served,
        this.integrator,
        meta,
        read.fieldsSearched,
        read.searchValue,
        read.fieldsPerModel,
      ).perform());
  }
}

module.exports = AbstractRecordService;
