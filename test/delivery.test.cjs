const assert = require('node:assert/strict');
const { beforeEach, describe, it } = require('node:test');

const { GnoPulseTrigger } = require('../dist/nodes/GnoPulseTrigger/GnoPulseTrigger.node');
const { createContext, signRequest } = require('./support.cjs');

const trigger = new GnoPulseTrigger();

describe('trigger webhook', () => {
  let context;
  let body;

  const assertRejected = async (status) => {
    const result = await trigger.webhook.call(context);
    assert.deepEqual(result, { noWebhookResponse: true });
    assert.equal(context.response.status, status);
  };

  beforeEach(async () => {
    context = createContext();
    await trigger.webhookMethods.default.create.call(context);
    body = {
      event: { id: 'evt_1', type: 'chain.transfer', data: { amount_raw: '900719925474099312345' } },
      rule: { id: 'rul_2' },
      delivery: { id: '42', attempt: 1 },
    };
  });

  it('emits the signed body unchanged', async () => {
    signRequest(context, body);
    const { workflowData } = await trigger.webhook.call(context);
    assert.deepEqual(workflowData, [[{ json: body }]]);
  });

  it('reads the raw body when n8n has not', async () => {
    signRequest(context, body);
    const { rawBody } = context.request;
    context.request = {
      readRawBody: async () => {
        context.request.rawBody = rawBody;
      },
    };
    assert.ok((await trigger.webhook.call(context)).workflowData);
  });

  it('is unavailable when the raw body cannot be read', async () => {
    context.request = {
      readRawBody: async () => {
        throw new Error('aborted');
      },
    };
    await assertRejected(503);
  });

  it('rejects a parsed body', async () => {
    signRequest(context, body);
    context.request.rawBody = body;
    await assertRejected(401);
  });

  it('rejects another secret', async () => {
    signRequest(context, body, { secret: 'other-secret' });
    await assertRejected(401);
  });

  it('rejects an old timestamp', async () => {
    signRequest(context, body, { timestamp: 1 });
    await assertRejected(401);
  });

  it('rejects another rule', async () => {
    signRequest(context, { ...body, rule: { id: 'rul_9' } });
    await assertRejected(401);
  });

  for (const header of ['event-id', 'event-type', 'delivery', 'attempt']) {
    it(`rejects a ${header} header that differs from the body`, async () => {
      signRequest(context, body);
      context.headers[`x-gnopulse-${header}`] = '7';
      await assertRejected(401);
    });
  }

  describe('with a damaged registration', () => {
    let registration;

    beforeEach(() => {
      [registration] = Object.values(context.staticData.root.node.gnoPulseRegistrations);
      signRequest(context, body);
    });

    it('still accepts the other one', async () => {
      context.staticData.root.node.gnoPulseRegistrations = {
        damaged: { ...registration, encryptedSecret: 'damaged' },
        intact: registration,
      };
      assert.ok((await trigger.webhook.call(context)).workflowData);
    });

    it('is unavailable when there is no other', async () => {
      context.staticData.root.node.gnoPulseRegistrations = {
        damaged: { ...registration, encryptedSecret: 'damaged' },
      };
      await assertRejected(503);
    });
  });

  describe('test events', () => {
    beforeEach(() => {
      body.event.type = 'engine.test';
      body.rule.id = 'test_end_1';
    });

    it('are acknowledged without starting the workflow', async () => {
      signRequest(context, body);
      assert.deepEqual(await trigger.webhook.call(context), {
        webhookResponse: 'Test signature verified',
      });
    });

    it('start the workflow when included', async () => {
      context.parameters.options = { includeTests: true };
      signRequest(context, body);
      assert.ok((await trigger.webhook.call(context)).workflowData);
    });

    it('are rejected for another endpoint', async () => {
      body.rule.id = 'test_end_9';
      signRequest(context, body);
      await assertRejected(401);
    });
  });
});
