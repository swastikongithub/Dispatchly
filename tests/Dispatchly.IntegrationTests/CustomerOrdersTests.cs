using System.Net;
using Dispatchly.Application;
using Dispatchly.Domain.Orders;
using Dispatchly.IntegrationTests.Support;

namespace Dispatchly.IntegrationTests;

/// <summary>/customer/orders: the orders a customer can go back to tracking from the order page.</summary>
public sealed class CustomerOrdersTests(PostgisServer postgis)
{
    private const string Url = "/api/v1/customer/orders";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_customer_gets_their_own_orders_under_way_newest_first()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var someoneElse = await world.CustomerAsync(phone: "+91 00000 02002");
        await world.RiderAsync(restaurant.Location, 300);
        var client = app.Customer(customer.Id);
        async Task<OrderDetails> PlaceAsync(HttpClient by) =>
            await (await by.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        var first = await PlaceAsync(client);
        var second = await PlaceAsync(client);
        var cancelled = await PlaceAsync(client);
        await PlaceAsync(app.Customer(someoneElse.Id));
        await (await client.PostJsonAsync($"/api/v1/orders/{cancelled.Code}/cancel")).ReadAsync<OrderDetails>();

        var orders = await client.GetJsonAsync<List<OrderSummary>>(Url);

        Assert.Equal([second.Code, first.Code], orders.Select(o => o.Code));
        Assert.Equal(OrderStatus.Assigned, orders[1].Status);
        Assert.Equal(OrderStatus.Searching, orders[0].Status);
        Assert.Equal(restaurant.Name, orders[0].RestaurantName);
    }

    [Fact]
    public async Task Only_a_signed_in_customer_can_read_their_orders()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.DemoCity);

        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Client().GetAsync(Url, Ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Dispatcher().GetAsync(Url, Ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Rider(await app.DemoRiderIdAsync()).GetAsync(Url, Ct)).StatusCode);
    }
}
