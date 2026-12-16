const AbstractRecordService = require('./abstract-records-service');

class RecordGetter extends AbstractRecordService {
  get(recordId, { redactRelatedRecords = true } = {}) {
    return new this.Implementation.ResourceGetter(
      this.model,
      { ...this.params, recordId },
      this.user,
      { redactRelatedRecords },
    )
      .perform();
  }
}

module.exports = RecordGetter;
