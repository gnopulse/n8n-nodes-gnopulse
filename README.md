# GnoPulse for n8n

Unpublished community node package. Includes **GnoPulse Trigger**, for signed engine events, and
**GnoPulse**, for read-only indexed data. No model provider, wallet signer or chain broadcaster is
included. Its build and dependencies are separate from the GnoPulse dashboard.

## Build and install locally

Use Node 22.16 or newer and an n8n installation providing `n8n-workflow` 2.16.x. Other SDK/host
versions have not been tested. From this directory:

```sh
npm ci
npm test
npm pack
```

This builds `dist/` and a local tarball. In a disposable self-hosted n8n installation, install that
local tarball in its custom/community-node package location and restart the test host. Follow
[n8n's manual installation instructions](https://docs.n8n.io/integrations/community-nodes/installation/manual-install/).
There is no published npm package or verified-community-node listing yet. Do not run `npm publish`
as part of this queue. Root `npm test` does not run this independent package; run both explicitly.

## Credential

Create **GnoPulse API**, choose Mainnet or Onyx, and enter a key for that network. The key is a
password field in n8n credentials. Destination URLs are fixed to `https://gnopulse.xyz` and
`https://gnopulse.xyz/onyx`; node parameters cannot redirect the credential elsewhere. HTTP
redirects are disabled. API error details are reduced to a status and local guidance, never a
request object containing credentials.

Hosted API calls consume the normal account usage quota/credits; event deliveries also use tier limits.

Keys own their event resources according to the deployed API's ownership rules. Wallet-console
resources may be in a different scope. Deactivate the trigger **before** changing its network/key.
A credential change cannot adopt, decrypt or delete the old registration automatically.

## Trigger quickstart

1. Configure your n8n instance with a reachable public HTTPS webhook URL. GnoPulse checks that
   the destination resolves only to public addresses; localhost and private networks do not work.
2. Add GnoPulse Trigger and select the credential.
3. Enter a template name from `GET /api/v2/events/templates` and a JSON parameter object. For
   example, `address_activity` takes `{"address":"YOUR_GNO_ADDRESS"}`. The registry is the
   authority; this package does not assume later queue templates are already deployed.
4. Activate. The node creates one endpoint and one template rule. The endpoint and rule use a
   random `n8n:<uuid>` marker so incomplete activations can be reconciled. The one-time secret is
   encrypted in workflow node static data using a key derived from the API credential, bound to
   the endpoint ID. It is never emitted as workflow output or written to a log.
5. Cause a real matching event or use the endpoint's built-in test. Synthetic tests are verified
   and acknowledged without starting a workflow by default. For a harmless test workflow, enable
   **Include Synthetic Test Events** explicitly to see the test payload in n8n. Keep that setting
   off in workflows with real side effects.
6. Deactivate to delete the tracked rule and endpoint. Test and production callback URLs have
   separate registrations, with at most two retained slots. Testing does not delete the active
   production slot. Changing the public callback URL requires cleaning up the previous slot.

Each active registration consumes one endpoint and rule under your tier. Free currently permits
one endpoint, so simultaneous production and manual-test registrations need a tier permitting at
least two. A 402 is not a successful activation and does not silently replace production resources.

The signed payload emits `event`, `rule` and `delivery`, including raw decimal strings. Signatures
are HMAC-SHA256 over `timestamp + "." + exact raw_body`, with a five-minute clock tolerance.
Rotation's comma-separated current/previous signatures are supported. Header event/type/delivery/
attempt values must agree with the signed body, and the rule must belong to this registration.
Missing raw bytes, a parsed-object substitute, stale signatures and foreign rules are rejected.
Keep your n8n host clock accurate. An old event delivered now is valid because the delivery send
timestamp, not `event.occurred_at`, controls freshness.

If your n8n version does not retain a Buffer raw body or provide `readRawBody()`, verification fails
closed. It never rebuilds JSON to guess the bytes. A malformed encrypted slot does not block a
valid second slot; if no valid secret remains the node returns unavailable.

### Delivery semantics

Delivery is **at least once**. There is no atomic cross-worker deduplication in n8n workflow static
data. Deduplicate downstream side effects using a durable unique key on `delivery.id`, scoped to
this GnoPulse network and endpoint. A retry can arrive after a previous workflow execution already
performed its effect. Do not describe the trigger as exactly once. No endpoint secret or API key
is emitted with an event.

### Activation failures and cleanup

There is no API idempotency key for endpoint creation. The node never automatically retries a
POST whose outcome is uncertain. It preserves known resource IDs and encrypted secret for the
next deactivation. Partial deletion retains state and safely retries known IDs; 404 means already
removed. After deleting an endpoint, cleanup also removes owned rules with this exact random
marker and endpoint target, including a rule whose creation committed before a lost response.
It never adopts a resource just because its URL matches.

If endpoint creation timed out **before returning an ID**, the remote outcome is unknown. Further
activation/deactivation refuses to guess. Inspect your owned endpoint list with the original key,
find the exact `n8n:<uuid>` description from the error, and delete any matching endpoint and rule
through the documented event API. Keep the workflow inactive until this is reconciled, then reset
its node registration state or replace that inactive trigger node. A known 4xx rejection before
endpoint creation clears the unused local record. Never repeatedly activate to work around a
connectivity error. Workflow/static-data backups contain ciphertext and resource metadata and
should retain normal n8n access controls.

Do not manually rotate a managed endpoint behind the node. The old stored secret only works
through the engine's 24-hour grace period. Deactivate/reactivate to issue a fresh registration.

## Read action

Operations: blocks, transactions, one transaction, wallet transfers, token holders and pools.
Each input item produces one complete v2 envelope, paired to that input. Raw amounts remain
strings, metadata is preserved, and the node performs no hidden all-pages scan.

Feed operations use the opaque `before` cursor; pools and holder aggregates use bounded `offset`.
The page limit is 1 to 100 and offsets are 0 to 100,000. A transaction detail has no pagination.
Use the API's returned continuation, not a row count as a total. Wrong pagination styles fail
before a request. Onyx lacks mainnet trading markets; an empty testnet market does not establish
mainnet data coverage. All action requests are GET. A request error stops that execution; the
package does not call model providers, submit transactions, create sessions or provision keys.

## Tests and upstream interfaces

`npm test` builds against the real pinned n8n SDK and runs the package's Node tests with mocked
HTTP/context methods. It covers lifecycle, ownership/network boundaries, uncertain outcomes,
partial cleanup, exact engine-produced signature bytes, dual signatures, clock tolerance, header
binding, secret encryption/tampering, raw-body handling, test opt-in and read pagination. No
production key or actual API request is used. A separate disposable n8n host installation and real
public webhook receipt are still required before publication.

Interface references checked against n8n source commit
[`75fe21cb66ca614e42f016ec4cd145652845f82b`](https://github.com/n8n-io/n8n/tree/75fe21cb66ca614e42f016ec4cd145652845f82b):
[trigger lifecycle and raw request context](https://github.com/n8n-io/n8n/blob/75fe21cb66ca614e42f016ec4cd145652845f82b/packages/nodes-base/nodes/Github/GithubTrigger.node.ts),
[programmatic node structure](https://docs.n8n.io/connect/create-nodes/build-your-node/reference/base-files/structure.md),
and the [official package starter](https://github.com/n8n-io/n8n-nodes-starter).
The implementation is original package code, not copied n8n node source. n8n's host and SDK have
their own licenses; the integration code has the adjacent MIT license.
