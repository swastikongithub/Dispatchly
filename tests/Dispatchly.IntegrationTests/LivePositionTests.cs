using System.Net;
using Dispatchly.Application;
using Dispatchly.Application.Live;
using Dispatchly.Domain.Geo;
using Dispatchly.IntegrationTests.Support;
using Microsoft.EntityFrameworkCore;

namespace Dispatchly.IntegrationTests;

/// <summary>
/// Riders' positions (PLAN.md §3.1): every fix goes to Redis and is live at once; the database
/// gets a rider's on every fix while they're on a delivery, and a free rider's every 10 s.
/// </summary>
public sealed class LivePositionTests(PostgisServer postgis)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_free_rider_is_live_at_every_fix_and_saved_every_ten_seconds()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var start = World.KhanMarket;
        var account = await new World(app).RiderAsync(start, 0);
        var rider = app.Rider(account.Id);

        // Saved a moment ago, when they were added: this fix is live, and the database keeps the old one.
        var east = start.Move(90, 200);
        await PostLocationAsync(rider, east);
        await AssertLiveAtAsync(app, account.Id, east, bearing: 90);
        AssertNear(start, (await SavedAsync(app, account.Id)).Location);

        // Ten seconds after the save, the next fix is saved too, heading on from the last fix.
        await app.ExecuteAsync(db => db.Riders.Where(r => r.Id == account.Id)
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.LastSeenAt, account.LastSeenAt.AddSeconds(-10)), Ct));
        var south = east.Move(180, 200);
        await PostLocationAsync(rider, south);
        var saved = await SavedAsync(app, account.Id);
        AssertNear(south, saved.Location);
        Assert.InRange(saved.Bearing, 179, 181);
        await AssertLiveAtAsync(app, account.Id, south, bearing: 180);
    }

    [Fact]
    public async Task A_rider_on_a_delivery_is_saved_at_every_fix()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var account = await world.RiderAsync(restaurant.Location, 300);
        var placed = await (await app.Customer(customer.Id).PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant)))
            .ReadAsync<OrderDetails>(HttpStatusCode.Created);
        Assert.Equal(account.Id, placed.Rider?.Id);
        var rider = app.Rider(account.Id);

        // Moments apart, and each one saved: arrival and the ETA are worked out from the database.
        foreach (var meters in new[] { 200, 100 })
        {
            var fix = restaurant.Location.Move(0, meters);
            await PostLocationAsync(rider, fix);
            AssertNear(fix, (await SavedAsync(app, account.Id)).Location);
        }
    }

    [Fact]
    public async Task A_rider_just_given_an_order_is_followed_from_their_latest_fix()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None, new Dictionary<string, string?>
        {
            ["Workers:LiveBroadcast"] = "true",
            ["Live:BatchInterval"] = "00:00:00.300",
        });
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var account = await world.RiderAsync(restaurant.Location, 600);
        // Free, so the database still has them 600 m away.
        var nearer = restaurant.Location.Move(0, 300);
        await PostLocationAsync(app.Rider(account.Id), nearer);
        var placed = await (await app.Customer(customer.Id).PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant)))
            .ReadAsync<OrderDetails>(HttpStatusCode.Created);
        Assert.Equal(account.Id, placed.Rider?.Id);
        await using var tracking = await LiveClient.ConnectAsync(app, app.Token(Role.Customer, customerId: customer.Id));
        await tracking.InvokeAsync("JoinOrder", placed.Code);

        var position = (await tracking.WaitForAsync(LiveMessages.RiderPosition)).Payload<RiderPosition>();

        AssertNear(nearer, new GeoPoint(position.Location.Lat, position.Location.Lng));
        // 300 m to the restaurant, then 2.5 km to the door.
        Assert.InRange(position.RemainingMeters!.Value, 2_780, 2_820);
    }

    [Fact]
    public async Task Scaled_out_one_instance_s_tick_reaches_another_s_clients_with_a_fix_sent_to_it()
    {
        // One instance runs the live tick; the dispatcher and the rider's fix reach the other.
        await using var ticking = await TestApp.StartAsync(postgis, Seed.None, new Dictionary<string, string?>
        {
            ["Workers:LiveBroadcast"] = "true",
            ["Live:BatchInterval"] = "00:00:00.300",
        });
        await using var other = ticking.Another();
        var start = World.KhanMarket;
        var account = await new World(ticking).RiderAsync(start, 0);
        await using var dispatcher = await LiveClient.ConnectAsync(other, other.Token(Role.Dispatcher));
        await dispatcher.InvokeAsync("JoinDispatch");

        var east = start.Move(90, 200);
        await PostLocationAsync(other.Rider(account.Id), east);

        // Through Redis: the fix the other instance got, in the batch the ticking one sent.
        await dispatcher.WaitForAsync(LiveMessages.RidersBatch, m => m.Payload<RidersBatch>().Riders
            .Any(r => r.Id == account.Id && new GeoPoint(r.Lat, r.Lng).DistanceTo(east) < 2 && r.Bearing == 90));
        AssertNear(start, (await SavedAsync(ticking, account.Id)).Location);
    }

    /// <summary>On the dispatchers' map, the landing page's and the rider's own app.</summary>
    private static async Task AssertLiveAtAsync(TestApp app, int riderId, GeoPoint at, double bearing)
    {
        var dashboard = (await app.Dispatcher().GetJsonAsync<LiveSnapshot>("/api/v1/live/snapshot")).Riders.Single(r => r.Id == riderId);
        AssertNear(at, new GeoPoint(dashboard.Location.Lat, dashboard.Location.Lng));
        Assert.InRange(dashboard.Bearing, bearing - 1, bearing + 1);
        var point = (await app.Client().GetJsonAsync<PublicSnapshot>("/api/v1/live/public")).Riders.Single(r => r.Id == riderId);
        Assert.True(new GeoPoint(point.Lat, point.Lng).DistanceTo(at) < 2);
        var self = (await app.Rider(riderId).GetJsonAsync<RiderTaskView>("/api/v1/rider/task")).Rider;
        AssertNear(at, new GeoPoint(self.Location.Lat, self.Location.Lng));
    }

    private static Task<Domain.Riders.Rider> SavedAsync(TestApp app, int riderId) =>
        app.QueryAsync(db => db.Riders.AsNoTracking().SingleAsync(r => r.Id == riderId, Ct));

    private static void AssertNear(GeoPoint expected, GeoPoint actual) =>
        Assert.True(actual.DistanceTo(expected) < 1, $"{actual} is {actual.DistanceTo(expected):0} m from {expected}.");

    private static async Task PostLocationAsync(HttpClient rider, GeoPoint at) =>
        Assert.Equal(HttpStatusCode.NoContent, (await rider.PostJsonAsync("/api/v1/rider/location", new LocationUpdate(at.Lat, at.Lng, null))).StatusCode);
}
