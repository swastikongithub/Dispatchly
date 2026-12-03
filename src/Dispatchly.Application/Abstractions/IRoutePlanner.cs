using Dispatchly.Domain.Geo;

namespace Dispatchly.Application.Abstractions;

/// <summary>
/// Ways along the roads and how long they take to ride (PLAN.md §3.8). The Infrastructure layer
/// asks OSRM. Routing never stops an order: when it can't answer, the way is a straight line.
/// </summary>
public interface IRoutePlanner
{
    /// <summary>The way from <paramref name="from"/> to <paramref name="to"/>, starting and ending exactly there.</summary>
    Task<RoutePlan> PlanAsync(GeoPoint from, GeoPoint to, CancellationToken ct);
}
