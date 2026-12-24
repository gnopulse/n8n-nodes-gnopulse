const assert = require('node:assert/strict');
const path = require('node:path');
const { beforeEach, describe, it } = require('node:test');
const { inspect } = require('node:util');

const { apiRequest, apiStatus } = require('../dist/lib/api');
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
      error => apiStatus(error) === 401 && !inspect(error, { depth: null }).includes(API_KEY),
    );
  });

  it('rejects a response that is not an API envelope', async () => {
    context.helpers.httpRequestWithAuthentication = async () => API_KEY;
    await assert.rejects(
      apiRequest(context, 'GET', '/blocks'),
      error => apiStatus(error) === 502 && !inspect(error, { depth: null }).includes(API_KEY),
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
    const items = await execute({ resource: 'transaction', operation: 'getAll' });
    assert.deepEqual(items.map(item => item.pairedItem), [{ item: 0 }, { item: 1 }]);
    assert.deepEqual(items[0].json, {
      data: [{ amount_raw: '900719925474099312345' }],
      meta: { next_cursor: 'opaque' },
    });
  });

  for (const [resource, operation, parameters, url, qs] of [
    ['block', 'getAll', {}, '/blocks', { limit: 50 }],
    ['transaction', 'getAll', {}, '/transactions', { limit: 50 }],
    ['pool', 'getAll', {}, '/pools', { limit: 50, offset: 0 }],
    ['transaction', 'get', { transactionHash: TX_HASH }, `/transactions/${TX_HASH}`, {}],
    ['wallet', 'getTransfers', { address: ADDRESS }, `/wallets/${ADDRESS}/transfers`, { limit: 50 }],
    [
      'token',
      'getHolders',
      { path: TOKEN_PATH },
      `/tokens/${encodeURIComponent(TOKEN_PATH)}/holders`,
      { limit: 50, offset: 0 },
    ],
  ]) {
    it(`reads ${resource}:${operation}`, async () => {
      await execute({ resource, operation, ...parameters });
      const [request] = context.api.requests;
      assert.equal(request.method, 'GET');
      assert.equal(request.url, `https://gnopulse.xyz/api/v2${url}`);
      assert.deepEqual(request.qs, qs);
    });
  }

  it('sends the cursor as before', async () => {
    await execute({ resource: 'block', operation: 'getAll', options: { cursor: 'opaque' } });
    assert.deepEqual(context.api.requests[0].qs, { limit: 50, before: 'opaque' });
  });

  for (const parameters of [
    { resource: 'pool', operation: 'getAll', options: { cursor: 'opaque' } },
    { resource: 'transaction', operation: 'getAll', options: { offset: 1 } },
    { resource: 'transaction', operation: 'getAll', limit: 101 },
    { resource: 'transaction', operation: 'get', transactionHash: 'bad' },
    { resource: 'wallet', operation: 'getTransfers', address: 'bad' },
    { resource: 'token', operation: 'getHolders', path: 'https://evil.example' },
    { resource: 'transaction', operation: 'broadcast' },
  ]) {
    it(`rejects ${JSON.stringify(parameters)}`, async () => {
      await assert.rejects(execute(parameters), error => error.context.itemIndex === 0);
      assert.equal(context.api.requests.length, 0);
    });
  }

  it('returns an error per item when the node continues on failure', async () => {
    context = createContext({ resource: 'transaction', operation: 'get', transactionHash: 'bad' });
    context.continueOnFail = () => true;
    const [items] = await node.execute.call(context);
    assert.deepEqual(items, [0, 1].map(item => ({
      json: { error: 'Enter a transaction hash' },
      pairedItem: { item },
    })));
  });
});
