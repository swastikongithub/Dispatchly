using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Orders;
using Microsoft.EntityFrameworkCore;

namespace Dispatchly.Infrastructure.Data;

/// <summary>What the city simulator sees. Read only: it changes things through the use cases.</summary>
internal sealed class EfSimulationReader(DispatchlyDbContext db, ILivePositions positions) : ISimulationReader
{
    public async Task<SimulationCity> CityAsync(CancellationToken ct)
    {
        var restaurants = await db.Restaurants.AsNoTracking().OrderBy(r => r.Id).ToListAsync(ct);
        var customers = await db.Customers
            .Where(c => !db.Users.Any(u => u.CustomerId == c.Id))
            .OrderBy(c => c.Id)
            .Select(c => c.Id)
            .ToListAsync(ct);
        var zones = await db.Database
            .SqlQueryRaw<RestaurantZone>(
                """
                SELECT DISTINCT ON (r.id) r.id AS "RestaurantId", z.id AS "ZoneId"
                FROM restaurants r JOIN zones z ON ST_Covers(z.boundary, r.location)
                ORDER BY r.id, z.id
                """)
            .ToDictionaryAsync(z => z.RestaurantId, z => z.ZoneId, ct);
        return new SimulationCity(
            [
                .. restaurants.Select(r => new SimulatedRestaurant(
                    r.Id,
                    r.Area,
                    r.Location,
                    [.. r.Menu.Select(m => m.Id)],
                    zones.TryGetValue(r.Id, out var zone) ? zone : null)),
            ],
            customers,
            [.. (await db.Zones.AsNoTracking().OrderBy(z => z.Id).ToListAsync(ct)).Select(z => new SimulatedZone(z.Id, z.Boundary))]);
    }

    public async Task<IReadOnlyList<SimulatedRider>> RidersAsync(CancellationToken ct)
    {
        // Where they are now: the database has a free rider's position only now and then.
        var riders = await positions.LatestAsync(await db.Riders.AsNoTracking().OrderBy(r => r.Id).ToListAsync(ct), ct);
        var tasks = await db.Orders
            .AsNoTracking()
            .Where(o => o.RiderId != null && o.Status != OrderStatus.Delivered && o.Status != OrderStatus.Cancelled)
            .Include(o => o.Restaurant)
            .ToDictionaryAsync(o => o.RiderId!.Value, ct);
        var people = (await db.Users.Where(u => u.RiderId != null).Select(u => u.RiderId!.Value).ToListAsync(ct)).ToHashSet();
        return
        [
            .. riders.Select(r => new SimulatedRider(
                r.Id,
                r.Status,
                r.Location,
                r.Bearing,
                tasks.TryGetValue(r.Id, out var o)
                    ? new SimulatedTask(o.Code, o.Status, o.Restaurant.Location, o.DropLocation, o.Route, o.PickupRoute, o.ReadyAt, o.DeliveryCode)
                    : null,
                people.Contains(r.Id))),
        ];
    }

    private sealed class RestaurantZone
    {
        public int RestaurantId { get; init; }
        public int ZoneId { get; init; }
    }
}
