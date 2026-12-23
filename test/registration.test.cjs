const assert = require('node:assert/strict');
const { beforeEach, describe, it } = require('node:test');

const { ApiError } = require('../dist/lib/api');
const { GnoPulseTrigger } = require('../dist/nodes/GnoPulseTrigger/GnoPulseTrigger.node');
const { API_KEY, createContext, SECRET } = require('./support.cjs');

const hooks = new GnoPulseTrigger().webhookMethods.default;

const isPost = ({ method, url }, path) => method === 'POST' && url.endsWith(path);

describe('trigger registration', () => {
  let context;
  let api;
  let staticData;

  const run = async (hook) => {
    try {
      return await hooks[hook].call(context);
    }
    finally {
      staticData.save();
    }
  };
  const assertNothingLeft = () => {
    assert.equal(api.endpoints.size, 0);
    assert.equal(api.rules.size, 0);
    assert.deepEqual(staticData.registrations, []);
  };

  beforeEach(() => {
    context = createContext();
    ({ api, staticData } = context);
  });

  describe('create', () => {
    it('creates one endpoint and one rule', async () => {
      assert.equal(await run('checkExists'), false);
      assert.equal(await run('create'), true);

      assert.equal(api.writes.length, 2);
      assert.equal(await run('checkExists'), true);
    });

    it('persists the whole registration without the secret or the key', async () => {
      await run('checkExists');
      await run('create');

      const [registration] = staticData.registrations;
      assert.equal(registration.endpointId, 'end_1');
      assert.equal(registration.ruleId, 'rul_2');
      assert.equal(registration.incomplete, undefined);
      assert.doesNotMatch(JSON.stringify(staticData.saved), new RegExp(`${SECRET}|${API_KEY}`));
    });

    it('keeps the test and production URLs apart', async () => {
      await run('create');
      context.callback = 'https://n8n.example/webhook-test/abc/gnopulse';
      await run('create');
      assert.equal(staticData.registrations.length, 2);

      await run('delete');
      assert.equal(api.endpoints.size, 1);

      context.callback = 'https://n8n.example/webhook/abc/gnopulse';
      assert.equal(await run('checkExists'), true);
    });

    it('refuses a third callback URL', async () => {
      await run('create');
      context.callback = 'https://n8n.example/second';
      await run('create');
      context.callback = 'https://n8n.example/third';
      await assert.rejects(run('create'), /Two callback registrations/);
    });

    for (const callback of [
      'http://n8n.example/hook',
      'https://user:pass@n8n.example/hook',
      'https://n8n.example/#hash',
    ]) {
      it(`refuses the callback ${callback}`, async () => {
        context.callback = callback;
        await assert.rejects(run('create'), /public HTTPS/);
        assert.equal(api.requests.length, 0);
      });
    }
  });

  describe('failed activation', () => {
    it('leaves no state when the endpoint is rejected', async () => {
      api.beforeReply = () => {
        throw { statusCode: 402 };
      };
      await assert.rejects(run('create'), /HTTP 402.*limit is reached.*Nothing was left behind/);
      assertNothingLeft();
    });

    it('removes the endpoint when the rule is rejected', async () => {
      api.beforeReply = (request) => {
        if (isPost(request, '/events/rules')) {
          throw { statusCode: 402 };
        }
      };
      await assert.rejects(run('create'), /HTTP 402.*Nothing was left behind/);
      assertNothingLeft();
    });

    it('removes a rule whose creation response was lost', async () => {
      api.afterReply = (request) => {
        if (isPost(request, '/events/rules')) {
          throw new Error('timeout');
        }
      };
      await assert.rejects(run('create'), /Nothing was left behind/);
      assertNothingLeft();
    });

    it('removes an endpoint whose creation response was lost', async () => {
      api.afterReply = (request) => {
        if (isPost(request, '/events/endpoints')) {
          throw new Error('timeout');
        }
      };
      await assert.rejects(run('create'), /Nothing was left behind/);
      assertNothingLeft();
    });

    it('keeps the known ids when the cleanup fails too', async () => {
      let down = false;
      api.beforeReply = (request) => {
        down ||= isPost(request, '/events/rules');
        if (down) {
          throw { statusCode: 503 };
        }
      };
      await assert.rejects(run('create'), /Delete the GnoPulse endpoint and rule named n8n:/);
      assert.equal(api.endpoints.size, 1);

      api.beforeReply = () => {};
      await run('delete');
      assertNothingLeft();
    });

    it('never repeats a request with an unknown outcome', async () => {
      api.beforeReply = () => {
        throw new Error('timeout');
      };
      await assert.rejects(run('create'), /Activation failed/);
      assert.equal(api.writes.length, 1);

      await assert.rejects(run('create'), /uncertain/);
      await assert.rejects(run('delete'), /uncertain/);
      assert.equal(api.writes.length, 1);
    });
  });

  describe('checkExists', () => {
    beforeEach(() => run('create'));

    it('detects changed parameters', async () => {
      context.parameters.params = '{"address":"g1other"}';
      assert.equal(await run('checkExists'), false);
    });

    it('detects a paused rule', async () => {
      api.rules.get('rul_2').enabled = 0;
      assert.equal(await run('checkExists'), false);
    });

    it('detects a deleted endpoint', async () => {
      api.endpoints.clear();
      assert.equal(await run('checkExists'), false);
    });

    it('reports an API failure instead of registering again', async () => {
      api.beforeReply = () => {
        throw { httpCode: '429' };
      };
      await assert.rejects(run('checkExists'), error => error instanceof ApiError && error.status === 429);
    });
  });

  describe('delete', () => {
    beforeEach(() => run('create'));

    it('deletes the endpoint and the rule, and can be repeated', async () => {
      assert.equal(await run('delete'), true);
      assertNothingLeft();
      assert.equal(await run('delete'), true);
    });

    it('treats a missing resource as deleted', async () => {
      api.rules.clear();
      await run('delete');
      assertNothingLeft();
    });

    it('continues after a partial failure', async () => {
      api.beforeReply = (request) => {
        if (isPost(request, '/end_1/delete')) {
          throw { statusCode: 503 };
        }
      };
      await assert.rejects(run('delete'));
      assert.equal(staticData.registrations.length, 1);

      api.beforeReply = () => {};
      await run('delete');
      assertNothingLeft();
    });

    it('refuses to act with another key', async () => {
      context.credentials.apiKey = 'other-api-key';
      await assert.rejects(run('checkExists'), /previous network\/key/);
      await assert.rejects(run('delete'), /previous network\/key/);
      assert.equal(api.endpoints.size, 1);
    });
  });

  describe('rolling window', () => {
    it('is not sent by default', async () => {
      await run('create');
      assert.equal('window' in api.posted('/events/rules'), false);
    });

    it('is sent in seconds', async () => {
      Object.assign(context.parameters, { windowCount: 5, windowMinutes: 10 });
      await run('create');
      assert.deepEqual(api.posted('/events/rules').window, { count_gte: 5, within_secs: 600 });
      assert.equal(await run('checkExists'), true);
    });

    it('is compared with the rule', async () => {
      Object.assign(context.parameters, { windowCount: 5, windowMinutes: 10 });
      await run('create');
      api.rules.get('rul_2').window = null;
      assert.equal(await run('checkExists'), false);
    });

    it('is left to a template that has its own', async () => {
      Object.assign(context.parameters, {
        template: 'realm_failure_spike',
        params: '{"pkg_path":"gno.land/r/demo/app"}',
        windowCount: 5,
        windowMinutes: 10,
      });
      await run('create');
      assert.equal('window' in api.posted('/events/rules'), false);

      api.rules.get('rul_2').window = { count_gte: 5, within_secs: 600 };
      assert.equal(await run('checkExists'), true);
    });
  });
});
