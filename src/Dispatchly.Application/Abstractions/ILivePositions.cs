using Dispatchly.Domain.Geo;
using Dispatchly.Domain.Riders;

namespace Dispatchly.Application.Abstractions;

/// <summary>
/// Riders' latest GPS fixes, every one of them (Redis, PLAN.md §3.1). The database has a rider's
/// position on every fix only while they're on a delivery; a free rider's, every
/// <see cref="Domain.Dispatch.DispatchPolicy.FreeRiderSaveInterval"/>.
/// </summary>
public interface ILivePositions
{
    Task SetAsync(int riderId, RiderFix fix, CancellationToken ct);

    /// <summary>The latest fix of each rider asked about that has one.</summary>
    Task<IReadOnlyDictionary<int, RiderFix>> GetAsync(IReadOnlyCollection<int> riderIds, CancellationToken ct);
}

/// <summary>Where a rider was at <paramref name="At"/>, heading <paramref name="Bearing"/> degrees from north.</summary>
public sealed record RiderFix(GeoPoint Location, double Bearing, DateTimeOffset At);

public static class LivePositions
{
    /// <summary>
    /// Moves riders read from the database to their latest fix, where it's newer than the
    /// database's. Untracked riders only: the database doesn't get these.
    /// </summary>
    public static async Task<IReadOnlyList<Rider>> LatestAsync(
        this ILivePositions positions, IReadOnlyList<Rider> riders, CancellationToken ct)
    {
        var fixes = await positions.GetAsync([.. riders.Select(r => r.Id)], ct);
        foreach (var rider in riders)
        {
            if (fixes.TryGetValue(rider.Id, out var fix) && fix.At > rider.LastSeenAt)
            {
                rider.MoveTo(fix.Location, fix.Bearing, fix.At);
            }
        }
        return riders;
    }
}
