using System.Security.Cryptography;
using System.Text;
using Dispatchly.Domain.Customers;
using Dispatchly.Domain.Dispatch;
using Dispatchly.Domain.Geo;
using Dispatchly.Domain.Restaurants;
using Dispatchly.Domain.Riders;

namespace Dispatchly.Domain.Orders;

public enum OrderStatus
{
    Searching,
    Assigned,
    PickedUp,
    InTransit,
    Delivered,
    Cancelled,
}

public enum PaymentMethod
{
    Online,
    Cash,
}

/// <summary>Where the order goes. <see cref="Label"/> is a saved-address name such as "Home".</summary>
public sealed record OrderDrop(GeoPoint Location, string Address, string Area, string? Label);

/// <summary>
/// An order and its lifecycle (PLAN.md §3.3, §3.5). Every change that also changes the rider goes
/// through here, so an order and its rider can't disagree. Each step is recorded as an
/// <see cref="OrderEvent"/> for the timelines.
/// </summary>
public sealed class Order
{
    public const int MaxLines = 20;
    public const int MaxQuantity = 20;
    public const int MaxStars = 5;

    private readonly List<OrderItem> _items = [];
    private readonly List<OrderEvent> _events = [];
    private IReadOnlyList<GeoPoint> _route = [];
    private IReadOnlyList<GeoPoint> _pickupRoute = [];

    private Order()
    {
    }

    public int Id { get; private set; }

    /// <summary>"DL-4817". The order's public identifier.</summary>
    public string Code { get; private set; } = "";

    public int RestaurantId { get; private set; }
    public Restaurant Restaurant { get; private set; } = null!;
    public int CustomerId { get; private set; }
    public Customer Customer { get; private set; } = null!;
    public int? RiderId { get; private set; }
    public Rider? Rider { get; private set; }
    public OrderStatus Status { get; private set; }

    public GeoPoint DropLocation { get; private set; }
    public string DropAddress { get; private set; } = "";
    public string DropArea { get; private set; } = "";
    public string? DropLabel { get; private set; }

    public IReadOnlyList<OrderItem> Items => _items;
    public int TotalPaise { get; private set; }
    public PaymentMethod Payment { get; private set; }

    /// <summary>The 4-digit code the customer gives the rider at the door.</summary>
    public string DeliveryCode { get; private set; } = "";

    /// <summary>What the rider earns for this delivery.</summary>
    public int RiderPayPaise { get; private set; }

    /// <summary>
    /// Restaurant → drop along the roads (PLAN.md §3.8). Once the rider has left it, the way they
    /// came along it and then their new way on.
    /// </summary>
    public IReadOnlyList<GeoPoint> Route => _route;

    /// <summary>How long riding the whole <see cref="Route"/> takes.</summary>
    public TimeSpan RouteDuration { get; private set; }

    /// <summary>Rider → restaurant along the roads, from assignment until pickup; empty otherwise.</summary>
    public IReadOnlyList<GeoPoint> PickupRoute => _pickupRoute;

    /// <summary>How long riding the whole <see cref="PickupRoute"/> takes.</summary>
    public TimeSpan PickupDuration { get; private set; }

    /// <summary>The ride from the restaurant to the drop as planned when the order was placed, in metres along the roads.</summary>
    public double DistanceMeters { get; private set; }

    /// <summary>The radius the assignment search is currently using (§3.5).</summary>
    public int SearchRadiusMeters { get; private set; }

    public DateTimeOffset CreatedAt { get; private set; }

    /// <summary>When the food should be ready: created + the restaurant's prep time.</summary>
    public DateTimeOffset ReadyAt { get; private set; }

    public DateTimeOffset PromisedBy { get; private set; }

    /// <summary>The smoothed ETA shown to everyone (§3.8).</summary>
    public DateTimeOffset EstimatedDeliveryAt { get; private set; }

    public DateTimeOffset? AssignedAt { get; private set; }
    public DateTimeOffset? PickedUpAt { get; private set; }
    public DateTimeOffset? DeliveredAt { get; private set; }

    /// <summary>The customer's stars (1 to <see cref="MaxStars"/>), given once after delivery.</summary>
    public int? Rating { get; private set; }

    public IReadOnlyList<OrderEvent> Events => _events;

    public bool IsActive => Status is not (OrderStatus.Delivered or OrderStatus.Cancelled);

    /// <summary>"Running late" is derived, not stored: the current ETA is after the promise.</summary>
    public bool IsLate => IsActive && EstimatedDeliveryAt > PromisedBy;

    public int MinutesLate => IsLate ? (int)Math.Ceiling((EstimatedDeliveryAt - PromisedBy).TotalMinutes) : 0;

    public static Order Place(
        int number,
        Restaurant restaurant,
        Customer customer,
        IReadOnlyList<OrderItem> items,
        OrderDrop drop,
        PaymentMethod payment,
        string deliveryCode,
        DispatchPolicy policy,
        DateTimeOffset now,
        RoutePlan? route = null)
    {
        if (!customer.HasPhone)
        {
            throw new DomainException("phone_required", "Add a phone number first, so the rider can call.");
        }
        if (items.Count is 0 or > MaxLines)
        {
            throw new DomainException("invalid_items", $"An order needs 1 to {MaxLines} lines.");
        }
        if (items.Any(i => i.Quantity is < 1 or > MaxQuantity))
        {
            throw new DomainException("invalid_items", $"Each quantity must be 1 to {MaxQuantity}.");
        }
        if (deliveryCode.Length != 4 || !deliveryCode.All(char.IsAsciiDigit))
        {
            throw new ArgumentException("A delivery code is 4 digits.", nameof(deliveryCode));
        }

        var distance = restaurant.Location.DistanceTo(drop.Location);
        if (distance > policy.MaxDeliveryMeters)
        {
            throw new DomainException("drop_too_far", $"The drop is {distance / 1_000:F1} km from the restaurant; the limit is {policy.MaxDeliveryMeters / 1_000:F1} km.");
        }
        // Without a planned route, a straight line.
        route ??= policy.StraightRoute(restaurant.Location, drop.Location);
        if (route.Points.Count < 2)
        {
            throw new ArgumentException("A route has at least two points.", nameof(route));
        }
        var order = new Order
        {
            Code = OrderCode.Format(number),
            Restaurant = restaurant,
            RestaurantId = restaurant.Id,
            Customer = customer,
            CustomerId = customer.Id,
            Status = OrderStatus.Searching,
            DropLocation = drop.Location,
            DropAddress = drop.Address,
            DropArea = drop.Area,
            DropLabel = drop.Label,
            TotalPaise = items.Sum(i => i.LinePaise),
            Payment = payment,
            DeliveryCode = deliveryCode,
            RiderPayPaise = policy.RiderPayPaise(route.Meters),
            _route = route.Points,
            RouteDuration = route.Duration,
            DistanceMeters = route.Meters,
            SearchRadiusMeters = policy.FirstRadius,
            CreatedAt = now,
            ReadyAt = now.AddMinutes(restaurant.PrepMinutes),
        };
        order._items.AddRange(items);
        order.PromisedBy = order.ReadyAt + route.Duration + policy.PromiseBuffer;
        order.EstimatedDeliveryAt = order.ReadyAt + route.Duration;
        order.Record(OrderEventType.Placed, now, new OrderEventData());
        return order;
    }

    /// <summary>Widens the search with the order's age (1.5 → 3 → 5 km, §3.5). Never narrows it.</summary>
    public void WidenSearch(DispatchPolicy policy, DateTimeOffset now)
    {
        Require(OrderStatus.Searching);
        SearchRadiusMeters = Math.Max(SearchRadiusMeters, policy.RadiusForAge(now - CreatedAt));
    }

    /// <summary>The rider takes the order; <paramref name="pickup"/> is their way to the restaurant, straight when null.</summary>
    public void Assign(Rider rider, int freeRiders, double distanceMeters, DispatchPolicy policy, DateTimeOffset now, RoutePlan? pickup = null)
    {
        Require(OrderStatus.Searching);
        rider.Assign();
        Rider = rider;
        RiderId = rider.Id;
        AssignedAt = now;
        Status = OrderStatus.Assigned;
        SetPickup(pickup ?? policy.StraightRoute(rider.Location, Restaurant.Location));
        Record(OrderEventType.Assigned, now, new OrderEventData
        {
            RiderId = rider.Id,
            RiderName = rider.Name,
            FreeRiders = freeRiders,
            DistanceMeters = Math.Round(distanceMeters),
        });
        RefreshEta(policy, now);
    }

    /// <summary>Hands the order to <paramref name="next"/> before pickup; the current rider is free again.</summary>
    public void Reassign(Rider next, int freeRiders, double distanceMeters, DispatchPolicy policy, DateTimeOffset now, RoutePlan? pickup = null)
    {
        Require(OrderStatus.Assigned);
        var previous = Rider ?? throw new InvalidOperationException($"Order {Code} is Assigned without its rider loaded.");
        if (ReferenceEquals(next, previous) || (next.Id != 0 && next.Id == previous.Id))
        {
            throw new DomainException("same_rider", $"Order {Code} is already with rider {next.Id}.");
        }
        previous.Release();
        next.Assign();
        Rider = next;
        RiderId = next.Id;
        AssignedAt = now;
        SetPickup(pickup ?? policy.StraightRoute(next.Location, Restaurant.Location));
        Record(OrderEventType.Reassigned, now, new OrderEventData
        {
            RiderId = next.Id,
            RiderName = next.Name,
            FreeRiders = freeRiders,
            DistanceMeters = Math.Round(distanceMeters),
            PreviousRiderId = previous.Id,
            PreviousRiderName = previous.Name,
        });
        RefreshEta(policy, now);
    }

    /// <summary>
    /// The rider moved (they've already been moved): note arrival at the restaurant and leaving it
    /// with the food, and refresh the ETA.
    /// </summary>
    public void RiderMoved(DispatchPolicy policy, DateTimeOffset now)
    {
        var rider = RequireRider();
        var fromRestaurant = rider.Location.DistanceTo(Restaurant.Location);
        if (Status == OrderStatus.Assigned && rider.Status == RiderStatus.Assigned && fromRestaurant <= policy.ArrivalRadiusMeters)
        {
            rider.ArriveAtRestaurant();
            Record(OrderEventType.ArrivedAtRestaurant, now, RiderData(rider));
        }
        else if (Status == OrderStatus.PickedUp && fromRestaurant > policy.ArrivalRadiusMeters)
        {
            Status = OrderStatus.InTransit;
            Record(OrderEventType.OnTheWay, now, RiderData(rider));
        }
        RefreshEta(policy, now);
    }

    public void ConfirmPickup(DispatchPolicy policy, DateTimeOffset now)
    {
        Require(OrderStatus.Assigned);
        var rider = RequireRider();
        rider.PickUp();
        Status = OrderStatus.PickedUp;
        PickedUpAt = now;
        SetPickup(null);
        Record(OrderEventType.PickedUp, now, RiderData(rider));
        RefreshEta(policy, now);
    }

    public void Deliver(string code, DateTimeOffset now)
    {
        if (Status is not (OrderStatus.PickedUp or OrderStatus.InTransit))
        {
            throw new DomainException("order_not_picked_up", $"Order {Code} is {Status}; it can only be delivered after pickup.");
        }
        if (!CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(code), Encoding.ASCII.GetBytes(DeliveryCode)))
        {
            throw new DomainException("wrong_delivery_code", "That delivery code doesn't match.");
        }
        var rider = RequireRider();
        rider.CompleteDelivery();
        Status = OrderStatus.Delivered;
        DeliveredAt = now;
        Record(OrderEventType.Delivered, now, RiderData(rider));
    }

    /// <summary>
    /// The customer cancels before pickup. The rider, if any, is free again and no longer on the
    /// order; the Cancelled event keeps who it was.
    /// </summary>
    public void Cancel(DateTimeOffset now)
    {
        if (Status is not (OrderStatus.Searching or OrderStatus.Assigned))
        {
            throw new DomainException("order_not_cancellable", $"Order {Code} is {Status}; it can only be cancelled before pickup.");
        }
        var rider = Rider;
        rider?.Release();
        Rider = null;
        RiderId = null;
        Status = OrderStatus.Cancelled;
        SetPickup(null);
        Record(OrderEventType.Cancelled, now, rider is null ? new OrderEventData() : RiderData(rider));
    }

    public void Rate(int stars)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(stars, 1);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(stars, MaxStars);
        if (Status != OrderStatus.Delivered)
        {
            throw new DomainException("order_not_delivered", $"Order {Code} is {Status}; only a delivered order can be rated.");
        }
        if (Rating is not null)
        {
            throw new DomainException("already_rated", $"Order {Code} is already rated.");
        }
        Rating = stars;
    }

    /// <summary>
    /// Where the rider needs a new way to (§3.8): from where they are to the restaurant before
    /// pickup, or to the drop after, when they have none for this leg or are more than
    /// <see cref="DispatchPolicy.OffRouteMeters"/> off it. Null while they're on their way.
    /// </summary>
    public (GeoPoint From, GeoPoint To)? WayWanted(DispatchPolicy policy)
    {
        if (Rider is not { } rider)
        {
            return null;
        }
        return Status switch
        {
            OrderStatus.Assigned when _pickupRoute.Count < 2 || Polyline.Locate(_pickupRoute, rider.Location).Off > policy.OffRouteMeters
                => (rider.Location, Restaurant.Location),
            OrderStatus.PickedUp or OrderStatus.InTransit when Polyline.Locate(_route, rider.Location).Off > policy.OffRouteMeters
                => (rider.Location, DropLocation),
            _ => null,
        };
    }

    /// <summary>
    /// The rider's new way from where they are (<see cref="WayWanted"/>): to the restaurant, or to
    /// the drop after the part of the route they had come.
    /// </summary>
    public void Replan(RoutePlan way, DispatchPolicy policy, DateTimeOffset now)
    {
        if (Status == OrderStatus.Assigned)
        {
            SetPickup(way);
        }
        else if (Status is OrderStatus.PickedUp or OrderStatus.InTransit)
        {
            var left = Polyline.Locate(_route, way.Points[0]);
            var length = Polyline.Length(_route);
            var come = length > 0 ? RouteDuration * (left.Along / length) : TimeSpan.Zero;
            _route = [.. _route.Take(left.Segment + 1), left.Point, .. way.Points];
            RouteDuration = come + way.Duration;
        }
        else
        {
            throw new DomainException("order_wrong_status", $"Order {Code} is {Status}; only a rider on the way gets a new route.");
        }
        RefreshEta(policy, now);
    }

    /// <summary>How far the rider still has to ride along the roads, via the restaurant before pickup. Null without a rider.</summary>
    public double? MetersToGo()
    {
        if (!IsActive || Rider is not { } rider)
        {
            return null;
        }
        if (Status != OrderStatus.Assigned)
        {
            return Ahead(_route, RouteDuration, rider.Location).Meters;
        }
        var toRestaurant = _pickupRoute.Count >= 2
            ? Ahead(_pickupRoute, PickupDuration, rider.Location).Meters
            : rider.Location.DistanceTo(Restaurant.Location);
        return toRestaurant + DistanceMeters;
    }

    /// <summary>
    /// Re-estimates the delivery time from where things are now, by the time left on the routes
    /// (§3.8), and moves the shown ETA towards it, smoothed.
    /// </summary>
    public void RefreshEta(DispatchPolicy policy, DateTimeOffset now)
    {
        if (!IsActive)
        {
            return;
        }
        var estimate = Status switch
        {
            // Nobody yet: at best the food is ready on time and goes straight out.
            OrderStatus.Searching => Max(ReadyAt, now) + RouteDuration,
            OrderStatus.Assigned => Max(ReadyAt, now + PickupAhead(RequireRider().Location, policy).Duration) + RouteDuration,
            _ => now + Ahead(_route, RouteDuration, RequireRider().Location).Duration,
        };
        EstimatedDeliveryAt = policy.SmoothEta(EstimatedDeliveryAt, estimate);
    }

    /// <summary>What's left of the way to the restaurant from <paramref name="at"/>; straight, if there's no route.</summary>
    private (double Meters, TimeSpan Duration) PickupAhead(GeoPoint at, DispatchPolicy policy)
    {
        if (_pickupRoute.Count >= 2)
        {
            return Ahead(_pickupRoute, PickupDuration, at);
        }
        var meters = at.DistanceTo(Restaurant.Location);
        return (meters, policy.Travel(meters));
    }

    /// <summary>What's left of <paramref name="way"/> from the point on it nearest <paramref name="at"/>: its length, and its share of the ride time.</summary>
    private static (double Meters, TimeSpan Duration) Ahead(IReadOnlyList<GeoPoint> way, TimeSpan duration, GeoPoint at)
    {
        var length = Polyline.Length(way);
        if (length <= 0)
        {
            return (0, TimeSpan.Zero);
        }
        var meters = length - Polyline.Locate(way, at).Along;
        return (meters, duration * (meters / length));
    }

    private void SetPickup(RoutePlan? way)
    {
        _pickupRoute = way?.Points ?? [];
        PickupDuration = way?.Duration ?? TimeSpan.Zero;
    }

    private static DateTimeOffset Max(DateTimeOffset a, DateTimeOffset b) => a > b ? a : b;

    private static OrderEventData RiderData(Rider rider) => new() { RiderId = rider.Id, RiderName = rider.Name };

    private void Record(OrderEventType type, DateTimeOffset at, OrderEventData data) =>
        _events.Add(new OrderEvent(type, at, data));

    private void Require(OrderStatus status)
    {
        if (Status != status)
        {
            throw new DomainException("order_wrong_status", $"Order {Code} is {Status}, not {status}.");
        }
    }

    private Rider RequireRider() =>
        Rider ?? throw new InvalidOperationException($"Order {Code} has no rider loaded.");
}

public sealed class OrderItem
{
    public required string MenuItemId { get; init; }
    public required string Name { get; init; }
    public required int Quantity { get; init; }
    public required int UnitPricePaise { get; init; }

    public int LinePaise => Quantity * UnitPricePaise;

    public static OrderItem From(MenuItem item, int quantity) => new()
    {
        MenuItemId = item.Id,
        Name = item.Name,
        Quantity = quantity,
        UnitPricePaise = item.PricePaise,
    };
}

/// <summary>Order codes: "DL-" and a number from a database sequence.</summary>
public static class OrderCode
{
    public const string Prefix = "DL-";

    public static string Format(int number) => FormattableString.Invariant($"{Prefix}{number}");

    public static bool IsValid(string code) =>
        code.StartsWith(Prefix, StringComparison.Ordinal)
        && code.Length > Prefix.Length
        && code.Length <= Prefix.Length + 9
        && code[Prefix.Length..].All(char.IsAsciiDigit);
}
