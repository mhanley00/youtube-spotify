const SONGLINK_ENDPOINT = "https://api.song.link/v1-alpha.1/links?url=";
const SPOTIFY_SEARCH_EXTRACT_MESSAGE = "SPOTIFY_SEARCH_EXTRACT_FIRST_TRACK";
const SPOTIFY_SEARCH_TAB_TIMEOUT_MS = 15000;
const SPOTIFY_SEARCH_EXTRACT_TIMEOUT_MS = 12000;

/**
 * @param {string} urlString
 * @returns {string}
 */
function normalizeForSonglink(urlString) {
  try {
    const url = new URL(urlString);

    // Spotify tracking params (si, etc) aren't needed.
    if (url.hostname === "open.spotify.com") {
      url.search = "";
      url.hash = "";
      return url.toString();
    }

    // For YouTube, prefer a stable watch URL with just `v`.
    if (["www.youtube.com", "youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname)) {
      if (url.pathname === "/watch") {
        const v = url.searchParams.get("v");
        if (v) {
          const host = url.hostname === "music.youtube.com" ? "music.youtube.com" : "www.youtube.com";
          return `https://${host}/watch?v=${v}`;
        }
      }

      const shortsMatch = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{11})/);
      if (shortsMatch) return `https://www.youtube.com/watch?v=${shortsMatch[1]}`;

      url.search = "";
      url.hash = "";
      return url.toString();
    }

    url.hash = "";
    return url.toString();
  } catch {
    return urlString;
  }
}

/** @type {Map<string, {pageUrl?: string, spotify?: string, youtube?: string, youtubeMusic?: string}>} */
const cache = new Map();
/** @type {Map<string, string>} */
const spotifyQueryCache = new Map();

function spotifySearchPageUrl(query) {
  return `https://open.spotify.com/search/${encodeURIComponent(query)}`;
}

function spotifyQueryCacheKey(query, expectedTitle, expectedArtist) {
  return JSON.stringify({
    query,
    expectedTitle: typeof expectedTitle === "string" ? expectedTitle : "",
    expectedArtist: typeof expectedArtist === "string" ? expectedArtist : ""
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {string} url
 * @returns {Promise<chrome.tabs.Tab>}
 */
function createInactiveTab(url) {
  return new Promise((resolve, reject) => {
    chrome.tabs.create({ url, active: false }, (tab) => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve(tab);
    });
  });
}

/**
 * @param {number} tabId
 * @returns {Promise<void>}
 */
function removeTab(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.remove(tabId, () => resolve());
  });
}

/**
 * @param {number} tabId
 * @param {number} timeoutMs
 * @returns {Promise<void>}
 */
function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Timed out loading Spotify search tab"));
    }, timeoutMs);

    function listener(updatedTabId, changeInfo) {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status !== "complete") return;

      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }

    chrome.tabs.onUpdated.addListener(listener);
  });
}

/**
 * @param {number} tabId
 * @param {any} message
 * @param {{retries?: number, delayMs?: number, timeoutMs?: number}} [opts]
 * @returns {Promise<any>}
 */
async function sendMessageToTabWithRetry(tabId, message, opts) {
  const retries = opts?.retries ?? 18;
  const delayMs = opts?.delayMs ?? 350;
  const timeoutMs = opts?.timeoutMs ?? SPOTIFY_SEARCH_EXTRACT_TIMEOUT_MS;

  const start = Date.now();
  let lastErr;

  for (let attempt = 0; attempt < retries && Date.now() - start < timeoutMs; attempt++) {
    const { resp, errMsg } = await new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, message, (resp) => {
        const err = chrome.runtime.lastError;
        resolve({ resp, errMsg: err?.message });
      });
    });

    if (!errMsg) return resp;
    lastErr = errMsg;

    // Content scripts can lag behind tab "complete". Give it a moment.
    if (errMsg.includes("Receiving end does not exist")) {
      await sleep(delayMs);
      continue;
    }

    throw new Error(errMsg);
  }

  throw new Error(lastErr || "Timed out contacting Spotify search tab");
}

/**
 * Opens an inactive Spotify search tab, extracts the best matching track link, then closes the tab.
 * @param {string} query
 * @param {string | undefined} expectedTitle
 * @param {string | undefined} expectedArtist
 * @returns {Promise<string | undefined>}
 */
async function resolveSpotifyFirstTrackFromQuery(query, expectedTitle, expectedArtist) {
  const key = spotifyQueryCacheKey(query, expectedTitle, expectedArtist);
  const cached = spotifyQueryCache.get(key);
  if (cached) return cached;

  const tab = await createInactiveTab(spotifySearchPageUrl(query));
  const tabId = tab?.id;
  if (typeof tabId !== "number") return undefined;

  try {
    await waitForTabComplete(tabId, SPOTIFY_SEARCH_TAB_TIMEOUT_MS);
    const resp = await sendMessageToTabWithRetry(tabId, {
      type: SPOTIFY_SEARCH_EXTRACT_MESSAGE,
      expectedTitle,
      expectedArtist
    });

    const trackUrl = resp?.ok ? resp?.trackUrl : undefined;
    if (typeof trackUrl === "string" && trackUrl) {
      spotifyQueryCache.set(key, trackUrl);
      return trackUrl;
    }

    return undefined;
  } finally {
    await removeTab(tabId);
  }
}

/**
 * @param {string} inputUrl
 * @returns {Promise<{pageUrl?: string, spotify?: string, youtube?: string, youtubeMusic?: string}>}
 */
async function resolveLinks(inputUrl) {
  const normalizedUrl = normalizeForSonglink(inputUrl);
  const cached = cache.get(normalizedUrl);
  if (cached) return cached;

  const apiUrl = `${SONGLINK_ENDPOINT}${encodeURIComponent(normalizedUrl)}`;
  const resp = await fetch(apiUrl, { method: "GET" });
  if (!resp.ok) {
    throw new Error(`song.link resolve failed: ${resp.status}`);
  }

  /** @type {any} */
  const data = await resp.json();
  const linksByPlatform = data?.linksByPlatform ?? {};

  const resolved = {
    pageUrl: typeof data?.pageUrl === "string" ? data.pageUrl : undefined,
    spotify: typeof linksByPlatform?.spotify?.url === "string" ? linksByPlatform.spotify.url : undefined,
    youtube: typeof linksByPlatform?.youtube?.url === "string" ? linksByPlatform.youtube.url : undefined,
    youtubeMusic:
      typeof linksByPlatform?.youtubeMusic?.url === "string" ? linksByPlatform.youtubeMusic.url : undefined
  };

  cache.set(normalizedUrl, resolved);
  return resolved;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "SONGLINK_RESOLVE") {
    const url = message.url;
    if (typeof url !== "string" || !url) {
      sendResponse({ ok: false, error: "Missing url" });
      return;
    }

    resolveLinks(url)
      .then((links) => sendResponse({ ok: true, links }))
      .catch((err) => sendResponse({ ok: false, error: err?.message ?? String(err) }));

    return true;
  }

  if (message.type === "SPOTIFY_SEARCH_FIRST_TRACK") {
    const query = message.query;
    if (typeof query !== "string" || !query.trim()) {
      sendResponse({ ok: false, error: "Missing query" });
      return;
    }

    const expectedTitle = typeof message.expectedTitle === "string" ? message.expectedTitle.trim() : undefined;
    const expectedArtist = typeof message.expectedArtist === "string" ? message.expectedArtist.trim() : undefined;

    resolveSpotifyFirstTrackFromQuery(query.trim(), expectedTitle, expectedArtist)
      .then((spotifyUrl) => sendResponse({ ok: true, spotifyUrl }))
      .catch((err) => sendResponse({ ok: false, error: err?.message ?? String(err) }));

    return true;
  }
});

