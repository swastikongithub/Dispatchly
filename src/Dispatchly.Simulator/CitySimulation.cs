using System.Globalization;
using Dispatchly.Application;
using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Geo;
using Dispatchly.Domain.Orders;
using Dispatchly.Domain.Riders;

namespace Dispatchly.Simulator;

/// <summary>Something the simulator does on a tick, through the same use case a real rider or customer would call.</summary>
internal abstract record SimAction;

/// <summary>A GPS fix: <c>POST /rider/location</c>.</summary>
internal sealed record MoveRider(int RiderId, GeoPoint To, double Bearing) : SimAction;

/// <summary><c>PUT /rider/status</c>.</summary>
internal sealed record SetOnline(int RiderId, bool Online) : SimAction;

/// <summary>"Picked up · Start ride": <c>POST /rider/task/pickup</c>.</summary>
internal sealed record ConfirmPickup(int RiderId) : SimAction;

/// <summary>The customer reads out the code at the door: <c>POST /rider/task/deliver</c>.</summary>
internal sealed record Deliver(int RiderId, string Code) : SimAction;

/// <summary><c>POST /orders</c>.</summary>
internal sealed record PlaceOrder(int CustomerId, PlaceOrderRequest Request) : SimAction;

/// <summary>
/// A free rider's way along the roads to where they drift. The worker asks the route planner and
/// hands it back (<see cref="CitySimulation.WayFound"/>) before the next tick.
/// </summary>
internal sealed record FindWay(int RiderId, GeoPoint From, GeoPoint To) : SimAction;

/// <summary>
/// The city's behaviour (PLAN.md §3.7), with no I/O: given what the city looks like now, it decides
/// what every rider does this tick and which orders come in. Riders follow their routes along the
/// roads at 18–28 km/h with a little noise, wait for the food and at the door, drift along the roads
/// between restaurants when free and sometimes take a break. Some kitchens and some roads are slow, so "Running late" happens.
/// The same seed and the same city give the same decisions.
/// </summary>
internal sealed class CitySimulation(SimulatorOptions options, TimeSpan cityUtcOffset, int? demoRiderId, int? demoCustomerId = null)
{
    public const double MinSpeedKmh = 18;
    public const double MaxSpeedKmh = 28;
    public const double SpeedNoise = 0.10;
    public const double BearingNoiseDegrees = 3;

    /// <summary>
    /// Free riders drift slowly to a spot near one of the closest restaurants in their home zone, then
    /// wait there a while.
    /// </summary>
    public const double MinDriftKmh = 4;
    public const double MaxDriftKmh = 8;
    public const double DriftRadiusMeters = 450;
    public const int DriftAmongNearest = 6;
    public static readonly TimeSpan MaxIdleBreak = TimeSpan.FromSeconds(120);
    public static readonly TimeSpan MinIdleBreak = TimeSpan.FromSeconds(30);

    /// <summary>A slow kitchen: the food is this much later than promised.</summary>
    public const double SlowKitchenShare = 0.15;
    public static readonly TimeSpan MinKitchenDelay = TimeSpan.FromMinutes(5);
    public static readonly TimeSpan MaxKitchenDelay = TimeSpan.FromMinutes(15);

    /// <summary>Heavy traffic: the ride to the door goes at this fraction of the rider's speed.</summary>
    public const double HeavyTrafficShare = 0.12;
    public const double HeavyTrafficFactor = 0.45;

    /// <summary>Once the food is ready, the rider takes a moment to collect it…</summary>
    public static readonly TimeSpan MaxPickupJitter = TimeSpan.FromSeconds(45);

    /// <summary>…and at the door, a moment for the customer to come down and read out the code.</summary>
    public static readonly TimeSpan MinHandover = TimeSpan.FromSeconds(20);
    public static readonly TimeSpan MaxHandover = TimeSpan.FromSeconds(60);

    /// <summary>Riders stay online about this long on average, then go offline about this long.</summary>
    public static readonly TimeSpan MeanShift = TimeSpan.FromHours(3);
    public static readonly TimeSpan MeanOffShift = TimeSpan.FromMinutes(30);

    /// <summary>
    /// Drops go near another restaurant in the same zone this far from the one cooking, give or take a
    /// few hundred metres.
    /// </summary>
    public const double MinDropMeters = 800;
    public const double MaxDropMeters = 5_500;
    public const double DropScatterMeters = 600;

    /// <summary>A drop outside its restaurant's zone is drawn again, at most this many times in all.</summary>
    public const int DropDraws = 10;
    public const double OnlinePaymentShare = 0.8;

    /// <summary>Closer than this to a stop is being there.</summary>
    private const double AtStopMeters = 1;

    private readonly Random _random = new(options.RandomSeed);
    private readonly Dictionary<int, RiderPlan> _riders = [];
    private readonly Dictionary<string, Job> _jobs = [];
    private DateTimeOffset? _nextDemoOrderAt;

    /// <summary>What happens in the city in the <paramref name="elapsed"/> since the last tick.</summary>
    public IReadOnlyList<SimAction> Tick(SimulationCity city, IReadOnlyList<SimulatedRider> riders, DateTimeOffset now, TimeSpan elapsed)
    {
        var seconds = elapsed.TotalSeconds * options.SpeedMultiplier;
        var actions = new List<SimAction>();
        foreach (var rider in riders)
        {
            if (Step(rider, city, now, seconds) is { } action)
            {
                actions.Add(action);
            }
        }
        // Forget orders that are done or were taken from their rider.
        var active = riders.Where(r => r.Task is not null).Select(r => r.Task!.Code).ToHashSet();
        foreach (var code in _jobs.Keys.Where(c => !active.Contains(c)).ToList())
        {
            _jobs.Remove(code);
        }
        actions.AddRange(NewOrders(city, now, elapsed));
        if (DemoOrder(city, now) is { } demoOrder)
        {
            actions.Add(demoOrder);
        }
        return actions;
    }

    /// <summary>The way a free rider asked for (<see cref="FindWay"/>), if they still want it.</summary>
    public void WayFound(FindWay request, IReadOnlyList<GeoPoint> path)
    {
        if (_riders.TryGetValue(request.RiderId, out var plan) && plan.DriftTarget == request.To && plan.DriftWay is null)
        {
            plan.DriftWay = Way.Along(path, request.From);
        }
    }

    /// <summary>How busy the city is at this hour in Delhi: quiet at night, peaks at lunch and dinner.</summary>
    public static double DemandAt(int hour) => hour switch
    {
        < 6 => 0.25,
        < 10 => 0.5,
        < 12 => 0.8,
        < 15 => 1.8,
        < 19 => 0.8,
        < 23 => 2.0,
        _ => 0.8,
    };

    private SimAction? Step(SimulatedRider rider, SimulationCity city, DateTimeOffset now, double seconds)
    {
        var plan = PlanFor(rider, now);
        // The demo rider is the visitor's, and a rider with an account is a person: the simulator
        // moves them (the web app sends no GPS) but only they go on and off shift.
        var isDemo = rider.Id == demoRiderId || rider.HasAccount;
        if (rider.Status == RiderStatus.Offline)
        {
            return !isDemo && Chance(seconds / MeanOffShift.TotalSeconds) ? new SetOnline(rider.Id, true) : null;
        }
        if (rider.Task is not { } task)
        {
            if (isDemo || rider.Status != RiderStatus.Available)
            {
                return null;
            }
            return Chance(seconds / MeanShift.TotalSeconds)
                ? new SetOnline(rider.Id, false)
                : Drift(rider, plan, city, now, seconds);
        }
        // The order takes them elsewhere: free again, they drift from there.
        plan.DriftTarget = null;
        plan.DriftWay = null;
        return task.Status switch
        {
            OrderStatus.Assigned => ToRestaurant(rider, task, plan, isDemo, now, seconds),
            OrderStatus.PickedUp or OrderStatus.InTransit => ToDoor(rider, task, plan, isDemo, now, seconds),
            _ => null,
        };
    }

    private SimAction ToRestaurant(SimulatedRider rider, SimulatedTask task, RiderPlan plan, bool isDemo, DateTimeOffset now, double seconds)
    {
        var job = JobFor(task);
        var way = WayFor(job, PathTo(task.PickupRoute, rider.Location, task.Restaurant), rider.Location);
        if (!way.Done)
        {
            return Move(rider, way.Ride(rider.Location, Meters(plan.SpeedKmh * Noise(), seconds)));
        }
        // At the restaurant: wait for the food, then collect it.
        job.PickupAt ??= isDemo
            ? Later(now, task.ReadyAt) + options.DemoRiderPatience
            : Later(now, task.ReadyAt + Scaled(job.KitchenDelay)) + Scaled(job.PickupJitter);
        // Standing still still sends a fix, so the ETA keeps up with a late kitchen.
        return now >= job.PickupAt ? new ConfirmPickup(rider.Id) : Move(rider, rider.Location);
    }

    private SimAction ToDoor(SimulatedRider rider, SimulatedTask task, RiderPlan plan, bool isDemo, DateTimeOffset now, double seconds)
    {
        var job = JobFor(task);
        var way = WayFor(job, PathTo(task.Route, task.Restaurant, task.Drop), rider.Location);
        if (!way.Done)
        {
            var traffic = isDemo ? 1 : job.Traffic;
            return Move(rider, way.Ride(rider.Location, Meters(plan.SpeedKmh * traffic * Noise(), seconds)));
        }
        // At the door: the customer comes down with the code.
        job.DeliverAt ??= now + (isDemo ? options.DemoRiderPatience : Scaled(job.Handover));
        return now >= job.DeliverAt ? new Deliver(rider.Id, task.DeliveryCode) : Move(rider, rider.Location);
    }

    private SimAction? Drift(SimulatedRider rider, RiderPlan plan, SimulationCity city, DateTimeOffset now, double seconds)
    {
        if (plan.DriftTarget is not { } target)
        {
            if (now < plan.BreakUntil || DriftTarget(rider, city) is not { } next)
            {
                return null;
            }
            target = next;
            plan.DriftTarget = next;
        }
        if (plan.DriftWay is not { } way)
        {
            return new FindWay(rider.Id, rider.Location, target);
        }
        var to = way.Ride(rider.Location, Meters(plan.DriftKmh * Noise(), seconds));
        if (way.Done)
        {
            plan.DriftTarget = null;
            plan.DriftWay = null;
            plan.BreakUntil = now + Scaled(Between(MinIdleBreak, MaxIdleBreak, _random));
        }
        return Move(rider, to);
    }

    /// <summary>
    /// Each rider keeps to one side of the Yamuna, as many to a side as it has restaurants, so each
    /// side's orders find a rider: only riders in the restaurant's zone are searched (PLAN.md §3.3).
    /// </summary>
    private GeoPoint? DriftTarget(SimulatedRider rider, SimulationCity city)
    {
        if (city.Restaurants.Count == 0)
        {
            return null;
        }
        var home = city.Restaurants[rider.Id % city.Restaurants.Count].ZoneId;
        var nearest = city.Restaurants
            .Where(r => r.ZoneId == home)
            .OrderBy(r => r.Location.DistanceTo(rider.Location))
            .Take(DriftAmongNearest)
            .ToList();
        var around = nearest[_random.Next(nearest.Count)].Location;
        return around.Move(_random.NextDouble() * 360, _random.NextDouble() * DriftRadiusMeters);
    }

    private IEnumerable<SimAction> NewOrders(SimulationCity city, DateTimeOffset now, TimeSpan elapsed)
    {
        if (city.Restaurants.Count == 0 || city.CustomerIds.Count == 0 || options.OrdersPerMinute <= 0)
        {
            return [];
        }
        var expected = options.OrdersPerMinute * DemandAt(now.ToOffset(cityUtcOffset).Hour) * elapsed.TotalMinutes;
        var count = Poisson(expected);
        var orders = new List<SimAction>(count);
        for (var i = 0; i < count; i++)
        {
            if (NewOrder(city) is { } order)
            {
                orders.Add(order);
            }
        }
        return orders;
    }

    /// <summary>
    /// The demo customer orders on the first tick and then every <see cref="SimulatorOptions.DemoCustomerOrderEvery"/>,
    /// so the landing page nearly always has their order on the go to follow.
    /// </summary>
    private PlaceOrder? DemoOrder(SimulationCity city, DateTimeOffset now)
    {
        if (demoCustomerId is not { } customer || options.DemoCustomerOrderEvery <= TimeSpan.Zero
            || city.Restaurants.Count == 0 || now < _nextDemoOrderAt)
        {
            return null;
        }
        _nextDemoOrderAt = now + options.DemoCustomerOrderEvery;
        return NewOrder(city, customer);
    }

    private PlaceOrder? NewOrder(SimulationCity city, int? customerId = null)
    {
        var restaurant = city.Restaurants[_random.Next(city.Restaurants.Count)];
        if (restaurant.MenuItemIds.Count == 0)
        {
            return null;
        }
        // The drop stays in the restaurant's zone. Only that zone's riders are searched for its orders, and
        // a rider sent across the Yamuna with one would be gone from that side for an hour.
        var others = city.Restaurants
            .Where(r => r.Id != restaurant.Id
                && r.ZoneId == restaurant.ZoneId
                && r.Location.DistanceTo(restaurant.Location) is >= MinDropMeters and <= MaxDropMeters)
            .ToList();
        var zone = city.Zones?.FirstOrDefault(z => z.Id == restaurant.ZoneId);
        var (drop, area) = DropNear(restaurant, others);
        for (var draws = 1; zone is not null && !zone.Covers(drop) && draws < DropDraws; draws++)
        {
            (drop, area) = DropNear(restaurant, others);
        }
        var lines = restaurant.MenuItemIds
            .OrderBy(_ => _random.Next())
            .Take(_random.Next(1, Math.Min(3, restaurant.MenuItemIds.Count) + 1))
            .Select(id => new PlaceOrderLine(id, _random.Next(1, 3)))
            .ToList();
        var address = string.Create(CultureInfo.InvariantCulture, $"{(char)('A' + _random.Next(13))}-{_random.Next(1, 120)}, {area}");
        var label = _random.NextDouble() switch
        {
            < 0.3 => "Home",
            < 0.45 => "Work",
            _ => null,
        };
        var payment = _random.NextDouble() < OnlinePaymentShare ? PaymentMethod.Online : PaymentMethod.Cash;
        var customer = customerId ?? city.CustomerIds[_random.Next(city.CustomerIds.Count)];
        return new PlaceOrder(customer, new PlaceOrderRequest(restaurant.Id, lines, new DropRequest(drop.Lat, drop.Lng, address, area, label), payment));
    }

    /// <summary>Near one of the others, in its area, or with none a ride away from the restaurant, in the restaurant's.</summary>
    private (GeoPoint Drop, string Area) DropNear(SimulatedRestaurant restaurant, List<SimulatedRestaurant> others)
    {
        if (others.Count > 0)
        {
            var near = others[_random.Next(others.Count)];
            return (near.Location.Move(_random.NextDouble() * 360, _random.NextDouble() * DropScatterMeters), near.Area);
        }
        return (
            restaurant.Location.Move(_random.NextDouble() * 360, MinDropMeters + _random.NextDouble() * (MaxDropMeters - MinDropMeters) / 2),
            restaurant.Area);
    }

    private RiderPlan PlanFor(SimulatedRider rider, DateTimeOffset now)
    {
        if (!_riders.TryGetValue(rider.Id, out var plan))
        {
            var random = RandomFor(rider.Id);
            plan = new RiderPlan
            {
                SpeedKmh = MinSpeedKmh + random.NextDouble() * (MaxSpeedKmh - MinSpeedKmh),
                DriftKmh = MinDriftKmh + random.NextDouble() * (MaxDriftKmh - MinDriftKmh),
                // Not everyone sets off on the first tick.
                BreakUntil = now + Scaled(Between(TimeSpan.Zero, MaxIdleBreak, random)),
            };
            _riders[rider.Id] = plan;
        }
        return plan;
    }

    private Job JobFor(SimulatedTask task)
    {
        if (!_jobs.TryGetValue(task.Code, out var job))
        {
            var random = RandomFor(StableHash(task.Code));
            job = new Job
            {
                KitchenDelay = random.NextDouble() < SlowKitchenShare ? Between(MinKitchenDelay, MaxKitchenDelay, random) : TimeSpan.Zero,
                Traffic = random.NextDouble() < HeavyTrafficShare ? HeavyTrafficFactor : 1,
                PickupJitter = Between(TimeSpan.Zero, MaxPickupJitter, random),
                Handover = Between(MinHandover, MaxHandover, random),
            };
            _jobs[task.Code] = job;
        }
        return job;
    }

    /// <summary>The route, ending at <paramref name="stop"/>; straight there from <paramref name="start"/> without one.</summary>
    private static List<GeoPoint> PathTo(IReadOnlyList<GeoPoint> route, GeoPoint start, GeoPoint stop)
    {
        var path = route.Count > 0 ? route.ToList() : [start];
        if (path[^1].DistanceTo(stop) > AtStopMeters)
        {
            path.Add(stop);
        }
        return path;
    }

    /// <summary>The job's way along <paramref name="path"/>, afresh when the path changes: the next leg, or a new route.</summary>
    private static Way WayFor(Job job, List<GeoPoint> path, GeoPoint at)
    {
        if (job.Way is not { } way || !way.Path.SequenceEqual(path))
        {
            job.Way = way = Way.Along(path, at);
        }
        return way;
    }

    private MoveRider Move(SimulatedRider rider, GeoPoint to)
    {
        var bearing = rider.Location.DistanceTo(to) >= 1
            ? rider.Location.BearingTo(to) + (_random.NextDouble() * 2 - 1) * BearingNoiseDegrees
            : rider.Bearing;
        return new MoveRider(rider.Id, to, (bearing % 360 + 360) % 360);
    }

    private static double Meters(double kmh, double seconds) => kmh / 3.6 * seconds;

    private static DateTimeOffset Later(DateTimeOffset a, DateTimeOffset b) => a > b ? a : b;

    private TimeSpan Scaled(TimeSpan duration) => duration / options.SpeedMultiplier;

    private double Noise() => 1 + (_random.NextDouble() * 2 - 1) * SpeedNoise;

    private bool Chance(double probability) => _random.NextDouble() < probability;

    private static TimeSpan Between(TimeSpan min, TimeSpan max, Random random) => min + (max - min) * random.NextDouble();

    /// <summary>Knuth's method; fine for the handful of orders a tick brings.</summary>
    private int Poisson(double mean)
    {
        var limit = Math.Exp(-mean);
        var count = 0;
        for (var p = _random.NextDouble(); p > limit; p *= _random.NextDouble())
        {
            count++;
        }
        return count;
    }

    /// <summary>A generator of its own per rider and per order, so one's numbers don't depend on who else is in the city.</summary>
    private Random RandomFor(int key) => new(unchecked((options.RandomSeed * 486_187_739) + key));

    /// <summary>FNV-1a: string.GetHashCode changes every run.</summary>
    private static int StableHash(string value)
    {
        var hash = 2_166_136_261;
        foreach (var c in value)
        {
            hash = unchecked((hash ^ c) * 16_777_619u);
        }
        return unchecked((int)hash);
    }

    private sealed class RiderPlan
    {
        public double SpeedKmh { get; init; }
        public double DriftKmh { get; init; }
        public GeoPoint? DriftTarget { get; set; }
        public Way? DriftWay { get; set; }
        public DateTimeOffset BreakUntil { get; set; }
    }

    private sealed class Job
    {
        public TimeSpan KitchenDelay { get; init; }
        public double Traffic { get; init; }
        public TimeSpan PickupJitter { get; init; }
        public TimeSpan Handover { get; init; }
        public DateTimeOffset? PickupAt { get; set; }
        public DateTimeOffset? DeliverAt { get; set; }
        public Way? Way { get; set; }
    }

    /// <summary>A path a rider rides along, vertex by vertex, so they never cut a corner.</summary>
    private sealed class Way(IReadOnlyList<GeoPoint> path, int next)
    {
        private int _next = next;

        public IReadOnlyList<GeoPoint> Path { get; } = path;

        public bool Done => _next >= Path.Count;

        /// <summary>Along <paramref name="path"/> from <paramref name="at"/>, heading for the end of the leg they're on.</summary>
        public static Way Along(IReadOnlyList<GeoPoint> path, GeoPoint at) => new(path, Polyline.Locate(path, at).Segment + 1);

        /// <summary>Where riding <paramref name="meters"/> on from <paramref name="at"/> gets to.</summary>
        public GeoPoint Ride(GeoPoint at, double meters)
        {
            while (meters > 0 && _next < Path.Count)
            {
                var vertex = Path[_next];
                var gap = at.DistanceTo(vertex);
                if (gap <= meters)
                {
                    at = vertex;
                    meters -= gap;
                    _next++;
                }
                else
                {
                    at = at.Move(at.BearingTo(vertex), meters);
                    meters = 0;
                }
            }
            return at;
        }
    }
}
