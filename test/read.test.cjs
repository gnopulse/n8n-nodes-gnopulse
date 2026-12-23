const assert = require('node:assert/strict');
const path = require('node:path');
const { beforeEach, describe, it } = require('node:test');

const { ApiError, apiRequest } = require('../dist/lib/api');
const { GnoPulse } = require('../dist/nodes/GnoPulse/GnoPulse.node');
const { n8n } = require('../package.json');
const { API_KEY, createContext } = require('./support.cjs');

const TX_HASH = 'A'.repeat(64);
const ADDRESS = `g1${'a'.repeat(38)}`;
const TOKEN_PATH = 'gno.land/r/demo/token.TOKEN';

describe('package', () => {
  for (const file of [...n8n.nodes, ...n8n.credentials]) {
    it(`exports ${file}`, () => {
      const [exported] = Object.values(require(path.resolve(__dirname, '..', file)));
      assert.ok(new exported().displayName ?? new exported().description);
    });
  }
});

describe('apiRequest', () => {
  let context;

  beforeEach(() => {
    context = createContext();
  });

  it('uses the origin of the selected network and refuses redirects', async () => {
    context.credentials.network = 'onyx';
    await apiRequest(context, 'GET', '/blocks');
    const [request] = context.api.requests;
    assert.equal(request.url, 'https://gnopulse.xyz/onyx/api/v2/blocks');
    assert.equal(request.disableFollowRedirect, true);
  });

  it('rejects an unknown network', async () => {
    context.credentials.network = 'custom';
    await assert.rejects(apiRequest(context, 'GET', '/blocks'), /Select Mainnet or Onyx/);
  });

  for (const resource of ['https://evil.example', '/../other', '/blocks?a=1', '/blocks#a', '/a\\b']) {
    it(`rejects the path ${resource}`, async () => {
      await assert.rejects(apiRequest(context, 'GET', resource), /Invalid API resource/);
      assert.equal(context.api.requests.length, 0);
    });
  }

  it('keeps the key out of errors', async () => {
    context.api.beforeReply = () => {
      throw { httpCode: '401', message: API_KEY, request: { headers: { 'X-API-Key': API_KEY } } };
    };
    await assert.rejects(
      apiRequest(context, 'GET', '/blocks'),
      error => error.status === 401 && !JSON.stringify([error, error.message]).includes(API_KEY),
    );
  });

  it('rejects a response that is not an API envelope', async () => {
    context.helpers.httpRequestWithAuthentication = async () => API_KEY;
    await assert.rejects(
      apiRequest(context, 'GET', '/blocks'),
      error => error instanceof ApiError && !error.message.includes(API_KEY),
    );
  });
});

describe('read node', () => {
  const node = new GnoPulse();
  let context;

  const execute = async (parameters) => {
    context = createContext(parameters);
    const [items] = await node.execute.call(context);
    return items;
  };

  it('returns one untouched response per input item', async () => {
    const items = await execute({ operation: 'transactions' });
    assert.deepEqual(items.map(item => item.pairedItem), [{ item: 0 }, { item: 1 }]);
    assert.deepEqual(items[0].json, {
      data: [{ amount_raw: '900719925474099312345' }],
      meta: { next_cursor: 'opaque' },
    });
  });

  for (const [operation, resource, url, qs] of [
    ['blocks', '', '/blocks', { limit: 50 }],
    ['transactions', '', '/transactions', { limit: 50 }],
    ['pools', '', '/pools', { limit: 50, offset: 0 }],
    ['transaction', TX_HASH, `/transactions/${TX_HASH}`, {}],
    ['walletTransfers', ADDRESS, `/wallets/${ADDRESS}/transfers`, { limit: 50 }],
    ['tokenHolders', TOKEN_PATH, `/tokens/${encodeURIComponent(TOKEN_PATH)}/holders`, { limit: 50, offset: 0 }],
  ]) {
    it(`reads ${operation}`, async () => {
      await execute({ operation, resource });
      const [request] = context.api.requests;
      assert.equal(request.method, 'GET');
      assert.equal(request.url, `https://gnopulse.xyz/api/v2${url}`);
      assert.deepEqual(request.qs, qs);
    });
  }

  it('sends the cursor as before', async () => {
    await execute({ operation: 'blocks', cursor: 'opaque' });
    assert.deepEqual(context.api.requests[0].qs, { limit: 50, before: 'opaque' });
  });

  for (const parameters of [
    { operation: 'pools', cursor: 'opaque' },
    { operation: 'transactions', offset: 1 },
    { operation: 'transactions', limit: 101 },
    { operation: 'transaction', resource: 'bad' },
    { operation: 'walletTransfers', resource: 'bad' },
    { operation: 'tokenHolders', resource: 'https://evil.example' },
    { operation: 'broadcast' },
  ]) {
    it(`rejects ${JSON.stringify(parameters)}`, async () => {
      await assert.rejects(execute(parameters));
      assert.equal(context.api.requests.length, 0);
    });
  }
});
