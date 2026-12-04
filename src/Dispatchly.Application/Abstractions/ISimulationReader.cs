using Dispatchly.Domain.Geo;
using Dispatchly.Domain.Orders;
using Dispatchly.Domain.Riders;

namespace Dispatchly.Application.Abstractions;

/// <summary>
/// What the city simulator (PLAN.md §3.7) needs to see. It reads through this port and acts only
/// through the same use cases as real riders and customers, never by writing tables.
/// </summary>
public interface ISimulationReader
{
    /// <summary>The restaurants and customers orders can come from: customers with an account order for themselves.</summary>
    Task<SimulationCity> CityAsync(CancellationToken ct);

    /// <summary>Every rider with their active task, if any.</summary>
    Task<IReadOnlyList<SimulatedRider>> RidersAsync(CancellationToken ct);
}

/// <param name="Zones">The areas riders are dispatched within; null where there are none.</param>
public sealed record SimulationCity(
    IReadOnlyList<SimulatedRestaurant> Restaurants,
    IReadOnlyList<int> CustomerIds,
    IReadOnlyList<SimulatedZone>? Zones = null);

/// <param name="ZoneId">The zone it's in, whose riders alone are searched for its orders (PLAN.md §3.3); null in none.</param>
public sealed record SimulatedRestaurant(int Id, string Area, GeoPoint Location, IReadOnlyList<string> MenuItemIds, int? ZoneId = null);

/// <param name="Boundary">The outer ring; its last point is its first.</param>
public sealed record SimulatedZone(int Id, IReadOnlyList<GeoPoint> Boundary)
{
    /// <summary>Whether the point is inside the ring (even–odd, flat over a city's few kilometres).</summary>
    public bool Covers(GeoPoint point)
    {
        var inside = false;
        for (int i = 0, j = Boundary.Count - 1; i < Boundary.Count; j = i++)
        {
            var (a, b) = (Boundary[i], Boundary[j]);
            if ((a.Lat > point.Lat) != (b.Lat > point.Lat)
                && point.Lng < a.Lng + (b.Lng - a.Lng) * (point.Lat - a.Lat) / (b.Lat - a.Lat))
            {
                inside = !inside;
            }
        }
        return inside;
    }
}

/// <param name="HasAccount">
/// A rider a dispatcher added is a person: like the demo rider, only they go on and off shift.
/// </param>
public sealed record SimulatedRider(int Id, RiderStatus Status, GeoPoint Location, double Bearing, SimulatedTask? Task, bool HasAccount = false);

/// <summary>
/// A rider's active order. The simulator plays the customer at the door too, so it knows the
/// delivery code.
/// </summary>
/// <param name="PickupRoute">The rider's way to the restaurant until pickup; empty without one.</param>
public sealed record SimulatedTask(
    string Code,
    OrderStatus Status,
    GeoPoint Restaurant,
    GeoPoint Drop,
    IReadOnlyList<GeoPoint> Route,
    IReadOnlyList<GeoPoint> PickupRoute,
    DateTimeOffset ReadyAt,
    string DeliveryCode);
