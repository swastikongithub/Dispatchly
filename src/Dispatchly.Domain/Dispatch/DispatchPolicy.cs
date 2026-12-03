using Dispatchly.Domain.Geo;

namespace Dispatchly.Domain.Dispatch;

/// <summary>
/// The tunable numbers behind assignment, promises, ETAs and rider pay (PLAN.md §3.5, §3.8).
/// Defaults are the production values; the Api binds overrides from configuration ("Dispatch").
/// </summary>
public sealed record DispatchPolicy
{
    /// <summary>Search radii in metres, widened on each retry and then held at the last one (§3.5).</summary>
    public IReadOnlyList<int> SearchRadiiMeters { get; init; } = [1_500, 3_000, 5_000];

    /// <summary>How often orders still searching are retried (§3.5).</summary>
    public TimeSpan RetryInterval { get; init; } = TimeSpan.FromSeconds(5);

    /// <summary>The farthest a drop may be from the restaurant, in straight-line metres.</summary>
    public double MaxDeliveryMeters { get; init; } = 8_000;

    /// <summary>Delhi's offset from UTC (India has no daylight saving). "Today" starts at midnight here.</summary>
    public TimeSpan CityUtcOffset { get; init; } = new(5, 30, 0);

    /// <summary>
    /// Average rider speed over straight-line distance, for ETAs when routing can't answer (§3.8).
    /// 18 km/h straight-line is about 22 km/h along real roads, inside the simulator's 18–28 km/h.
    /// </summary>
    public double AverageSpeedKmh { get; init; } = 18;

    /// <summary>Added to prep and travel time when promising a delivery time to the customer.</summary>
    public TimeSpan PromiseBuffer { get; init; } = TimeSpan.FromMinutes(10);

    /// <summary>A rider this close to the restaurant has arrived; farther than this after pickup, they're on the way.</summary>
    public double ArrivalRadiusMeters { get; init; } = 50;

    /// <summary>A rider farther than this from their route has left it, and gets a new one (§3.8).</summary>
    public double OffRouteMeters { get; init; } = 150;

    /// <summary>
    /// How often the database gets a free rider's position. Every fix goes to Redis for the live
    /// map; on a delivery, every fix goes to the database too.
    /// </summary>
    public TimeSpan FreeRiderSaveInterval { get; init; } = TimeSpan.FromSeconds(10);

    /// <summary>Rider pay per delivery: a base fee plus a rate per km of the route, rounded to whole rupees.</summary>
    public int RiderPayBasePaise { get; init; } = 3_000;

    public int RiderPayPerKmPaise { get; init; } = 600;

    /// <summary>ETA smoothing (§3.8): the shown ETA moves at most this much per update…</summary>
    public TimeSpan EtaMaxStep { get; init; } = TimeSpan.FromMinutes(1);

    /// <summary>…unless the new estimate differs by more than this, when it jumps straight there.</summary>
    public TimeSpan EtaJumpThreshold { get; init; } = TimeSpan.FromMinutes(3);

    public TimeSpan Travel(double meters) => TimeSpan.FromHours(meters / 1_000 / AverageSpeedKmh);

    /// <summary>The way from <paramref name="from"/> to <paramref name="to"/> when routing can't answer: straight.</summary>
    public RoutePlan StraightRoute(GeoPoint from, GeoPoint to)
    {
        var meters = from.DistanceTo(to);
        return new RoutePlan([from, to], meters, Travel(meters));
    }

    /// <summary>The radius searched when an order is placed.</summary>
    public int FirstRadius => SearchRadiiMeters[0];

    /// <summary>The widest radius, used by reassignment.</summary>
    public int MaxRadius => SearchRadiiMeters[^1];

    /// <summary>
    /// The radius for an order that has been searching for <paramref name="age"/>: one step wider
    /// per retry interval (0–5 s: 1.5 km, 5–10 s: 3 km, then 5 km).
    /// </summary>
    public int RadiusForAge(TimeSpan age)
    {
        var step = age <= TimeSpan.Zero ? 0 : (int)Math.Min(age / RetryInterval, int.MaxValue);
        return SearchRadiiMeters[Math.Min(step, SearchRadiiMeters.Count - 1)];
    }

    /// <summary>
    /// Midnight in Delhi at the start of the day that contains <paramref name="now"/>, as UTC
    /// (PostgreSQL timestamptz parameters must be UTC).
    /// </summary>
    public DateTimeOffset StartOfCityDay(DateTimeOffset now) =>
        new DateTimeOffset(now.ToOffset(CityUtcOffset).Date, CityUtcOffset).ToUniversalTime();

    public int RiderPayPaise(double distanceMeters)
    {
        var paise = RiderPayBasePaise + RiderPayPerKmPaise * distanceMeters / 1_000;
        return (int)Math.Round(paise / 100, MidpointRounding.AwayFromZero) * 100;
    }

    /// <summary>
    /// ETA smoothing: move the shown ETA towards <paramref name="estimate"/> by at most
    /// <see cref="EtaMaxStep"/>, unless they're more than <see cref="EtaJumpThreshold"/> apart.
    /// </summary>
    public DateTimeOffset SmoothEta(DateTimeOffset? shown, DateTimeOffset estimate)
    {
        if (shown is not { } current)
        {
            return estimate;
        }
        var difference = estimate - current;
        if (difference.Duration() > EtaJumpThreshold)
        {
            return estimate;
        }
        var step = TimeSpan.FromTicks(Math.Clamp(difference.Ticks, -EtaMaxStep.Ticks, EtaMaxStep.Ticks));
        return current + step;
    }
}
