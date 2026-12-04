const DEFAULT_TIMEZONE = 'UTC';

function timezoneOf(request) {
  return request.query?.timezone ?? DEFAULT_TIMEZONE;
}

module.exports = { timezoneOf };
