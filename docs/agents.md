# Debugging with Browsy

Start your application server, then run the following command from the checkout.

```sh
./browsy debug localhost:3000
```

By default this runs offscreen, so your current app keeps keyboard focus. You can omit `http://` on localhost and loopback addresses. For other hosts, give the full HTTP or HTTPS URL.

Leave the process running. Read the first line of stdout as JSON and pass its `cdpURL` to your DevTools client. The port is random for each run. There is no need to change settings or attach to a personal browser.

The CLI sets the browser process’s home directory to the temporary profile. This keeps Chromium’s crash reporter from creating the ordinary Browsy support folder before your first desktop launch. Save any files you want to keep outside the temporary folder before you stop the session. The process still runs as your Mac user.

The agent starts with a 1,440 × 900 virtual window. With the default sidebar and toolbar, the page gets 1,195 × 859 CSS pixels at 1×. Set a specific page viewport in Playwright or DevTools when testing smaller screens. Some sites request human verification in headless sessions.

For a console that the agent can inspect, add `--devtools`. This still runs offscreen. When you want to watch a session on the Mac, opt in to a visible window with `--show`.

```sh
./browsy debug http://localhost:3000 --show --devtools
```

The visible window can take focus. With `--devtools` the JSON also includes `targetId` for the site and `devToolsTargetId` for the inspector. A client reading `/json/list` can use `targetId` to pick the site. JavaScript callers can opt in to a desktop window with `launch({show:true})`.

A development build provisioned for [Apple passkeys](build.md#apple-passkeys) also builds an unprovisioned **Browsy Preview** for `--show`. The default background helper has no browser passkey entitlement either. To exercise WebAuthn with generated credentials, run `node tests/e2e/passkeys.mjs` after `make build`. Use a regular window without a debugger for [attended Apple checks](testing.md#apple-passkeys).

With `launch({url, devtools:true})`, `session.page()` follows the inspected tab even if a popup takes its place at the front of the tab list. To inspect the popup, pass a filter such as `session.page(tab => tab.id === popupId)`. Once the inspected tab closes, the default is the first remaining page. Inspector windows are always excluded.

For a cancellable job, pass an `AbortSignal` to `launch({url, signal})`. Aborting the signal stops the browser even during startup. Pending tab searches reject when the session ends. If you already have a session, await `session.stop()` to finish cleanup.

For an extension project, include a local directory containing a Manifest V3 manifest.

```sh
./browsy debug http://localhost:5173 --extension ./path/to/unpacked-extension
```

Only load code you trust. This loads an unpacked extension into that temporary profile for this session. Relative paths start at your current working directory, even when running the launcher through a symlink from a different project. The argument is rejected on normal launches.

## Node with no external packages

This example works with Node 24 in the repository after `make build`. The local page must be reachable. The helper launches one browser, connects, visits the page, reports console severity and saves a screenshot in the ignored build directory. It closes the browser and removes the disposable profile at the end.

```sh
node --input-type=module <<'JS'
import {writeFile} from 'node:fs/promises';
import {launch} from './scripts/agent.mjs';
import {until} from './scripts/cdp.mjs';

const app = await launch();
try {
  const page = await app.page();
  page.onEvent = ({method, params}) => {
    if (method === 'Runtime.consoleAPICalled') console.log(params.type);
    if (method === 'Runtime.exceptionThrown') console.error('Page exception');
  };
  await page.send('Runtime.enable');
  const url = 'http://localhost:3000/';
  const nav = await page.send('Page.navigate', {url});
  if (nav.errorText) throw Error(nav.errorText);
  await until(() => page.evaluate(
    'location.origin === "http://localhost:3000" && document.readyState === "complete"'
  ), 'local site');
  console.log(await page.evaluate('document.title'));
  const {data} = await page.send('Page.captureScreenshot', {format: 'png'});
  await writeFile('.build/page.png', Buffer.from(data, 'base64'));
  page.close();
} finally {
  await app.stop();
}
JS
```

## When a site cannot see an input

If a call works on one site but another site never asks, check the page that starts the call. In the Node example above, place this line after the navigation check and before closing the page.

```js
console.log(await page.mediaPolicy());
```

The [DevTools client](../scripts/cdp.mjs) reads Chromium’s [permissions policy for the frame](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-getPermissionsPolicyState). It does not run code on the page, list devices, change permissions or start a stream.

- **`context`** shows how Chromium classifies the page. For development, use HTTPS or localhost. In an insecure context [the media API can be missing](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#privacy_and_security).
- **`camera`, `microphone` and `displayCapture`** report separate rules. A `false` value means the document blocks that feature. An entry in the [device list](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/enumerateDevices) alone cannot confirm access. A `true` value still requires user consent and the applicable Mac permissions. A `null` value means Chromium did not report the field.
- For an embedded call, check the parent’s `Permissions-Policy` response header and the frame’s `allow` attribute. Pass a frame ID from `Page.getFrameTree` to `page.mediaPolicy(frameId)` to inspect a child in this target. A frame in a separate target needs its own connection.

If the page navigates during the check, wait for it to settle and try again. [Sharing](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia#security) also needs a user action on the active page. To test actual hardware, use the [attended checks](testing.md#camera-microphone-and-screen-sharing).

## Playwright

In a project with Playwright already installed, set `BROWSY_CDP` to the CLI’s `cdpURL`. Set `url` below to the page you expect after any redirects. The endpoint can be ready before the site loads, and a popup or DevTools can appear first in the tab list.

```js
import {chromium} from 'playwright';
import {setTimeout as delay} from 'node:timers/promises';
const browser = await chromium.connectOverCDP(process.env.BROWSY_CDP);
try {
  const url = 'http://localhost:3000/';
  const context = browser.contexts()[0];
  const deadline = Date.now() + 12000;
  let page;
  while (Date.now() < deadline) {
    page = context.pages().find(tab => tab.url() === url);
    if (page) break;
    await delay(100);
  }
  if (!page) throw Error('Timed out waiting for ' + url);
  await page.waitForLoadState('domcontentloaded');
  console.log(await page.title());
} finally {
  await browser.close();
}
```

Stop the original CLI with Ctrl-C if your client only disconnects. Avoid personal sign-ins in these sessions. Screenshots, console messages and network logs can include sensitive content. Keep them local.
