using System.Net;
using Dispatchly.Application;
using Dispatchly.IntegrationTests.Support;

namespace Dispatchly.IntegrationTests;

/// <summary>POST /orders/{code}/rating: the customer rates a delivered order once, 1 to 5 stars.</summary>
public sealed class RateOrderTests(PostgisServer postgis)
{
    [Fact]
    public async Task A_delivered_order_is_rated_once_and_the_rating_comes_back_with_the_order()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var rider = app.Rider((await world.RiderAsync(restaurant.Location, 300)).Id);
        var client = app.Customer(customer.Id);
        var placed = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        Assert.Null(placed.Rating);
        await (await rider.PostJsonAsync("/api/v1/rider/task/pickup")).ReadAsync<RiderTaskView>();
        await (await rider.PostJsonAsync("/api/v1/rider/task/deliver", new { code = await app.DeliveryCodeAsync(placed.Code) })).ReadAsync<DeliveryResult>();
        var path = $"/api/v1/orders/{placed.Code}/rating";

        var order = await (await client.PostJsonAsync(path, new { stars = 4 })).ReadAsync<OrderDetails>();

        Assert.Equal(4, order.Rating);
        Assert.Equal(4, (await client.GetJsonAsync<OrderDetails>($"/api/v1/orders/{placed.Code}")).Rating);
        await (await client.PostJsonAsync(path, new { stars = 5 })).AssertProblemAsync(HttpStatusCode.Conflict, "already_rated");
        Assert.Equal(4, (await app.Dispatcher().GetJsonAsync<OrderDetails>($"/api/v1/orders/{placed.Code}")).Rating);
    }

    [Fact]
    public async Task Only_its_customer_rates_and_only_a_delivered_order_with_1_to_5_stars()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var stranger = await world.CustomerAsync();
        var rider = await world.RiderAsync(restaurant.Location, 300);
        var client = app.Customer(customer.Id);
        var placed = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        var path = $"/api/v1/orders/{placed.Code}/rating";

        await (await client.PostJsonAsync(path, new { stars = 5 })).AssertProblemAsync(HttpStatusCode.Conflict, "order_not_delivered");
        foreach (var stars in new[] { 0, 6 })
        {
            await (await client.PostJsonAsync(path, new { stars })).AssertProblemAsync(HttpStatusCode.BadRequest);
        }
        await (await app.Customer(stranger.Id).PostJsonAsync(path, new { stars = 5 })).AssertProblemAsync(HttpStatusCode.NotFound, "not_found");
        await (await client.PostJsonAsync("/api/v1/orders/DL-9999/rating", new { stars = 5 })).AssertProblemAsync(HttpStatusCode.NotFound, "not_found");
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Dispatcher().PostJsonAsync(path, new { stars = 5 })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Rider(rider.Id).PostJsonAsync(path, new { stars = 5 })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Client().PostJsonAsync(path, new { stars = 5 })).StatusCode);
        Assert.Null((await client.GetJsonAsync<OrderDetails>($"/api/v1/orders/{placed.Code}")).Rating);
    }
}
