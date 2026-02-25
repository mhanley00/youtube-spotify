const ROOT_ID = "ytsp-linker-youtube-root";

function isVideoLikePage() {
  if (location.pathname === "/watch") return Boolean(new URLSearchParams(location.search).get("v"));
  if (location.pathname.startsWith("/shorts/")) return true;
  return false;
}

function getCanonicalUrl() {
  const canonical = document.querySelector('link[rel="canonical"]')?.href;
  if (typeof canonical === "string" && canonical.startsWith("http")) return canonical;
  return location.href;
}

function getVideoTitleForFallback() {
  const titleEl =
    document.querySelector("ytd-watch-metadata h1 yt-formatted-string") ||
    document.querySelector("ytd-watch-metadata h1") ||
    document.querySelector("h1.ytd-watch-metadata yt-formatted-string") ||
    document.querySelector("h1.title yt-formatted-string") ||
    document.querySelector("#title h1 yt-formatted-string") ||
    document.querySelector("#title h1") ||
    null;

  const pageTitle = titleEl?.textContent?.trim();
  if (pageTitle) return pageTitle;

  const ogTitle = document.querySelector('meta[property="og:title"]')?.content;
  const raw = typeof ogTitle === "string" && ogTitle.trim() ? ogTitle : document.title;
  return raw.replace(/\s*-\s*YouTube(?:\s+Music)?\s*$/, "").trim();
}

function getChannelName() {
  const el =
    document.querySelector("#text-container.ytd-channel-name a") ||
    document.querySelector("#channel-name #text a") ||
    document.querySelector("ytd-channel-name a");
  const name = el?.textContent?.trim();
  if (name) return name;

  const author = document.querySelector('meta[name="author"]')?.content?.trim();
  return author || undefined;
}

function cleanQuery(raw) {
  return String(raw)
    .replace(/[\[\(].*?[\]\)]/g, " ")
    .replace(/\b(official|music|video|lyrics?|audio|hd|4k|mv)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeText(raw) {
  return String(raw ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getMediaSessionMetadata() {
  try {
    const md = navigator.mediaSession?.metadata;
    const title = md?.title?.trim();
    const artist = md?.artist?.trim();
    return {
      title: title || undefined,
      artist: artist || undefined
    };
  } catch {
    return { title: undefined, artist: undefined };
  }
}

function getYtmusicPlayerMetadata() {
  try {
    if (location.hostname !== "music.youtube.com") return { title: undefined, artist: undefined };

    const titleEl =
      document.querySelector(".middle-controls yt-formatted-string.title") ||
      document.querySelector(".middle-controls yt-formatted-string[title]") ||
      document.querySelector("ytmusic-player-bar .middle-controls yt-formatted-string.title") ||
      document.querySelector("ytmusic-player-bar .middle-controls yt-formatted-string[title]") ||
      null;

    const title =
      titleEl?.getAttribute?.("title")?.trim() ||
      titleEl?.title?.trim?.() ||
      titleEl?.textContent?.trim() ||
      undefined;

    const artistEl =
      document.querySelector(".middle-controls a.yt-simple-endpoint.style-scope") ||
      document.querySelector("ytmusic-player-bar .middle-controls a.yt-simple-endpoint") ||
      document.querySelector("ytmusic-player-bar .byline a") ||
      null;
    const artist = artistEl?.textContent?.trim() || undefined;

    return { title, artist };
  } catch {
    return { title: undefined, artist: undefined };
  }
}

function deriveSpotifySearchInputs(videoTitle, channelName) {
  const cleanedTitle = cleanQuery(videoTitle);
  const cleanedChannel = channelName ? cleanQuery(channelName) : "";

  const channelNorm = normalizeText(cleanedChannel);
  const seps = [" - ", " – ", " — ", " | ", " · ", " • "];

  for (const sep of seps) {
    const idx = cleanedTitle.indexOf(sep);
    if (idx <= 0 || idx >= cleanedTitle.length - sep.length) continue;

    const left = cleanedTitle.slice(0, idx).trim();
    const right = cleanedTitle.slice(idx + sep.length).trim();
    if (!left || !right) continue;

    const leftNorm = normalizeText(left);
    const rightNorm = normalizeText(right);

    let expectedArtist;
    let expectedTitle;

    if (channelNorm && (leftNorm.includes(channelNorm) || channelNorm.includes(leftNorm))) {
      expectedArtist = left;
      expectedTitle = right;
    } else if (channelNorm && (rightNorm.includes(channelNorm) || channelNorm.includes(rightNorm))) {
      expectedArtist = right;
      expectedTitle = left;
    } else {
      expectedArtist = left;
      expectedTitle = right;
    }

    const cleanedExpectedTitle = cleanQuery(expectedTitle).replace(/[-–—|]+/g, " ").replace(/\s+/g, " ").trim();
    const cleanedExpectedArtist = cleanQuery(expectedArtist).replace(/[-–—|]+/g, " ").replace(/\s+/g, " ").trim();
    const query =
      [cleanedExpectedTitle, cleanedExpectedArtist].filter(Boolean).join(" ").trim() ||
      cleanedTitle.replace(/[-–—|]+/g, " ").replace(/\s+/g, " ").trim();

    return {
      expectedTitle: cleanedExpectedTitle || undefined,
      expectedArtist: cleanedExpectedArtist || undefined,
      query
    };
  }

  const cleanedExpectedTitle = cleanedTitle.replace(/[-–—|]+/g, " ").replace(/\s+/g, " ").trim();
  const cleanedExpectedArtist = cleanedChannel.replace(/[-–—|]+/g, " ").replace(/\s+/g, " ").trim();
  const query = [cleanedExpectedTitle, cleanedExpectedArtist].filter(Boolean).join(" ").trim() || cleanedExpectedTitle;

  return {
    expectedTitle: cleanedExpectedTitle || undefined,
    expectedArtist: cleanedExpectedArtist || undefined,
    query
  };
}

function spotifySearchUrl(query) {
  return `https://open.spotify.com/search/${encodeURIComponent(query)}`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // ignore
  }

  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "true");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function songlinkResolve(url) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "SONGLINK_RESOLVE", url }, (resp) => {
      const err = chrome.runtime.lastError;
      if (err) resolve({ ok: false, error: err.message });
      else resolve(resp);
    });
  });
}

function spotifySearchFirstTrack({ query, expectedTitle, expectedArtist }) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { type: "SPOTIFY_SEARCH_FIRST_TRACK", query, expectedTitle, expectedArtist },
      (resp) => {
        const err = chrome.runtime.lastError;
        if (err) resolve({ ok: false, error: err.message });
        else resolve(resp);
      }
    );
  });
}

function ensureUi() {
  const existing = document.getElementById(ROOT_ID);
  if (existing) return existing;

  const root = document.createElement("div");
  root.id = ROOT_ID;
  root.className = "ytsp-linker-root";

  const card = document.createElement("div");
  card.className = "ytsp-linker-card";

  const title = document.createElement("div");
  title.className = "ytsp-linker-title";
  title.textContent = "YouTube → Spotify";

  const row = document.createElement("div");
  row.className = "ytsp-linker-row";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "ytsp-linker-btn";
  button.textContent = "Copy Spotify link";

  const status = document.createElement("div");
  status.className = "ytsp-linker-status";
  status.textContent = "Open a video to enable.";

  row.appendChild(button);
  card.appendChild(title);
  card.appendChild(row);
  card.appendChild(status);
  root.appendChild(card);

  button.addEventListener("click", async () => {
    button.disabled = true;

    try {
      const canonicalUrl = getCanonicalUrl();
      status.textContent = "Finding the matching track…";

      const resolved = await songlinkResolve(canonicalUrl);
      const spotifyUrl = resolved?.ok ? resolved?.links?.spotify : undefined;

      if (typeof spotifyUrl === "string" && spotifyUrl) {
        const ok = await copyText(spotifyUrl);
        status.textContent = ok ? "Copied Spotify link." : "Found Spotify link, but copy failed.";
        return;
      }

      const media = getMediaSessionMetadata();
      const ytmusic = getYtmusicPlayerMetadata();
      const title = media.title || ytmusic.title || getVideoTitleForFallback();
      const channel = media.artist || ytmusic.artist || getChannelName();
      const { expectedTitle, expectedArtist, query } = deriveSpotifySearchInputs(title, channel);

      status.textContent = "Searching Spotify…";
      const searchResp = await spotifySearchFirstTrack({ query, expectedTitle, expectedArtist });
      const searchedSpotifyUrl = searchResp?.ok ? searchResp?.spotifyUrl : undefined;

      if (typeof searchedSpotifyUrl === "string" && searchedSpotifyUrl) {
        const ok = await copyText(searchedSpotifyUrl);
        status.textContent = ok ? "Copied Spotify link." : "Found Spotify link, but copy failed.";
        return;
      }

      const fallback = spotifySearchUrl(query);
      const ok = await copyText(fallback);
      status.textContent = ok
        ? "Couldn’t auto-match; copied a Spotify search link instead."
        : "Couldn’t auto-match, and copy failed.";
    } finally {
      button.disabled = false;
    }
  });

  document.documentElement.appendChild(root);
  return root;
}

function updateVisibility() {
  const ui = ensureUi();
  ui.style.display = isVideoLikePage() ? "block" : "none";

  const status = ui.querySelector(".ytsp-linker-status");
  if (status && isVideoLikePage()) status.textContent = "Click to copy the Spotify link for this video.";
  if (status && !isVideoLikePage()) status.textContent = "Open a video to enable.";
}

let lastHref = location.href;
updateVisibility();

setInterval(() => {
  if (location.href !== lastHref) {
    lastHref = location.href;
    updateVisibility();
  }
}, 800);

document.addEventListener("yt-navigate-finish", () => {
  lastHref = location.href;
  updateVisibility();
});

