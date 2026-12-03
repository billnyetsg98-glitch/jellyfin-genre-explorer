(() => {
    'use strict';

    if (window.__jfGenreExplorerLoaded) return;
    window.__jfGenreExplorerLoaded = true;

    const PLUGIN = window.__jfGenreExplorerConfig || {};
    const ANILIST_URL = 'https://graphql.anilist.co';
    const TMDB_URL = 'https://api.themoviedb.org/3';
    const TMDB_IMAGE_URL = 'https://image.tmdb.org/t/p/w500';
    const ANIME_SHORTCUTS = [
        { name: 'Isekai', type: 'tag' },
        { name: 'Reincarnation', type: 'tag' },
        { name: 'Time Travel', type: 'tag' },
        { name: 'Villainess', type: 'tag' },
        { name: 'Action', type: 'genre' },
        { name: 'Adventure', type: 'genre' },
        { name: 'Comedy', type: 'genre' },
        { name: 'Fantasy', type: 'genre' },
        { name: 'Mystery', type: 'genre' },
        { name: 'Science Fiction', type: 'genre' }
    ];
    const FALLBACK_ANIME_GENRES = [
        'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mahou Shoujo',
        'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Science Fiction',
        'Slice of Life', 'Sports', 'Supernatural', 'Thriller'
    ];

    const state = {
        open: false,
        mode: 'anime',
        view: 'browse',
        theme: ['blue', 'violet', 'teal', 'rose', 'custom'].includes(PLUGIN.theme) ? PLUGIN.theme : 'blue',
        customAccentColor: /^#[0-9a-f]{6}$/i.test(PLUGIN.customAccentColor || '') ? PLUGIN.customAccentColor : '#2384ff',
        density: PLUGIN.cardDensity === 'compact' ? 'compact' : 'comfortable',
        facets: [],
        filterQuery: '',
        movieTags: [],
        loadingMovieTags: false,
        movieTagError: '',
        sort: 'POPULARITY_DESC',
        hideOwned: PLUGIN.hideOwnedByDefault !== false,
        loadingFacets: false,
        loadingResults: false,
        checkingLibrary: false,
        libraryError: '',
        importing: new Set(),
        notice: '',
        noticeType: 'success',
        error: '',
        results: [],
        page: 1,
        hasMore: false,
        animeGenres: [],
        animeTags: [],
        movieGenres: [],
        libraryLoaded: false,
        libraryItems: [],
        lastRequest: 0,
        previewOpen: new Set()
    };

    let shell;
    let libraryPromise = null;
    let facetsRequestId = 0;
    const resultsCache = new Map();
    let noticeTimer = 0;
    let movieTagRequestId = 0;
    let movieTagSearchTimer = 0;

    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));

    const normalizeTitle = (value) => String(value || '')
        .normalize('NFKD')
        .replace(/\p{M}+/gu, '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

    const getApi = () => window.ApiClient;

    const getUserId = () => {
        const api = getApi();
        return api && typeof api.getCurrentUserId === 'function' ? api.getCurrentUserId() : null;
    };

    const blendHex = (hex, target, amount) => {
        const sourceChannels = hex.match(/[0-9a-f]{2}/gi).map(value => parseInt(value, 16));
        const targetChannels = target.match(/[0-9a-f]{2}/gi).map(value => parseInt(value, 16));
        return `#${sourceChannels.map((channel, index) => Math.round(channel + (targetChannels[index] - channel) * amount).toString(16).padStart(2, '0')).join('')}`;
    };

    const applyCustomAccent = (element) => {
        if (!element) return;
        if (state.theme !== 'custom') {
            for (const name of ['--je-accent', '--je-accent-dark', '--je-accent-deep', '--je-accent-light', '--je-accent-rgb']) {
                element.style.removeProperty(name);
            }
            return;
        }
        const rgb = state.customAccentColor.match(/[0-9a-f]{2}/gi).map(value => parseInt(value, 16));
        element.style.setProperty('--je-accent', state.customAccentColor);
        element.style.setProperty('--je-accent-dark', blendHex(state.customAccentColor, '#000000', 0.24));
        element.style.setProperty('--je-accent-deep', blendHex(state.customAccentColor, '#000000', 0.52));
        element.style.setProperty('--je-accent-light', blendHex(state.customAccentColor, '#ffffff', 0.54));
        element.style.setProperty('--je-accent-rgb', rgb.join(', '));
    };

    const showNotice = (message, type = 'success', timeoutMs = 6500) => {
        state.notice = message;
        state.noticeType = type;
        render();
        window.clearTimeout(noticeTimer);
        if (timeoutMs > 0) noticeTimer = window.setTimeout(() => {
            state.notice = '';
            render();
        }, timeoutMs);
    };

    const jsonRequest = async (url, options = {}) => {
        const response = await fetch(url, options);
        if (!response.ok) {
            let reason = '';
            try {
                const body = await response.json();
                reason = body.status_message || body.errors?.[0]?.message || '';
            } catch { /* keep the status message */ }
            throw new Error(reason || `Request failed (${response.status}).`);
        }
        return response.json();
    };

    const getAniListFacets = async () => {
        const cached = sessionStorage.getItem('jfGenreExplorer.anilistFacets');
        if (cached) {
            try {
                const value = JSON.parse(cached);
                if (Date.now() - value.savedAt < 12 * 60 * 60 * 1000) return value;
            } catch { /* refresh stale or malformed cache */ }
        }

        const query = `query GenreExplorerFacets {
            GenreCollection
            MediaTagCollection { name category isAdult }
        }`;
        const response = await jsonRequest(ANILIST_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ query })
        });
        if (response.errors?.length) throw new Error(response.errors[0].message || 'AniList could not load genres.');

        const data = {
            savedAt: Date.now(),
            genres: response.data?.GenreCollection || FALLBACK_ANIME_GENRES,
            tags: (response.data?.MediaTagCollection || [])
                .filter(tag => !tag.isAdult && tag.name && tag.category)
                .map(tag => ({ name: tag.name, category: tag.category }))
        };
        sessionStorage.setItem('jfGenreExplorer.anilistFacets', JSON.stringify(data));
        return data;
    };

    const getMovieGenres = async () => {
        const cached = sessionStorage.getItem('jfGenreExplorer.movieGenres');
        if (cached) {
            try {
                const value = JSON.parse(cached);
                if (Date.now() - value.savedAt < 12 * 60 * 60 * 1000) return value.genres;
            } catch { /* refresh stale or malformed cache */ }
        }
        if (!PLUGIN.tmdbApiKey) throw new Error('Add your TMDB API key in Dashboard → Plugins → Genre Explorer settings.');

        const url = new URL(`${TMDB_URL}/genre/movie/list`);
        url.searchParams.set('api_key', PLUGIN.tmdbApiKey);
        url.searchParams.set('language', 'en-US');
        const response = await jsonRequest(url.toString());
        const genres = response.genres || [];
        sessionStorage.setItem('jfGenreExplorer.movieGenres', JSON.stringify({ savedAt: Date.now(), genres }));
        return genres;
    };

    const searchMovieTags = (query) => {
        clearTimeout(movieTagSearchTimer);
        const requestId = ++movieTagRequestId;
        const term = query.trim();
        state.movieTags = [];
        state.movieTagError = '';
        state.loadingMovieTags = state.mode === 'movies' && normalizeTitle(term).length >= 2;
        if (!state.loadingMovieTags) return;

        movieTagSearchTimer = window.setTimeout(async () => {
            try {
                if (!PLUGIN.tmdbApiKey) {
                    throw new Error('Add your TMDB API key in Dashboard → Plugins → Genre Explorer settings.');
                }
                const url = new URL(TMDB_URL + '/search/keyword');
                url.searchParams.set('api_key', PLUGIN.tmdbApiKey);
                url.searchParams.set('query', term);
                url.searchParams.set('page', '1');
                const response = await jsonRequest(url.toString());
                if (requestId !== movieTagRequestId) return;
                state.movieTags = (response.results || [])
                    .filter(keyword => keyword.name && keyword.id)
                    .slice(0, 12)
                    .map(keyword => ({ name: keyword.name, id: keyword.id, type: 'tag' }));
            } catch (error) {
                if (requestId === movieTagRequestId) {
                    state.movieTagError = error.message || 'Could not search movie story tags.';
                }
            } finally {
                if (requestId === movieTagRequestId) {
                    state.loadingMovieTags = false;
                    if (state.open) {
                        const activeSearch = shell?.querySelector('#je-filter-search');
                        const keepFocus = document.activeElement === activeSearch;
                        const caret = keepFocus ? activeSearch.selectionStart : null;
                        render();
                        if (keepFocus) {
                            const nextSearch = shell.querySelector('#je-filter-search');
                            nextSearch?.focus({ preventScroll: true });
                            nextSearch?.setSelectionRange(caret, caret);
                        }
                    }
                }
            }
        }, 280);
    };

    const titleKeys = (item) => {
        const names = [item.Name, item.OriginalTitle, item.OriginalName, item.OriginalTitleString]
            .filter(Boolean)
            .map(normalizeTitle)
            .filter(Boolean);
        return [...new Set(names)];
    };

    const loadLibrary = () => {
        if (state.libraryLoaded) return Promise.resolve(state.libraryItems);
        if (libraryPromise) return libraryPromise;
        const api = getApi();
        const userId = getUserId();
        if (!api || !userId || typeof api.getItems !== 'function') {
            return Promise.reject(new Error('Sign in to Jellyfin first, then open Genre Explorer again.'));
        }

        libraryPromise = (async () => {
            const items = [];
            const pageSize = 1000;
            const maximumItems = 20000;
            for (let start = 0; start < maximumItems; start += pageSize) {
                const result = await api.getItems(userId, {
                    IncludeItemTypes: 'Movie,Series',
                    Recursive: true,
                    Fields: 'ProviderIds,OriginalTitle',
                    EnableTotalRecordCount: true,
                    SortBy: 'SortName',
                    SortOrder: 'Ascending',
                    StartIndex: start,
                    Limit: pageSize
                });
                const batch = result?.Items || [];
                items.push(...batch);
                if (batch.length < pageSize || (result.TotalRecordCount && items.length >= result.TotalRecordCount)) break;
            }
            state.libraryItems = items;
            state.libraryLoaded = true;
            return items;
        })().finally(() => { libraryPromise = null; });
        return libraryPromise;
    };

    const findLibraryMatch = (result) => {
        const candidates = state.libraryItems;
        const provider = result.provider;
        const names = (result.matchTitles || [result.title]).map(normalizeTitle).filter(Boolean);
        const year = Number(result.year) || 0;
        const externalId = String(result.id);

        for (const item of candidates) {
            const ids = item.ProviderIds || {};
            if (provider === 'TMDB' && String(ids.Tmdb || '') === externalId) return item;
            if (provider === 'AniList' && [ids.Anilist, ids.AniList, ids.ANILIST].some(id => String(id || '') === externalId)) return item;

            const itemNames = titleKeys(item);
            if (!itemNames.some(name => names.includes(name))) continue;
            const itemYear = Number(item.ProductionYear) || 0;
            if (!year || !itemYear || Math.abs(year - itemYear) <= 1) return item;
        }
        return null;
    };

    const loadFacets = async () => {
        const mode = state.mode;
        if ((mode === 'anime' && state.animeGenres.length) || (mode === 'movies' && state.movieGenres.length)) {
            state.loadingFacets = false;
            state.error = '';
            render();
            return;
        }
        const requestId = ++facetsRequestId;
        state.loadingFacets = true;
        state.error = '';
        render();
        try {
            if (mode === 'anime') {
                const data = await getAniListFacets();
                state.animeGenres = data.genres;
                state.animeTags = data.tags;
            } else {
                state.movieGenres = await getMovieGenres();
            }
        } catch (error) {
            if (requestId === facetsRequestId) {
                state.error = error.message || 'Could not load genres. Check the connection and try again.';
            }
        } finally {
            if (requestId === facetsRequestId) {
                state.loadingFacets = false;
                render();
            }
        }
    };

    const resultFromAniList = (media) => ({
        provider: 'AniList',
        id: media.id,
        title: media.title?.english || media.title?.romaji || media.title?.native || 'Untitled anime',
        matchTitles: [media.title?.english, media.title?.romaji, media.title?.native].filter(Boolean),
        year: media.seasonYear || (media.startDate?.year ?? ''),
        poster: media.coverImage?.extraLarge || media.coverImage?.large || '',
        summary: media.description || '',
        rating: media.averageScore ? media.averageScore / 10 : null,
        url: media.siteUrl || `https://anilist.co/anime/${media.id}`,
        format: media.format || '',
        status: media.status || '',
        genres: media.genres || [],
        storyTags: (media.tags || [])
            .filter(tag => tag.rank >= 40 && !tag.isGeneralSpoiler && !tag.isMediaSpoiler)
            .sort((a, b) => b.rank - a.rank)
            .slice(0, 4)
            .map(tag => tag.name)
    });

    const requestAnimePage = async (page) => {
        // AniList treats an empty `*_in` list as a filter that matches nothing.
        // Pass null for an unused group and use the selected filters in both groups.
        const tagIn = state.facets.filter(facet => facet.type === 'tag').map(facet => facet.name);
        const genreIn = state.facets.filter(facet => facet.type === 'genre').map(facet => facet.name);
        const selectedTags = tagIn.length ? tagIn : null;
        const selectedGenres = genreIn.length ? genreIn : null;
        const sort = state.sort === 'POPULARITY_DESC' ? ['POPULARITY_DESC']
            : state.sort === 'SCORE_DESC' ? ['SCORE_DESC'] : ['START_DATE_DESC'];
        const query = `query GenreExplorer($page: Int, $tagIn: [String], $genreIn: [String], $sort: [MediaSort]) {
            Page(page: $page, perPage: 30) {
                pageInfo { currentPage hasNextPage }
                media(type: ANIME, isAdult: false, tag_in: $tagIn, genre_in: $genreIn, sort: $sort) {
                    id title { english romaji native } description(asHtml: false)
                    coverImage { extraLarge large } seasonYear startDate { year }
                    averageScore siteUrl format status genres
                    tags { name rank isGeneralSpoiler isMediaSpoiler }
                }
            }
        }`;
        const response = await jsonRequest(ANILIST_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ query, variables: { page, tagIn: selectedTags, genreIn: selectedGenres, sort } })
        });
        if (response.errors?.length) throw new Error(response.errors[0].message || 'AniList could not find titles for that tag.');
        return {
            results: (response.data?.Page?.media || []).map(resultFromAniList),
            hasMore: !!response.data?.Page?.pageInfo?.hasNextPage
        };
    };

    const requestMoviePage = async (page) => {
        if (!PLUGIN.tmdbApiKey) throw new Error('Add your TMDB API key in Dashboard → Plugins → Genre Explorer settings.');
        const sort = state.sort === 'SCORE_DESC' ? 'vote_average.desc'
            : state.sort === 'START_DATE_DESC' ? 'primary_release_date.desc' : 'popularity.desc';
        const url = new URL(`${TMDB_URL}/discover/movie`);
        url.searchParams.set('api_key', PLUGIN.tmdbApiKey);
        url.searchParams.set('language', 'en-US');
        url.searchParams.set('include_adult', 'false');
        const genreIds = state.facets.filter(facet => facet.type === 'movie').map(facet => String(facet.id));
        const keywordIds = state.facets.filter(facet => facet.type === 'tag').map(facet => String(facet.id));
        if (genreIds.length) url.searchParams.set('with_genres', genreIds.join('|'));
        if (keywordIds.length) url.searchParams.set('with_keywords', keywordIds.join('|'));
        url.searchParams.set('sort_by', sort);
        url.searchParams.set('vote_count.gte', '5');
        url.searchParams.set('page', String(page));
        const response = await jsonRequest(url.toString());
        return {
            results: (response.results || []).map(movie => ({
                provider: 'TMDB',
                id: movie.id,
                title: movie.title || movie.original_title || 'Untitled movie',
                matchTitles: [movie.title, movie.original_title].filter(Boolean),
                year: movie.release_date ? movie.release_date.slice(0, 4) : '',
                poster: movie.poster_path ? `${TMDB_IMAGE_URL}${movie.poster_path}` : '',
                summary: movie.overview || '',
                rating: Number.isFinite(movie.vote_average) ? movie.vote_average : null,
                url: `https://www.themoviedb.org/movie/${movie.id}`,
                format: 'Movie',
                genres: (movie.genre_ids || []).map(id => state.movieGenres.find(genre => Number(genre.id) === Number(id))?.name).filter(Boolean)
            })),
            hasMore: Number(response.page || page) < Number(response.total_pages || 0)
        };
    };

    const loadResults = async (append = false) => {
        if (state.loadingResults) return;
        const requestId = ++state.lastRequest;
        state.loadingResults = true;
        state.error = '';
        if (!append) {
            state.results = [];
            state.page = 1;
            state.hasMore = false;
        }
        render();

        let libraryCheck = null;
        if (state.hideOwned && !state.libraryLoaded) {
            state.libraryError = '';
            state.checkingLibrary = true;
            libraryCheck = loadLibrary();
            libraryCheck.then(() => {
                state.checkingLibrary = false;
                state.libraryError = '';
                state.results = state.results.map(result => ({ ...result, ownedItem: findLibraryMatch(result) }));
                render();
            }).catch(error => {
                state.checkingLibrary = false;
                state.libraryError = error.message || 'Could not check your Jellyfin library.';
                render();
            });
        }

        try {
            const facetKey = state.facets.map(facet => facet.type + ':' + String(facet.id ?? facet.name)).sort().join(',') || 'all';
            const cacheKey = state.mode + '|' + facetKey + '|' + state.sort + '|' + state.page;
            const cached = resultsCache.get(cacheKey);
            const response = cached && Date.now() - cached.savedAt < 10 * 60 * 1000
                ? cached.response
                : await (state.mode === 'anime'
                    ? requestAnimePage(state.page)
                    : requestMoviePage(state.page));
            if (requestId !== state.lastRequest) return;
            if (!cached || Date.now() - cached.savedAt >= 10 * 60 * 1000) {
                resultsCache.set(cacheKey, { savedAt: Date.now(), response });
            }
            const mapped = response.results.map(result => ({ ...result, ownedItem: state.libraryLoaded ? findLibraryMatch(result) : null }));
            state.results = append ? [...state.results, ...mapped] : mapped;
            state.hasMore = response.hasMore;
        } catch (error) {
            if (requestId === state.lastRequest) state.error = error.message || 'Could not load titles. Try again in a moment.';
        } finally {
            if (requestId === state.lastRequest) {
                state.loadingResults = false;
                render();
            }
        }
    };

    const uniqueFacets = (facets) => {
        const seen = new Set();
        return facets.filter(facet => {
            const key = facet.type + ':' + normalizeTitle(facet.name);
            if (!facet.name || seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    };

    const isFacetSelected = (facet) => state.facets.some(selected =>
        selected.type === facet.type
        && normalizeTitle(selected.name) === normalizeTitle(facet.name));

    const availableFacets = () => {
        if (state.mode === 'movies') {
            const genres = state.movieGenres.map(genre => ({ name: genre.name, id: genre.id, type: 'movie' }));
            return uniqueFacets([...genres, ...state.movieTags, ...state.facets]);
        }

        const genres = state.animeGenres.map(name => ({ name, type: 'genre' }));
        const tags = state.animeTags.map(tag => ({ name: tag.name, type: 'tag', category: tag.category }));
        return uniqueFacets([...ANIME_SHORTCUTS, ...genres, ...tags, ...state.facets]);
    };

    const visibleFacets = (group) => {
        const isTagGroup = group === 'tag';
        const facets = availableFacets().filter(facet => isTagGroup ? facet.type === 'tag' : facet.type !== 'tag');
        const selected = state.facets.filter(facet => isTagGroup ? facet.type === 'tag' : facet.type !== 'tag');
        const query = normalizeTitle(state.filterQuery);
        if (query) {
            const matches = facets.filter(facet => normalizeTitle(facet.name).includes(query)).slice(0, 18);
            return uniqueFacets([...selected, ...matches]);
        }

        if (state.mode === 'movies') {
            if (isTagGroup) return uniqueFacets(selected);
            const quick = ['Action', 'Adventure', 'Comedy', 'Drama', 'Family', 'Science Fiction']
                .map(name => facets.find(facet => normalizeTitle(facet.name) === normalizeTitle(name)))
                .filter(Boolean);
            return uniqueFacets([...selected, ...quick]);
        }

        const quick = ANIME_SHORTCUTS.filter(facet => isTagGroup ? facet.type === 'tag' : facet.type === 'genre');
        return uniqueFacets([...selected, ...quick]);
    };

    const libraryKey = () => {
        const api = getApi();
        const serverId = api && typeof api.serverId === 'function' ? api.serverId() : 'server';
        return `jfGenreExplorer.watchlist.${serverId}.${getUserId() || 'user'}`;
    };

    const getWatchlistEntry = (result) => readWatchlist().find(item =>
        item.provider === result.provider && String(item.id) === String(result.id));

    const resultKey = (result) => `${result.provider}:${result.id}`;

    const readWatchlist = () => {
        try { return JSON.parse(localStorage.getItem(libraryKey()) || '[]'); }
        catch { return []; }
    };

    const saveToWatchlist = (result) => {
        let watchlist = readWatchlist();
        const exists = watchlist.some(item => item.provider === result.provider && String(item.id) === String(result.id));
        if (!exists) watchlist = [...watchlist, {
            provider: result.provider, id: result.id, title: result.title, year: result.year,
            poster: result.poster, summary: result.summary, rating: result.rating, url: result.url,
            format: result.format, genres: result.genres || [], storyTags: result.storyTags || [],
            matchTitles: result.matchTitles || [result.title]
        }];
        localStorage.setItem(libraryKey(), JSON.stringify(watchlist));
        render();
    };

    const removeFromWatchlist = (result) => {
        const watchlist = readWatchlist().filter(item => !(item.provider === result.provider && String(item.id) === String(result.id)));
        localStorage.setItem(libraryKey(), JSON.stringify(watchlist));
        render();
    };

    const requestWithTimeout = (request, milliseconds = 15000) => new Promise((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error('Gelato did not respond in time. Try again in a moment.')), milliseconds);
        Promise.resolve(request).then(resolve, reject).finally(() => window.clearTimeout(timeout));
    });

    const exactGelatoMatch = (items, result, itemType) => {
        const titles = (result.matchTitles || [result.title]).map(normalizeTitle).filter(Boolean);
        const year = Number(result.year) || 0;
        const candidates = (items || []).filter(item => !item.Type || item.Type === itemType);
        const providerKey = result.provider === 'TMDB' ? 'tmdb' : 'anilist';
        const providerMatch = candidates.find(item => Object.entries(item.ProviderIds || {})
            .some(([key, value]) => key.toLowerCase() === providerKey && String(value || '') === String(result.id)));
        if (providerMatch) return providerMatch;
        return candidates.find(item => {
            const itemNames = titleKeys(item);
            if (!itemNames.some(name => titles.includes(name))) return false;
            const itemYear = Number(item.ProductionYear) || 0;
            return !year || !itemYear || Math.abs(year - itemYear) <= 1;
        }) || null;
    };

    const firstGelatoMatch = (searches) => new Promise((resolve, reject) => {
        let pending = searches.length;
        const failures = [];
        searches.forEach(search => Promise.resolve(search).then(match => {
            if (match) {
                resolve(match);
                return;
            }
            pending -= 1;
            if (!pending) {
                if (failures.length === searches.length) reject(failures.at(-1));
                else resolve(null);
            }
        }, error => {
            failures.push(error);
            pending -= 1;
            if (!pending) {
                if (failures.length === searches.length) reject(failures.at(-1));
                else resolve(null);
            }
        }));
    });

    const importThroughGelato = async (result, onMatchFound) => {
        const api = getApi();
        const userId = getUserId();
        if (!api || !userId || typeof api.getItems !== 'function' || typeof api.getItem !== 'function') {
            throw new Error('Could not use Jellyfin search. Sign in again and retry.');
        }

        const isAnimeMovie = result.provider === 'AniList' && String(result.format).toUpperCase() === 'MOVIE';
        const itemType = isAnimeMovie || result.provider === 'TMDB' ? 'Movie' : 'Series';
        const queries = [];
        const seenQueries = new Set();
        for (const title of result.matchTitles || [result.title]) {
            const normalized = normalizeTitle(title);
            if (title && normalized && !seenQueries.has(normalized)) {
                seenQueries.add(normalized);
                queries.push(title);
            }
            if (queries.length === 2) break;
        }
        const searchGelato = async (query) => {
            const response = await requestWithTimeout(api.getItems(userId, {
                SearchTerm: query,
                IncludeItemTypes: itemType,
                Recursive: true,
                Fields: 'ProviderIds,OriginalTitle',
                EnableTotalRecordCount: false,
                Limit: 10
            }));
            return exactGelatoMatch(response?.Items, result, itemType);
        };

        let match = null;
        if (queries.length) {
            let primaryMatch = null;
            const primarySearch = searchGelato(queries[0]).then(value => {
                primaryMatch = value;
                return value;
            });
            const searches = [primarySearch];
            if (queries.length > 1) {
                searches.push((async () => {
                    const fallbackDelay = new Promise(resolve => window.setTimeout(resolve, 650));
                    await Promise.race([fallbackDelay, primarySearch.then(() => undefined, () => undefined)]);
                    return primaryMatch || searchGelato(queries[1]);
                })());
            }
            match = await firstGelatoMatch(searches);
        }
        if (!match?.Id) {
            throw new Error(`Gelato did not return an exact ${itemType === 'Series' ? 'series' : 'movie'} match. Check that “Search AIOStreams from Jellyfin” is on and Gelato has a ${itemType.toLowerCase()} library configured.`);
        }

        // Gelato materializes its synthetic search result when the Jellyfin item-detail endpoint is opened.
        onMatchFound?.();
        // Gelato creates the library item while Jellyfin loads its details. This can take longer
        // than the quick search calls above, especially while Gelato is starting a stream sync.
        const item = await requestWithTimeout(api.getItem(userId, match.Id), 60000);
        if (!item?.Id) {
            throw new Error('Gelato found the title, but Jellyfin did not finish adding it. Check Gelato’s server log and try again.');
        }
        return item;
    };

    const addToWantToWatch = async (result) => {
        const key = resultKey(result);
        const existing = getWatchlistEntry(result);
        if (existing?.gelatoImported) {
            showNotice('This title is already in Jellyfin through Gelato.');
            return;
        }

        if (!existing) saveToWatchlist(result);
        state.importing.add(key);
        state.libraryError = '';
        showNotice('Saved to Want to Watch. Searching Gelato…', 'success', 0);
        render();
        try {
            const item = await importThroughGelato(result, () => showNotice('Gelato found it. Adding it to Jellyfin…', 'success', 0));
            const watchlist = readWatchlist().map(entry =>
                entry.provider === result.provider && String(entry.id) === String(result.id)
                    ? { ...entry, gelatoImported: true, jellyfinItemId: item.Id }
                    : entry);
            localStorage.setItem(libraryKey(), JSON.stringify(watchlist));
            if (state.libraryLoaded && !state.libraryItems.some(existingItem => existingItem.Id === item.Id)) {
                state.libraryItems.push(item);
            }
            state.results = state.results.map(entry =>
                entry.provider === result.provider && String(entry.id) === String(result.id)
                    ? { ...entry, ownedItem: item }
                    : entry);
            showNotice(`Added “${result.title}” to Jellyfin through Gelato.`);
        } catch (error) {
            const message = error.message || 'Gelato could not add this title. It is still saved in Want to Watch.';
            showNotice(`Saved in Want to Watch, but Gelato could not add it: ${message}`, 'error');
        } finally {
            state.importing.delete(key);
            render();
        }
    };

    const getVisibleResults = () => state.hideOwned
        ? state.results.filter(result => !result.ownedItem)
        : state.results;

    const renderFacetGroup = (group) => {
        const isTagGroup = group === 'tag';
        const facets = visibleFacets(group);
        const label = isTagGroup ? 'STORY TAGS' : 'GENRES';
        let content = '';

        if (facets.length) {
            content = facets.map(facet => {
                const selected = isFacetSelected(facet);
                const className = isTagGroup ? 'je-chip je-tag-chip' : 'je-chip je-genre-tile';
                const category = facet.category && state.mode === 'anime' && isTagGroup
                    ? '<span class="je-chip-category">' + escapeHtml(facet.category.split('/').pop()) + '</span>' : '';
                const arrow = isTagGroup ? '' : '<span class="je-facet-arrow" aria-hidden="true">→</span>';
                return '<button class="' + className + (selected ? ' is-active' : '') + '" type="button" data-action="facet" data-name="' + escapeHtml(facet.name) + '" data-type="' + escapeHtml(facet.type) + '" data-id="' + escapeHtml(facet.id ?? '') + '" aria-pressed="' + (selected ? 'true' : 'false') + '"><span class="je-facet-check" aria-hidden="true"></span><span class="je-facet-name">' + escapeHtml(facet.name) + '</span>' + category + arrow + '</button>';
            }).join('');
        } else if (isTagGroup && state.mode === 'movies' && state.loadingMovieTags) {
            content = '<div class="je-facet-empty" role="status">Searching movie story tags…</div>';
        } else if (isTagGroup && state.mode === 'movies' && state.movieTagError) {
            content = '<div class="je-facet-empty" role="status">' + escapeHtml(state.movieTagError) + '</div>';
        } else if (isTagGroup && state.mode === 'movies' && !normalizeTitle(state.filterQuery)) {
            content = '<div class="je-facet-empty">Search for a story tag, such as “holiday”.</div>';
        } else if (state.loadingFacets) {
            content = '<div class="je-facet-empty" role="status">Loading ' + (isTagGroup ? 'story tags' : 'genres') + '…</div>';
        } else {
            content = '<div class="je-facet-empty">' + (isTagGroup ? 'No matching story tags.' : 'No matching genres.') + ' Try another word.</div>';
        }

        return '<section class="je-facet-group ' + (isTagGroup ? 'je-facet-group-tags' : 'je-facet-group-genres') + '" aria-label="' + (isTagGroup ? 'Story tags' : 'Genres') + '"><div class="je-facet-label">' + label + '</div><div class="je-facet-options">' + content + '</div></section>';
    };

    const renderFacets = () => renderFacetGroup('genre') + renderFacetGroup('tag');

    const renderCard = (result) => {
        const key = resultKey(result);
        const owned = !!result.ownedItem;
        const poster = result.poster
            ? `<img src="${escapeHtml(result.poster)}" alt="" loading="lazy" />`
            : '<div class="je-no-poster"><span>✦</span><small>Poster unavailable</small></div>';
        const rating = result.rating !== null && result.rating !== undefined
            ? `<span class="je-rating">★ ${Number(result.rating).toFixed(1)}</span>` : '';
        const year = result.year ? `<span>${escapeHtml(result.year)}</span>` : '';
        const summary = result.summary ? escapeHtml(result.summary.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()) : 'No description available.';
        const isPreviewOpen = state.previewOpen.has(key);
        const previewMeta = [result.year, result.format || (state.mode === 'anime' ? 'Anime' : 'Movie'), result.status ? result.status.toLowerCase().replace(/_/g, ' ') : '']
            .filter(Boolean).map(escapeHtml).join(' · ');
        const previewTags = [...(result.genres || []), ...(result.storyTags || [])].filter(Boolean).slice(0, 5);
        const previewTagMarkup = previewTags.length
            ? `<div class="je-preview-tags">${previewTags.map(tag => `<span>${escapeHtml(tag)}</span>`).join('')}</div>` : '';
        const savedEntry = getWatchlistEntry(result);
        const importing = state.importing.has(resultKey(result));
        const gelatoAction = state.view === 'watchlist'
            ? `<button class="je-add-button je-remove-saved" type="button" data-action="watchlist-remove" data-provider="${escapeHtml(result.provider)}" data-id="${escapeHtml(result.id)}">Remove from list</button>`
            : !owned
                ? `<button class="je-add-button${savedEntry ? ' is-retry' : ''}" type="button" data-action="watchlist" data-provider="${escapeHtml(result.provider)}" data-id="${escapeHtml(result.id)}" ${importing ? 'disabled' : ''}>${importing ? 'Adding with Gelato…' : savedEntry ? 'Retry Gelato import' : 'Import with Gelato'}</button>`
                : '';
        const detailAction = owned
            ? `<button class="je-card-action" type="button" data-action="open-library" data-item-id="${escapeHtml(result.ownedItem.Id)}">Open in Jellyfin</button>`
            : `<a class="je-card-action" href="${escapeHtml(result.url)}" target="_blank" rel="noopener noreferrer">More details <span aria-hidden="true">↗</span></a>`;
        return `<article class="je-card${isPreviewOpen ? ' is-preview-open' : ''}">
            <div class="je-card-poster">${poster}${rating}${owned ? '<span class="je-owned-badge">In your library</span>' : ''}
                <button class="je-preview-toggle" type="button" data-action="toggle-preview" data-provider="${escapeHtml(result.provider)}" data-id="${escapeHtml(result.id)}" aria-label="${isPreviewOpen ? 'Hide' : 'Show'} details for ${escapeHtml(result.title)}" aria-expanded="${isPreviewOpen ? 'true' : 'false'}" title="Show more details">ⓘ</button>
                <div class="je-card-preview" role="note">
                    <span class="je-preview-source">${escapeHtml(result.provider || '')}${result.rating !== null && result.rating !== undefined ? ` · ★ ${Number(result.rating).toFixed(1)}` : ''}</span>
                    <h4>${escapeHtml(result.title)}</h4>
                    <span class="je-preview-meta">${previewMeta}</span>
                    <p>${summary}</p>
                    ${previewTagMarkup}
                </div>
            </div>
            <div class="je-card-copy">
                <div class="je-card-meta">${year}<span>${escapeHtml(result.format || (state.mode === 'anime' ? 'Anime' : 'Movie'))}</span></div>
                <h3>${escapeHtml(result.title)}</h3>
                <p>${summary}</p>
                <div class="je-card-actions">${gelatoAction}${detailAction}</div>
            </div>
        </article>`;
    };

    const renderResults = () => {
        if (state.view === 'watchlist') {
            const watchlist = readWatchlist().map(item => ({
                ...item,
                matchTitles: item.matchTitles || [item.title],
                ownedItem: item.jellyfinItemId ? { Id: item.jellyfinItemId } : state.libraryLoaded ? findLibraryMatch(item) : null
            }));
            const visibleWatchlist = state.hideOwned ? watchlist.filter(item => !item.ownedItem) : watchlist;
            if (!watchlist.length) {
                return `<div class="je-empty-state"><div class="je-empty-icon">♡</div><h3>Your Want to Watch list is empty</h3><p>Save a title from any genre page and it will be waiting here.</p></div>`;
            }
            if (!visibleWatchlist.length) {
                return `<div class="je-empty-state"><div class="je-empty-icon">✓</div><h3>Your saved picks are already in your library</h3><p>Turn off “Hide titles in my library” to see them.</p></div>`;
            }
            return `${state.checkingLibrary ? '<div class="je-library-check" role="status">Checking your Jellyfin library in the background…</div>' : ''}<div class="je-card-grid">${visibleWatchlist.map(renderCard).join('')}</div>`;
        }
        if (state.loadingResults && !state.results.length) {
            return `<div class="je-loading-grid">${Array.from({ length: 8 }, () => '<div class="je-skeleton"></div>').join('')}</div>`;
        }
        const visible = getVisibleResults();
        const content = visible.length
            ? `<div class="je-card-grid">${visible.map(renderCard).join('')}</div>`
            : `<div class="je-empty-state"><div class="je-empty-icon">⌕</div><h3>${state.results.length ? 'These picks are already in your library' : 'No titles found for these filters yet'}</h3><p>${state.results.length ? 'Turn off “Hide titles in my library” or load more results.' : 'Try another genre or story tag, or load the next page.'}</p></div>`;
        const more = state.hasMore
            ? `<div class="je-load-more-wrap"><button class="je-load-more" type="button" data-action="load-more" ${state.loadingResults ? 'disabled' : ''}>${state.loadingResults ? 'Loading…' : 'Show more picks'}</button></div>` : '';
        const check = state.checkingLibrary && state.hideOwned
            ? '<div class="je-library-check" role="status">Checking your Jellyfin library in the background. Picks will appear first.</div>' : '';
        const libraryError = state.libraryError && state.hideOwned
            ? `<div class="je-library-check is-warning" role="status">${escapeHtml(state.libraryError)} Showing picks without the library filter.</div>` : '';
        return check + libraryError + content + more;
    };

    const render = () => {
        if (!shell) return;
        shell.hidden = !state.open;
        const launcher = document.getElementById('jf-genre-explorer-fab');
        if (launcher) {
            launcher.dataset.theme = state.theme;
            applyCustomAccent(launcher);
        }
        if (!state.open) return;
        const previousScrollTop = shell.querySelector('.je-panel')?.scrollTop ?? 0;
        shell.dataset.theme = state.theme;
        shell.dataset.density = state.density;
        applyCustomAccent(shell);
        const anime = state.mode === 'anime';
        const modeFacetSearch = 'Search genres or story tags…';
        const sourceText = anime ? 'Powered by AniList' : 'Powered by TMDB';
        const groupedFacetsMarkup = renderFacets();
        const selectedGenres = state.facets.filter(facet => facet.type !== 'tag').map(facet => facet.name);
        const selectedStoryTags = state.facets.filter(facet => facet.type === 'tag').map(facet => facet.name);
        const selectedGenreSummary = selectedGenres.length ? selectedGenres.map(escapeHtml).join(' + ') : 'All genres';
        const selectedTagSummary = selectedStoryTags.length ? selectedStoryTags.map(escapeHtml).join(' + ') : 'Any story tag';
        shell.innerHTML = `<div class="je-backdrop" data-action="backdrop"></div>
            <section class="je-panel" role="dialog" aria-modal="true" aria-labelledby="je-title">
                <header class="je-header">
                    <a class="je-brand" href="#" data-action="home" aria-label="Genre Explorer home"><span class="je-brand-mark">✦</span><span>GENRE EXPLORER</span><span class="je-version">1.6.0</span></a>
                            <div class="je-header-right"><button class="je-close" type="button" data-action="close" aria-label="Close Genre Explorer">×</button></div>
                </header>
                <main class="je-main">
                    <section class="je-hero">
                        <div class="je-hero-content">
                            <h1 id="je-title">Explore genres</h1>
                            <p>Mix genres and tags to shape your picks.</p>
                        </div>
                    </section>
                    <section class="je-browser">
                        <div class="je-mode-row">
                            <div class="je-mode-switch" role="tablist" aria-label="Catalog type">
                                <button type="button" role="tab" data-action="mode" data-mode="anime" aria-selected="${anime}">Anime</button>
                                <button type="button" role="tab" data-action="mode" data-mode="movies" aria-selected="${!anime}">Movies</button>
                            </div>
                            <div class="je-mode-caption">${sourceText}</div>
                        </div>
                        <div class="je-tools-row">
                            <label class="je-genre-search"><span aria-hidden="true">⌕</span><input id="je-filter-search" type="search" value="${escapeHtml(state.filterQuery)}" placeholder="${modeFacetSearch}" aria-label="Search genres or story tags" autocomplete="off" /><button type="button" class="je-search-clear" data-action="clear-search" aria-label="Clear filter search" ${state.filterQuery ? '' : 'hidden'}>×</button></label>
                            <label class="je-sort-select"><span>Sort</span><select data-action="sort"><option value="POPULARITY_DESC" ${state.sort === 'POPULARITY_DESC' ? 'selected' : ''}>Popular</option><option value="SCORE_DESC" ${state.sort === 'SCORE_DESC' ? 'selected' : ''}>Top rated</option><option value="START_DATE_DESC" ${state.sort === 'START_DATE_DESC' ? 'selected' : ''}>Newest</option></select></label>
                        </div>
                        <div class="je-facets-heading"><div><span class="je-eyebrow">FILTERS</span><h2>Choose your filters</h2></div></div>
                        <div class="je-facet-groups">${groupedFacetsMarkup}</div>
                        <div class="je-selected-facets" aria-live="polite"><span class="je-selected-label">Selected filters</span><span class="je-selected-summary">Genres: ${selectedGenreSummary}</span><span class="je-selected-summary">Story tags: ${selectedTagSummary}</span><button class="je-clear-facets" type="button" data-action="clear-facets">Clear all</button></div>
                        <div class="je-results-heading"><div><span class="je-eyebrow">${escapeHtml(sourceText.toUpperCase())}</span><h2>${state.view === 'watchlist' ? 'Your Want to Watch list' : state.facets.length ? 'Picks for your filters' : 'Fresh picks for you'}</h2></div><div class="je-results-controls"><div class="je-view-switch" role="tablist" aria-label="Explore or saved titles"><button type="button" role="tab" data-action="view" data-view="browse" aria-selected="${state.view === 'browse'}">Browse</button><button type="button" role="tab" data-action="view" data-view="watchlist" aria-selected="${state.view === 'watchlist'}">Want to Watch <span>${readWatchlist().length}</span></button></div><label class="je-owned-toggle"><input type="checkbox" data-action="hide-owned" ${state.hideOwned ? 'checked' : ''} /><span>Hide titles in my library</span></label></div></div>
                        ${state.notice ? `<div class="je-notice${state.noticeType === 'error' ? ' is-error' : ''}" role="status">${escapeHtml(state.notice)}</div>` : ''}
                        ${state.error ? `<div class="je-error" role="alert"><span>Couldn’t load this section.</span> ${escapeHtml(state.error)} <button type="button" data-action="retry">Try again</button></div>` : ''}
                        <div class="je-results">${renderResults()}</div>
                    </section>
                    <footer class="je-footer">
                        <div class="je-credits"><span>Anime catalog by <a href="https://anilist.co" target="_blank" rel="noopener noreferrer">AniList</a></span><span class="je-credit-separator">·</span><span>Movie catalog by <a href="https://www.themoviedb.org" target="_blank" rel="noopener noreferrer">TMDB</a></span></div>
                        <p class="je-tmdb-notice">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
                        <a class="je-tmdb-logo-link" href="https://www.themoviedb.org" target="_blank" rel="noopener noreferrer" aria-label="Visit TMDB"><img src="${escapeHtml(PLUGIN.tmdbLogoDataUri || '')}" alt="The Movie Database (TMDB)" loading="lazy" /></a>
                    </footer>
                </main>
            </section>`;
        const panel = shell.querySelector('.je-panel');
        if (panel) panel.scrollTop = previousScrollTop;
    };

    const createUi = () => {
        if (!document.body || document.getElementById('jf-genre-explorer-root')) return;
        const button = document.createElement('button');
        button.id = 'jf-genre-explorer-fab';
        button.type = 'button';
        button.className = 'jf-genre-explorer-fab';
        button.setAttribute('aria-label', 'Open Genre Explorer');
        button.innerHTML = '<span aria-hidden="true">✦</span><span>Explore genres</span>';
        button.addEventListener('click', openExplorer);
        document.body.appendChild(button);

        shell = document.createElement('div');
        shell.id = 'jf-genre-explorer-root';
        shell.className = 'jf-genre-explorer-root';
        shell.hidden = true;
        shell.addEventListener('click', onClick);
        shell.addEventListener('change', onChange);
        shell.addEventListener('input', onInput);
        shell.addEventListener('keydown', onKeyDown);
        document.body.appendChild(shell);
        const observer = new MutationObserver(() => addLegacyDrawerLink());
        observer.observe(document.body, { childList: true, subtree: true });
        addLegacyDrawerLink();
    };

    const addLegacyDrawerLink = () => {
        const drawer = document.querySelector('.mainDrawer-scrollContainer');
        if (!drawer || drawer.querySelector('[data-jf-genre-explorer-link]')) return;
        const link = document.createElement('button');
        link.type = 'button';
        link.className = 'navMenuOption emby-button';
        link.setAttribute('data-jf-genre-explorer-link', 'true');
        link.innerHTML = '<span class="material-icons navMenuOptionIcon" aria-hidden="true">auto_awesome</span><span>Genre Explorer</span>';
        link.addEventListener('click', openExplorer);
        drawer.appendChild(link);
    };

    const openExplorer = async () => {
        if (PLUGIN.autoCloseOnPlayback !== false && isPlaybackSurfaceOpen()) return;
        if (!shell) createUi();
        if (!shell) return;
        shell.querySelector('.je-panel')?.scrollTo(0, 0);
        state.open = true;
        state.error = '';
        document.body.classList.add('jf-genre-explorer-open');
        render();
        const api = getApi();
        if (!api || !getUserId()) {
            state.error = 'Sign in to Jellyfin first, then open Genre Explorer again.';
            render();
            return;
        }
        render();
        searchMovieTags(state.filterQuery);
        loadFacets();
        if (state.view === 'browse') loadResults(false);
        const search = shell.querySelector('#je-filter-search');
        search?.focus({ preventScroll: true });
    };

    const closeExplorer = () => {
        state.open = false;
        state.loadingResults = false;
        state.lastRequest++;
        document.body.classList.remove('jf-genre-explorer-open');
        render();
        document.getElementById('jf-genre-explorer-fab')?.focus({ preventScroll: true });
    };

    const toggleFacet = async (facet) => {
        const index = state.facets.findIndex(selected =>
            selected.type === facet.type && normalizeTitle(selected.name) === normalizeTitle(facet.name));
        state.facets = index >= 0
            ? state.facets.filter((_, selectedIndex) => selectedIndex !== index)
            : [...state.facets, facet];
        state.lastRequest++;
        state.loadingResults = false;
        state.previewOpen.clear();
        state.view = 'browse';
        state.page = 1;
        state.results = [];
        state.hasMore = false;
        state.error = '';
        await loadResults(false);
    };

    const changeMode = async (mode) => {
        if (state.mode === mode) return;
        state.lastRequest++;
        state.loadingResults = false;
        state.previewOpen.clear();
        state.mode = mode;
        state.view = 'browse';
        state.facets = [];
        state.filterQuery = '';
        state.movieTags = [];
        state.loadingMovieTags = false;
        state.movieTagError = '';
        state.results = [];
        state.error = '';
        state.page = 1;
        state.hasMore = false;
        searchMovieTags('');
        await loadFacets();
        await loadResults(false);
    };

    const onClick = async (event) => {
        const target = event.target.closest('[data-action]');
        if (!target) return;
        const action = target.dataset.action;
        if (action === 'backdrop' || action === 'close') return closeExplorer();
        if (action === 'home') {
            event.preventDefault();
            state.lastRequest++;
            state.loadingResults = false;
            state.facets = [];
            state.results = [];
            state.filterQuery = '';
            state.view = 'browse';
            state.page = 1;
            state.hasMore = false;
            searchMovieTags('');
            return loadResults(false);
        }
        if (action === 'mode') return changeMode(target.dataset.mode);
        if (action === 'view') {
            state.view = target.dataset.view;
            return render();
        }
        if (action === 'facet') {
            const facet = { name: target.dataset.name, type: target.dataset.type };
            if (target.dataset.id) facet.id = target.dataset.id;
            return toggleFacet(facet);
        }
        if (action === 'clear-search') {
            state.filterQuery = '';
            searchMovieTags('');
            render();
            shell.querySelector('#je-filter-search')?.focus({ preventScroll: true });
            return;
        }
        if (action === 'clear-facets') {
            state.lastRequest++;
            state.loadingResults = false;
            state.facets = [];
            state.view = 'browse';
            state.page = 1;
            state.results = [];
            state.hasMore = false;
            return loadResults(false);
        }
        if (action === 'load-more') {
            state.page++;
            return loadResults(true);
        }
        if (action === 'toggle-preview') {
            const key = `${target.dataset.provider}:${target.dataset.id}`;
            state.previewOpen.clear();
            if (!target.closest('.je-card')?.classList.contains('is-preview-open')) state.previewOpen.add(key);
            render();
            [...shell.querySelectorAll('[data-action="toggle-preview"]')]
                .find(button => button.dataset.provider === target.dataset.provider && button.dataset.id === target.dataset.id)
                ?.focus({ preventScroll: true });
            return;
        }
        if (action === 'retry') {
            await loadFacets();
            return loadResults(false);
        }
        if (action === 'watchlist') {
            const source = state.view === 'watchlist' ? readWatchlist() : state.results;
            const result = source.find(item => item.provider === target.dataset.provider && String(item.id) === target.dataset.id);
            if (result) await addToWantToWatch(result);
            return;
        }
        if (action === 'watchlist-remove') {
            const result = readWatchlist().find(item => item.provider === target.dataset.provider && String(item.id) === target.dataset.id);
            if (result) {
                removeFromWatchlist(result);
                showNotice('Removed from Want to Watch. The Jellyfin item, if already added, stays in your library.');
            }
            return;
        }
        if (action === 'open-library') {
            const api = getApi();
            const serverId = api && typeof api.serverId === 'function' ? api.serverId() : '';
            closeExplorer();
            window.location.hash = `#/details?id=${encodeURIComponent(target.dataset.itemId)}${serverId ? `&serverId=${encodeURIComponent(serverId)}` : ''}`;
        }
    };

    const onChange = async (event) => {
        const action = event.target.dataset.action;
        if (action === 'hide-owned') {
            state.hideOwned = event.target.checked;
            if (state.hideOwned && !state.libraryLoaded) {
                state.libraryError = '';
                state.checkingLibrary = true;
                render();
                loadLibrary().then(() => {
                    state.checkingLibrary = false;
                    state.libraryError = '';
                    state.results = state.results.map(result => ({ ...result, ownedItem: findLibraryMatch(result) }));
                    render();
                }).catch(error => {
                    state.checkingLibrary = false;
                    state.libraryError = error.message || 'Could not check your Jellyfin library.';
                    render();
                });
                return;
            }
            return render();
        }
        if (action === 'sort') {
            state.sort = event.target.value;
            if (state.view === 'browse') {
                state.lastRequest++;
                state.loadingResults = false;
                state.page = 1;
                await loadResults(false);
            }
        }
    };

    const onInput = (event) => {
        if (event.target.id !== 'je-filter-search') return;
        const caret = event.target.selectionStart;
        state.filterQuery = event.target.value;
        searchMovieTags(state.filterQuery);
        render();
        const nextInput = shell.querySelector('#je-filter-search');
        nextInput?.focus({ preventScroll: true });
        nextInput?.setSelectionRange(caret, caret);
    };

    const onKeyDown = (event) => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            closeExplorer();
        }
        if (event.target.id === 'je-filter-search' && event.key === 'Enter') {
            event.preventDefault();
            const candidates = [...visibleFacets('genre'), ...visibleFacets('tag')];
            const first = candidates.find(facet => !isFacetSelected(facet));
            if (first) toggleFacet(first);
        }
        if (event.key === 'Tab') {
            const focusable = [...shell.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]')]
                .filter(element => element.offsetParent !== null);
            if (!focusable.length) return;
            if (event.shiftKey && document.activeElement === focusable[0]) {
                event.preventDefault();
                focusable.at(-1).focus();
            } else if (!event.shiftKey && document.activeElement === focusable.at(-1)) {
                event.preventDefault();
                focusable[0].focus();
            }
        }
    };

    const isPlaybackSurfaceOpen = () => {
        const path = window.location.hash.replace(/^#!?/, '').split('?')[0].toLowerCase();
        return path === '/video' || path.startsWith('/video/');
    };

    const syncPlaybackVisibility = () => {
        const playerOpen = isPlaybackSurfaceOpen();
        const mediaPlaying = [...document.querySelectorAll('video, audio')]
            .some(media => !media.paused && !media.ended);
        const shouldHide = PLUGIN.autoCloseOnPlayback !== false && (playerOpen || mediaPlaying);
        const launcher = document.getElementById('jf-genre-explorer-fab');
        if (launcher) launcher.hidden = shouldHide;
        if (shouldHide && state.open) closeExplorer();
    };

    const boot = () => {
        createUi();
        const updatePlaybackUi = (event) => {
            const target = event.target;
            const isMediaElement = typeof HTMLMediaElement !== 'undefined' && target instanceof HTMLMediaElement;
            if (isMediaElement && (event.type === 'play' || event.type === 'playing')
                && PLUGIN.autoCloseOnPlayback !== false && state.open) closeExplorer();
            syncPlaybackVisibility();
        };
        document.addEventListener('play', updatePlaybackUi, true);
        document.addEventListener('playing', updatePlaybackUi, true);
        document.addEventListener('pause', updatePlaybackUi, true);
        document.addEventListener('ended', updatePlaybackUi, true);
        window.addEventListener('hashchange', () => {
            if (state.open && (!isPlaybackSurfaceOpen() || PLUGIN.autoCloseOnPlayback !== false)) closeExplorer();
            syncPlaybackVisibility();
        });
        window.addEventListener('jf-genre-explorer-open', openExplorer);
        syncPlaybackVisibility();
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
})();

