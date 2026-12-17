const AbstractRecordService = require('./abstract-records-service');
const ResourceDeserializer = require('../../deserializers/resource');
const { withoutRedactedRelatedPaths } = require('./redacted-related-paths');

class RecordUpdater extends AbstractRecordService {
  update(record, recordId, { redactRelatedRecords = true } = {}) {
    return new this.Implementation.ResourceUpdater(
      this.model,
      { ...this.params, recordId },
      withoutRedactedRelatedPaths(record),
      this.user,
      { redactRelatedRecords },
    )
      .perform();
  }

  deserialize(body) {
    return new ResourceDeserializer(this.Implementation, this.model, body, false)
      .perform();
  }
}

module.exports = RecordUpdater;
