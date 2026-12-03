using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;
using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Dispatch;
using Dispatchly.Domain.Geo;
using Microsoft.Extensions.Logging;

namespace Dispatchly.Infrastructure.Routing;

/// <summary>
/// Ways along Delhi's roads from OSRM (PLAN.md §3.8), ridden with the scooter profile in
/// <c>tools/osrm/</c>. OSRM starts and ends a way on the nearest road, so the exact ends are joined
/// on. Its full geometry is thinned to the points that keep the way's shape within 2 m and rounded to
/// about a metre, so routes stay small in every message. When OSRM can't answer in time, or at all,
/// the way is a straight line.
/// </summary>
public sealed class OsrmRoutePlanner(HttpClient http, DispatchPolicy policy, ILogger<OsrmRoutePlanner> logger)
    : IRoutePlanner
{
    /// <summary>OSRM answers in milliseconds; an order isn't kept waiting longer than this for it.</summary>
    public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(2);

    private const double ShapeMeters = 2;
    private const int Decimals = 5;

    /// <summary>1 while OSRM isn't answering, so that's logged once rather than for every way.</summary>
    private int _down;

    public async Task<RoutePlan> PlanAsync(GeoPoint from, GeoPoint to, CancellationToken ct)
    {
        Answer? answer;
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(Timeout);
            var url = string.Create(
                CultureInfo.InvariantCulture,
                $"route/v1/driving/{from.Lng},{from.Lat};{to.Lng},{to.Lat}?overview=full&geometries=geojson");
            // OSRM answers in JSON whatever the status, with its code saying what went wrong.
            using var response = await http.GetAsync(url, timeout.Token);
            answer = await response.Content.ReadFromJsonAsync<Answer>(timeout.Token);
            if (Interlocked.Exchange(ref _down, 0) == 1)
            {
                logger.LogInformation("OSRM is answering again.");
            }
        }
        catch (Exception e) when ((e is HttpRequestException or JsonException or OperationCanceledException)
            && !ct.IsCancellationRequested)
        {
            if (Interlocked.Exchange(ref _down, 1) == 0)
            {
                logger.LogWarning(e, "OSRM isn't answering; ways are straight lines until it does.");
            }
            return policy.StraightRoute(from, to);
        }

        if (answer is not { Code: "Ok", Routes: [var route, ..] } || route.Geometry.Coordinates.Length < 2)
        {
            // Off the map, or no road between: rare in the city, and a straight line is a fair guess.
            logger.LogDebug("OSRM found no way ({Code}); a straight line instead.", answer?.Code);
            return policy.StraightRoute(from, to);
        }
        var road = route.Geometry.Coordinates.Select(c => new GeoPoint(c[1], c[0])).ToArray();
        var shape = Polyline.Simplify([from, .. road, to], ShapeMeters);
        var points = new List<GeoPoint>(shape.Count) { from };
        foreach (var point in shape.Skip(1).Take(shape.Count - 2))
        {
            var rounded = new GeoPoint(Math.Round(point.Lat, Decimals), Math.Round(point.Lng, Decimals));
            if (rounded != points[^1])
            {
                points.Add(rounded);
            }
        }
        points.Add(to);
        // Walking pace would be truer for the bits off the road, but they're metres.
        var joins = from.DistanceTo(road[0]) + road[^1].DistanceTo(to);
        return new RoutePlan(points, Polyline.Length(points), TimeSpan.FromSeconds(route.Duration) + policy.Travel(joins));
    }

    private sealed record Answer(string Code, Route[]? Routes);

    private sealed record Route(double Duration, Geometry Geometry);

    /// <summary>GeoJSON: [lng, lat] pairs.</summary>
    private sealed record Geometry(double[][] Coordinates);
}

/// <summary>Straight lines, where no OSRM is set up: tests, or a machine without the road data.</summary>
public sealed class StraightRoutePlanner(DispatchPolicy policy) : IRoutePlanner
{
    public Task<RoutePlan> PlanAsync(GeoPoint from, GeoPoint to, CancellationToken ct) =>
        Task.FromResult(policy.StraightRoute(from, to));
}
