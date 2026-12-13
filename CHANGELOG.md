# Changelog

All notable changes to this fork are documented here. Versions follow [Semantic Versioning](https://semver.org/).

## [3.4.4] - 2026-12-13

### Fixed

- The card appeared on the **Videos** filter (`?filter=video`) even though the tab had videos: the emptiness check only looked at photos. It now also counts `<article>`, `<video>`, `…/status/…/photo/`/`…/video/` links and `ext_tw_video_thumb`/`amplify_video_thumb`/`tweet_video_thumb` images as media.
- Card copy now says “media” instead of “photos” so it matches both filters, and the console line does too.

### Tests

- Added video-only and “videos arrive” cases. The suite is now 30 tests.

## [3.4.3] - 2026-12-13

### Fixed

- The media card disappeared on the new X client, which no longer exposes `[data-testid="emptyState"]` or `[data-testid="primaryColumn"]` and uses `/user/media?filter=photo`.
- Emptiness is now detected from the media items themselves (`…/photo/`, `…/video/` links and `pbs.twimg.com/media/` images), not from the empty-state markup. The check waits for three ticks and is paused while a loading spinner is present, so a slow grid does not flash the card.
- The card is anchored to the top of the content column: `[data-testid="primaryColumn"]` in the old client, `<main>` in the new one, and `document.body` as a last resort. It is dismissible and reappears on the next visit.

### Tests

- The media suite now covers the new-client `<main>` anchor, media-tile detection, the loading pause, dismissal and the re-rendered column. The suite is now 28 tests.

## [3.4.2] - 2026-12-13

### Changed

- The empty-media card now opens the search in the Latest tab (`f=live`) instead of the ranked photo grid (`f=image`). Results keep the `filter:media` restriction but are ordered newest first. The button and card text now say so.

## [3.4.1] - 2026-12-13

### Changed

- The payload walker pushes child objects straight onto its stack instead of building an array per visited node, and scans each node's keys only once. This removes the bulk of the short-lived allocations on large timelines.
- `Map`, `Set`, `Node`, `Proxy` and `Reflect` are read from the page realm once at startup instead of on every node.
- The `__INITIAL_STATE__` accessor re-check stops after 30 s (60 ticks); X only replaces it during bootstrap.
- The media card is tracked by node identity (`isConnected`) instead of re-querying the DOM on every tick.
- Constants and mutable state are grouped at the top; narrative comments were removed and the walker was simplified.

## [3.4.0] - 2026-12-13

### Added

- Sixth interception layer: `XMLHttpRequest.response`. API calls sent with `responseType: "json"` are parsed by the browser, so they reached neither `JSON.parse` nor `Response.json`. X uses this path for GraphQL.
- Content-blur flags: `display_sensitive_media` is flipped to `true`, and a post's `legacy.possibly_sensitive` to `false` only when that post has usable media. The profile-level `possibly_sensitive` warning is left alone.
- `Map` and `Set` values are walked; both have no enumerable keys, so flags or posts held inside one were previously skipped.

### Fixed

- If page code replaces or deletes the `__INITIAL_STATE__` accessor, the watcher patches the replacement and puts the accessor back. A property that can no longer be replaced ends the re-check for that load.

### Tests

- Added coverage for XHR responses, content-blur flags, `Map`/`Set` walking, state-accessor recovery and content blur in hydration results. The suite is now 25 tests.

### Credits

- The XHR layer, `Map`/`Set` traversal, accessor re-check and content-blur flags are adapted from [Saganaki22/AgebypassX 2.5.2](https://github.com/Saganaki22/AgebypassX).

## [3.3.7] – 2026-11-11

### Fixed

- The media card no longer appears and disappears. The trigger is now X's own empty state on `/user/media` (`[data-testid="emptyState"]`): the card is inserted next to it and removed when the photos arrive or the route changes.
- Removed the payload-driven state that caused the flicker: per-profile marks, TTL, prefetch handling and hydration heuristics. A hydration chunk carrying another timeline can no longer hide the card, and React re-renders no longer leave a detached card behind.

### Changed

- The card is a single DOM watcher (500 ms) instead of history hooks, retry timers and per-user state. It works the same on direct loads and in-app navigation, and it no longer logs the media summary on every parsed chunk.
- Removed the `entries/tweets/media` diagnostic, the `hydration`/`UserMedia` summary lines and the per-item debug dump. The console now prints one line with the search URL when the card is shown.

### Tests

- The media suite was rewritten around the DOM card: empty grid, populated grid, repeated checks, leaving the tab, another profile and a re-rendered column.

## [3.3.6] – 2026-11-11

### Fixed

- The empty-media panel now appears when the media tab is reached through in-app navigation, not only on a direct load. X prefetches `UserMedia` before the route changes, so the empty result was discarded (`isMediaPage()` was still false) and the cached response never triggered again.
- The panel state is per profile instead of two global flags: it reappears every time you open a profile's empty media tab, and different profiles no longer share a single "already shown" flag.
- The empty mark is dropped when a timeline with media arrives later, and the panel is removed when you leave the tab.

### Tests

- Added cases for prefetch-before-navigation, stale-mark clearing and a second profile in the same session.

## [3.3.5] – 2026-11-11

### Changed

- The empty-media panel is English-only, like the console messages and the README. No language detection, no translation table.

## [3.3.4] – 2026-11-11

### Added

- Empty media tab fallback: when `UserMedia`/hydration returns `0 media`, the script prints the search URL `https://x.com/search?q=from%3A<user>%20filter%3Amedia&f=image` and shows a panel with **See all photos** and **Open the timeline** at the top of the tab.
- The panel waits for X's empty state and falls back to the primary column; it is inserted once per page load.

### Documentation

- Explained that the search endpoint is not filtered like the media grid, so it reaches the photos the grid hides.

## [3.3.3] – 2026-11-11

### Fixed

- The profile-media diagnostic now walks the whole payload instead of trusting `data.user.result`. Timelines nested in dehydrated state, Seroval hydration tables or RSC arrays are found, so `hydration: N entries` reflects the real content.
- Entries wrapped by module items (`item.itemContent`, `item.item.itemContent`) are read as tweets too.
- Hydration chunks on `/media` pages that carry no timeline are no longer reported as media responses; with `DEBUG` they log `Media payload without a timeline`.

## [3.3.2] – 2026-11-11

### Added

- Profile media tab diagnostic: `[AgebypassX] UserMedia: N entries, N tweets, N media`.
- With `DEBUG = true`, the same report lists each media item's `type`, `possibly_sensitive`, warning/blur flags and `ext_media_availability`.
- Hydration payloads on `/media` pages are also summarised, so the diagnostic works even when the app uses `JSON.parse` instead of `Response.json`.

### Documentation

- Clarified that the profile media grid (`/user/media`) can be filtered **server-side**: the timeline endpoint still returns the photos while the media endpoint returns an empty timeline. In that case the diagnostic prints `0 entries` and no client-side patch can restore the media.

## [3.3.1] – 2026-11-08

### Changed

- Always print one startup line (`[AgebypassX] v3.3.1 ready`); verbose hook logs stay behind `DEBUG`.
- CI uses `actions/checkout@v7` and `actions/setup-node@v7` (Node 24 action runtime), removing the Node 20 deprecation warnings.
- Test matrix is Node.js 22 and 24; the minimum supported test runtime is Node.js 22.

## [3.3.0] – 2026-11-08

### Fixed

- Age-restricted media no longer stays blurred until a manual refresh.
- Media warnings delivered inside GraphQL responses (`sensitive_media_warning`, `media_visibility_results.blurred_image_interstitial`) are removed when the payload contains usable X media.
- Direct posts now work on first load: TanStack/Seroval hydration entries in `window.$R.tsr` are patched before the router reads them, including streamed `Result.Ok` chunks.
- The script no longer races `__INITIAL_STATE__`; late-arriving API payloads are covered by response hooks.

### Added

- Hooks for `JSON.parse`, `Response.prototype.json` and `Object.assign`.
- Patching of all six known age/sensitive-media flags, in boolean, `{ value }`, numeric/string and GraphQL `{ feature, enabled }` forms.
- Birthdate spoofing (`1990-01-01`) when a payload exposes a `birthdate` object.
- `unsafeWindow` support for sandboxed userscript managers.
- Targeted walkers with hard scan limits, so unrelated state and timeline data are not walked unnecessarily.
- Dependency-free test suite (`tests/smoke.cjs`) and a version-sync check.
- GitHub Actions workflow for Node.js 20, 22 and 24.

### Changed

- Update/download URLs now point at this fork.
- README rewritten to document the actual response-level behavior.

### Credits

- Media-warning and TanStack hydration approach based on [Saganaki22/AgebypassX PR #22](https://github.com/Saganaki22/AgebypassX/pull/22) by [Ivannivi](https://github.com/Ivannivi).

## [3.2.1]

- Unified `__INITIAL_STATE__` interception.
- Added safe fallbacks and the `DEBUG` toggle.
- Avoided redundant flag writes.

## [3.2.0]

- Adaptive bootstrap hook for accessor, data-property and delayed assignments.
- Improved compatibility with X deployment changes.

## [3.1.0]

- Replaced descriptor replacement with an accessor wrapper.
- Preserved X's original getter/setter.
