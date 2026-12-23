const CloseIo = require('./close.io');
const Intercom = require('./intercom');
const Layer = require('./layer');
const MixPanel = require('./mixpanel');
const Stripe = require('./stripe');
const refuseEndUser = require('../middlewares/refuse-end-user');
const auth = require('../services/auth');

function IntegrationChecker(opts, Implementation) {
  const modules = [
    new CloseIo(opts, Implementation),
    new Intercom(opts, Implementation),
    new Layer(opts, Implementation),
    new MixPanel(opts, Implementation),
    new Stripe(opts, Implementation),
  ];

  this.defineRoutes = (app, model) => {
    const guards = [auth.ensureAuthenticated, refuseEndUser(Implementation.getModelName(model))];
    const guardedApp = {
      get: (path, ...handlers) => app.get(path, ...guards, ...handlers),
      post: (path, ...handlers) => app.post(path, ...guards, ...handlers),
    };

    modules.forEach((module) => {
      if (module.defineRoutes) {
        module.defineRoutes(guardedApp, model);
      }
    });
  };

  this.defineCollections = (collections) => {
    modules.forEach((module) => {
      if (module.defineCollections) {
        module.defineCollections(collections);
      }
    });
  };

  this.defineSegments = (model, schema) => {
    modules.forEach((module) => {
      if (module.defineSegments) {
        module.defineSegments(model, schema);
      }
    });
  };

  this.defineFields = (model, schema) => {
    modules.forEach((module) => {
      if (module.defineFields) {
        module.defineFields(model, schema);
      }
    });
  };

  this.defineSerializationOption = (model, schema, dest, field) => {
    modules.forEach((module) => {
      if (module.defineSerializationOption) {
        module.defineSerializationOption(model, schema, dest, field);
      }
    });
  };
}

module.exports = IntegrationChecker;
