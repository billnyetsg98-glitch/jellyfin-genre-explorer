# Genre Explorer plugin repository

This repository distributes the Jellyfin Genre Explorer plugin for Jellyfin Server 12.1 and 12.4.

## Add it to Jellyfin

In Jellyfin Dashboard, open **Plugins → Repositories**, add this URL, then install **Genre Explorer** from the catalog:

`https://raw.githubusercontent.com/billnyetsg98-glitch/jellyfin-genre-explorer/main/manifest.json`

Requires File Transformation 3.0.3.0 built for the same Jellyfin server version. After installation, configure accent colors, card size, playback behavior, and the TMDB key in **Dashboard → Plugins → Genre Explorer**. The TMDB key is intentionally not included in this public repository.

The server must have internet access to download the manifest and the matching package. Releases are included under `releases/`.

