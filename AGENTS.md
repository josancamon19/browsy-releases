# Working with Browsy

Keep browser checks off the Mac desktop and leave the user's tabs alone. Use a signed-out, disposable session for development.

```sh
./browsy debug http://localhost:3000 --devtools
```

Use your project's port. Read the first line of stdout as JSON. Connect a DevTools client to `webSocketDebuggerUrl` or Playwright to `cdpURL`. The site and console have separate `targetId` and `devToolsTargetId` values. Stop this CLI process with Ctrl-C when done. See [the agent guide](docs/agents.md) for examples.

- `make build` builds the Apple silicon desktop app and the background helper. Rebuild after changing browser code.
- `make verify` runs the local tests in the background. `make verify-clean` uses the committed tree and fresh caches.
- `make live` checks public sites while signed out. Leave any human checks to the user. Run browser suites sequentially to limit load on the Mac.
- `--show`, `make run`, `make check-installed` and the [attended checks](docs/testing.md#checks-that-require-someone-at-the-mac) can take focus. Reserve them for a requested desktop session. The installed-app check uses the user's everyday profile.

## GitHub Actions costs

- Run routine tests and one-off experiments locally. Avoid pushing temporary workflows to test branches. Each hosted Mac job in a private repository consumes paid or included compute, including retries.
- Use the [public workflows](https://github.com/josancamon19/browsy-releases/actions) for checks on already published code and downloads. Start a desktop benchmark with the one-round preview. Rerun only failed jobs when retrying a full report.
- Keep unpublished changes and signing credentials private. Use private hosted Macs for release tags and specifically requested hosted checks. A release tag already runs the full suite, package checks, download test and applicable upgrade test.
