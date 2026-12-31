# Stash

Your own save-it-later app: Android app, web app, browser extension, one library.

## Set it up

1. **Phone:** build `stash.apk` (see below), open it on the phone and allow the install. It works on its own straight away.
   In the share sheet, press and hold Stash and pin it, so it stays at the front.
2. **Server:** on the Mac, run `./setup.sh`. It signs in to Cloudflare in the browser, creates the database, puts the
   site online and leaves your key in `~/stash-key.txt`. Run it again after any change to update the site.
3. **Connect the phone:** open the site, sign in with the key, then Settings > Show phone code, and scan it.
   Anything saved before connecting is sent too.
4. **Laptop:** run `./package.sh`, then enter the site address and key on the page the extension opens.
   - Chrome: open `chrome://extensions`, turn on Developer mode, choose Load unpacked and pick `dist/extension`.
   - Firefox 140+: open `about:debugging#/runtime/this-firefox`, choose Load Temporary Add-on and pick
     `dist/extension-firefox/manifest.json`. Firefox removes it when it closes. To keep it, have Mozilla sign
     `dist/stash-firefox.zip` (free, at addons.mozilla.org/developers, "On your own") and install the file you get back.

To use a Linux server instead of Cloudflare (Node 22.13+, behind HTTPS):
`APP_TOKEN=<your password, 8+ characters> DB_FILE=stash.db PORT=8787 node server/node.mjs`

## How it works

- Sharing on Android writes the link to disk before the "Saved" card is drawn. Sending it and fetching the text happen afterwards, and are retried by Android until they work.
- Every change carries a time per field, so edits made offline on two devices merge.
- Each tag is a record of its own, and an item has one field per tag (`tag:<id>`), so tags added on two devices are both kept.
- Reading stats (in Settings) count something as read on the day it was archived. The server, the phone and the web page each note that day (`archived_at`) when the change is made.
- Pages are turned into articles on the phone, in the extension or in the web page, never on the server (the free plan allows very little computing per request).
- An item's id is a hash of its tidied link, so saving the same thing twice gives one item. `web/core.js` and `UrlTools.java` must agree on that; `tests/urls.json` checks it.

## Work on it

| What | How |
|---|---|
| Android build | `android/build.sh` (Ubuntu packages listed in the file, no Android Studio) |
| Android tests | `android/test.sh` |
| Web and extension tests | `./package.sh && node tests/browser.mjs` |
| Colour themes | `node tests/themes.mjs` |
| Reading stats | `node tests/stats.mjs` |
| Run locally | `APP_TOKEN=local-key-local-key node server/node.mjs`, then http://localhost:8787 |

Put your own signing key in `android/signing/` (`stash.jks` and `password.txt`) and keep it. Updates only install over the existing app when signed with that same key. Don't publish it.
Raise `versionCode` in `android/AndroidManifest.xml` for each new build.

## Licence

MIT, see `LICENSE`. The files in `web/vendor/` keep their own: Readability (Apache 2.0), the Literata font (SIL Open Font License) and the QR code library (MIT).
