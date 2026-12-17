// Set by the liana on a record it read, naming each path it emptied because the related record is
// outside the user's scope. A registered symbol, so a liana marks records without importing it.
const REDACTED_RELATED_PATHS = Symbol.for('forestadmin.redactedRelatedPaths');

function plainCopy(record) {
  if (typeof record.toObject === 'function') return record.toObject();
  if (record.dataValues) return { ...record.dataValues };
  return { ...record };
}

function omitPath(object, [key, ...rest]) {
  if (!rest.length) {
    delete object[key];
    return;
  }
  if (!object[key] || typeof object[key] !== 'object') return;
  object[key] = { ...object[key] };
  omitPath(object[key], rest);
}

// A record read with its related records emptied, then written back whole, must not unlink them:
// the paths the liana emptied are left out of the write.
function withoutRedactedRelatedPaths(record) {
  const paths = record?.[REDACTED_RELATED_PATHS];
  if (!paths?.length) return record;

  const writable = plainCopy(record);
  delete writable[REDACTED_RELATED_PATHS];
  paths.forEach((path) => omitPath(writable, path.split('.')));
  return writable;
}

module.exports = { REDACTED_RELATED_PATHS, withoutRedactedRelatedPaths };
