using Dispatchly.Domain;
using Dispatchly.Domain.Geo;
using Dispatchly.Domain.Orders;
using Dispatchly.Domain.Riders;

namespace Dispatchly.UnitTests.Domain;

public sealed class OrderTests
{
    private static readonly DateTimeOffset Now = Build.Now;

    [Fact]
    public void A_placed_order_is_searching_within_1_5_km_and_priced_on_the_server()
    {
        var order = Build.Order();

        Assert.Equal("DL-4817", order.Code);
        Assert.Equal(OrderStatus.Searching, order.Status);
        Assert.Equal(1_500, order.SearchRadiusMeters);
        Assert.Equal(64_000, order.TotalPaise);
        Assert.Equal(Now.AddMinutes(12), order.ReadyAt);
        Assert.Equal([Build.KhanMarket, Build.LajpatNagar], order.Route);
        Assert.Equal(order.ReadyAt + Build.Policy.Travel(order.DistanceMeters) + Build.Policy.PromiseBuffer, order.PromisedBy);
        Assert.False(order.IsLate);
        Assert.Equal(OrderEventType.Placed, Assert.Single(order.Events).Type);
    }

    [Fact]
    public void An_order_needs_at_least_one_line_with_a_sensible_quantity()
    {
        var restaurant = Build.Restaurant();
        var drop = new OrderDrop(Build.LajpatNagar, "B-14", "Lajpat Nagar II", null);

        var empty = Assert.Throws<DomainException>(() => Order.Place(
            1, restaurant, Build.Customer(), [], drop, PaymentMethod.Cash, "1234", Build.Policy, Now));
        var tooMany = Assert.Throws<DomainException>(() => Order.Place(
            1, restaurant, Build.Customer(), [OrderItem.From(restaurant.Menu[0], 21)], drop, PaymentMethod.Cash, "1234", Build.Policy, Now));

        Assert.Equal("invalid_items", empty.Code);
        Assert.Equal("invalid_items", tooMany.Code);
    }

    [Fact]
    public void A_drop_more_than_8_km_from_the_restaurant_is_refused()
    {
        var restaurant = Build.Restaurant();
        var farAway = new OrderDrop(Build.KhanMarket.Move(0, 8_100), "Somewhere", "Rohini", null);

        var error = Assert.Throws<DomainException>(() => Order.Place(
            1, restaurant, Build.Customer(), [OrderItem.From(restaurant.Menu[0], 1)], farAway, PaymentMethod.Cash, "1234", Build.Policy, Now));

        Assert.Equal("drop_too_far", error.Code);
    }

    [Fact]
    public void The_search_widens_with_the_orders_age_and_never_narrows()
    {
        var order = Build.Order();

        order.WidenSearch(Build.Policy, Now.AddSeconds(6));
        Assert.Equal(3_000, order.SearchRadiusMeters);

        order.WidenSearch(Build.Policy, Now.AddSeconds(1));
        Assert.Equal(3_000, order.SearchRadiusMeters);
    }

    [Fact]
    public void Assigning_records_how_many_riders_were_free_and_how_far_the_chosen_one_was()
    {
        var order = Build.Order();
        var rider = Build.Rider();

        order.Assign(rider, freeRiders: 4, distanceMeters: 612.4, Build.Policy, Now);

        Assert.Equal(OrderStatus.Assigned, order.Status);
        Assert.Equal(RiderStatus.Assigned, rider.Status);
        Assert.Same(rider, order.Rider);
        Assert.Equal(Now, order.AssignedAt);
        var assigned = order.Events[^1];
        Assert.Equal(OrderEventType.Assigned, assigned.Type);
        Assert.Equal(4, assigned.Data.FreeRiders);
        Assert.Equal(612, assigned.Data.DistanceMeters);
        Assert.Equal("Aman Verma", assigned.Data.RiderName);
    }

    [Fact]
    public void A_rider_who_isnt_available_cant_be_assigned()
    {
        var busy = Build.Rider();
        Build.Order().Assign(busy, 1, 100, Build.Policy, Now);

        var second = Assert.Throws<DomainException>(() => Build.Order().Assign(busy, 1, 100, Build.Policy, Now));
        var offline = Assert.Throws<DomainException>(() => Build.Order().Assign(Build.Rider(online: false), 1, 100, Build.Policy, Now));

        Assert.Equal("rider_not_available", second.Code);
        Assert.Equal("rider_not_available", offline.Code);
    }

    [Fact]
    public void An_order_goes_from_restaurant_to_door_and_frees_its_rider()
    {
        var order = Build.Order();
        var rider = Build.Rider();
        order.Assign(rider, 1, 600, Build.Policy, Now);

        rider.MoveTo(Build.KhanMarket.Move(90, 20), null, Now.AddMinutes(3));
        order.RiderMoved(Build.Policy, Now.AddMinutes(3));
        Assert.Equal(RiderStatus.AtRestaurant, rider.Status);

        order.ConfirmPickup(Build.Policy, Now.AddMinutes(12));
        Assert.Equal((OrderStatus.PickedUp, RiderStatus.Delivering), (order.Status, rider.Status));

        rider.MoveTo(Build.KhanMarket.Move(160, 400), null, Now.AddMinutes(14));
        order.RiderMoved(Build.Policy, Now.AddMinutes(14));
        Assert.Equal(OrderStatus.InTransit, order.Status);

        order.Deliver("4821", Now.AddMinutes(24));
        Assert.Equal((OrderStatus.Delivered, RiderStatus.Available), (order.Status, rider.Status));
        Assert.Equal(Now.AddMinutes(24), order.DeliveredAt);
        Assert.Equal(
            [
                OrderEventType.Placed, OrderEventType.Assigned, OrderEventType.ArrivedAtRestaurant,
                OrderEventType.PickedUp, OrderEventType.OnTheWay, OrderEventType.Delivered,
            ],
            order.Events.Select(e => e.Type));
    }

    [Fact]
    public void A_wrong_delivery_code_changes_nothing()
    {
        var order = Build.Order();
        var rider = Build.Rider();
        order.Assign(rider, 1, 600, Build.Policy, Now);
        order.ConfirmPickup(Build.Policy, Now.AddMinutes(12));

        var error = Assert.Throws<DomainException>(() => order.Deliver("1234", Now.AddMinutes(20)));

        Assert.Equal("wrong_delivery_code", error.Code);
        Assert.Equal((OrderStatus.PickedUp, RiderStatus.Delivering), (order.Status, rider.Status));
    }

    [Fact]
    public void An_order_cant_be_delivered_before_pickup()
    {
        var order = Build.Order();
        order.Assign(Build.Rider(), 1, 600, Build.Policy, Now);

        var error = Assert.Throws<DomainException>(() => order.Deliver("4821", Now));

        Assert.Equal("order_not_picked_up", error.Code);
    }

    [Fact]
    public void Reassigning_hands_the_order_over_and_frees_the_previous_rider()
    {
        var order = Build.Order();
        var aman = Build.Rider();
        var ritika = Build.Rider("Ritika Sharma");
        order.Assign(aman, 3, 600, Build.Policy, Now);

        order.Reassign(ritika, 2, 900, Build.Policy, Now.AddMinutes(1));

        Assert.Same(ritika, order.Rider);
        Assert.Equal((RiderStatus.Available, RiderStatus.Assigned), (aman.Status, ritika.Status));
        var reassigned = order.Events[^1];
        Assert.Equal(OrderEventType.Reassigned, reassigned.Type);
        Assert.Equal(("Ritika Sharma", "Aman Verma"), (reassigned.Data.RiderName, reassigned.Data.PreviousRiderName));
    }

    [Fact]
    public void A_picked_up_order_cant_be_reassigned()
    {
        var order = Build.Order();
        order.Assign(Build.Rider(), 1, 600, Build.Policy, Now);
        order.ConfirmPickup(Build.Policy, Now.AddMinutes(12));

        var error = Assert.Throws<DomainException>(() => order.Reassign(Build.Rider("Imran Ali"), 1, 300, Build.Policy, Now));

        Assert.Equal("order_wrong_status", error.Code);
    }

    [Fact]
    public void Cancelling_before_pickup_frees_the_rider_and_the_timeline_keeps_who_it_was()
    {
        var order = Build.Order();
        var rider = Build.Rider();
        order.Assign(rider, 1, 600, Build.Policy, Now);
        rider.MoveTo(Build.KhanMarket.Move(90, 20), null, Now.AddMinutes(3));
        order.RiderMoved(Build.Policy, Now.AddMinutes(3));

        order.Cancel(Now.AddMinutes(4));

        Assert.Equal((OrderStatus.Cancelled, RiderStatus.Available), (order.Status, rider.Status));
        Assert.False(order.IsActive);
        Assert.Null(order.Rider);
        Assert.Null(order.RiderId);
        var cancelled = order.Events[^1];
        Assert.Equal((OrderEventType.Cancelled, Now.AddMinutes(4)), (cancelled.Type, cancelled.At));
        Assert.Equal("Aman Verma", cancelled.Data.RiderName);
    }

    [Fact]
    public void An_order_still_looking_for_a_rider_can_be_cancelled_once()
    {
        var order = Build.Order();

        order.Cancel(Now.AddMinutes(1));

        Assert.Equal(OrderStatus.Cancelled, order.Status);
        Assert.Null(order.Events[^1].Data.RiderId);
        Assert.Equal("order_not_cancellable", Assert.Throws<DomainException>(() => order.Cancel(Now.AddMinutes(2))).Code);
    }

    [Fact]
    public void A_picked_up_order_cant_be_cancelled()
    {
        var order = Build.Order();
        var rider = Build.Rider();
        order.Assign(rider, 1, 600, Build.Policy, Now);
        order.ConfirmPickup(Build.Policy, Now.AddMinutes(12));

        var error = Assert.Throws<DomainException>(() => order.Cancel(Now.AddMinutes(13)));

        Assert.Equal("order_not_cancellable", error.Code);
        Assert.Equal((OrderStatus.PickedUp, RiderStatus.Delivering), (order.Status, rider.Status));
    }

    [Fact]
    public void A_delivered_order_is_rated_once_with_1_to_5_stars()
    {
        var order = Build.Order();
        order.Assign(Build.Rider(), 1, 600, Build.Policy, Now);
        order.ConfirmPickup(Build.Policy, Now.AddMinutes(12));
        order.Deliver("4821", Now.AddMinutes(24));
        Assert.Throws<ArgumentOutOfRangeException>(() => order.Rate(0));
        Assert.Throws<ArgumentOutOfRangeException>(() => order.Rate(6));

        order.Rate(4);

        Assert.Equal(4, order.Rating);
        Assert.Equal("already_rated", Assert.Throws<DomainException>(() => order.Rate(5)).Code);
        Assert.Equal(4, order.Rating);
    }

    [Fact]
    public void Only_a_delivered_order_can_be_rated()
    {
        var order = Build.Order();

        var error = Assert.Throws<DomainException>(() => order.Rate(5));

        Assert.Equal("order_not_delivered", error.Code);
        Assert.Null(order.Rating);
    }

    [Fact]
    public void Running_late_is_derived_from_the_eta_and_the_promise()
    {
        var order = Build.Order();
        var rider = Build.Rider(at: Build.KhanMarket.Move(0, 4_000));
        order.Assign(rider, 1, 4_000, Build.Policy, Now);
        order.ConfirmPickup(Build.Policy, Now.AddMinutes(40));

        // Far from the drop well after the promise: the smoothed ETA jumps past it.
        rider.MoveTo(Build.KhanMarket.Move(0, 3_000), null, Now.AddMinutes(40));
        order.RiderMoved(Build.Policy, Now.AddMinutes(40));

        Assert.True(order.IsLate);
        Assert.Equal((int)Math.Ceiling((order.EstimatedDeliveryAt - order.PromisedBy).TotalMinutes), order.MinutesLate);
    }

    [Fact]
    public void A_road_route_sets_the_distance_the_pay_and_the_promise()
    {
        var restaurant = Build.Restaurant();
        var bend = Build.KhanMarket.Move(180, 2_000);
        var road = new RoutePlan([Build.KhanMarket, bend, Build.LajpatNagar], 5_600, TimeSpan.FromMinutes(15));

        var order = Order.Place(
            1, restaurant, Build.Customer(), [OrderItem.From(restaurant.Menu[0], 1)],
            new OrderDrop(Build.LajpatNagar, "B-14", "Lajpat Nagar II", null), PaymentMethod.Cash, "1234", Build.Policy, Now, road);

        Assert.Equal(road.Points, order.Route);
        Assert.Equal(5_600, order.DistanceMeters);
        Assert.Equal(Build.Policy.RiderPayPaise(5_600), order.RiderPayPaise);
        Assert.Equal(order.ReadyAt.AddMinutes(15), order.EstimatedDeliveryAt);
        Assert.Equal(order.ReadyAt.AddMinutes(15) + Build.Policy.PromiseBuffer, order.PromisedBy);
    }

    [Fact]
    public void The_riders_way_to_the_restaurant_counts_until_pickup()
    {
        var order = Build.Order(Build.Restaurant(prepMinutes: 5));
        var rider = Build.Rider(at: Build.KhanMarket.Move(0, 1_000));
        var pickup = new RoutePlan([rider.Location, Build.KhanMarket], 1_000, TimeSpan.FromMinutes(9));

        order.Assign(rider, 1, 1_000, Build.Policy, Now, pickup);

        Assert.Equal(pickup.Points, order.PickupRoute);
        // Nine minutes to the restaurant, after the food is ready at five, then the ride.
        Assert.Equal(Now.AddMinutes(9) + order.RouteDuration, order.EstimatedDeliveryAt);
        Assert.Equal(1_000 + order.DistanceMeters, order.MetersToGo()!.Value, 0.5);

        order.ConfirmPickup(Build.Policy, Now.AddMinutes(9));
        Assert.Empty(order.PickupRoute);
    }

    [Fact]
    public void A_rider_on_their_way_wants_no_new_one_and_off_it_by_150_m_does()
    {
        var order = Build.Order();
        var rider = Build.Rider(at: Build.KhanMarket.Move(0, 1_000));
        order.Assign(rider, 1, 1_000, Build.Policy, Now);

        rider.MoveTo(Build.KhanMarket.Move(0, 500).Move(90, 100), null, Now.AddMinutes(2));
        Assert.Null(order.WayWanted(Build.Policy));

        rider.MoveTo(Build.KhanMarket.Move(0, 500).Move(90, 200), null, Now.AddMinutes(3));
        Assert.Equal((rider.Location, Build.KhanMarket), order.WayWanted(Build.Policy));

        order.ConfirmPickup(Build.Policy, Now.AddMinutes(12));
        rider.MoveTo(Build.KhanMarket.Move(270, 400), null, Now.AddMinutes(13));
        Assert.Equal((rider.Location, Build.LajpatNagar), order.WayWanted(Build.Policy));
    }

    [Fact]
    public void A_new_way_to_the_door_keeps_the_way_come_and_its_time()
    {
        var order = Build.Order();
        var rider = Build.Rider();
        order.Assign(rider, 1, 600, Build.Policy, Now);
        order.ConfirmPickup(Build.Policy, Now.AddMinutes(12));
        var length = Polyline.Length(order.Route);
        var left = Polyline.PointAlong(order.Route, length / 4);
        // Off to the side, square to the way it was going.
        var detour = left.Move(Build.KhanMarket.BearingTo(Build.LajpatNagar) + 90, 300);
        rider.MoveTo(detour, null, Now.AddMinutes(15));
        var way = new RoutePlan([detour, Build.LajpatNagar], detour.DistanceTo(Build.LajpatNagar), TimeSpan.FromMinutes(11));
        var whole = order.RouteDuration;

        order.Replan(way, Build.Policy, Now.AddMinutes(15));

        Assert.Equal(Build.KhanMarket, order.Route[0]);
        Assert.Equal(0, order.Route[1].DistanceTo(left), 1.0);
        Assert.Equal(way.Points, order.Route.Skip(2));
        Assert.Equal((whole / 4 + way.Duration).TotalSeconds, order.RouteDuration.TotalSeconds, 1.0);
        Assert.Equal(way.Meters, order.MetersToGo()!.Value, 1.0);
        Assert.Null(order.WayWanted(Build.Policy));
    }

    [Fact]
    public void Only_a_rider_on_the_way_gets_a_new_route()
    {
        var order = Build.Order();

        var error = Assert.Throws<DomainException>(() => order.Replan(
            Build.Policy.StraightRoute(Build.KhanMarket, Build.LajpatNagar), Build.Policy, Now));

        Assert.Equal("order_wrong_status", error.Code);
    }

    [Theory]
    [InlineData("DL-4817", true)]
    [InlineData("DL-12345", true)]
    [InlineData("DL-", false)]
    [InlineData("dl-4817", false)]
    [InlineData("DL-48a7", false)]
    public void Order_codes_are_DL_and_digits(string code, bool valid)
    {
        Assert.Equal(valid, OrderCode.IsValid(code));
    }
}
