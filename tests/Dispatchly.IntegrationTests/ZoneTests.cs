using System.Net;
using Dispatchly.Application;
using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Geo;
using Dispatchly.Domain.Orders;
using Dispatchly.IntegrationTests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Dispatchly.IntegrationTests;

/// <summary>The city split along the Yamuna, and riders found on the restaurant's side of it (PLAN.md §3.3).</summary>
public sealed class ZoneTests(PostgisServer postgis)
{
    private static readonly GeoPoint Ito = new(28.6286, 77.2410);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_city_is_split_along_the_Yamuna()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);

        Assert.Equal(["East bank", "West bank"], await app.QueryAsync(db => db.Database
            .SqlQueryRaw<string>("""SELECT name AS "Value" FROM zones WHERE ST_IsValid(boundary::geometry) ORDER BY name""")
            .ToListAsync(Ct)));
        Assert.Equal("West bank", await ZoneAsync(app, World.KhanMarket));
        Assert.Equal("West bank", await ZoneAsync(app, Ito));
        Assert.Equal("West bank", await ZoneAsync(app, new GeoPoint(28.5900, 77.2510))); // Nizamuddin East
        Assert.Equal("East bank", await ZoneAsync(app, new GeoPoint(28.6304, 77.2773))); // Laxmi Nagar
        Assert.Equal("East bank", await ZoneAsync(app, new GeoPoint(28.6080, 77.2950))); // Mayur Vihar
    }

    [Fact]
    public async Task A_rider_across_the_river_is_not_sent_however_near()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        // By the river at ITO: 1.2 km east is across it, nearer than the rider 1.4 km west.
        var restaurant = await world.RestaurantAsync(Ito.Move(90, 600));
        var across = await world.RiderAsync(restaurant.Location, 1_200, bearing: 90);
        var west = await world.RiderAsync(restaurant.Location, 1_400, bearing: 270);
        Assert.Equal("West bank", await ZoneAsync(app, restaurant.Location));
        Assert.Equal("East bank", await ZoneAsync(app, across.Location));
        var customer = await world.CustomerAsync();

        var order = await (await app.Customer(customer.Id).PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant)))
            .ReadAsync<OrderDetails>(HttpStatusCode.Created);

        Assert.Equal(west.Id, order.Rider?.Id);
        // "Nearest of 1 free rider": the one across the river isn't counted.
        Assert.Equal(1, order.Timeline.Single(e => e.Type == OrderEventType.Assigned).FreeRiders);
        // Nor is anyone else free to take it over.
        await (await app.Dispatcher().PostJsonAsync($"/api/v1/orders/{order.Code}/reassign"))
            .AssertProblemAsync(HttpStatusCode.Conflict, "no_free_rider");
    }

    [Fact]
    public async Task The_simulator_knows_which_side_of_the_river_each_restaurant_is_on()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var west = await world.RestaurantAsync(Ito);
        var east = await world.RestaurantAsync(new GeoPoint(28.6304, 77.2773)); // Laxmi Nagar

        await using var scope = app.Services.CreateAsyncScope();
        var city = await scope.ServiceProvider.GetRequiredService<ISimulationReader>().CityAsync(Ct);
        var zones = await app.QueryAsync(db => db.Zones.ToDictionaryAsync(z => z.Id, z => z.Name, Ct));

        Assert.Equal("West bank", zones[city.Restaurants.Single(r => r.Id == west.Id).ZoneId!.Value]);
        Assert.Equal("East bank", zones[city.Restaurants.Single(r => r.Id == east.Id).ZoneId!.Value]);
        // It has the zones' shapes too, and finds each restaurant in the zone PostGIS does.
        Assert.Equal(zones.Keys.Order(), city.Zones!.Select(z => z.Id));
        Assert.All(city.Restaurants, r => Assert.Equal(r.ZoneId, city.Zones!.Single(z => z.Covers(r.Location)).Id));
    }

    private static Task<string?> ZoneAsync(TestApp app, GeoPoint at) =>
        app.QueryAsync(db => db.Database
            .SqlQueryRaw<string>(
                """SELECT name AS "Value" FROM zones WHERE ST_Covers(boundary, ST_SetSRID(ST_MakePoint({0}, {1}), 4326)::geography)""",
                at.Lng, at.Lat)
            .SingleOrDefaultAsync(Ct));
}
