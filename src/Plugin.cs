using System.Reflection;
using System.Runtime.Loader;
using System.Text.Json;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.GenreExplorer;

/// <summary>
/// Jellyfin server plugin that injects Genre Explorer into jellyfin-web.
/// </summary>
public sealed class Plugin : BasePlugin<PluginConfiguration>, IHasWebPages
{
    private static readonly Guid s_pluginId = Guid.Parse("bd40218d-919d-4a90-94f3-b8d4f8df7dd3");
    private static readonly Guid s_transformationId = Guid.Parse("87db9202-6dce-4909-9de8-dd94ee8ebf67");
    private static int s_registrationAttempted;

    /// <summary>
    /// Initializes a new instance of the <see cref="Plugin"/> class.
    /// </summary>
    public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer)
        : base(applicationPaths, xmlSerializer)
    {
        Instance = this;
        AppDomain.CurrentDomain.AssemblyLoad += OnAssemblyLoad;
        TryRegisterTransformation();
    }

    /// <summary>
    /// Gets the active plugin instance.
    /// </summary>
    public static Plugin? Instance { get; private set; }

    /// <inheritdoc />
    public override string Name => "Genre Explorer";

    /// <inheritdoc />
    public override Guid Id => s_pluginId;

    /// <inheritdoc />
    public IEnumerable<PluginPageInfo> GetPages()
    {
        yield return new PluginPageInfo
        {
            Name = Name,
            DisplayName = Name,
            EmbeddedResourcePath = "Jellyfin.Plugin.GenreExplorer.Configuration.configPage.html"
        };
    }

    private static void OnAssemblyLoad(object? sender, AssemblyLoadEventArgs args)
    {
        if (args.LoadedAssembly.GetName().Name?.Contains("FileTransformation", StringComparison.OrdinalIgnoreCase) == true)
        {
            TryRegisterTransformation();
        }
    }

    private static void TryRegisterTransformation()
    {
        if (Interlocked.CompareExchange(ref s_registrationAttempted, 1, 0) != 0)
        {
            return;
        }

        try
        {
            Assembly? fileTransformationAssembly = AssemblyLoadContext.All
                .SelectMany(loadContext => loadContext.Assemblies)
                .FirstOrDefault(assembly => assembly.GetName().Name?.Equals(
                    "Jellyfin.Plugin.FileTransformation", StringComparison.OrdinalIgnoreCase) == true);

            Type? pluginInterfaceType = fileTransformationAssembly?.GetType(
                "Jellyfin.Plugin.FileTransformation.PluginInterface");
            MethodInfo? registerMethod = pluginInterfaceType?.GetMethod(
                "RegisterTransformation",
                BindingFlags.Public | BindingFlags.Static);

            if (registerMethod is null)
            {
                Interlocked.Exchange(ref s_registrationAttempted, 0);
                return;
            }

            JObject payload = new()
            {
                ["id"] = s_transformationId,
                ["fileNamePattern"] = @"index\.html$",
                ["callbackAssembly"] = typeof(Plugin).Assembly.FullName,
                ["callbackClass"] = typeof(IndexHtmlTransformation).FullName,
                ["callbackMethod"] = nameof(IndexHtmlTransformation.Apply)
            };

            registerMethod.Invoke(null, [payload]);
        }
        catch
        {
            // Keep Jellyfin startup safe if File Transformation is absent or changes its API.
            Interlocked.Exchange(ref s_registrationAttempted, 0);
        }
    }

    internal string BuildClientConfiguration(string tmdbLogoDataUri)
    {
        return JsonSerializer.Serialize(new
        {
            tmdbApiKey = Configuration.TmdbApiKey,
            hideOwnedByDefault = Configuration.HideOwnedByDefault,
            theme = Configuration.Theme,
            customAccentColor = Configuration.CustomAccentColor,
            cardDensity = Configuration.CardDensity,
            autoCloseOnPlayback = Configuration.AutoCloseOnPlayback,
            tmdbLogoDataUri
        });
    }
}

