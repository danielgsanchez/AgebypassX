# 🛡️ AgebypassX

[![tests](https://github.com/danielgsanchez/AgebypassX/actions/workflows/test.yml/badge.svg)](https://github.com/danielgsanchez/AgebypassX/actions/workflows/test.yml)
[![latest tag](https://img.shields.io/github/v/tag/danielgsanchez/AgebypassX)](https://github.com/danielgsanchez/AgebypassX/tags)

Bypass **Twitter/X**'s client-side age restrictions and unlock **sensitive media** without sending anything to a third party.

A fork/rewrite of [Saganaki22/AgebypassX](https://github.com/Saganaki22/AgebypassX). The original script patched `__INITIAL_STATE__`; this one also patches the payloads X sends *after* that state, which is where the blur actually lives.

---

## ✨ Features

* **Age-assurance modal** — flips the six known flags in every shape X uses: boolean, `{ value }`, numeric/string, and GraphQL `{ feature, enabled }`.
* **Sensitive-media blur** — removes `sensitive_media_warning` and `media_visibility_results.blurred_image_interstitial`, only when the same payload contains a usable X CDN media URL.
* **Content display flags** — clears the one-click **View** blur by flipping `display_sensitive_media` and a post's `legacy.possibly_sensitive` (the latter only with usable media).
* **Late payloads** — timeline, profile and direct-post responses are patched as they arrive, so the blur does not survive until a manual refresh.
* **Every interception path** — `JSON.parse`, `Response.json`, `Object.assign`, `XMLHttpRequest.response` and TanStack hydration, including flags held inside `Map`/`Set` values.
* **State guard** — if page code replaces the `__INITIAL_STATE__` accessor, the script restores it and patches the replacement.
* **Direct posts** — TanStack/Seroval hydration entries (`window.$R.tsr`) are patched before the router reads them, including streamed `Result.Ok` chunks.
* **Empty media tab fallback** — when X returns no photos for `/user/media`, a small panel links to the profile search, which reaches the same photos.
* **Zero network requests** — the script only edits data X already sent to your browser. No telemetry, no third-party endpoints, `@connect none`.

---

## 📦 Install

1. Install [Tampermonkey](https://www.tampermonkey.net/), [Violentmonkey](https://violentmonkey.github.io/) or a compatible userscript manager.
2. Open [`AgebypassX.user.js`](./AgebypassX.user.js) and install it.
3. Reload X.

The metadata already points at the raw file, so managers update automatically:

```text
https://raw.githubusercontent.com/danielgsanchez/AgebypassX/main/AgebypassX.user.js
```

After a reload the console shows one line with the running version:

```text
[AgebypassX] vX.Y.Z ready
```

---

## ⚙️ How it works

At `document-start` the script installs six hooks on the page realm:

| Hook | What it covers |
| --- | --- |
| `__INITIAL_STATE__` | Server-rendered bootstrap state, whether it already exists or is assigned later; the accessor is put back if page code replaces it |
| `JSON.parse` | WebSocket frames, `response.text()` payloads, page hydration strings |
| `Response.prototype.json` | Timeline, post and search GraphQL responses |
| `Object.assign` | Stores assembled by merging state-like objects |
| `XMLHttpRequest.response` | API calls sent with `responseType: "json"`, which the browser parses itself |
| `window.$R.tsr` | TanStack/Seroval results for direct posts and streamed chunks |

Hooks target `unsafeWindow`, so they land on the page realm even when the manager sandboxes the script. Walkers also follow `Map` and `Set` values, which have no enumerable keys of their own.

### Feature flags

```js
rweb_age_assurance_flow_enabled: false
age_verification_gate_enabled: false
sensitive_tweet_warnings_enabled: false
sensitive_media_settings_enabled: true
grok_settings_age_restriction_enabled: false
rweb_mvr_blurred_media_interstitial_enabled: false
```

A birthdate of `1990-01-01` is supplied when the payload exposes a `birthdate` object. This only affects the data X sends to the browser; the account's real birthdate is untouched.

### Content blur flags

X can also draw its one-click **View** blur from two display flags instead of a warning object. The script flips `display_sensitive_media` to `true` and a post's `legacy.possibly_sensitive` to `false`, both type-preserving. The per-post flag is only cleared when that same post contains usable media. The profile-level `possibly_sensitive` warning on a user object is deliberately left alone.

### Media warnings

A warning is removed only when the same payload contains a usable media URL:

* `pbs.twimg.com` for photos, or `pbs.twimg.com` + a `video.twimg.com` variant for videos/GIFs.
* `ext_media_availability.status` must be absent or `Available`.
* Post-level `mediaVisibilityResults` / `media_visibility_results` blurs are removed only if the wrapped tweet has usable media.

If the media is missing, unavailable, or only a video poster is present, the warning is left intact. The script never invents a media URL. Flag, birthdate and media walkers are targeted and capped, so unrelated timeline data is not scanned.

---

## 🖼️ The media tab

The media grid (`/user/media`) uses a different endpoint from the profile timeline (`/user`). X can return an **empty grid** for some accounts and regions even though the timeline still has the photos. That is a server-side filter, not a blur, and no userscript can bring back media X never sent.

On the media tab (`/user/media`, including the new `?filter=photo` and `?filter=video` URLs), the script adds a small dismissible card at the top of the profile column:

* **Open media, newest first** — opens `https://x.com/search?q=from:<user> filter:media&f=live`, the chronological Latest tab instead of the ranked grid.
* **Open the profile** — opens the profile.

The search endpoint is not filtered the same way as the grid, so it usually reaches the media the grid hides. The card is anchored to `[data-testid="primaryColumn"]` in the old client and to `<main>` in the new one, with `document.body` as a last resort, so it does not depend on the empty-state markup.

Emptiness is read from the media items themselves: photos and videos (`…/photo/`, `…/video/` links), media images from `pbs.twimg.com/media/`, video thumbnails and `<video>`/`<article>` nodes. If none appear for about a second (and there is no loading spinner), the tab is treated as empty. The card is removed when media shows up and can be dismissed with its close button. Its text is English.

If the search is empty too, check the search settings (three-dot menu → **Search settings**) and disable **Hide sensitive content**.

---

## 🛠️ Debugging

Set `const DEBUG = false;` to `true` at the top of the userscript and reload. Console messages are prefixed with `[AgebypassX]`.

With `DEBUG` on you also get the hook details:

```text
[AgebypassX] Patching existing state
[AgebypassX] State hook ready
[AgebypassX] Ready
```

or, when the state is assigned later:

```text
[AgebypassX] Waiting for first assignment
[AgebypassX] State hook ready
[AgebypassX] Ready
```

A missing `State hook ready` means X exposed `__INITIAL_STATE__` in a way the script could not wrap; the response hooks still run.

On an empty media tab, the console prints the search URL once per profile visit, prefixed with `[AgebypassX] Media tab empty`.

---

## 🧪 Tests

No dependencies are required:

```bash
npm run check   # syntax check
npm test        # 30 tests + version sync
```

The suite covers flags, birthdate spoofing, per-media warnings, post-level wrappers, content display flags, unavailable media, non-X origins, `Response.json`, `XMLHttpRequest.response`, `Map`/`Set` walking, state-accessor recovery, the media card (empty/full grid, video-only tabs, the new-client `<main>` anchor, loading, dismissal, repeated checks, leaving the tab, another profile and a re-rendered column), and TanStack hydration (initial, streamed, malformed, frozen and missing-media cases).

CI runs the same suite on Node.js 22 and 24; 22 is the minimum supported runtime.

---

## 🔢 Releasing

`package.json` and the `@version` header are checked against each other in CI (`tests/smoke.cjs`). To release:

1. Bump `@version` in `AgebypassX.user.js`.
2. Bump `version` in `package.json`.
3. Add the entry to [`CHANGELOG.md`](./CHANGELOG.md).
4. Run `npm run check && npm test`.
5. Commit and push to `main`.

The CI workflow runs the suite and, when it passes, creates the `vX.Y.Z` tag and a GitHub Release with `AgebypassX.user.js` attached. If the tag already exists, the release step does nothing. Script managers still update from `main`, so the release is for visibility and downloads.

Release history lives in [`CHANGELOG.md`](./CHANGELOG.md).

---

## ⚠️ Limitations

* This only bypasses **client-side** gating. Server-side removals or legal blocks cannot be undone from the browser.
* The media grid is filtered **server-side** for some accounts and regions. That is why the tab can be empty while the photos exist; the panel's search usually works around it.
* If X changes the flag names or the media payload structure, the script may silently do nothing. Enable `DEBUG` and check the console.
* The script does not modify account settings, cookies or requests; it only edits the data X already sent to your browser. Flipping `display_sensitive_media` changes that preference inside the payload, not on your account.
* `sensitive_media_settings_enabled` is intentionally set to `true`; the other flags are disabled.

---

## 🙏 Credits

* [Saganaki22/AgebypassX](https://github.com/Saganaki22/AgebypassX) — original userscript and feature-flag research.
* [Ivannivi](https://github.com/Ivannivi) — media-warning and TanStack hydration fix in [PR #22](https://github.com/Saganaki22/AgebypassX/pull/22).
* MIT licensed.
