using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.GenreExplorer;

/// <summary>
/// Settings for Genre Explorer.
/// </summary>
public sealed class PluginConfiguration : BasePluginConfiguration
{
    /// <summary>
    /// Gets or sets the TMDB API key used for the movie catalog.
    /// </summary>
    public string TmdbApiKey { get; set; } = string.Empty;

    /// <summary>
    /// Gets or sets whether to hide catalog results already present in Jellyfin.
    /// </summary>
    public bool HideOwnedByDefault { get; set; } = true;

    /// <summary>
    /// Gets or sets the accent theme used by Genre Explorer.
    /// </summary>
    public string Theme { get; set; } = "blue";

    /// <summary>
    /// Gets or sets the custom accent color as a six-digit HTML color.
    /// </summary>
    public string CustomAccentColor { get; set; } = "#2384ff";

    /// <summary>
    /// Gets or sets the result card density.
    /// </summary>
    public string CardDensity { get; set; } = "comfortable";

    /// <summary>
    /// Gets or sets whether the overlay closes when playback begins.
    /// </summary>
    public bool AutoCloseOnPlayback { get; set; } = true;
}

