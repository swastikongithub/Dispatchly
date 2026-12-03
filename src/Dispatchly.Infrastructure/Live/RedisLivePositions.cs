using System.Text.Json;
using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Geo;
using StackExchange.Redis;

namespace Dispatchly.Infrastructure.Live;

/// <summary>Riders' latest fixes in one Redis hash, <c>{prefix}:positions</c>: a rider's id → their fix.</summary>
internal sealed class RedisLivePositions(IConnectionMultiplexer redis, string prefix) : ILivePositions
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly RedisKey _key = $"{prefix}:positions";

    // StackExchange.Redis takes no cancellation token; its own timeouts bound every call.
    public Task SetAsync(int riderId, RiderFix fix, CancellationToken ct) =>
        redis.GetDatabase().HashSetAsync(
            _key, riderId, JsonSerializer.Serialize(new Stored(fix.Location.Lat, fix.Location.Lng, fix.Bearing, fix.At), Json));

    public async Task<IReadOnlyDictionary<int, RiderFix>> GetAsync(IReadOnlyCollection<int> riderIds, CancellationToken ct)
    {
        if (riderIds.Count == 0)
        {
            return new Dictionary<int, RiderFix>();
        }
        var ids = riderIds.ToArray();
        var values = await redis.GetDatabase().HashGetAsync(_key, [.. ids.Select(id => (RedisValue)id)]);
        var fixes = new Dictionary<int, RiderFix>(ids.Length);
        for (var i = 0; i < ids.Length; i++)
        {
            if (values[i].HasValue && JsonSerializer.Deserialize<Stored>(values[i].ToString(), Json) is { } stored)
            {
                fixes[ids[i]] = new RiderFix(new GeoPoint(stored.Lat, stored.Lng), stored.Bearing, stored.At);
            }
        }
        return fixes;
    }

    private sealed record Stored(double Lat, double Lng, double Bearing, DateTimeOffset At);
}
