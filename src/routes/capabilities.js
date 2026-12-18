const path = require('../services/path');
const auth = require('../services/auth');
const { getCapabilities } = require('../services/capabilities-getter');

function initCapabilitiesRoutes(app, { configStore }) {
  app.post(
    path.generate('_internal/capabilities', configStore.lianaOptions),
    auth.ensureAuthenticated,
    (request, response) => {
      // Until a schema is published there is nothing to answer from: a 404 keeps a caller on the
      // fallback it uses for releases without this route, rather than an empty answer.
      if (!Array.isArray(configStore.publishedCollections)) {
        return response.status(404).send();
      }

      const collectionNames = request.body ? request.body.collectionNames : undefined;

      const capabilities = getCapabilities(configStore.publishedCollections, collectionNames);

      return response.status(200).send(capabilities);
    },
  );
}

module.exports = initCapabilitiesRoutes;
