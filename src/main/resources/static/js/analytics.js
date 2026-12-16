/*
 * Analytics reporting.
 *
 * Everything PostHog cannot work out from $pageview alone: what a search actually returned,
 * per-source result counts, upstream response latency, which result or licence was clicked,
 * and how the client-side filters are used.
 *
 * This is the only file that knows about PostHog. The controls in search.js report through a
 * 'ccms:track' event instead, and it lives apart from search.js because that file returns
 * early when a search comes back empty — which is the case most worth measuring.
 */
(function () {
    'use strict';

    if (!window.ccmsAnalytics || !window.posthog) {
        return;
    }

    var BEACON = { transport: 'sendBeacon', send_instantly: true };

    function send(name, params, options) {
        try {
            if (options) {
                window.posthog.capture(name, params || {}, options);
            } else {
                window.posthog.capture(name, params || {});
            }
        } catch (e) { /* never break the page on analytics failure */ }
    }

    var app = document.querySelector('.app');
    var page = app ? app.dataset : {};
    var rawQuery = (page.query || '').trim();
    var searchTerm = rawQuery.toLowerCase();
    var resultCount = Number(page.resultCount) || 0;

    /* ── the search itself ─────────────────────────────────────────────────── */

    if (page.hasQuery === 'true') {
        var wordCount = rawQuery ? rawQuery.split(/\s+/).length : 0;
        var sourceCount = Number(page.sourceCount) || 0;

        var isRefinement = false;
        try {
            if (document.referrer) {
                var ref = new URL(document.referrer);
                isRefinement = ref.hostname === location.hostname
                    && ref.searchParams.has('q')
                    && !!ref.searchParams.get('q').trim();
            }
        } catch (e) { /* ignore malformed referrer */ }

        var ttfbMs = null;
        try {
            var navEntries = performance && performance.getEntriesByType
                ? performance.getEntriesByType('navigation')
                : [];
            if (navEntries && navEntries.length) {
                var delta = Math.round(navEntries[0].responseStart - navEntries[0].requestStart);
                if (delta > 0 && delta < 60000) {
                    ttfbMs = delta;
                }
            }
        } catch (e) { /* ignore unsupported timing API */ }

        // On zero-result searches, search.mustache omits .rail-filters (so no .facet buttons
        // are rendered). Defaulting the four active sources to 0 keeps source hit-rate queries clean.
        var searchProps = {
            search_term: searchTerm,
            word_count: wordCount,
            result_count: resultCount,
            has_results: resultCount > 0,
            source_count: sourceCount,
            results_jamendo: 0,
            results_ccmixter: 0,
            results_internetarchive: 0,
            results_freesound: 0,
            is_refinement: isRefinement,
            theme: document.documentElement.getAttribute('data-theme') || 'light'
        };
        if (ttfbMs !== null) {
            searchProps.ttfb_ms = ttfbMs;
        }

        Array.prototype.forEach.call(document.querySelectorAll('.facet[data-facet]'), function (facet) {
            var key = facet.dataset.facet;
            var countEl = facet.querySelector('.facet-count');
            if (key) {
                searchProps['results_' + key] = countEl ? (Number(countEl.textContent) || 0) : 0;
            }
        });

        send('search_performed', searchProps);
    }

    /* ── clicking through to a service or licence ──────────────────────────── */

    document.addEventListener('click', function (event) {
        var link = event.target.closest ? event.target.closest('.row-listen') : null;
        if (!link) return;

        var row = link.closest('.row');
        if (!row) return;

        var visiblePos = 0;
        var prev = row.previousElementSibling;
        while (prev) {
            if (!prev.hidden && prev.classList && prev.classList.contains('row')) {
                visiblePos++;
            }
            prev = prev.previousElementSibling;
        }

        var visibleCountEl = document.querySelector('[data-visible-count]');
        var visibleCount = visibleCountEl ? (Number(visibleCountEl.textContent) || 0) : resultCount;
        var wasFiltered = (Number(page.activeFilters) || 0) > 0;
        var activeSort = document.querySelector('[data-sort][aria-pressed="true"]');
        var sortBy = activeSort ? activeSort.dataset.sort : 'relevance';

        send('listen_click', {
            service: row.dataset.service,
            licence: row.dataset.licence,
            commercial_ok: row.dataset.commercial === 'true',
            position: Number(row.dataset.position),
            visible_position: visiblePos,
            result_count: resultCount,
            visible_count: visibleCount,
            was_filtered: wasFiltered,
            sort_by: sortBy,
            search_term: searchTerm
        }, BEACON);
    });

    document.addEventListener('click', function (event) {
        var chip = event.target.closest ? event.target.closest('.chip-licence') : null;
        if (!chip) return;

        var row = chip.closest('.row');
        if (!row) return;

        send('licence_click', {
            service: row.dataset.service,
            licence: row.dataset.licence,
            commercial_ok: row.dataset.commercial === 'true',
            position: Number(row.dataset.position),
            search_term: searchTerm
        }, BEACON);
    });

    /* ── the rest of the page ──────────────────────────────────────────────── */

    var themeToggle = document.getElementById('theme-toggle');
    if (themeToggle) {
        themeToggle.addEventListener('click', function () {
            send('theme_change', { theme: document.documentElement.getAttribute('data-theme') });
        });
    }

    document.addEventListener('ccms:track', function (event) {
        if (!event.detail || !event.detail.name) return;
        var src = event.detail.params || {};
        var params = {};
        Object.keys(src).forEach(function (key) {
            params[key] = src[key];
        });
        if (searchTerm && params.search_term === undefined) {
            params.search_term = searchTerm;
        }
        send(event.detail.name, params);
    });
})();
