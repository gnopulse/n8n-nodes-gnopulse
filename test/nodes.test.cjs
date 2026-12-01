const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { GnoPulse } = require("../dist/nodes/GnoPulse/GnoPulse.node");
const { GnoPulseTrigger } = require("../dist/nodes/GnoPulseTrigger/GnoPulseTrigger.node");
const { GnoPulseApi } = require("../dist/credentials/GnoPulseApi.credentials");
const { verify, seal, unseal } = require("../dist/lib/signature");
const { api, ApiFailure } = require("../dist/lib/api");
const { registrations } = require("../dist/lib/lifecycle");
const secret = "synthetic-signing-secret-only",
  credential = "synthetic-api-key-only";
function fixture() {
  const state = {},
    calls = [],
    endpoints = new Map(),
    rules = new Map();
  let next = 1;
  const credentials = { network: "mainnet", apiKey: credential };
  const parameters = {
    template: "address_activity",
    params: '{"address":"g1fixture"}',
    operation: "transactions",
    resource: "",
    limit: 50,
    cursor: "",
    offset: 0,
  };
  const ctx = {
    callback: "https://n8n.example/webhook/fixture",
    parameters,
    credentials,
    state,
    calls,
    endpoints,
    rules,
    getCredentials: async () => credentials,
    getWorkflowStaticData: () => state,
    getNodeParameter: (name, _index, defaultValue) => parameters[name] ?? defaultValue,
    getNodeWebhookUrl: () => ctx.callback,
    getInputData: () => [{ json: {} }, { json: {} }],
    getRequestObject: () => ctx.req,
    getHeaderData: () => ctx.headers,
    getResponseObject: () => ({
      status: (n) => {
        ctx.status = n;
        return { send: () => ({ end: () => {} }) };
      },
    }),
    helpers: {
      returnJsonArray: (body) => [{ json: body }],
      httpRequestWithAuthentication: async function (auth, opts) {
        assert.equal(auth, "gnoPulseApi");
        assert.equal(opts.disableFollowRedirect, true);
        assert.equal(opts.timeout, 15000);
        assert.ok(opts.url.startsWith("https://gnopulse.xyz/"));
        calls.push(opts);
        if (ctx.fail) throw ctx.fail(opts);
        const resource = new URL(opts.url).pathname.replace(/^\/onyx/, "").replace("/api/v2", "");
        if (resource === "/events/endpoints" && opts.method === "POST") {
          const id = "end_" + next++;
          const e = { id, ...opts.body, enabled: 1 };
          endpoints.set(id, e);
          return { data: { ...e, secret } };
        }
        if (resource === "/events/rules" && opts.method === "POST") {
          const id = "rul_" + next++;
          const r = { id, ...opts.body, enabled: 1, template_params: opts.body.params };
          rules.set(id, r);
          return { data: r };
        }
        if (resource === "/events/rules") return { data: [...rules.values()] };
        const m = resource.match(/^\/events\/(endpoints|rules)\/([^/]+)(?:\/(delete))?$/);
        if (m) {
          const table = m[1] === "endpoints" ? endpoints : rules;
          if (!table.has(m[2])) throw { statusCode: 404 };
          if (m[3]) {
            table.delete(m[2]);
            return { data: { deleted: true } };
          }
          return { data: table.get(m[2]) };
        }
        return {
          data: [{ amount_raw: "900719925474099312345" }],
          meta: { has_more: true, next_cursor: "opaque", next_offset: 50 },
        };
      },
    },
  };
  return ctx;
}
const trigger = new GnoPulseTrigger();
const hooks = trigger.webhookMethods.default;
function signFixture(ctx, body, timestamp = String(Math.floor(Date.now() / 1000)), key = secret) {
  const raw = Buffer.from(JSON.stringify(body));
  ctx.req = { rawBody: raw };
  ctx.headers = {
    "x-gnopulse-timestamp": timestamp,
    "x-gnopulse-signature":
      "sha256=" +
      crypto
        .createHmac("sha256", key)
        .update(timestamp + ".")
        .update(raw)
        .digest("hex"),
    "x-gnopulse-event-type": body.event.type,
    "x-gnopulse-event-id": body.event.id,
    "x-gnopulse-delivery": String(body.delivery.id),
    "x-gnopulse-attempt": String(body.delivery.attempt),
  };
}
async function activated() {
  const c = fixture();
  await hooks.create.call(c);
  const reg = Object.values(registrations(c))[0];
  return {
    c,
    reg,
    body: {
      event: { id: "evt_1", type: "chain.transfer", data: { amount_raw: "900719925474099312345" } },
      rule: { id: reg.ruleId },
      delivery: { id: "1", attempt: 1 },
    },
  };
}

test("package discovery, node classes and password credential are loadable", () => {
  const package = require("../package.json"),
    cred = new GnoPulseApi();
  for (const file of [...package.n8n.nodes, ...package.n8n.credentials])
    assert.ok(require(path.resolve(__dirname, "..", file)));
  assert.equal(cred.properties.find((p) => p.name === "apiKey").typeOptions.password, true);
  assert.equal(new GnoPulse().description.outputs[0], "main");
  assert.equal(trigger.description.webhooks[0].httpMethod, "POST");
});
test("registration lifecycle creates and deletes one owned endpoint/rule, with encrypted static secret", async () => {
  const c = fixture();
  assert.equal(await hooks.checkExists.call(c), false);
  assert.equal(await hooks.create.call(c), true);
  assert.equal(c.calls.filter((r) => r.method === "POST").length, 2);
  assert.equal(await hooks.checkExists.call(c), true);
  assert.ok(!JSON.stringify(c.state).includes(secret));
  assert.ok(!JSON.stringify(c.state).includes(credential));
  assert.equal(await hooks.delete.call(c), true);
  assert.equal(c.endpoints.size, 0);
  assert.equal(c.rules.size, 0);
  assert.deepEqual(registrations(c), {});
  assert.equal(await hooks.delete.call(c), true);
});
test("checks detect changed parameters, paused resources, missing resources and API failures", async () => {
  const { c, reg } = await activated();
  c.parameters.params = '{"address":"different"}';
  assert.equal(await hooks.checkExists.call(c), false);
  c.parameters.params = '{"address":"g1fixture"}';
  c.rules.get(reg.ruleId).enabled = 0;
  assert.equal(await hooks.checkExists.call(c), false);
  c.rules.get(reg.ruleId).enabled = 1;
  c.endpoints.delete(reg.endpointId);
  assert.equal(await hooks.checkExists.call(c), false);
  c.fail = () => ({ httpCode: "429" });
  await assert.rejects(
    hooks.checkExists.call(c),
    (e) => e instanceof ApiFailure && e.status === 429
  );
});
test("test and production URLs have separate registrations and secrets", async () => {
  const { c } = await activated();
  c.callback = "https://n8n.example/webhook-test/fixture";
  await hooks.create.call(c);
  assert.equal(Object.keys(registrations(c)).length, 2);
  assert.equal(c.endpoints.size, 2);
  await hooks.delete.call(c);
  assert.equal(c.endpoints.size, 1);
  c.callback = "https://n8n.example/webhook/fixture";
  assert.equal(await hooks.checkExists.call(c), true);
  c.callback = "https://n8n.example/changed-one";
  await hooks.create.call(c);
  c.callback = "https://n8n.example/changed-two";
  await assert.rejects(hooks.create.call(c), /Two callback/);
});
test("changing the credential cannot adopt or delete another network or owner registration", async () => {
  const { c } = await activated();
  const writes = c.calls.filter((r) => r.method === "POST").length;
  c.credentials.apiKey = "another-synthetic-key";
  await assert.rejects(hooks.checkExists.call(c), /previous/);
  await assert.rejects(hooks.delete.call(c), /previous/);
  assert.equal(c.calls.filter((r) => r.method === "POST").length, writes);
});
test("failed rule activation retains cleanup information and removes a remotely committed orphan", async () => {
  const c = fixture();
  let fail = true;
  const original = c.helpers.httpRequestWithAuthentication;
  c.helpers.httpRequestWithAuthentication = async function (auth, opts) {
    if (opts.url.endsWith("/events/rules") && opts.method === "POST" && fail) {
      fail = false;
      const id = "rul_late";
      c.rules.set(id, { id, ...opts.body, template_params: opts.body.params });
      throw Error("synthetic uncertain outcome");
    }
    return original.call(this, auth, opts);
  };
  await assert.rejects(hooks.create.call(c), /Activation incomplete/);
  assert.equal(c.endpoints.size, 1);
  assert.equal(Object.values(registrations(c))[0].incomplete, true);
  await hooks.delete.call(c);
  assert.equal(c.endpoints.size, 0);
  assert.equal(c.rules.size, 0);
});
test("uncertain endpoint creation is never automatically retried; known 4xx leaves no stale state", async () => {
  const c = fixture();
  c.fail = () => Error("synthetic timeout");
  await assert.rejects(hooks.create.call(c), /incomplete/);
  const n = c.calls.length;
  await assert.rejects(hooks.create.call(c), /uncertain/);
  assert.equal(c.calls.length, n);
  await assert.rejects(hooks.delete.call(c), /uncertain/);
  const reject = fixture();
  reject.fail = () => ({ statusCode: 402 });
  await assert.rejects(hooks.create.call(reject), /HTTP 402/);
  assert.deepEqual(registrations(reject), {});
});
test("partial deletion retries retained ids and treats 404 as already removed", async () => {
  const { c, reg } = await activated();
  const original = c.helpers.httpRequestWithAuthentication;
  let fail = true;
  c.helpers.httpRequestWithAuthentication = async function (auth, opts) {
    if (opts.url.endsWith(`/endpoints/${reg.endpointId}/delete`) && fail) {
      fail = false;
      throw { httpCode: "503" };
    }
    return original.call(this, auth, opts);
  };
  await assert.rejects(hooks.delete.call(c));
  assert.ok(Object.keys(registrations(c)).length);
  assert.equal(c.rules.size, 0);
  await hooks.delete.call(c);
  assert.equal(c.endpoints.size, 0);
});
test("invalid callback/configuration is rejected without any remote operation", async () => {
  for (const callback of [
    "http://public.example/hook",
    "https://user:pass@public.example/hook",
    "https://public.example/#bad",
  ]) {
    const c = fixture();
    c.callback = callback;
    await assert.rejects(hooks.create.call(c));
    assert.equal(c.calls.length, 0);
  }
  for (const params of ["[]", "null", "no-json", '{"x":"' + "a".repeat(17000) + '"}']) {
    const c = fixture();
    c.parameters.params = params;
    await assert.rejects(hooks.create.call(c));
    assert.equal(c.calls.length, 0);
  }
});
test("exact-body HMAC matches the engine producer; whitespace, tampering and stale/future timestamps fail", () => {
  const python =
    "import json;from events.actions.webhook import sign;body=json.dumps({'event':{'text':'你好'},'rule':{},'delivery':{}},ensure_ascii=False,separators=(',',':')).encode();print(json.dumps({'body':body.decode(),'signature':sign('fixture', '1800000000', body)}))";
  const vector = JSON.parse(
    execFileSync("python3", ["-c", python], {
      cwd: path.resolve(__dirname, "../../.."),
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
    })
  );
  const raw = Buffer.from(vector.body);
  assert.equal(verify("fixture", "1800000000", vector.signature, raw, 1800000000), true);
  assert.equal(
    verify("fixture", "1800000000", vector.signature, Buffer.from(vector.body + " "), 1800000000),
    false
  );
  assert.equal(verify("fixture", "1800000000", vector.signature, raw, 1800000301), false);
  assert.equal(verify("fixture", "1800000000", vector.signature, raw, 1799999699), false);
  assert.equal(
    verify(
      "fixture",
      "1800000000",
      "sha256=" + "0".repeat(64) + "," + vector.signature,
      raw,
      1800000000
    ),
    true
  );
  for (const signature of [
    "bad",
    "sha256=aa",
    vector.signature + "," + vector.signature + "," + vector.signature,
  ])
    assert.equal(verify("fixture", "1800000000", signature, raw, 1800000000), false);
  assert.equal(
    verify("fixture", "1800000000", vector.signature, JSON.parse(vector.body), 1800000000),
    false
  );
});
test("static secret encryption binds credential and endpoint and detects tampering", () => {
  const blob = seal(secret, credential, "end_test");
  assert.equal(unseal(blob, credential, "end_test"), secret);
  assert.throws(() => unseal(blob, "different", "end_test"));
  assert.throws(() => unseal(blob, credential, "end_other"));
  const bytes = Buffer.from(blob, "base64");
  bytes[30] ^= 1;
  assert.throws(() => unseal(bytes.toString("base64"), credential, "end_test"));
});
test("valid signed webhook emits full evidence and exact raw amounts, with at-least-once semantics", async () => {
  const { c, body } = await activated();
  signFixture(c, body);
  const result = await trigger.webhook.call(c);
  assert.deepEqual(result.workflowData[0][0].json, body);
  assert.equal((await trigger.webhook.call(c)).workflowData[0].length, 1);
});
test("bad signature, raw object, expired request, mismatched headers and cross-rule events emit nothing", async () => {
  for (const mutate of [
    (c) => (c.headers["x-gnopulse-signature"] = "bad"),
    (c) => (c.req.rawBody = {}),
    (c) => (c.headers["x-gnopulse-timestamp"] = "1"),
    (c) => (c.headers["x-gnopulse-delivery"] = "2"),
    (c) => (c.headers["x-gnopulse-event-type"] = "other"),
    (c) => (c.headers["x-gnopulse-attempt"] = "2"),
  ]) {
    const { c, body } = await activated();
    signFixture(c, body);
    mutate(c);
    const result = await trigger.webhook.call(c);
    assert.equal(result.noWebhookResponse, true);
    assert.equal(c.status, 401);
  }
  const { c, body } = await activated();
  body.rule.id = "rul_foreign";
  signFixture(c, body);
  assert.equal((await trigger.webhook.call(c)).noWebhookResponse, true);
});
test("readRawBody is used when needed and synthetic endpoint tests acknowledge without running workflow", async () => {
  const { c, reg, body } = await activated();
  body.event.type = "engine.test";
  body.rule.id = "test_" + reg.endpointId;
  signFixture(c, body);
  const raw = c.req.rawBody;
  c.req = {
    readRawBody: async () => {
      c.req.rawBody = raw;
    },
  };
  const result = await trigger.webhook.call(c);
  assert.equal(result.workflowData, undefined);
  assert.equal(result.webhookResponse, "Test signature verified");
});
test("API transport fixes the destination and strips credential-shaped error details", async () => {
  const c = fixture();
  c.credentials.network = "onyx";
  await api(c, "GET", "/blocks");
  assert.ok(c.calls[0].url.startsWith("https://gnopulse.xyz/onyx/api/v2/"));
  c.fail = () => ({
    httpCode: "401",
    message: credential,
    request: { headers: { "X-API-Key": credential } },
  });
  await assert.rejects(
    api(c, "GET", "/blocks"),
    (e) => e.status === 401 && !e.message.includes(credential)
  );
  for (const resource of [
    "https://evil.example",
    "/../other",
    "/blocks?evil=1",
    "/blocks#bad",
    "/foo\\bar",
  ])
    await assert.rejects(api(c, "GET", resource));
  c.credentials.network = "custom";
  await assert.rejects(api(c, "GET", "/blocks"));
});
test("read action preserves envelope, continuations, exact amounts and input pairing; no writes or hidden scans", async () => {
  const c = fixture(),
    node = new GnoPulse();
  let result = await node.execute.call(c);
  assert.equal(result[0].length, 2);
  assert.equal(result[0][1].pairedItem.item, 1);
  assert.equal(result[0][0].json.data[0].amount_raw, "900719925474099312345");
  assert.ok(result[0][0].json.meta.next_cursor);
  assert.ok(c.calls.every((r) => r.method === "GET"));
  for (const operation of ["blocks", "pools", "tokenHolders", "transaction", "walletTransfers"]) {
    c.parameters.operation = operation;
    c.parameters.resource =
      operation === "transaction"
        ? "A".repeat(64)
        : operation === "walletTransfers"
          ? "g1" + "a".repeat(38)
          : "gno.land/r/token.TOKEN";
    c.parameters.cursor = "";
    c.parameters.offset = 0;
    await node.execute.call(c);
  }
  c.parameters.operation = "pools";
  c.parameters.cursor = "invalid-for-offset";
  await assert.rejects(node.execute.call(c), /pagination/);
  c.parameters.operation = "transactions";
  c.parameters.cursor = "";
  c.parameters.offset = 1;
  await assert.rejects(node.execute.call(c), /pagination/);
  c.parameters.offset = 0;
  c.parameters.limit = 101;
  await assert.rejects(node.execute.call(c), /pagination/);
  for (const [operation, resource] of [
    ["transaction", "bad"],
    ["walletTransfers", "bad"],
    ["tokenHolders", "https://evil"],
    ["broadcast", ""],
  ]) {
    c.parameters.operation = operation;
    c.parameters.resource = resource;
    c.parameters.limit = 1;
    await assert.rejects(node.execute.call(c));
  }
});

test("a corrupt test registration cannot break a valid production registration", async () => {
  const { c, reg, body } = await activated();
  const all = registrations(c),
    stored = Object.values(all)[0];
  // Put the broken record first, as static data loaded after a restart might do.
  for (const key of Object.keys(all)) delete all[key];
  all.broken = { ...stored, endpointId: "end_broken", encryptedSecret: "broken" };
  all.production = stored;
  signFixture(c, body);
  assert.ok((await trigger.webhook.call(c)).workflowData);
  stored.encryptedSecret = "also-broken";
  assert.equal((await trigger.webhook.call(c)).noWebhookResponse, true);
  assert.equal(c.status, 503);
});

test("synthetic tests run only after explicit opt-in and still require the owned test rule", async () => {
  const { c, reg, body } = await activated();
  c.parameters.includeTests = true;
  body.event.type = "engine.test";
  body.rule.id = "test_" + reg.endpointId;
  signFixture(c, body);
  assert.ok((await trigger.webhook.call(c)).workflowData);
  body.rule.id = "test_end_someoneelse";
  signFixture(c, body);
  assert.equal((await trigger.webhook.call(c)).noWebhookResponse, true);
});

test("malformed API envelopes never echo a credential-shaped response and unreadable raw bodies fail closed", async () => {
  const c = fixture();
  c.helpers.httpRequestWithAuthentication = async () => credential;
  await assert.rejects(
    api(c, "GET", "/blocks"),
    (e) => e instanceof ApiFailure && !e.message.includes(credential)
  );
  const { c: hook } = await activated();
  hook.req = {
    readRawBody: async () => {
      throw Error("unreadable");
    },
  };
  assert.equal((await trigger.webhook.call(hook)).noWebhookResponse, true);
  assert.equal(hook.status, 503);
});
