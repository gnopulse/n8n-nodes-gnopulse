# GnoPulse for n8n

An [n8n](https://n8n.io) community node package for [GnoPulse](https://gnopulse.xyz), the indexer for gno.land.

- **GnoPulse Trigger** starts a workflow when a GnoPulse rule matches on-chain activity.
- **GnoPulse** reads blocks, transactions, wallet transfers, token holders and pools. An AI agent can use it as a tool.

The package only reads data. It never signs or broadcasts transactions.

It is not published to npm yet. See [Test status](#test-status).

## Install

Building needs Node 22.16 or newer.

```sh
npm ci
npm test
npm pack
```

Install the tarball on a self-hosted n8n, then restart it:

```sh
mkdir -p ~/.n8n/nodes && cd ~/.n8n/nodes
npm install /path/to/gnopulse-n8n-nodes-gnopulse-0.1.0.tgz --omit=dev --omit=peer --legacy-peer-deps --ignore-scripts
```

## Credential

Create a **GnoPulse API** credential, choose Mainnet or Onyx and enter an API key. The key is only ever sent to `https://gnopulse.xyz`. n8n checks the key when you save the credential.

Deactivate a trigger before changing its key or network. The endpoint and rule belong to the key that created them, and another key cannot delete them.

## Trigger

n8n needs a public HTTPS webhook URL. GnoPulse does not deliver to localhost or private networks.

1. Add **GnoPulse Trigger** and select the credential.
2. Enter a template name and its parameters. [The template list](https://gnopulse.xyz/api/v2/events/templates) shows what is available. For example, `address_activity` takes `{"address": "g1..."}`.
3. Activate the workflow. This creates one endpoint and one rule in GnoPulse. Deactivating deletes both.

`functions` is a list of names. `count`, `within_secs` and `absent_for_secs` are whole numbers. Write large raw amounts as strings, because JSON numbers lose precision.

### Rolling window

Under **Options**, set **Number of Matches** and **Within Minutes** to start the workflow only after that many matches in that period, at most once per period. Leave both out to start on every match.

The fields are hidden for `realm_failure_spike` and `realm_event_stops`, which set their own window through their parameters.

| Access | Endpoints | Rules | Window rules |
| --- | ---: | ---: | ---: |
| Free | 1 | 3 | 0 |
| Credits | 5 | 25 | 5 |
| Pro | 20 | 200 | 50 |

Every active trigger uses one endpoint and one rule. Listening for a test event in the editor uses another of each.

### Output

Each event carries `event`, `rule` and `delivery`, plus `event.window` when the rule has a window.

An event can arrive more than once. Deduplicate side effects by `delivery.id`.

A test sent from GnoPulse is verified but does not start the workflow, unless the **Include Test Events** option is on.

### When activation fails

The node deletes whatever it created and reports the reason. If it could not confirm the cleanup, the error names an `n8n:<uuid>` marker: delete the endpoint and rule with that name before trying again.

n8n activates workflows in the background, so an error can appear shortly after publishing.

## Security

- Every delivery is checked against its HMAC-SHA256 signature over the exact request body, with five minutes of clock tolerance. Keep the host clock accurate.
- The signing secret is stored in the workflow's static data, encrypted with a key derived from the API key.
- Errors contain the HTTP status only, never the request.

Do not rotate the endpoint secret by hand. Deactivate and activate the workflow instead.

## Read node

| Resource | Operations | Next page |
| --- | --- | --- |
| Block | Get Many | Cursor |
| Pool | Get Many | Offset |
| Token | Get Holders | Offset |
| Transaction | Get, Get Many | Cursor |
| Wallet | Get Transfers | Cursor |

Each input item returns one page as `{ data, meta }`, with up to 100 rows. **Cursor** and **Offset** are under **Options**. For the next page, set **Cursor** to `meta.next_cursor`.

To let an AI agent use the node, connect it to the **Tool** input of an **AI Agent** node, version 3 or newer. Version 2 passes an empty reply to the model when a tool fails, unless **On Error** is set to continue.

## Test status

Last checked on 2026-12-24 with n8n 2.50.19, against the live mainnet API:

- Installing the package and checking a valid and an invalid key.
- Activating, receiving a real chain event, and deactivating with full cleanup.
- All six read operations, paging with a cursor and an offset, and continuing after an error.
- Creating a rolling window.
- An AI agent calling all six read operations as tools, and receiving API errors.

Checked on 2026-12-23, before the node options were regrouped:

- Restarting n8n with an active workflow, and the editor's test listener.
- Refusal of a forged delivery.
- Refusal of a rolling window on a free key, with nothing left behind.
- A rolling window that fired once on the third match, and not again in the same period.

Not tested on a real host:

- The Onyx network.
- Other n8n versions, queue mode and multiple main instances.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
