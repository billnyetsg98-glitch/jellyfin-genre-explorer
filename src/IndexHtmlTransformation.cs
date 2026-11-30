using System.Reflection;
using System.Text.Json;

namespace Jellyfin.Plugin.GenreExplorer;

/// <summary>
/// File Transformation callback that adds Genre Explorer to jellyfin-web.
/// </summary>
public static class IndexHtmlTransformation
{
    private const string StyleMarker = "id=\"jf-genre-explorer-style\"";
    private const string ScriptMarker = "id=\"jf-genre-explorer-script\"";

    /// <summary>
    /// Adds the plugin UI and its current settings to the served Jellyfin web entry page.
    /// </summary>
    public static string Apply(PatchRequestPayload payload)
    {
        if (string.IsNullOrWhiteSpace(payload.Contents))
        {
            return payload.Contents;
        }

        string html = payload.Contents;
        Assembly assembly = typeof(IndexHtmlTransformation).Assembly;
        string css = ReadResource(assembly, "Jellyfin.Plugin.GenreExplorer.Web.genre-explorer.css");
        string javascript = ReadResource(assembly, "Jellyfin.Plugin.GenreExplorer.Web.genre-explorer.js");
        string logo = ReadResource(assembly, "Jellyfin.Plugin.GenreExplorer.Web.tmdb-logo.svg");
        string logoDataUri = "data:image/svg+xml;base64," + Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(logo));
        string settings = Plugin.Instance?.BuildClientConfiguration(logoDataUri) ?? "{}";

        if (!html.Contains(StyleMarker, StringComparison.Ordinal))
        {
            string styleTag = $"<style {StyleMarker}>{css}</style>";
            html = InsertBefore(html, "</head>", styleTag);
        }

        if (!html.Contains(ScriptMarker, StringComparison.Ordinal))
        {
            string configTag = $"<script>window.__jfGenreExplorerConfig={settings};</script>";
            string scriptTag = $"<script {ScriptMarker}>{javascript}</script>";
            html = InsertBefore(html, "</body>", configTag + scriptTag);
        }

        return html;
    }

    private static string InsertBefore(string html, string closingTag, string content)
    {
        int index = html.LastIndexOf(closingTag, StringComparison.OrdinalIgnoreCase);
        return index >= 0
            ? html.Insert(index, content)
            : html + content;
    }

    private static string ReadResource(Assembly assembly, string resourceName)
    {
        using Stream stream = assembly.GetManifestResourceStream(resourceName)
            ?? throw new InvalidOperationException($"Missing embedded resource {resourceName}.");
        using StreamReader reader = new(stream);
        return reader.ReadToEnd();
    }
}

/// <summary>
/// The payload shape used by File Transformation callbacks.
/// </summary>
public sealed class PatchRequestPayload
{
    /// <summary>
    /// Gets or sets the source HTML.
    /// </summary>
    public string Contents { get; set; } = string.Empty;
}

