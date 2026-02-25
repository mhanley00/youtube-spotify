# YouTube ↔ Spotify Link Copier (Chrome Extension)

A small **Manifest V3** Chrome extension that:

- On **YouTube** video pages, adds a button to **copy the matching Spotify track link**
- On **YouTube Music** (`music.youtube.com`) watch pages, adds a button to **copy the matching Spotify track link**
- On **Spotify Web Player**, adds a button to **copy the matching YouTube link**

It uses the public resolver API at `https://api.song.link` where possible. If a YouTube URL can’t be resolved directly, it falls back to opening an **inactive** Spotify search tab, extracting the **best matching** track link (song title + artist), and closing the tab.

## Install (Load Unpacked)

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select the `extension/` folder in this repo

## Use

- **YouTube**: open a video (e.g. `youtube.com/watch?...`) and click **Copy Spotify link**
- **Spotify**: open `open.spotify.com`, play a track, and click **Copy YouTube link**

If there’s no direct match, the extension copies a **search link** as a fallback.

## Permissions

- **clipboardWrite**: copy the resolved URL when you click the button
- **tabs**: used only to open/close an inactive Spotify search tab when YouTube → Spotify can’t be resolved via `api.song.link`

## Privacy / Network

When you click the button, the extension may:

- Send the current track/video URL to `api.song.link` to resolve the corresponding link on the other service
- Open `open.spotify.com/search/...` in an inactive tab (YouTube → Spotify fallback)

