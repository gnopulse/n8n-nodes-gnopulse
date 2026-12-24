const { createHmac } = require('node:crypto');

const { ObservableObject } = require('n8n-workflow');

const API_KEY = 'test-api-key';
const SECRET = 'test-signing-secret';
const CALLBACK = 'https://n8n.example/webhook/abc/gnopulse';

const clone = value => JSON.parse(JSON.stringify(value));

class FakeApi {
  constructor() {
    this.requests = [];
    this.endpoints = new Map();
    this.rules = new Map();
    this.nextId = 1;
    // Set to a function to fail or observe a request: (request) => void.
    this.beforeReply = () => {};
    this.afterReply = () => {};
  }

  posted(path) {
    return this.requests.find(({ method, url }) => method === 'POST' && url.endsWith(path))?.body;
  }

  get writes() {
    return this.requests.filter(({ method }) => method === 'POST');
  }

  handle(request) {
    this.requests.push(request);
    this.beforeReply(request);
    const data = this.reply(request);
    this.afterReply(request);
    return { data: clone(data), meta: { next_cursor: 'opaque' } };
  }

  reply({ method, url, body }) {
    const path = new URL(url).pathname.replace(/^(?:\/onyx)?\/api\/v2/, '');
    const [, collection, id, action] = /^\/events\/(endpoints|rules)(?:\/(\w+))?(?:\/(\w+))?$/.exec(path) ?? [];
    if (!collection) {
      return [{ amount_raw: '900719925474099312345' }];
    }

    const resources = this[collection];
    if (!id) {
      return method === 'POST' ? this.create(collection, body) : [...resources.values()];
    }
    if (!resources.has(id)) {
      throw { statusCode: 404 };
    }
    if (action === 'delete') {
      resources.delete(id);
      return { deleted: true };
    }
    return resources.get(id);
  }

  create(collection, body) {
    if (collection === 'endpoints') {
      const endpoint = { id: `end_${this.nextId++}`, ...body, enabled: 1 };
      this.endpoints.set(endpoint.id, endpoint);
      return { ...endpoint, secret: SECRET };
    }
    const { params, ...rest } = body;
    const rule = { id: `rul_${this.nextId++}`, ...rest, template_params: params, enabled: 1 };
    this.rules.set(rule.id, rule);
    return rule;
  }
}

// n8n's change-tracked static data, written to `saved` only when n8n would.
class StaticData {
  constructor() {
    this.saved = {};
    this.root = ObservableObject.create({ node: {} }, undefined, { ignoreEmptyOnFirstChild: true });
  }

  save() {
    if (this.root.__dataChanged) {
      this.saved = clone(this.root.node);
      this.root.__dataChanged = false;
    }
  }

  get registrations() {
    return Object.values(this.saved.gnoPulseRegistrations ?? {});
  }
}

function createContext(parameters = {}) {
  const context = {
    api: new FakeApi(),
    staticData: new StaticData(),
    callback: CALLBACK,
    credentials: { network: 'mainnet', apiKey: API_KEY },
    parameters: {
      template: 'address_activity',
      params: '{"address":"g1test"}',
      ...parameters,
    },
    request: {},
    headers: {},
    response: {},
    getCredentials: async () => context.credentials,
    getHeaderData: () => context.headers,
    getNode: () => ({ name: 'GnoPulse', type: 'gnoPulse', parameters: {} }),
    continueOnFail: () => false,
    getInputData: () => [{ json: {} }, { json: {} }],
    // Hooks pass (name, fallback); execute passes (name, index, fallback).
    getNodeParameter: (name, ...rest) => context.parameters[name] ?? rest.at(-1),
    getNodeWebhookUrl: () => context.callback,
    getRequestObject: () => context.request,
    getResponseObject: () => ({
      status: (status) => {
        context.response.status = status;
        return { send: () => ({ end: () => {} }) };
      },
    }),
    getWorkflowStaticData: () => context.staticData.root.node,
    helpers: {
      returnJsonArray: json => [{ json }],
      httpRequestWithAuthentication: async (_credential, request) => context.api.handle(request),
    },
  };
  return context;
}

function signRequest(context, body, { secret = SECRET, timestamp = Math.floor(Date.now() / 1000) } = {}) {
  const rawBody = Buffer.from(JSON.stringify(body));
  const signature = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
  context.request = { rawBody };
  context.headers = {
    'x-gnopulse-timestamp': String(timestamp),
    'x-gnopulse-signature': `sha256=${signature}`,
    'x-gnopulse-event-id': body.event.id,
    'x-gnopulse-event-type': body.event.type,
    'x-gnopulse-delivery': body.delivery.id,
    'x-gnopulse-attempt': String(body.delivery.attempt),
  };
}

module.exports = { API_KEY, CALLBACK, createContext, SECRET, signRequest };
