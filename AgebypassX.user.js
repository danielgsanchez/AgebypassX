// ==UserScript==
// @name         AgebypassX
// @namespace    https://github.com/Saganaki22/AgebypassX
// @version      3.4.4
// @description  Age bypass and sensitive-media unlock for X.com
// @author       Saganaki22
// @license      MIT
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-start
// @grant        unsafeWindow
// @homepageURL  https://github.com/danielgsanchez/AgebypassX
// @supportURL   https://github.com/danielgsanchez/AgebypassX/issues
// @updateURL    https://raw.githubusercontent.com/danielgsanchez/AgebypassX/main/AgebypassX.user.js
// @downloadURL  https://raw.githubusercontent.com/danielgsanchez/AgebypassX/main/AgebypassX.user.js
// @connect      none
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    // -----------------------------------------------------------------------
    // Configuration
    // -----------------------------------------------------------------------
    const DEBUG = false;
    const VERSION = '3.4.4';

    const log = (...args) => DEBUG && console.log('[AgebypassX]', ...args);
    const warn = (...args) => DEBUG && console.warn('[AgebypassX]', ...args);
    const error = (...args) => console.error('[AgebypassX]', ...args);

    // Some managers sandbox the script; hooking their `window` would patch
    // nothing the page can see.
    const win = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
    const doc = win.document;

    const MapCtor = win.Map;
    const SetCtor = win.Set;
    const NodeCtor = win.Node;
    const ProxyCtor = win.Proxy;
    const ReflectCtor = win.Reflect;

    const hasOwn = Object.prototype.hasOwnProperty;

    // -----------------------------------------------------------------------
    // Targets
    // -----------------------------------------------------------------------
    const FLAGS = Object.freeze({
        rweb_age_assurance_flow_enabled: false,
        age_verification_gate_enabled: false,
        sensitive_tweet_warnings_enabled: false,
        sensitive_media_settings_enabled: true,
        grok_settings_age_restriction_enabled: false,
        rweb_mvr_blurred_media_interstitial_enabled: false
    });

    const FLAG_NAMES = Object.keys(FLAGS);
    const FLAG_KEYS = new Set(FLAG_NAMES.concat('feature'));

    const MEDIA_KEYS = new Set([
        'sensitive_media_warning',
        'blurred_image_interstitial',
        'media_visibility_results',
        'mediaVisibilityResults',
        'media_results'
    ]);

    // display_sensitive_media is the account preference; possibly_sensitive
    // sits on a post's legacy object. The same key on a user is the separate
    // profile warning, so it is intentionally left alone.
    const CONTENT_KEYS = new Set(['display_sensitive_media', 'possibly_sensitive']);

    const BIRTHDATE = Object.freeze({ year: 1990, month: 1, day: 1 });
    const BIRTHDATE_FIELDS = Object.freeze([
        ['year', BIRTHDATE.year],
        ['month', BIRTHDATE.month],
        ['day', BIRTHDATE.day]
    ]);

    const MEDIA_WARNING_RE = /sensitive_media_warning|blurred_image_interstitial/;
    const CONTENT_KEY_RE = /display_sensitive_media|possibly_sensitive/;
    const MEDIA_OR_CONTENT_RE = new RegExp(
        MEDIA_WARNING_RE.source + '|' + CONTENT_KEY_RE.source
    );
    const FLAG_TEXT_RE = new RegExp(FLAG_NAMES.join('|') + '|birthdate|featureSwitch');
    const ANY_TARGET_RE = new RegExp(FLAG_TEXT_RE.source + '|' + MEDIA_OR_CONTENT_RE.source);

    const LIMITS = Object.freeze({
        fullScan: 200000,
        mediaScan: 50000,
        featureSwitch: 5000,
        responseText: 4 * 1024 * 1024
    });

    const MEDIA_PATH_RE = /^\/([A-Za-z0-9_]+)\/media\/?$/;
    const MEDIA_PANEL_VALUE = 'media-fallback';
    const MEDIA_PANEL_SELECTOR = '[data-agebypassx="' + MEDIA_PANEL_VALUE + '"]';

    // Content signals, not layout: these URLs exist whether the client renders
    // a grid, a list or something else. Used to tell an empty tab from a full
    // one without depending on emptyState/primaryColumn.
    const MEDIA_TILE_SELECTOR =
        'article, video, ' +
        'a[href*="/status/"][href*="/photo/"], ' +
        'a[href*="/status/"][href*="/video/"], ' +
        'img[src*="pbs.twimg.com/media/"], img[srcset*="pbs.twimg.com/media/"], ' +
        'img[src*="pbs.twimg.com/ext_tw_video_thumb/"], ' +
        'img[src*="pbs.twimg.com/amplify_video_thumb/"], ' +
        'img[src*="pbs.twimg.com/tweet_video_thumb/"]';
    const EMPTY_MEDIA_TICKS = 3;

    const WATCH_INTERVAL = 500;
    const STATE_CHECK_TICKS = 60;

    // -----------------------------------------------------------------------
    // State
    // -----------------------------------------------------------------------
    let removedWarnings = 0;
    let ensureStateAccessor = null;
    let nativeJSON = null;
    let panelUser = null;
    let panelNode = null;
    let loggedUser = null;
    let dismissedUser = null;
    let emptyUser = null;
    let emptyTicks = 0;
    let stateChecksLeft = STATE_CHECK_TICKS;

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------
    // Switches are stored as boolean, 1/0 or "true"/"false"; keep the type.
    function coerceLike(sample, desired) {
        if (typeof sample === 'string') return String(desired);
        if (typeof sample === 'number') return desired ? 1 : 0;
        return desired;
    }

    // A year must stay a number, not become 1/0.
    function coerceScalarLike(sample, desired) {
        if (typeof sample === 'string') return String(desired);
        if (typeof sample === 'number') return Number(desired);
        return desired;
    }

    function write(obj, key, value) {
        try {
            obj[key] = value;
            return obj[key] === value;
        } catch (e) {
            return false;
        }
    }

    // -----------------------------------------------------------------------
    // Flags + birthdate
    // -----------------------------------------------------------------------
    function patchFlags(obj) {
        for (let i = 0; i < FLAG_NAMES.length; i++) {
            const key = FLAG_NAMES[i];

            try {
                if (!(key in obj) || obj[key] === undefined) continue;

                const current = obj[key];

                if (current && typeof current === 'object' && 'value' in current) {
                    const next = coerceLike(current.value, FLAGS[key]);
                    if (current.value !== next) write(current, 'value', next);
                } else {
                    const next = coerceLike(current, FLAGS[key]);
                    if (current !== next) write(obj, key, next);
                }
            } catch (e) {
                warn('Flag patch failed:', key, e);
            }
        }

        // GraphQL switches arrive as { feature: "name", enabled: bool }.
        try {
            const name = obj.feature;
            if (typeof name === 'string' && hasOwn.call(FLAGS, name) && 'enabled' in obj) {
                const next = coerceLike(obj.enabled, FLAGS[name]);
                if (obj.enabled !== next) write(obj, 'enabled', next);
            }
        } catch (e) {}
    }

    function patchBirthdate(obj) {
        try {
            const b = obj.birthdate;
            if (!b || typeof b !== 'object') return;

            for (let i = 0; i < BIRTHDATE_FIELDS.length; i++) {
                const key = BIRTHDATE_FIELDS[i][0];
                const next = coerceScalarLike(b[key], BIRTHDATE_FIELDS[i][1]);
                if (b[key] !== next) write(b, key, next);
            }
        } catch (e) {}
    }

    // -----------------------------------------------------------------------
    // Sensitive-media blur removal
    // -----------------------------------------------------------------------
    function dropWarning(owner, key) {
        if (!owner || typeof owner !== 'object' || !hasOwn.call(owner, key)) return;
        try {
            if (Reflect.deleteProperty(owner, key)) removedWarnings++;
        } catch (e) {}
    }

    function hasUsableMedia(media) {
        if (!media || typeof media !== 'object') return false;

        const url = media.media_url_https;
        if (typeof url !== 'string' || !/^https:\/\/(?:pbs|video)\.twimg\.com\//.test(url)) return false;

        if (media.type && media.type !== 'photo' && media.type !== 'video' && media.type !== 'animated_gif') {
            return false;
        }

        const availability = media.ext_media_availability && media.ext_media_availability.status;
        if (availability && availability !== 'Available') return false;

        if (media.type === 'video' || media.type === 'animated_gif') {
            const variants = media.video_info && media.video_info.variants;
            if (!Array.isArray(variants) ||
                !variants.some(v => v && /^https:\/\/video\.twimg\.com\//.test(v.url))) {
                return false;
            }
        }

        return true;
    }

    function mediaOf(tweet) {
        if (!tweet || typeof tweet !== 'object') return null;

        const modern = tweet.media_entities2;
        if (Array.isArray(modern) && modern.length) return modern;

        const legacy = tweet.legacy &&
            tweet.legacy.extended_entities && tweet.legacy.extended_entities.media;
        return Array.isArray(legacy) && legacy.length ? legacy : null;
    }

    function hasUsableMediaList(tweet) {
        const media = mediaOf(tweet);
        return !!media && media.every(hasUsableMedia);
    }

    function patchMedia(obj) {
        // The blur may sit on the post wrapper instead of the media itself.
        const visibility = obj.media_visibility_results || obj.mediaVisibilityResults;

        if (visibility && visibility.blurred_image_interstitial) {
            const media = mediaOf(obj.tweet);
            if (media && media.every(hasUsableMedia)) {
                dropWarning(visibility, 'blurred_image_interstitial');
            }
        }

        if (!hasUsableMedia(obj)) return;

        dropWarning(obj, 'sensitive_media_warning');
        dropWarning(obj, 'blurred_image_interstitial');
        dropWarning(obj.media_visibility_results, 'blurred_image_interstitial');

        const result = obj.media_results && obj.media_results.result;
        if (result) dropWarning(result.media_visibility_results, 'blurred_image_interstitial');
    }

    // The one-click "View" blur is drawn when a post is possibly_sensitive and
    // display_sensitive_media is off. Both are display flags already present
    // in the payload, so flipping them fetches nothing.
    function patchContentBlur(obj) {
        try {
            if (hasOwn.call(obj, 'display_sensitive_media')) {
                const current = obj.display_sensitive_media;
                const next = coerceLike(current, true);
                if (current !== next) write(obj, 'display_sensitive_media', next);
            }
        } catch (e) {}

        // Scoped to a post: the same key on a user is the profile warning.
        try {
            const legacy = obj.legacy;
            if (legacy && typeof legacy === 'object' &&
                legacy.possibly_sensitive !== undefined &&
                legacy.possibly_sensitive !== null &&
                hasUsableMediaList(obj)) {
                const current = legacy.possibly_sensitive;
                const next = coerceLike(current, false);
                if (current !== next) write(legacy, 'possibly_sensitive', next);
            }
        } catch (e) {}
    }

    // -----------------------------------------------------------------------
    // Walker
    // -----------------------------------------------------------------------
    function isMapOrSet(value) {
        try {
            return (MapCtor && value instanceof MapCtor) ||
                (SetCtor && value instanceof SetCtor);
        } catch (e) {
            return false;
        }
    }

    function isTraversable(value, visited) {
        if (!value || typeof value !== 'object') return false;
        if (visited.has(value)) return false;
        if (value === win || value === doc) return false;
        if (NodeCtor && value instanceof NodeCtor) return false;
        return true;
    }

    // A Map or Set has no enumerable own keys, so its values are its children.
    function pushMapSetValues(obj, stack) {
        try {
            const iterator = obj.values();
            let step = iterator.next();

            while (!step.done) {
                if (step.value && typeof step.value === 'object') stack.push(step.value);
                step = iterator.next();
            }
        } catch (e) {}
    }

    /**
     * Single pass over `root`: patch nodes whose own keys match, and push
     * object children straight onto the stack (no per-node arrays).
     * @param {object} root
     * @param {'all'|'media'} mode
     * @param {number} maxNodes
     */
    function patch(root, mode = 'all', maxNodes = mode === 'media' ? LIMITS.mediaScan : LIMITS.fullScan) {
        if (!root || typeof root !== 'object') return;

        const visited = new WeakSet();
        const stack = [root];
        let remaining = maxNodes;

        while (stack.length) {
            const obj = stack.pop();

            if (!isTraversable(obj, visited)) continue;
            visited.add(obj);

            if (--remaining < 0) {
                warn('Scan limit reached');
                break;
            }

            if (isMapOrSet(obj)) {
                pushMapSetValues(obj, stack);
                continue;
            }

            let keys;
            try {
                keys = Object.keys(obj);
            } catch (e) {
                continue;
            }

            let needsFlags = false;
            let needsBirthdate = false;
            let needsMedia = false;
            let needsContent = false;

            for (let i = 0; i < keys.length; i++) {
                const key = keys[i];

                if (FLAG_KEYS.has(key)) needsFlags = true;
                else if (key === 'birthdate') needsBirthdate = true;
                else if (MEDIA_KEYS.has(key)) needsMedia = true;

                // `legacy` is the wrapper that may hold a post's possibly_sensitive.
                if (CONTENT_KEYS.has(key) || key === 'legacy') needsContent = true;

                if (key === 'window' || key === 'document' || key === 'parent' || key === 'top') continue;

                let child;
                try {
                    child = obj[key];
                } catch (e) {
                    continue;
                }

                if (child && typeof child === 'object') stack.push(child);
            }

            if (mode === 'media') {
                if (needsMedia) patchMedia(obj);
                if (needsContent) patchContentBlur(obj);
                continue;
            }

            if (needsFlags) patchFlags(obj);
            if (needsBirthdate) patchBirthdate(obj);
            if (needsMedia) patchMedia(obj);
            if (needsContent) patchContentBlur(obj);
        }
    }

    // Shallow probe for non-X responses, where flags are unusual.
    function hasFlagsNearby(obj, depth, seen = new WeakMap()) {
        if (!obj || typeof obj !== 'object' || depth < 0) return false;
        if (seen.has(obj) && seen.get(obj) >= depth) return false;
        seen.set(obj, depth);

        if (isMapOrSet(obj)) {
            try {
                const iterator = obj.values();
                let step = iterator.next();

                while (!step.done) {
                    if (step.value && typeof step.value === 'object' &&
                        hasFlagsNearby(step.value, depth - 1, seen)) {
                        return true;
                    }
                    step = iterator.next();
                }
            } catch (e) {
                return false;
            }

            return false;
        }

        let keys;
        try {
            keys = Object.keys(obj);
        } catch (e) {
            return false;
        }

        for (let i = 0; i < keys.length; i++) {
            if (FLAG_KEYS.has(keys[i]) || keys[i] === 'birthdate' ||
                keys[i] === 'featureSwitch' || CONTENT_KEYS.has(keys[i])) {
                return true;
            }
        }

        if (depth === 0) return false;

        for (let i = 0; i < keys.length; i++) {
            let child;
            try {
                child = obj[keys[i]];
            } catch (e) {
                continue;
            }
            if (child && typeof child === 'object' && hasFlagsNearby(child, depth - 1, seen)) return true;
        }

        return false;
    }

    function spoofAs(nativeFn, fn, name) {
        try {
            Object.defineProperty(fn, 'length', { value: nativeFn.length, configurable: true });
        } catch (e) {}
        try {
            Object.defineProperty(fn, 'name', { value: name, configurable: true });
        } catch (e) {}
    }

    // -----------------------------------------------------------------------
    // Hook: __INITIAL_STATE__
    // -----------------------------------------------------------------------
    function patchState(state) {
        if (!state || typeof state !== 'object') return;

        // featureSwitch is small; walking only it avoids the timeline parts.
        if (state.featureSwitch) {
            patch(state.featureSwitch, 'all', LIMITS.featureSwitch);
        } else {
            patch(state);
        }

        if (state.user) {
            patchFlags(state.user);
            if (state.user.config) patchFlags(state.user.config);
            patchBirthdate(state.user);
        }

        patchBirthdate(state);
    }

    (function hookInitialState() {
        let state;
        let useOwnState = false;

        try {
            const descriptor = Object.getOwnPropertyDescriptor(win, '__INITIAL_STATE__');

            if (descriptor) {
                if (typeof descriptor.get === 'function') {
                    try {
                        state = descriptor.get.call(win);
                    } catch (e) {
                        error('Could not read __INITIAL_STATE__', e);
                        return;
                    }
                } else if ('value' in descriptor) {
                    state = descriptor.value;
                }
            }

            if (state && typeof state === 'object') {
                log('Patching existing state');
                patchState(state);
            }

            const originalGet = descriptor && descriptor.get;
            const originalSet = descriptor && descriptor.set;

            const getter = function () {
                if (useOwnState || !originalGet) return state;

                try {
                    return originalGet.call(this);
                } catch (e) {
                    return state;
                }
            };

            const setter = function (value) {
                if (value && typeof value === 'object') {
                    try {
                        patchState(value);
                    } catch (e) {
                        error('Could not patch __INITIAL_STATE__', e);
                    }
                }

                state = value;
                if (originalSet) originalSet.call(this, value);
            };

            const accessor = {
                configurable: true,
                enumerable: true,
                get: getter,
                set: setter
            };

            function install() {
                Object.defineProperty(win, '__INITIAL_STATE__', accessor);
            }

            install();

            // Page code can replace the configurable accessor. The watcher
            // patches the replacement and puts the accessor back.
            ensureStateAccessor = function () {
                try {
                    const current = Object.getOwnPropertyDescriptor(win, '__INITIAL_STATE__');
                    if (current && current.get === getter) return;

                    useOwnState = true;

                    let value;
                    try {
                        value = win.__INITIAL_STATE__;
                    } catch (e) {
                        warn('Could not re-read __INITIAL_STATE__', e);
                        return;
                    }

                    if (value && typeof value === 'object') {
                        state = value;
                        try {
                            patchState(value);
                        } catch (e) {
                            error('Could not patch the replacement state', e);
                        }
                    }

                    install();
                    log('State hook restored');
                } catch (e) {
                    warn('Could not re-install the state hook', e);
                    ensureStateAccessor = null;
                }
            };

            log(state ? 'State hook ready' : 'Waiting for first assignment');
        } catch (e) {
            // Non-configurable property: the captured state is still patched.
            error('Could not install __INITIAL_STATE__ hook', e);
        }
    })();

    // -----------------------------------------------------------------------
    // Hook: JSON.parse (WebSocket frames, response.text(), hydration)
    // -----------------------------------------------------------------------
    (function hookJsonParse() {
        const json = win.JSON;
        const nativeParse = json.parse;
        const nativeStringify = json.stringify;

        function parse(text, reviver) {
            const result = nativeParse.apply(this, arguments);

            try {
                if (result && typeof result === 'object' && typeof text === 'string') {
                    if (ANY_TARGET_RE.test(text)) {
                        patch(result, FLAG_TEXT_RE.test(text) ? 'all' : 'media');
                    }
                }
            } catch (e) {
                warn('JSON.parse patch failed', e);
            }

            return result;
        }

        spoofAs(nativeParse, parse, 'parse');
        json.parse = parse;

        // The hydration hook must not re-enter the patched parse.
        nativeJSON = { parse: nativeParse, stringify: nativeStringify };
    })();

    // -----------------------------------------------------------------------
    // Hook: Object.assign
    // -----------------------------------------------------------------------
    (function hookObjectAssign() {
        try {
            const pageObject = win.Object;
            const nativeAssign = pageObject.assign;

            function assign(target) {
                const result = nativeAssign.apply(this, arguments);

                try {
                    if (target && typeof target === 'object' &&
                        (target.featureSwitch || target.entities || target.users)) {
                        patch(target);
                    }
                } catch (e) {
                    warn('Object.assign patch failed', e);
                }

                return result;
            }

            spoofAs(nativeAssign, assign, 'assign');
            pageObject.assign = assign;
        } catch (e) {
            warn('Could not hook Object.assign', e);
        }
    })();

    // -----------------------------------------------------------------------
    // Hook: Response.prototype.json
    // -----------------------------------------------------------------------
    function isXApiUrl(value) {
        try {
            const url = new URL(value);
            return url.protocol === 'https:' &&
                /^(?:api\.|www\.)?(?:x|twitter)\.com$/.test(url.hostname) &&
                /^\/(?:i\/api\/|graphql\/|1\.1\/|2\/)/.test(url.pathname);
        } catch (e) {
            return false;
        }
    }

    (function hookResponseJson() {
        try {
            const responseProto = win.Response && win.Response.prototype;
            if (!responseProto || typeof responseProto.json !== 'function') return;

            const nativeJson = responseProto.json;

            function json() {
                const response = this;

                return nativeJson.apply(this, arguments).then(data => {
                    try {
                        if (!data || typeof data !== 'object') return data;

                        if (isXApiUrl(response.url)) {
                            patch(data, 'all');
                        } else if (hasFlagsNearby(data, 3)) {
                            patch(data);
                        }
                    } catch (e) {
                        warn('Response.json patch failed', e);
                    }

                    return data;
                });
            }

            spoofAs(nativeJson, json, 'json');
            responseProto.json = json;
        } catch (e) {
            warn('Could not hook Response.json', e);
        }
    })();

    // -----------------------------------------------------------------------
    // Hook: XMLHttpRequest.response
    //
    // responseType "json" is parsed by the browser, so it reaches neither
    // JSON.parse nor Response.json. X issues GraphQL calls over XHR.
    // -----------------------------------------------------------------------
    (function hookXhrResponse() {
        try {
            const xhrProto = win.XMLHttpRequest && win.XMLHttpRequest.prototype;
            if (!xhrProto) return;

            const descriptor = Object.getOwnPropertyDescriptor(xhrProto, 'response');
            if (!descriptor || typeof descriptor.get !== 'function') return;

            const nativeGet = descriptor.get;

            Object.defineProperty(xhrProto, 'response', {
                configurable: true,
                enumerable: descriptor.enumerable,
                get() {
                    const value = nativeGet.call(this);

                    try {
                        if (value && typeof value === 'object') {
                            if (isXApiUrl(this.responseURL)) {
                                patch(value, 'all');
                            } else if (hasFlagsNearby(value, 3)) {
                                patch(value);
                            }
                        }
                    } catch (e) {
                        warn('XMLHttpRequest.response patch failed', e);
                    }

                    return value;
                }
            });
        } catch (e) {
            warn('Could not hook XMLHttpRequest.response', e);
        }
    })();

    // -----------------------------------------------------------------------
    // Hook: TanStack/Seroval hydration table (window.$R.tsr)
    //
    // Direct post pages keep the API payload as a JSON string in a
    // "Result.Ok" entry and decode it after first paint.
    // -----------------------------------------------------------------------
    function patchHydrationResult(result) {
        try {
            if (!result || typeof result !== 'object' || result.kind !== 'Result.Ok') return;

            const field = Object.getOwnPropertyDescriptor(result, 'value');
            if (!field || !field.writable || typeof field.value !== 'string') return;
            if (field.value.length > LIMITS.responseText) return;
            if (!MEDIA_OR_CONTENT_RE.test(field.value)) return;

            let data;
            try {
                data = nativeJSON.parse(field.value);
            } catch (e) {
                return;
            }

            if (!data || typeof data !== 'object') return;

            const before = removedWarnings;
            patch(data, 'media');

            if (removedWarnings !== before) {
                try {
                    result.value = nativeJSON.stringify(data);
                } catch (e) {}
            }
        } catch (e) {
            // Leave unexpected or immutable results untouched.
        }
    }

    (function hookHydrationTable() {
        const hooked = new WeakSet();

        function watchTable(table) {
            if (!Array.isArray(table)) return table;

            table.forEach(patchHydrationResult);

            if (!ProxyCtor) return table;

            return new ProxyCtor(table, {
                set(target, key, value) {
                    try {
                        patchHydrationResult(value);
                    } catch (e) {}
                    return ReflectCtor.set(target, key, value);
                }
            });
        }

        function install(references) {
            if (!references || typeof references !== 'object') return references;
            if (hooked.has(references)) return references;
            hooked.add(references);

            const existing = Object.getOwnPropertyDescriptor(references, 'tsr');

            if (!existing) {
                let table;
                try {
                    Object.defineProperty(references, 'tsr', {
                        configurable: true,
                        enumerable: true,
                        get() {
                            return table;
                        },
                        set(value) {
                            table = watchTable(value);
                        }
                    });
                } catch (e) {
                    warn('Could not define $R.tsr', e);
                }
                return references;
            }

            if ('value' in existing) {
                const watched = watchTable(existing.value);

                if (existing.writable) {
                    try {
                        Object.defineProperty(references, 'tsr', {
                            configurable: existing.configurable !== false,
                            enumerable: existing.enumerable !== false,
                            writable: true,
                            value: watched
                        });
                    } catch (e) {
                        warn('Could not replace existing $R.tsr', e);
                    }
                }

                return references;
            }

            try {
                let table = existing.get ? existing.get.call(references) : undefined;

                Object.defineProperty(references, 'tsr', {
                    configurable: true,
                    enumerable: existing.enumerable !== false,
                    get() {
                        return table;
                    },
                    set(value) {
                        table = watchTable(value);
                    }
                });
            } catch (e) {
                warn('Could not wrap $R.tsr', e);
            }

            return references;
        }

        try {
            let references = win.$R;

            if (!references || typeof references !== 'object') references = {};

            install(references);

            // X may replace $R during bootstrap.
            Object.defineProperty(win, '$R', {
                configurable: true,
                enumerable: true,
                get() {
                    return references;
                },
                set(value) {
                    references = (value && typeof value === 'object') ? install(value) : value;
                }
            });
        } catch (e) {
            warn('Could not install $R hook', e);
        }
    })();

    // -----------------------------------------------------------------------
    // Empty media tab
    //
    // X filters the grid server-side, but the same photos are reachable
    // through profile search. The card only watches the DOM: no payload
    // state, no per-profile memory and no history hooks.
    // -----------------------------------------------------------------------
    function screenNameFromPath() {
        try {
            const path = win.location && win.location.pathname;
            if (typeof path !== 'string') return null;
            const match = MEDIA_PATH_RE.exec(path);
            return match ? match[1] : null;
        } catch (e) {
            return null;
        }
    }

    function searchMediaUrl(screenName) {
        const origin = (win.location && win.location.origin) || 'https://x.com';
        return origin + '/search?q=' +
            encodeURIComponent('from:' + screenName + ' filter:media') + '&f=live';
    }

    // Old client exposes the profile column as primaryColumn; the newer one
    // renders it directly in <main>. Neither is required beyond this point.
    function contentRoot() {
        try {
            const column = doc.querySelector('[data-testid="primaryColumn"]') ||
                doc.querySelector('main');
            if (column) return column;

            // Last resort, but only once the app has mounted: at
            // document-start body is empty and inserting there would be lost.
            return (doc.body && doc.body.children && doc.body.children.length) ? doc.body : null;
        } catch (e) {
            return null;
        }
    }

    function scopeQuery(root, selector) {
        try {
            const scope = root && typeof root.querySelector === 'function' ? root : doc;
            return scope.querySelector(selector);
        } catch (e) {
            return null;
        }
    }

    function hasMediaTiles(root) {
        return !!scopeQuery(root, MEDIA_TILE_SELECTOR);
    }

    function isMediaLoading(root) {
        return !!scopeQuery(root, '[role="progressbar"]');
    }

    function buildFallbackPanel(screenName) {
        const panel = doc.createElement('div');
        panel.setAttribute('data-agebypassx', MEDIA_PANEL_VALUE);
        panel.style.cssText = 'position:relative;margin:12px 16px;padding:16px;' +
            'border:1px solid rgba(127,127,127,.35);border-radius:16px;' +
            'background:rgba(127,127,127,.08);font:15px/1.4 ' +
            '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:inherit;';

        const heading = doc.createElement('div');
        heading.style.cssText = 'display:flex;align-items:flex-start;gap:8px;';

        const title = doc.createElement('div');
        title.style.cssText = 'font-weight:700;margin-bottom:4px;flex:1;';
        title.textContent = "See this profile's media in date order";
        heading.appendChild(title);

        const close = doc.createElement('button');
        close.type = 'button';
        close.textContent = '\u00d7';
        close.setAttribute('aria-label', 'Dismiss');
        close.style.cssText = 'background:none;border:0;color:inherit;font-size:20px;' +
            'line-height:1;padding:0 4px;cursor:pointer;opacity:.7;';
        close.onclick = function (event) {
            if (event && event.preventDefault) event.preventDefault();
            if (event && event.stopPropagation) event.stopPropagation();
            dismissedUser = screenName;
            removeMediaPanel();
        };
        heading.appendChild(close);
        panel.appendChild(heading);

        const body = doc.createElement('div');
        body.style.cssText = 'opacity:.8;margin-bottom:12px;';
        body.textContent = "X's media tab can hide or rank posts. Open the same media " +
            'in the Latest tab, newest first.';
        panel.appendChild(body);

        const actions = doc.createElement('div');
        actions.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;';

        const primary = doc.createElement('a');
        primary.href = searchMediaUrl(screenName);
        primary.textContent = 'Open media, newest first';
        primary.style.cssText = 'padding:8px 16px;border-radius:999px;background:#1d9bf0;color:#fff;' +
            'font-weight:700;text-decoration:none;';
        actions.appendChild(primary);

        const secondary = doc.createElement('a');
        secondary.href = '/' + screenName;
        secondary.textContent = 'Open the profile';
        secondary.style.cssText = 'padding:8px 16px;border-radius:999px;border:1px solid rgba(127,127,127,.4);' +
            'color:inherit;font-weight:700;text-decoration:none;';
        actions.appendChild(secondary);

        panel.appendChild(actions);
        return panel;
    }

    function removeMediaPanel() {
        try {
            const panels = doc.querySelectorAll(MEDIA_PANEL_SELECTOR);

            for (let i = 0; i < panels.length; i++) {
                const node = panels[i];
                if (node && node.parentNode) node.parentNode.removeChild(node);
            }
        } catch (e) {
            warn('Could not remove the media panel', e);
        }

        panelUser = null;
        panelNode = null;
    }

    // Runs on every /<user>/media route. Emptiness is read from the media
    // items themselves, not from the tab body, so a redesign cannot hide the
    // card. The card is anchored only to the content column.
    function refreshMediaPanel() {
        try {
            if (!doc || typeof doc.querySelector !== 'function') return;

            const user = screenNameFromPath();

            if (!user) {
                if (panelUser || panelNode) removeMediaPanel();
                dismissedUser = null;
                loggedUser = null;
                emptyUser = null;
                emptyTicks = 0;
                return;
            }

            if (dismissedUser && dismissedUser !== user) dismissedUser = null;
            if (dismissedUser === user) return;

            if (emptyUser !== user) {
                emptyUser = user;
                emptyTicks = 0;
            }

            const root = contentRoot();
            if (!root) return;

            if (hasMediaTiles(root) || isMediaLoading(root)) {
                emptyTicks = 0;
                if (panelUser || panelNode) removeMediaPanel();
                return;
            }

            if (++emptyTicks < EMPTY_MEDIA_TICKS) return;

            if (panelUser === user && panelNode && panelNode.isConnected) return;

            removeMediaPanel();

            panelNode = buildFallbackPanel(user);
            root.insertBefore(panelNode, root.firstChild);
            panelUser = user;

            if (loggedUser !== user) {
                loggedUser = user;
                console.info('[AgebypassX] Media tab empty; media available via search (newest first): ' +
                    searchMediaUrl(user));
            }
        } catch (e) {
            warn('Media panel check failed', e);
        }
    }

    // -----------------------------------------------------------------------
    // Watchers
    // -----------------------------------------------------------------------
    function runWatchers() {
        // The accessor can be replaced during bootstrap; after ~30 s it is
        // stable and the re-check stops.
        if (ensureStateAccessor && stateChecksLeft > 0) {
            stateChecksLeft--;

            try {
                ensureStateAccessor();
            } catch (e) {
                warn('State hook check failed', e);
            }
        }

        refreshMediaPanel();
    }

    if (typeof win.setInterval === 'function') {
        try {
            win.setInterval(runWatchers, WATCH_INTERVAL);
        } catch (e) {
            warn('Could not start the media panel watcher', e);
        }
    }

    runWatchers();

    // One line so users can confirm the script loaded; the rest needs DEBUG.
    console.info('[AgebypassX] v' + VERSION + ' ready');
    log('Ready');
})();
