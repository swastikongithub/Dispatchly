using System.Globalization;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Dispatchly.Application;
using Dispatchly.Domain.Geo;
using Microsoft.Extensions.Caching.Memory;

namespace Dispatchly.Api.Places;

/// <summary>
/// The address search's places: Photon, OpenStreetMap's search as you type (data © OpenStreetMap
/// contributors, ODbL), asked through the API so the web and mobile apps share one search, kept to
/// Delhi. No key. <c>Places:BaseUrl</c> points it at another Photon, e.g. one run in-house.
/// </summary>
public sealed class PlaceSearchOptions
{
    public const string Section = "Places";

    public string BaseUrl { get; init; } = "https://photon.komoot.io";
}

public interface IPlaceSearch
{
    /// <summary>Places in Delhi matching <paramref name="query"/>, nearest to <paramref name="near"/> first when given.</summary>
    Task<IReadOnlyList<PlaceSuggestion>> SearchAsync(string query, GeoPoint? near, CancellationToken ct);
}

/// <summary>The place search didn't answer, or answered something that isn't a list of places.</summary>
public sealed class PlaceSearchUnavailableException(Exception inner)
    : Exception("Place search isn't working right now.", inner);

public sealed class PhotonPlaceSearch(
    HttpClient http,
    PlaceSearchOptions options,
    IMemoryCache cache,
    ILogger<PhotonPlaceSearch> logger) : IPlaceSearch
{
    /// <summary>Suggestions shown at most.</summary>
    public const int Limit = 6;

    /// <summary>West, south, east, north: the National Capital Territory of Delhi, where the restaurants are.</summary>
    private const string DelhiBounds = "76.84,28.40,77.35,28.89";

    /// <summary>Places don't move: the same search typed again within this is answered from memory.</summary>
    private static readonly TimeSpan Kept = TimeSpan.FromHours(12);

    public async Task<IReadOnlyList<PlaceSuggestion>> SearchAsync(string query, GeoPoint? near, CancellationToken ct)
    {
        var q = query.Trim();
        // Searches from about the same spot (within a kilometre) share an answer.
        var key = $"places:{q.ToLowerInvariant()}:{(near is { } n ? Invariant($"{n.Lat:F2},{n.Lng:F2}") : "")}";
        if (cache.TryGetValue(key, out IReadOnlyList<PlaceSuggestion>? kept) && kept is not null)
        {
            return kept;
        }

        PhotonResponse? response;
        try
        {
            response = await http.GetFromJsonAsync<PhotonResponse>(Url(q, near), ct);
        }
        catch (Exception e) when (e is HttpRequestException or JsonException or NotSupportedException
            || (e is TaskCanceledException && !ct.IsCancellationRequested))
        {
            // What was searched for stays out of the log: it can be someone's address.
            logger.LogWarning(e, "Place search failed");
            throw new PlaceSearchUnavailableException(e);
        }

        IReadOnlyList<PlaceSuggestion> places = (response?.Features ?? [])
            .Select(Suggest)
            .OfType<PlaceSuggestion>()
            .DistinctBy(p => (p.Name.ToLowerInvariant(), p.Detail.ToLowerInvariant()))
            .Take(Limit)
            .ToList();
        cache.Set(key, places, Kept);
        return places;
    }

    private string Url(string q, GeoPoint? near)
    {
        // More than are shown, as the same place often comes back more than once.
        var url = $"{options.BaseUrl.TrimEnd('/')}/api/?q={Uri.EscapeDataString(q)}&limit={Limit * 2}&lang=en&bbox={DelhiBounds}";
        return near is { } n ? url + Invariant($"&lat={n.Lat}&lon={n.Lng}") : url;
    }

    private static PlaceSuggestion? Suggest(PhotonFeature feature)
    {
        if (feature.Geometry?.Coordinates is not [var lng, var lat, ..] || feature.Properties is not { } p)
        {
            return null;
        }
        var street = Words(p.Housenumber, p.Street);
        // OpenStreetMap keeps a place's other names after a semicolon: the first is enough.
        var name = Present(p.Name?.Split(';')[0]) ?? street;
        if (name is null)
        {
            return null;
        }
        string?[] around = [p.Name is null ? null : street, p.Locality, p.District, p.City ?? p.County];
        var detail = string.Join(", ", around
            .OfType<string>()
            .Where(part => part.Trim().Length > 0 && !name.Contains(part, StringComparison.OrdinalIgnoreCase))
            .Distinct(StringComparer.OrdinalIgnoreCase));
        return new PlaceSuggestion(name, detail.Length > 0 ? detail : p.State ?? "Delhi", new Position(lat, lng));
    }

    private static string? Present(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();

    private static string? Words(params string?[] words)
    {
        var present = words.Select(Present).OfType<string>().ToList();
        return present.Count > 0 ? string.Join(" ", present) : null;
    }

    private static string Invariant(FormattableString text) => text.ToString(CultureInfo.InvariantCulture);

    // Photon answers GeoJSON: a feature per place, [lng, lat], with OpenStreetMap's address parts.
    private sealed record PhotonResponse(IReadOnlyList<PhotonFeature>? Features);

    private sealed record PhotonFeature(PhotonGeometry? Geometry, PhotonProperties? Properties);

    private sealed record PhotonGeometry(double[]? Coordinates);

    private sealed record PhotonProperties(
        string? Name,
        string? Housenumber,
        string? Street,
        string? Locality,
        string? District,
        string? City,
        string? County,
        string? State);
}

public static class PlaceSearchServices
{
    public static IServiceCollection AddPlaceSearch(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddMemoryCache();
        services.AddSingleton(configuration.GetSection(PlaceSearchOptions.Section).Get<PlaceSearchOptions>() ?? new PlaceSearchOptions());
        // One long-lived client that still follows DNS changes. A search that takes longer than
        // this is no use to someone typing.
        services.AddSingleton<IPlaceSearch>(provider => new PhotonPlaceSearch(
            new HttpClient(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(5) })
            {
                Timeout = TimeSpan.FromSeconds(5),
                DefaultRequestHeaders = { UserAgent = { new ProductInfoHeaderValue("Dispatchly", "1.0") } },
            },
            provider.GetRequiredService<PlaceSearchOptions>(),
            provider.GetRequiredService<IMemoryCache>(),
            provider.GetRequiredService<ILogger<PhotonPlaceSearch>>()));
        return services;
    }
}
