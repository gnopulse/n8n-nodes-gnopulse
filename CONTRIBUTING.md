# Contributing to GnoPulse for n8n

Thank you for contributing. This guide covers what you need to get a change merged.

## Setup

You need Node 22.16 or newer.

```sh
git clone https://github.com/gnopulse/n8n-nodes-gnopulse.git
cd n8n-nodes-gnopulse
npm ci
```

## Project structure

| Path | Contents |
| --- | --- |
| `nodes/` | The trigger and read nodes, as n8n loads them |
| `credentials/` | The API key credential |
| `lib/` | API client, rule parsing, registration, delivery and signature checks |
| `icons/` | The light and dark icons |
| `test/` | Tests, one file per concern |

## Making changes

1. Search existing issues and pull requests first.
2. Create a branch for your change.
3. Add or update tests, and the README if behavior changes.
4. Run the checks:

```sh
npm run lint
npm test
```

5. Open a pull request that says what changed, why, and how you tested it.

Changes to registration or delivery need a run in a real n8n: activate, receive an event, deactivate, and check that no endpoint or rule is left in GnoPulse.

## Code style

- ESLint defines the format and includes the rules n8n applies to verified packages. `npm run lint:fix` applies it.
- Follow the patterns already in the codebase.
- Use full, descriptive names and small functions.
- Comment only what the code cannot show.
- Do not add runtime dependencies without discussing it in an issue first.

## Commit messages

Commits and pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/):

- `feat: add a rolling window to the trigger`
- `fix: accept headers added by the host`
- `docs: update the test status`

## Releasing

Set the version in `package.json`, merge it to `main`, then push a tag with the same version, such as `0.2.0`. GitHub Actions publishes the package to npm with a provenance statement. n8n does not verify packages published any other way.

## API keys

Never commit an API key or a signing secret, and remove them from logs and screenshots. Tests use a simulated API and need no key.

## Reporting issues

Include the version, the steps to reproduce and the error message. Report security problems as described in [SECURITY.md](SECURITY.md).
