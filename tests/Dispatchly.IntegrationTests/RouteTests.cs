using System.Net;
using Dispatchly.Application;
using Dispatchly.Application.Abstractions;
using Dispatchly.Application.Live;
using Dispatchly.Domain.Geo;
using Dispatchly.Domain.Orders;
using Dispatchly.IntegrationTests.Support;
using Microsoft.Extensions.DependencyInjection;

namespace Dispatchly.IntegrationTests;

/// <summary>Orders and riders on the ways the route planner finds (PLAN.md §3.8).</summary>
public sealed class RouteTests(PostgisServer postgis)
{
    [Fact]
    public async Task Orders_ride_the_planned_ways_and_a_rider_off_theirs_gets_a_new_one()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None, services: s => s.AddSingleton<IRoutePlanner, AroundTheCorner>());
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var rider = await world.RiderAsync(restaurant.Location, 800, bearing: 45);
        var cafe = restaurant.Location;
        var drop = cafe.Move(180, 2_000).Move(90, 1_000);
        var dispatcher = app.Dispatcher();
        await using var live = await LiveClient.ConnectAsync(app, app.Token(Role.Dispatcher));
        await live.InvokeAsync("JoinDispatch");

        var order = await (await app.Customer(customer.Id).PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant, drop)))
            .ReadAsync<OrderDetails>(HttpStatusCode.Created);

        // Round the corner to the door, and the rider's own way to the café: the order is measured
        // along them, not as the crow flies.
        AssertWay(AroundTheCorner.Way(cafe, drop), order.Route);
        Assert.InRange(order.DistanceMeters, 2_990, 3_010);
        AssertWay(AroundTheCorner.Way(rider.Location, cafe), order.PickupRoute);
        var toCafe = Polyline.Length(AroundTheCorner.Way(rider.Location, cafe));
        Assert.InRange(order.RemainingMeters!.Value, toCafe + 2_990, toCafe + 3_010);

        // 300 m off the way to the café: a new one from there.
        var astray = rider.Location.Move(270, 300);
        await PostLocationAsync(app, rider.Id, astray);
        var replanned = await dispatcher.GetJsonAsync<OrderDetails>($"/api/v1/orders/{order.Code}");
        AssertWay(AroundTheCorner.Way(astray, cafe), replanned.PickupRoute);
        await live.WaitForAsync(LiveMessages.OrderChanged, m =>
            m.Payload<OrderSummary>() is { PickupRoute: [var first, ..] } s && s.Code == order.Code && At(first).DistanceTo(astray) < 1);

        // Along it, the way stays.
        var corner = AroundTheCorner.Way(astray, cafe)[1];
        await PostLocationAsync(app, rider.Id, corner);
        AssertWay(AroundTheCorner.Way(astray, cafe), (await dispatcher.GetJsonAsync<OrderDetails>($"/api/v1/orders/{order.Code}")).PickupRoute);

        // With the food, the way to the café is done.
        await PostLocationAsync(app, rider.Id, cafe);
        var pickedUp = await (await app.Rider(rider.Id).PostJsonAsync("/api/v1/rider/task/pickup")).ReadAsync<RiderTaskView>();
        Assert.Null(pickedUp.Task?.PickupRoute);
        Assert.Null((await dispatcher.GetJsonAsync<OrderDetails>($"/api/v1/orders/{order.Code}")).PickupRoute);

        // East where the way goes south first: the way they've come, then a new one to the door.
        var detour = cafe.Move(90, 400);
        await PostLocationAsync(app, rider.Id, detour);
        var rerouted = await dispatcher.GetJsonAsync<OrderDetails>($"/api/v1/orders/{order.Code}");
        Assert.True(At(rerouted.Route[0]).DistanceTo(cafe) < 1);
        AssertWay(AroundTheCorner.Way(detour, drop), rerouted.Route.TakeLast(3).ToList());
        var ahead = Polyline.Length(AroundTheCorner.Way(detour, drop));
        Assert.InRange(rerouted.RemainingMeters!.Value, ahead - 10, ahead + 10);
    }

    private static async Task PostLocationAsync(TestApp app, int riderId, GeoPoint at)
    {
        var response = await app.Rider(riderId).PostJsonAsync("/api/v1/rider/location", new { lat = at.Lat, lng = at.Lng });
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    private static void AssertWay(IReadOnlyList<GeoPoint> expected, IReadOnlyList<Position>? actual)
    {
        Assert.NotNull(actual);
        Assert.Equal(expected.Count, actual.Count);
        Assert.All(expected.Zip(actual), p => Assert.True(p.First.DistanceTo(At(p.Second)) < 1, $"{p.Second} is off {p.First}"));
    }

    private static GeoPoint At(Position p) => new(p.Lat, p.Lng);

    /// <summary>Roads that run north–south, then east–west: every way turns one corner, at 18 km/h.</summary>
    private sealed class AroundTheCorner : IRoutePlanner
    {
        public static IReadOnlyList<GeoPoint> Way(GeoPoint from, GeoPoint to) => [from, new GeoPoint(to.Lat, from.Lng), to];

        public Task<RoutePlan> PlanAsync(GeoPoint from, GeoPoint to, CancellationToken ct)
        {
            var way = Way(from, to);
            var meters = Polyline.Length(way);
            return Task.FromResult(new RoutePlan(way, meters, TimeSpan.FromSeconds(meters / 5)));
        }
    }
}
