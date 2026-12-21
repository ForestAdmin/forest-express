const { init } = require('@forestadmin/context');
const Stats = require('../../src/routes/stats');

const chartHandler = {
  getChartWithContextInjected: jest.fn(),
  getQueryForChart: jest.fn(),
};
init((context) => context.addInstance('chartHandler', chartHandler));

describe('routes > stats', () => {
  describe('.get', () => {
    it('should return a value for objective chart', async () => {
      const app = {};
      const model = { name: 'book' };

      const performMock = jest.fn().mockResolvedValue(({ value: { countCurrent: 5 } }));
      const FakeValueStatGetter = jest.fn().mockImplementation(() => ({ perform: performMock }));

      const Implementation = {
        getModelName: jest.fn(() => 'books'),
        ValueStatGetter: FakeValueStatGetter,
      };

      const chart = { type: 'Objective', objective: 1000 };
      chartHandler.getChartWithContextInjected.mockResolvedValue(chart);

      const next = jest.fn();
      const req = {
        params: { recordId: '1' },
        query: { timezone: 'Europe/Paris' },
        user: { renderingId: 1, id: 10 },
        body: { type: 'Objective', contextVariables: { test: 'me' } },
      };
      const res = {
        send: jest.fn(),
      };
      const expectedParams = {
        timezone: 'Europe/Paris',
        contextVariables: { test: 'me' },
        ...chart,
      };

      const subject = new Stats(app, model, Implementation);
      await subject.get(req, res, next);

      expect(chartHandler.getChartWithContextInjected).toHaveBeenCalledOnceWith({
        userId: 10,
        renderingId: 1,
        chartRequest: req.body,
      });
      expect(FakeValueStatGetter).toHaveBeenCalledOnceWith(model, expectedParams, {}, req.user);
      expect(performMock).toHaveBeenCalledOnceWith();

      const resMockParameters = res.send.mock.calls[0][0];
      expect(resMockParameters.data.attributes.value.value).toBe(5);
    });
    describe('when the chart cannot be served', () => {
      const model = { name: 'book' };
      const req = {
        query: { timezone: 'Europe/Paris' },
        user: { renderingId: 1, id: 10 },
        body: { type: 'Pie', aggregator: 'Count' },
      };

      it('hands the error to next when the stat getter cannot be built', async () => {
        const error = new TypeError('groupByFieldName is missing');
        const Implementation = {
          getModelName: jest.fn(() => 'books'),
          PieStatGetter: jest.fn(() => { throw error; }),
        };
        chartHandler.getChartWithContextInjected.mockResolvedValue({});
        const next = jest.fn();

        await new Stats({}, model, Implementation).get(req, { send: jest.fn() }, next);

        expect(next).toHaveBeenCalledOnceWith(error);
      });

      it('hands the error to next when the chart cannot be read', async () => {
        const error = new Error('chart unreadable');
        const Implementation = { getModelName: jest.fn(() => 'books'), PieStatGetter: jest.fn() };
        chartHandler.getChartWithContextInjected.mockRejectedValue(error);
        const next = jest.fn();

        await new Stats({}, model, Implementation).get(req, { send: jest.fn() }, next);

        expect(next).toHaveBeenCalledOnceWith(error);
        expect(Implementation.PieStatGetter).not.toHaveBeenCalled();
      });

      it('hands the error to next when the stat getter query fails', async () => {
        const error = new Error('query failed');
        const Implementation = {
          getModelName: jest.fn(() => 'books'),
          PieStatGetter: jest.fn(() => ({ perform: () => Promise.reject(error) })),
        };
        chartHandler.getChartWithContextInjected.mockResolvedValue({});
        const next = jest.fn();

        await new Stats({}, model, Implementation).get(req, { send: jest.fn() }, next);

        expect(next).toHaveBeenCalledOnceWith(error);
      });

      it('hands a 400 Chart type not found to next on a chart type with no stat getter', async () => {
        const Implementation = { getModelName: jest.fn(() => 'books') };
        chartHandler.getChartWithContextInjected.mockResolvedValue({});
        const next = jest.fn();
        const res = { send: jest.fn() };

        await new Stats({}, model, Implementation)
          .get({ ...req, body: { type: 'Unknown' } }, res, next);

        expect(next).toHaveBeenCalledOnceWith(
          expect.objectContaining({ name: 'BadRequestError', message: 'Chart type not found.', status: 400 }),
        );
        expect(res.send).not.toHaveBeenCalled();
      });
    });
  });

  describe('.getWithLiveQuery', () => {
    it('should return a value for objective chart', async () => {
      const app = {};
      const model = { name: 'book' };

      const performMock = jest.fn().mockResolvedValue(([{ value: 5, objective: 10 }]));
      const FakeQueryStatGetter = jest.fn().mockImplementation(() => ({ perform: performMock }));

      const Implementation = {
        getModelName: jest.fn(() => 'books'),
        QueryStatGetter: FakeQueryStatGetter,
      };

      const chart = { query: 'SELECT something as value', contextVariables: { power: 'fly' } };
      chartHandler.getQueryForChart.mockResolvedValue(chart);

      const next = jest.fn();
      const req = {
        params: { recordId: '1' },
        query: { timezone: 'Europe/Paris' },
        user: { renderingId: 1, id: 10 },
        body: { type: 'Objective', contextVariables: { test: 'me', power: 'fake' } },
      };
      const res = {
        send: jest.fn(),
      };
      const expectedParams = {
        type: 'Objective',
        ...chart,
        contextVariables: {
          ...req.body.contextVariables,
          ...chart.contextVariables,
        },
      };

      const subject = new Stats(app, model, Implementation);
      await subject.getWithLiveQuery(req, res, next);

      expect(chartHandler.getQueryForChart).toHaveBeenCalledOnceWith({
        userId: 10,
        renderingId: 1,
        chartRequest: req.body,
      });
      expect(FakeQueryStatGetter).toHaveBeenCalledOnceWith(expectedParams, {});
      expect(performMock).toHaveBeenCalledOnceWith();

      expect(res.send).toHaveBeenCalledOnceWith({
        data: {
          id: expect.toBeString(),
          type: 'stats',
          attributes: {
            value: {
              value: 5,
              objective: 10,
            },
          },
        },
      });
    });
  });
});
