/*
 * Search page behaviour.
 *
 * The server sends the whole ranked result set in one go, so filtering, sorting and
 * paging all happen here over the rows already in the document. Every row carries its
 * raw values as data attributes; nothing is re-fetched.
 */
(function () {
    'use strict';

    var root = document.documentElement;
    var PAGE_SIZE = 25;

    /*
     * Reporting goes out as an event rather than a call, so this file never has to know
     * whether anything is listening. analytics.js is the only thing that does.
     */
    function track(name, params) {
        document.dispatchEvent(new CustomEvent('ccms:track', { detail: { name: name, params: params } }));
    }

    /* ── theme ─────────────────────────────────────────────────────────────── */

    var themeToggle = document.getElementById('theme-toggle');
    if (themeToggle) {
        themeToggle.addEventListener('click', function () {
            var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
            root.setAttribute('data-theme', next);
            try {
                localStorage.setItem('ccmusic-theme', next);
            } catch (e) { /* private mode: the choice just does not survive the reload */ }
        });
    }

    var rowsList = document.getElementById('rows');
    var rows = rowsList ? Array.prototype.slice.call(rowsList.children) : [];
    if (!rows.length) {
        return;
    }

    /* ── state ─────────────────────────────────────────────────────────────── */

    var sources = new Set();
    var licences = new Set();
    var commercialOnly = false;
    var sort = 'relevance';
    var shown = PAGE_SIZE;
    var ordered = rows.slice();

    var lengthRange = setupRange('length', document.getElementById('length-value'), function (lo, hi) {
        return formatDuration(lo) + ' – ' + formatDuration(hi);
    });
    var tempoRange = setupRange('tempo', document.getElementById('tempo-value'), function (lo, hi) {
        return lo + ' – ' + hi + ' BPM';
    });

    var appEl = document.querySelector('.app');
    var lastMatched = rows.length;
    var reportedEmpty = false;

    function activeFilterCount() {
        return sources.size
            + licences.size
            + (commercialOnly ? 1 : 0)
            + (lengthRange && lengthRange.narrowed() ? 1 : 0)
            + (tempoRange && tempoRange.narrowed() ? 1 : 0);
    }

    function activeFilterTypes() {
        var types = [];
        if (commercialOnly) types.push('commercial');
        if (lengthRange && lengthRange.narrowed()) types.push('length');
        if (licences.size) types.push('licence');
        if (sources.size) types.push('source');
        if (tempoRange && tempoRange.narrowed()) types.push('tempo');
        return types;
    }

    function checkEmpty(lastFilterType) {
        if (lastMatched === 0 && !reportedEmpty && activeFilterCount() > 0) {
            reportedEmpty = true;
            track('filter_empty', {
                last_filter_type: lastFilterType,
                active_filters: activeFilterTypes().join(','),
                result_count: rows.length
            });
        }
    }

    /* ── filtering ─────────────────────────────────────────────────────────── */

    function matchesWithoutLicence(row) {
        var data = row.dataset;

        if (sources.size && !sources.has(data.service)) return false;
        if (commercialOnly && data.commercial !== 'true') return false;

        // A missing length or tempo is not a reason to hide a track: most services
        // never report a BPM at all, and hiding those would gut the results.
        if (lengthRange && lengthRange.narrowed()) {
            var duration = Number(data.duration);
            if (duration > 0 && (duration < lengthRange.lo || duration > lengthRange.hi)) return false;
        }
        if (tempoRange && tempoRange.narrowed()) {
            var bpm = Number(data.bpm);
            if (bpm > 0 && (bpm < tempoRange.lo || bpm > tempoRange.hi)) return false;
        }

        return true;
    }

    function matches(row) {
        if (!matchesWithoutLicence(row)) return false;
        if (licences.size && !licences.has(row.dataset.licence)) return false;
        return true;
    }

    function byPosition(a, b) {
        return Number(a.dataset.position) - Number(b.dataset.position);
    }

    function byDate(a, b) {
        if (a.dataset.date === b.dataset.date) return byPosition(a, b);
        return a.dataset.date < b.dataset.date ? 1 : -1;
    }

    function reorder() {
        ordered = rows.slice().sort(sort === 'newest' ? byDate : byPosition);

        var fragment = document.createDocumentFragment();
        ordered.forEach(function (row) {
            fragment.appendChild(row);
        });
        rowsList.appendChild(fragment);
    }

    var loadMore = document.getElementById('load-more');
    var noMatches = document.getElementById('no-matches');
    var licenceButtons = Array.prototype.slice.call(document.querySelectorAll('.licence-chip'));
    var commercialInput = document.getElementById('commercial-only');
    var commercialQuick = document.getElementById('commercial-quick');

    /*
     * Live counts and reachability for every licence chip. A chip that cannot match
     * anything under the other active filters (for example, CC BY-NC while Commercial
     * use OK is switched on) is dimmed and disabled so a click cannot strand the user
     * on an empty list.
     */
    function syncLicenceChips() {
        var counts = {};
        ordered.forEach(function (row) {
            if (!matchesWithoutLicence(row)) return;
            var key = row.dataset.licence;
            counts[key] = (counts[key] || 0) + 1;
        });

        licenceButtons.forEach(function (button) {
            var key = button.dataset.licence;
            var commercialBlocked = commercialOnly && button.dataset.commercial !== 'true';
            var count = commercialBlocked ? 0 : (counts[key] || 0);
            var countEl = button.querySelector('.licence-chip-count');
            if (countEl) countEl.textContent = String(count);

            var pressed = licences.has(key);
            button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
            button.disabled = commercialBlocked || (count === 0 && !pressed);
        });
    }

    function syncCommercialControls() {
        if (commercialInput) commercialInput.checked = commercialOnly;
        if (commercialQuick) commercialQuick.setAttribute('aria-pressed', commercialOnly ? 'true' : 'false');
    }

    /*
     * Persist source, licence and commercial choices across searches in this tab.
     * Length and tempo ranges are not carried over because their bounds belong to
     * each search's own result set.
     */
    var FILTER_STORAGE_KEY = 'ccmusic-filters';

    function saveFilters() {
        try {
            if (!sources.size && !licences.size && !commercialOnly) {
                sessionStorage.removeItem(FILTER_STORAGE_KEY);
                return;
            }
            sessionStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify({
                sources: Array.from(sources),
                licences: Array.from(licences),
                commercialOnly: commercialOnly
            }));
        } catch (e) { /* private mode or quota: filters stay in memory only */ }
    }

    function restoreFilters() {
        var saved = null;
        try {
            var raw = sessionStorage.getItem(FILTER_STORAGE_KEY);
            if (raw) saved = JSON.parse(raw);
        } catch (e) { return; }

        if (!saved || typeof saved !== 'object') return;

        if (Array.isArray(saved.sources)) {
            saved.sources.forEach(function (key) {
                var button = document.querySelector('[data-facet="' + key + '"]');
                if (button && !button.disabled) {
                    sources.add(key);
                    button.setAttribute('aria-pressed', 'true');
                }
            });
        }

        commercialOnly = Boolean(saved.commercialOnly);

        if (Array.isArray(saved.licences)) {
            saved.licences.forEach(function (key) {
                var button = document.querySelector('.licence-chip[data-licence="' + key + '"]');
                if (!button) return;
                if (commercialOnly && button.dataset.commercial !== 'true') return;
                licences.add(key);
                button.setAttribute('aria-pressed', 'true');
            });
        }

        syncCommercialControls();
    }

    function apply() {
        var matched = 0;
        var services = new Set();

        ordered.forEach(function (row) {
            if (!matches(row)) {
                row.hidden = true;
                return;
            }
            matched++;
            services.add(row.dataset.service);
            row.hidden = matched > shown;
        });

        lastMatched = matched;
        if (matched > 0) reportedEmpty = false;
        if (appEl) appEl.dataset.activeFilters = String(activeFilterCount());

        setAll('[data-visible-count]', String(matched));
        setAll('[data-result-noun]', plural(matched, 'result'));
        setAll('[data-visible-sources]', String(services.size));
        setAll('[data-source-noun]', plural(services.size, 'source'));
        if (loadMore) loadMore.hidden = matched <= shown;
        if (noMatches) noMatches.hidden = matched > 0;

        syncLicenceChips();
        syncCommercialControls();
        renderChips();
    }

    function refilter() {
        shown = PAGE_SIZE;
        apply();
    }

    function setCommercialOnly(next) {
        commercialOnly = Boolean(next);
        if (commercialOnly) {
            // Drop any non-commercial licence chips so Commercial OK cannot combine with NC.
            licenceButtons.forEach(function (button) {
                if (button.dataset.commercial !== 'true') {
                    licences.delete(button.dataset.licence);
                }
            });
        }
        refilter();
        saveFilters();
        track('filter_apply', {
            filter_type: 'commercial',
            filter_value: 'true',
            action: commercialOnly ? 'add' : 'remove',
            visible_count: lastMatched,
            active_filter_count: activeFilterCount()
        });
        checkEmpty('commercial');
    }

    /* ── controls ──────────────────────────────────────────────────────────── */

    Array.prototype.forEach.call(document.querySelectorAll('[data-facet]'), function (button) {
        button.addEventListener('click', function () {
            var key = button.dataset.facet;
            toggleIn(sources, key);
            button.setAttribute('aria-pressed', sources.has(key) ? 'true' : 'false');
            refilter();
            saveFilters();
            track('filter_apply', {
                filter_type: 'source',
                filter_value: key,
                action: sources.has(key) ? 'add' : 'remove',
                visible_count: lastMatched,
                active_filter_count: activeFilterCount()
            });
            checkEmpty('source');
        });
    });

    // Scoped to the chips: every result row also carries a data-licence, and binding
    // those would turn a click anywhere on a row into a filter toggle.
    licenceButtons.forEach(function (button) {
        button.addEventListener('click', function () {
            if (button.disabled) return;
            var key = button.dataset.licence;
            toggleIn(licences, key);
            button.setAttribute('aria-pressed', licences.has(key) ? 'true' : 'false');
            refilter();
            saveFilters();
            track('filter_apply', {
                filter_type: 'licence',
                filter_value: key,
                action: licences.has(key) ? 'add' : 'remove',
                visible_count: lastMatched,
                active_filter_count: activeFilterCount()
            });
            checkEmpty('licence');
        });
    });

    if (commercialInput) {
        commercialInput.addEventListener('change', function () {
            setCommercialOnly(commercialInput.checked);
        });
    }

    if (commercialQuick) {
        commercialQuick.addEventListener('click', function () {
            setCommercialOnly(!commercialOnly);
        });
    }

    Array.prototype.forEach.call(document.querySelectorAll('[data-sort]'), function (button) {
        button.addEventListener('click', function () {
            if (sort === button.dataset.sort) return;
            sort = button.dataset.sort;

            Array.prototype.forEach.call(document.querySelectorAll('[data-sort]'), function (other) {
                other.setAttribute('aria-pressed', other === button ? 'true' : 'false');
            });
            reorder();
            refilter();
            track('sort_change', { sort_by: sort, result_count: rows.length });
        });
    });

    if (loadMore) {
        loadMore.addEventListener('click', function () {
            shown += PAGE_SIZE;
            apply();
            track('load_more', {
                results_shown: shown,
                page_number: Math.ceil(shown / PAGE_SIZE),
                visible_count: lastMatched
            });
        });
    }

    Array.prototype.forEach.call(document.querySelectorAll('[data-reset]'), function (button) {
        button.addEventListener('click', reset);
    });

    function reset() {
        var prevCount = activeFilterCount();
        var fromEmpty = lastMatched === 0;

        sources.clear();
        licences.clear();
        commercialOnly = false;

        Array.prototype.forEach.call(document.querySelectorAll('.facet, .licence-chip'), function (el) {
            el.setAttribute('aria-pressed', 'false');
        });
        syncCommercialControls();
        if (lengthRange) lengthRange.reset();
        if (tempoRange) tempoRange.reset();

        refilter();
        saveFilters();
        if (prevCount > 0) {
            track('filter_reset', { from_empty: fromEmpty, active_filter_count: prevCount });
        }
    }

    function setAll(selector, text) {
        Array.prototype.forEach.call(document.querySelectorAll(selector), function (el) {
            el.textContent = text;
        });
    }

    function plural(count, noun) {
        return count === 1 ? noun : noun + 's';
    }

    function toggleIn(set, key) {
        if (set.has(key)) {
            set.delete(key);
        } else {
            set.add(key);
        }
    }

    function debounce(fn, wait) {
        var timer = null;

        return function () {
            clearTimeout(timer);
            timer = setTimeout(fn, wait);
        };
    }

    /* ── two-handle range ──────────────────────────────────────────────────── */

    function setupRange(name, output, format) {
        var el = document.querySelector('[data-range="' + name + '"]');
        if (!el) return null;

        var lo = el.querySelector('[data-handle="lo"]');
        var hi = el.querySelector('[data-handle="hi"]');
        var fill = el.querySelector('.range-fill');
        var min = Number(lo.min);
        var max = Number(lo.max);

        var api = {
            lo: Number(lo.value),
            hi: Number(hi.value),
            narrowed: function () {
                return api.lo > min || api.hi < max;
            },
            reset: function () {
                lo.value = String(min);
                hi.value = String(max);
                sync();
            }
        };

        function sync() {
            api.lo = Number(lo.value);
            api.hi = Number(hi.value);

            var span = max - min || 1;
            fill.style.left = ((api.lo - min) / span * 100) + '%';
            fill.style.right = ((max - api.hi) / span * 100) + '%';
            if (output) output.textContent = format(api.lo, api.hi);
        }

        // A drag fires 'input' the whole way across, so the filtering keeps up live while
        // the reporting waits for the handle to settle on a value worth recording.
        var report = debounce(function () {
            track('filter_apply', {
                filter_type: name,
                filter_value: api.lo + '-' + api.hi,
                action: api.narrowed() ? 'set' : 'clear',
                visible_count: lastMatched,
                active_filter_count: activeFilterCount()
            });
            checkEmpty(name);
        }, 500);

        // The handles share a track, so each one stops at the other rather than crossing.
        lo.addEventListener('input', function () {
            if (Number(lo.value) > Number(hi.value)) lo.value = hi.value;
            sync();
            refilter();
            report();
        });
        hi.addEventListener('input', function () {
            if (Number(hi.value) < Number(lo.value)) hi.value = lo.value;
            sync();
            refilter();
            report();
        });

        sync();
        return api;
    }

    function formatDuration(seconds) {
        var total = Math.max(0, Math.round(seconds));
        var minutes = Math.floor(total / 60);
        var rest = total % 60;

        if (minutes >= 60) {
            return Math.floor(minutes / 60) + ':' + pad(minutes % 60) + ':' + pad(rest);
        }
        return minutes + ':' + pad(rest);
    }

    function pad(value) {
        return value < 10 ? '0' + value : String(value);
    }

    /* ── mobile: the rail is a bottom sheet ────────────────────────────────── */

    var rail = document.getElementById('filters');
    var openButton = document.getElementById('filters-open');
    var backdrop = null;

    if (rail && openButton) {
        backdrop = document.createElement('div');
        backdrop.className = 'sheet-backdrop';
        backdrop.hidden = true;
        document.body.appendChild(backdrop);

        openButton.addEventListener('click', function () {
            setSheet(rail.dataset.open !== 'true');
        });
        backdrop.addEventListener('click', function () {
            setSheet(false);
        });
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') setSheet(false);
        });
        Array.prototype.forEach.call(document.querySelectorAll('[data-close-sheet]'), function (button) {
            button.addEventListener('click', function () {
                setSheet(false);
            });
        });
    }

    function setSheet(open) {
        var wasOpen = rail.dataset.open === 'true';
        rail.dataset.open = open ? 'true' : 'false';
        openButton.setAttribute('aria-expanded', open ? 'true' : 'false');
        backdrop.hidden = !open;
        if (open && !wasOpen) {
            track('filters_drawer_open', { active_filter_count: activeFilterCount() });
        }
    }

    /* ── the mobile chip row mirrors what the sheet is doing ───────────────── */

    var chiprow = document.getElementById('chiprow');
    var filtersCount = document.getElementById('filters-count');

    function renderChips() {
        if (!chiprow) return;

        var active = [];
        sources.forEach(function (key) {
            active.push(labelForFacet(key));
        });
        licences.forEach(function (key) {
            active.push(labelForLicence(key));
        });
        if (lengthRange && lengthRange.narrowed()) {
            active.push(formatDuration(lengthRange.lo) + '–' + formatDuration(lengthRange.hi));
        }
        if (tempoRange && tempoRange.narrowed()) {
            active.push(tempoRange.lo + '–' + tempoRange.hi + ' BPM');
        }

        var count = activeFilterCount();
        if (filtersCount) filtersCount.textContent = count ? ' · ' + count : '';

        Array.prototype.forEach.call(chiprow.querySelectorAll('[data-chip]'), function (chip) {
            chip.remove();
        });
        active.forEach(function (label) {
            var chip = document.createElement('span');
            chip.className = 'tag tag-neutral';
            chip.setAttribute('data-chip', '');
            chip.textContent = label;
            chiprow.appendChild(chip);
        });
    }

    function labelForFacet(key) {
        var button = document.querySelector('[data-facet="' + key + '"] .facet-name');
        return button ? button.textContent : key;
    }

    function labelForLicence(key) {
        var button = document.querySelector('.licence-chip[data-licence="' + key + '"] .licence-chip-name');
        return button ? button.textContent : key;
    }

    /* ── inline audio preview player ───────────────────────────────────────── */

    var playerBar = document.getElementById('player');
    var playerToggle = document.getElementById('player-toggle');
    var playerDot = document.getElementById('player-dot');
    var playerTitle = document.getElementById('player-title');
    var playerAuthor = document.getElementById('player-author');
    var playerStatus = document.getElementById('player-status');
    var playerSeek = document.getElementById('player-seek');
    var playerTime = document.getElementById('player-time');
    var playerOpen = document.getElementById('player-open');
    var playerClose = document.getElementById('player-close');

    var audio = new Audio();
    audio.preload = 'none';
    var activeRow = null;
    var activeButton = null;

    function visiblePositionOf(row) {
        var pos = 0;
        var prev = row.previousElementSibling;
        while (prev) {
            if (!prev.hidden && prev.classList && prev.classList.contains('row')) {
                pos++;
            }
            prev = prev.previousElementSibling;
        }
        return pos;
    }

    function setPlayingState(playing) {
        if (activeRow) activeRow.classList.toggle('is-playing', playing);
        if (activeButton) activeButton.setAttribute('aria-pressed', playing ? 'true' : 'false');
        if (playerToggle) {
            playerToggle.setAttribute('aria-pressed', playing ? 'true' : 'false');
            playerToggle.setAttribute('aria-label', playing ? 'Pause preview' : 'Resume preview');
        }
        if (playerBar) playerBar.classList.toggle('is-playing', playing);
    }

    function updateTimeDisplay() {
        var current = isFinite(audio.currentTime) ? audio.currentTime : 0;
        var fallback = activeRow ? (Number(activeRow.dataset.duration) || 0) : 0;
        var total = (isFinite(audio.duration) && audio.duration > 0) ? audio.duration : fallback;

        if (playerSeek) {
            playerSeek.value = total > 0 ? String(Math.min(100, Math.round((current / total) * 100))) : '0';
        }
        if (playerTime) {
            playerTime.textContent = formatDuration(current) + ' / ' + (total > 0 ? formatDuration(total) : '—');
        }
    }

    function stopPreview() {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        setPlayingState(false);
        activeRow = null;
        activeButton = null;
        if (playerBar) playerBar.hidden = true;
    }

    function startPreview(button) {
        var row = button.closest('.row');
        var url = button.dataset.preview;
        if (!row || !url) return;

        if (activeButton === button) {
            if (audio.paused) {
                audio.play().catch(function () { /* handled by error listener */ });
            } else {
                audio.pause();
            }
            return;
        }

        if (activeRow) {
            setPlayingState(false);
        }

        activeRow = row;
        activeButton = button;

        if (playerBar) {
            playerBar.hidden = false;
            var titleEl = row.querySelector('.row-title');
            var authorEl = row.querySelector('.row-author');
            var listenEl = row.querySelector('.row-listen');

            if (playerDot) playerDot.className = 'dot dot-' + row.dataset.service;
            if (playerTitle) playerTitle.textContent = titleEl ? titleEl.textContent : '';
            if (playerAuthor) {
                var authorText = authorEl ? authorEl.textContent : '';
                playerAuthor.textContent = authorText;
                playerAuthor.hidden = !authorText;
            }
            if (playerStatus) {
                playerStatus.textContent = '';
                playerStatus.hidden = true;
            }
            if (playerOpen && listenEl) {
                playerOpen.href = listenEl.href;
            }
        }

        audio.src = url;
        updateTimeDisplay();
        setPlayingState(true);

        var playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(function () {
                setPlayingState(false);
            });
        }

        track('preview_play', {
            service: row.dataset.service,
            licence: row.dataset.licence,
            commercial_ok: row.dataset.commercial === 'true',
            position: Number(row.dataset.position),
            visible_position: visiblePositionOf(row),
            was_filtered: activeFilterCount() > 0
        });
    }

    rowsList.addEventListener('click', function (event) {
        var button = event.target.closest ? event.target.closest('.disc-play') : null;
        if (!button) return;
        startPreview(button);
    });

    if (playerToggle) {
        playerToggle.addEventListener('click', function () {
            if (!activeButton) return;
            if (audio.paused) {
                audio.play().catch(function () { setPlayingState(false); });
            } else {
                audio.pause();
            }
        });
    }

    if (playerClose) {
        playerClose.addEventListener('click', stopPreview);
    }

    if (playerSeek) {
        playerSeek.addEventListener('input', function () {
            if (isFinite(audio.duration) && audio.duration > 0) {
                audio.currentTime = (Number(playerSeek.value) / 100) * audio.duration;
            }
        });
    }

    audio.addEventListener('play', function () {
        if (playerStatus) playerStatus.hidden = true;
        setPlayingState(true);
    });
    audio.addEventListener('pause', function () {
        setPlayingState(false);
    });
    audio.addEventListener('ended', function () {
        setPlayingState(false);
        updateTimeDisplay();
    });
    audio.addEventListener('loadedmetadata', updateTimeDisplay);
    audio.addEventListener('timeupdate', updateTimeDisplay);
    audio.addEventListener('error', function () {
        if (!activeRow) return;
        setPlayingState(false);
        if (playerStatus) {
            playerStatus.textContent = 'Preview unavailable — use Listen to open on source';
            playerStatus.hidden = false;
        }
    });

    restoreFilters();
    apply();
})();
