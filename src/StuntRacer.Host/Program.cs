using Microsoft.AspNetCore.StaticFiles;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.Extensions.FileProviders;

var bundle = Environment.GetEnvironmentVariable("STUNT_BUNDLE");
if (string.IsNullOrWhiteSpace(bundle))
{
    bundle = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,
        "../../../../StuntRacer.Browser/bin/Release/net10.0/browser-wasm/AppBundle"));
}
if (!File.Exists(Path.Combine(bundle, "index.html")))
{
    throw new DirectoryNotFoundException(
        $"The playable WASM bundle is missing at {bundle}. Run bash scripts/build.sh first.");
}

var trackCatalog = ExternalTrackCatalog.Load(
    Environment.GetEnvironmentVariable("STUNT_TRACK_CATALOG"),
    Environment.GetEnvironmentVariable("STUNT_AMIGA_PACKAGE"), bundle);
var flightPackagePath = Environment.GetEnvironmentVariable("STUNT_FLIGHT_PACKAGE");
var flightPackage = string.IsNullOrWhiteSpace(flightPackagePath) ? null :
    ExternalSourceData.ReadJson(flightPackagePath, bundle, "fa18-amiga-runtime");
var scenery = WorldSceneryDirectory.Resolve(Environment.GetEnvironmentVariable("STUNT_WORLD_ATLAS"), bundle);
using var worldFlight = scenery?.LoadSeattle();
using var worldAtlas = WorldAtlasCatalog.LoadConfigured(scenery, worldFlight is not null);

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    ContentRootPath = AppContext.BaseDirectory,
    WebRootPath = bundle
});
builder.Services.AddResponseCompression(options =>
{
    options.EnableForHttps = true;
    options.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(
        ["application/wasm", "application/octet-stream"]);
});
var app = builder.Build();
var files = new PhysicalFileProvider(bundle);
var types = new FileExtensionContentTypeProvider();
types.Mappings[".wasm"] = "application/wasm";
types.Mappings[".dat"] = "application/octet-stream";
types.Mappings[".blat"] = "application/octet-stream";
types.Mappings[".symbols"] = "application/octet-stream";

var mount = (Environment.GetEnvironmentVariable("BASE_URL") ?? "").TrimEnd('/');
if (mount.Length > 0 && (!mount.StartsWith('/') || mount.Split('/').Skip(1)
    .Any(segment => segment.Length == 0 || segment is "." or ".." ||
        segment.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not '-' and not '_' and not '.' and not '~'))))
{
    throw new ArgumentException("BASE_URL must be an absolute URL path such as /stunt-car-racer.");
}
var homeUrl = Environment.GetEnvironmentVariable("HOME_URL") ?? "/";
if (!IsValidHomeUrl(homeUrl))
{
    app.Logger.LogWarning("Invalid HOME_URL; the Portal link will use /.");
    homeUrl = "/";
}

app.UseResponseCompression();
app.Use(async (context, next) =>
{
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["Referrer-Policy"] = "same-origin";
    await next();
});
app.Use(async (context, next) =>
{
    if (context.Request.Path == "/healthz")
    {
        await context.Response.WriteAsJsonAsync(new { status = "ready", game = "poly-vector-racer", baseUrl = mount });
        return;
    }
    if (mount.Length > 0)
    {
        if (context.Request.Path == mount)
        {
            context.Response.Redirect(mount + "/" + context.Request.QueryString, permanent: true, preserveMethod: true);
            return;
        }
        if (!context.Request.Path.StartsWithSegments(mount))
        {
            context.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }
    }
    await next();
});
if (mount.Length > 0)
{
    app.UsePathBase(mount);
}
app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files });
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = files,
    ContentTypeProvider = types,
    OnPrepareResponse = context => context.Context.Response.Headers.CacheControl = "no-cache"
});
app.MapGet("/runtime-config.json", (HttpContext context) =>
{
    context.Response.Headers.CacheControl = "no-store";
    return Results.Json(new
    {
        homeUrl,
        sourcePackageAvailable = trackCatalog.DefaultId is not null,
        sourcePackageUrl = trackCatalog.DefaultId is null ? null :
            $"./source-package.json?id={Uri.EscapeDataString(trackCatalog.DefaultId)}",
        flightPackageAvailable = flightPackage is not null,
        flightPackageUrl = flightPackage is null ? null : "./flight-package.json",
        worldFlightUrl = worldFlight is null ? null : "./world-flight/manifest.json",
        worldAtlasUrl = worldAtlas is null ? null : "./world-atlas/manifest.json",
        tracks = trackCatalog.Entries.Select(track => new
        {
            track.Id, track.Name, track.Group, track.Status, track.Reason,
            sourcePackageUrl = track.Status == "available" ? $"./source-package.json?id={Uri.EscapeDataString(track.Id)}" : null
        })
    });
});
app.MapGet("/source-package.json", (HttpContext context) =>
{
    context.Response.Headers.CacheControl = "no-store";
    var package = trackCatalog.Find(context.Request.Query["id"].FirstOrDefault());
    return package is null ? Results.NotFound() : Results.Bytes(package, "application/json");
});
app.MapGet("/flight-package.json", (HttpContext context) =>
{
    context.Response.Headers.CacheControl = "no-store";
    return flightPackage is null ? Results.NotFound() : Results.Bytes(flightPackage, "application/json");
});
app.MapGet("/world-flight/manifest.json", (HttpContext context) =>
{
    context.Response.Headers.CacheControl = "no-store";
    return worldFlight is null ? Results.NotFound() : Results.Bytes(worldFlight.Manifest, "application/json");
});
app.MapGet("/world-flight/{revision}/tiles/{region}/{level:int}/{x:int}/{z:int}.bin",
    (HttpContext context, string revision, string region, int level, int x, int z) =>
    {
        var tile = worldFlight?.Tile(revision, region, level, x, z);
        if (tile is null) return Results.NotFound();
        context.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
        return tile;
    });
app.MapGet("/world-flight/{revision}/{city}-buildings.json", (HttpContext context, string revision, string city) =>
{
    var buildings = worldFlight?.Buildings(revision, city);
    if (buildings is null) return Results.NotFound();
    context.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
    return buildings;
});
app.MapGet("/world-flight/{revision}/seattle-roads.json", (HttpContext context, string revision) =>
{
    var roads = worldFlight?.SeattleRoads(revision);
    if (roads is null) return Results.NotFound();
    context.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
    return Results.Bytes(roads, "application/json");
});
app.MapGet("/world-atlas/manifest.json", (HttpContext context) =>
{
    context.Response.Headers.CacheControl = "no-store";
    return worldAtlas is null ? Results.NotFound() : Results.Bytes(worldAtlas.Manifest, "application/json");
});
app.MapGet("/world-atlas/{revision}/base.bin", (HttpContext context, string revision) =>
    AtlasAsset(context, worldAtlas?.Base(revision), "application/octet-stream"));
app.MapGet("/world-atlas/{revision}/tiles/{level}/{x}/{z}.bin",
    (HttpContext context, string revision, string level, string x, string z) =>
        AtlasAsset(context, worldAtlas?.Tile(revision, level, x, z), "application/octet-stream"));
app.MapGet("/world-atlas/{revision}/features/{pack}/{level}/{x}/{z}.json",
    (HttpContext context, string revision, string pack, string level, string x, string z) =>
        AtlasAsset(context, worldAtlas?.Features(revision, pack, level, x, z), "application/json"));
app.Run();

static bool IsValidHomeUrl(string value)
{
    if (value.Any(c => c == '\\' || char.IsControl(c) || char.IsWhiteSpace(c))) return false;
    if (value.StartsWith('/'))
    {
        // Validate the path, query and fragment as HTTP, without changing the configured destination.
        return !value.StartsWith("//", StringComparison.Ordinal) &&
            Uri.IsWellFormedUriString("https://portal.invalid" + value, UriKind.Absolute);
    }
    if (!value.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
        !value.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return false;

    var authority = value[(value.IndexOf(':') + 3)..].Split(['/', '?', '#'], 2)[0];
    return authority.Length > 0 && !authority.Contains('@') && Uri.IsWellFormedUriString(value, UriKind.Absolute);
}

static IResult AtlasAsset(HttpContext context, byte[]? data, string contentType)
{
    if (data is null) return Results.NotFound();
    context.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
    return Results.Bytes(data, contentType);
}
