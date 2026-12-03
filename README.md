# Genre Explorer

![Genre Explorer wordmark](assets/genre-explorer-wordmark.png)

This repository distributes the Jellyfin Genre Explorer plugin for Jellyfin Server 12.1 and 12.4.

The 1.4.0 release speeds up Gelato imports with a smaller result page and a faster alternate-title fallback. Its playback setting now hides the floating Genre Explorer button while the Jellyfin player is open. The 1.5.0 release preserves your scroll position when loading more picks. Version 1.6.0 adds a details preview when you hover over a title card, with an info button for touch screens. Version 1.7.0 refreshes the Genre Explorer screen and adds unified search with multi-select genres and story tags. Version 1.7.1 gives Gelato longer to finish adding a title and confirms the item appears in Jellyfin before marking it imported.

## Add it to Jellyfin

In Jellyfin Dashboard, open **Plugins → Repositories**, add this URL, then install **Genre Explorer** from the catalog:

`https://raw.githubusercontent.com/billnyetsg98-glitch/jellyfin-genre-explorer/main/manifest.json`

Requires File Transformation 3.0.3.0 built for the same Jellyfin server version. After installation, configure accent colors, card size, playback behavior, and the TMDB key in **Dashboard → Plugins → Genre Explorer**. The TMDB key is intentionally not included in this public repository.

The server must have internet access to download the manifest and the matching package. Releases are included under `releases/`.

