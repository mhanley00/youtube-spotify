const ROOT_ID = "ytsp-linker-spotify-root";

function toAbsoluteSpotifyUrl(href) {
  if (!href) return undefined;
  if (href.startsWith("http://") || href.startsWith("https://")) return href;
  if (!href.startsWith("/")) return undefined;
  return `https://open.spotify.com${href}`;
}

function getNowPlayingBarRoot() {
  return document.querySelector('[data-testid="now-playing-bar"]') || document.querySelector("footer") || null;
}

function getNowPlaying() {
  const root = getNowPlayingBarRoot();
  if (!root) return { trackUrl: undefined, trackTitle: undefined, artists: "" };

  const trackLinkEl =
    root.querySelector('[data-testid="nowplaying-track-link"]') ||
    root.querySelector('a[href^="/track/"]');

  const href = trackLinkEl?.getAttribute?.("href") ?? trackLinkEl?.href;
  const trackUrl = toAbsoluteSpotifyUrl(typeof href === "string" ? href : undefined);
  const trackTitle = trackLinkEl?.textContent?.trim() || undefined;

  const artistNames = Array.from(
    root.querySelectorAll('[data-testid="nowplaying-artist"] a, a[href^="/artist/"]')
  )
    .map((a) => a.textContent?.trim())
    .filter(Boolean);

  const artists = Array.from(new Set(artistNames)).join(", ");
  return { trackUrl, trackTitle, artists };
}

function youtubeSearchUrl(query) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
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

function ensureUi() {
  const existing = document.getElementById(ROOT_ID);
  if (existing) return existing;

  const root = document.createElement("div");
  root.id = ROOT_ID;
  root.className = "ytsp-linker-root";
  root.style.top = "16px";
  root.style.bottom = "unset";

  const card = document.createElement("div");
  card.className = "ytsp-linker-card";

  const title = document.createElement("div");
  title.className = "ytsp-linker-title";
  title.textContent = "Spotify → YouTube";

  const row = document.createElement("div");
  row.className = "ytsp-linker-row";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "ytsp-linker-btn";
  button.textContent = "Copy YouTube link";

  const status = document.createElement("div");
  status.className = "ytsp-linker-status";
  status.textContent = "Play a track to enable.";

  row.appendChild(button);
  card.appendChild(title);
  card.appendChild(row);
  card.appendChild(status);
  root.appendChild(card);

  button.addEventListener("click", async () => {
    button.disabled = true;

    try {
      const { trackUrl, trackTitle, artists } = getNowPlaying();
      if (!trackUrl) {
        status.textContent = "No currently-playing track detected. Start playing a song, then try again.";
        return;
      }

      status.textContent = "Finding the matching YouTube link…";
      const resolved = await songlinkResolve(trackUrl);
      const youtubeUrl = resolved?.ok ? resolved?.links?.youtube || resolved?.links?.youtubeMusic : undefined;

      if (typeof youtubeUrl === "string" && youtubeUrl) {
        const ok = await copyText(youtubeUrl);
        status.textContent = ok ? "Copied YouTube link." : "Found YouTube link, but copy failed.";
        return;
      }

      const query = [artists, trackTitle].filter(Boolean).join(" ");
      const fallback = youtubeSearchUrl(query || trackUrl);
      const ok = await copyText(fallback);
      status.textContent = ok
        ? "No direct match found; copied a YouTube search link instead."
        : "No direct match found, and copy failed.";
    } finally {
      button.disabled = false;
    }
  });

  document.documentElement.appendChild(root);
  return root;
}

function updateStatusHint() {
  const ui = ensureUi();
  const status = ui.querySelector(".ytsp-linker-status");
  if (!status) return;

  const { trackUrl, trackTitle, artists } = getNowPlaying();
  if (!trackUrl) {
    status.textContent = "Play a track to enable.";
    return;
  }

  const label = [artists, trackTitle].filter(Boolean).join(" — ").trim();
  status.textContent = label ? `Ready: ${label}` : "Ready: track detected.";
}

ensureUi();
updateStatusHint();

setInterval(updateStatusHint, 1500);

function isSpotifySearchPage() {
  const segments = location.pathname.split("/").filter(Boolean);
  return segments.includes("search");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function canonicalTrackUrlFromHref(href) {
  const abs = typeof href === "string" ? toAbsoluteSpotifyUrl(href) : undefined;
  if (!abs) return undefined;

  try {
    const url = new URL(abs);
    const match = url.pathname.match(/\/track\/([A-Za-z0-9]{22})/);
    if (!match) return undefined;
    return `https://open.spotify.com/track/${match[1]}`;
  } catch {
    return undefined;
  }
}

function tokenSet(normText) {
  return new Set(String(normText).split(" ").filter(Boolean));
}

function overlapFraction(expectedTokens, candidateTokens) {
  if (!expectedTokens.size) return 0;
  let hit = 0;
  for (const t of expectedTokens) {
    if (candidateTokens.has(t)) hit++;
  }
  return hit / expectedTokens.size;
}

function collectTrackCandidates() {
  const main = document.querySelector("main");
  if (!main) return [];

  /** @type {{trackUrl: string, title: string, artists: string}[]} */
  const candidates = [];
  const seen = new Set();

  const rows = Array.from(main.querySelectorAll('[data-testid="tracklist-row"], div[role="row"]'));
  for (const row of rows) {
    const trackLink = row.querySelector('a[href*="/track/"]');
    const href = trackLink?.getAttribute?.("href") ?? trackLink?.href;
    const trackUrl = canonicalTrackUrlFromHref(typeof href === "string" ? href : undefined);
    if (!trackUrl || seen.has(trackUrl)) continue;

    const title = trackLink?.textContent?.trim() || "";
    const artistNames = Array.from(row.querySelectorAll('a[href^="/artist/"]'))
      .map((a) => a.textContent?.trim())
      .filter(Boolean);
    const artists = Array.from(new Set(artistNames)).join(", ");

    seen.add(trackUrl);
    candidates.push({ trackUrl, title, artists });
  }

  if (candidates.length) return candidates;

  const links = Array.from(main.querySelectorAll('a[href*="/track/"]'));
  for (const a of links) {
    const href = a.getAttribute("href") ?? a.href;
    const trackUrl = canonicalTrackUrlFromHref(typeof href === "string" ? href : undefined);
    if (!trackUrl || seen.has(trackUrl)) continue;

    const row = a.closest('[data-testid="tracklist-row"]') || a.closest('[role="row"]') || a.parentElement;
    const title = a.textContent?.trim() || "";
    const artistNames = row
      ? Array.from(row.querySelectorAll('a[href^="/artist/"]'))
          .map((x) => x.textContent?.trim())
          .filter(Boolean)
      : [];
    const artists = Array.from(new Set(artistNames)).join(", ");

    seen.add(trackUrl);
    candidates.push({ trackUrl, title, artists });
  }

  return candidates;
}

function scoreCandidate(candidate, expectedTitle, expectedArtist) {
  const titleNorm = normalizeText(candidate.title);
  const artistsNorm = normalizeText(candidate.artists);
  const expectedTitleNorm = normalizeText(expectedTitle);
  const expectedArtistNorm = normalizeText(expectedArtist);

  let score = 0;

  if (expectedTitleNorm) {
    if (titleNorm === expectedTitleNorm) score += 140;
    if (titleNorm.includes(expectedTitleNorm) || expectedTitleNorm.includes(titleNorm)) score += 110;

    const eTokens = tokenSet(expectedTitleNorm);
    const cTokens = tokenSet(titleNorm);
    score += overlapFraction(eTokens, cTokens) * 80;
  }

  if (expectedArtistNorm) {
    if (artistsNorm.includes(expectedArtistNorm) || expectedArtistNorm.includes(artistsNorm)) score += 60;

    const eTokens = tokenSet(expectedArtistNorm);
    const cTokens = tokenSet(artistsNorm);
    score += overlapFraction(eTokens, cTokens) * 40;
  }

  // Common bad match when only the artist is used.
  if (titleNorm.includes("youtube") && !expectedTitleNorm.includes("youtube")) score -= 40;

  return score;
}

async function waitForBestSearchResultTrackUrl(expectedTitle, expectedArtist, timeoutMs) {
  const start = Date.now();
  const maxMs = typeof timeoutMs === "number" ? timeoutMs : 10000;

  const expectedTitleNorm = normalizeText(expectedTitle);
  let bestUrl;
  let bestScore = -Infinity;

  while (Date.now() - start < maxMs) {
    const candidates = collectTrackCandidates();
    if (candidates.length) {
      for (const cand of candidates) {
        const score = scoreCandidate(cand, expectedTitle, expectedArtist);
        if (score > bestScore) {
          bestScore = score;
          bestUrl = cand.trackUrl;
        }
      }

      // If we have the song title, wait for a strong title match to appear.
      const strongEnough = expectedTitleNorm ? bestScore >= 140 : bestScore >= 40;
      if (bestUrl && strongEnough) return bestUrl;
    }
    await sleep(250);
  }

  return bestUrl;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "SPOTIFY_SEARCH_EXTRACT_FIRST_TRACK") {
    if (!isSpotifySearchPage()) {
      sendResponse({ ok: false, error: "Not on /search" });
      return;
    }

    const expectedTitle = typeof message.expectedTitle === "string" ? message.expectedTitle : undefined;
    const expectedArtist = typeof message.expectedArtist === "string" ? message.expectedArtist : undefined;

    waitForBestSearchResultTrackUrl(expectedTitle, expectedArtist, 10000)
      .then((trackUrl) => sendResponse({ ok: true, trackUrl }))
      .catch((err) => sendResponse({ ok: false, error: err?.message ?? String(err) }));

    return true;
  }
});

