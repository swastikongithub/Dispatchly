using System.Text.Json;
using Dispatchly.Domain.Geo;
using Dispatchly.Domain.Zones;
using Dispatchly.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace Dispatchly.Infrastructure.Zones;

/// <summary>
/// The city's zones, split along the Yamuna by <c>tools/build-delhi-zones.mjs</c> from
/// OpenStreetMap and embedded in this assembly. The data is © OpenStreetMap contributors under
/// the ODbL; the maps credit OpenStreetMap.
/// </summary>
public static class ZoneData
{
    private const string Resource = "Dispatchly.Infrastructure.Zones.delhi-zones.json";

    public static IReadOnlyList<Zone> Load()
    {
        using var stream = typeof(ZoneData).Assembly.GetManifestResourceStream(Resource)
            ?? throw new InvalidOperationException($"The zone data '{Resource}' isn't embedded.");
        using var document = JsonDocument.Parse(stream);

        var zones = new List<Zone>();
        foreach (var zone in document.RootElement.GetProperty("zones").EnumerateArray())
        {
            // A flat [lat, lng, lat, lng, …] ring.
            var values = zone.GetProperty("ring").EnumerateArray().Select(v => v.GetDouble()).ToArray();
            var ring = new GeoPoint[values.Length / 2];
            for (var i = 0; i < ring.Length; i++)
            {
                ring[i] = new GeoPoint(values[2 * i], values[2 * i + 1]);
            }
            zones.Add(new Zone(zone.GetProperty("name").GetString()!, ring));
        }
        return zones;
    }

    /// <summary>Makes the zones table what the embedded file says: reference data, kept in step on every start.</summary>
    internal static async Task SyncAsync(DispatchlyDbContext db, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        // One app at a time, so two starting together don't both add them. Readers aren't held up.
        await db.Database.ExecuteSqlRawAsync("LOCK TABLE zones IN SHARE ROW EXCLUSIVE MODE", ct);
        var stored = await db.Zones.ToDictionaryAsync(z => z.Name, ct);
        foreach (var zone in Load())
        {
            if (stored.Remove(zone.Name, out var existing))
            {
                existing.Redraw(zone.Boundary);
            }
            else
            {
                db.Zones.Add(zone);
            }
        }
        db.Zones.RemoveRange(stored.Values);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
    }
}
