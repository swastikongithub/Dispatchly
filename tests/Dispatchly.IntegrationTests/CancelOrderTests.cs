using System.Net;
using Dispatchly.Application;
using Dispatchly.Application.Live;
using Dispatchly.Domain.Orders;
using Dispatchly.Domain.Riders;
using Dispatchly.IntegrationTests.Support;
using Microsoft.EntityFrameworkCore;

namespace Dispatchly.IntegrationTests;

/// <summary>POST /orders/{code}/cancel: the customer cancels their own order before pickup.</summary>
public sealed class CancelOrderTests(PostgisServer postgis)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Cancelling_before_pickup_frees_the_rider_and_tells_the_dispatcher_the_customer_and_the_rider()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var rider = await world.RiderAsync(restaurant.Location, 300);
        var client = app.Customer(customer.Id);
        var placed = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        Assert.Equal(rider.Id, placed.Rider?.Id);
        await using var dispatch = await LiveClient.ConnectAsync(app, app.Token(Role.Dispatcher));
        await dispatch.InvokeAsync("JoinDispatch");
        await using var tracking = await LiveClient.ConnectAsync(app, app.Token(Role.Customer, customerId: customer.Id));
        await tracking.InvokeAsync("JoinOrder", placed.Code);
        await using var riderApp = await LiveClient.ConnectAsync(app, app.Token(Role.Rider, riderId: rider.Id));
        await riderApp.InvokeAsync("JoinRider");

        var order = await (await client.PostJsonAsync($"/api/v1/orders/{placed.Code}/cancel")).ReadAsync<OrderDetails>();

        Assert.Equal(OrderStatus.Cancelled, order.Status);
        Assert.Null(order.Rider);
        var cancelled = order.Timeline[^1];
        Assert.Equal(OrderEventType.Cancelled, cancelled.Type);
        Assert.Equal((rider.Id, rider.Name), (cancelled.RiderId, cancelled.RiderName));
        Assert.Equal(RiderStatus.Available, await app.QueryAsync(db => db.Riders.Where(r => r.Id == rider.Id).Select(r => r.Status).SingleAsync(Ct)));
        Assert.Null((await app.Rider(rider.Id).GetJsonAsync<RiderTaskView>("/api/v1/rider/task")).Task);
        Assert.DoesNotContain(await app.Dispatcher().GetJsonAsync<List<OrderSummary>>("/api/v1/orders"), o => o.Code == placed.Code);

        var row = await dispatch.WaitForAsync(LiveMessages.OrderChanged, m => m.Payload<OrderSummary>().Status == OrderStatus.Cancelled);
        Assert.Equal(placed.Code, row.Payload<OrderSummary>().Code);
        await tracking.WaitForAsync(LiveMessages.OrderChanged, m => m.Payload<OrderDetails>().Status == OrderStatus.Cancelled);
        var task = (await riderApp.WaitForAsync(LiveMessages.TaskChanged)).Payload<RiderTaskView>();
        Assert.Null(task.Task);
        Assert.Equal(RiderStatus.Available, task.Rider.Status);
    }

    [Fact]
    public async Task An_order_still_looking_for_a_rider_can_be_cancelled()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var client = app.Customer(customer.Id);
        var placed = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        Assert.Equal(OrderStatus.Searching, placed.Status);

        var order = await (await client.PostJsonAsync($"/api/v1/orders/{placed.Code}/cancel")).ReadAsync<OrderDetails>();

        Assert.Equal(OrderStatus.Cancelled, order.Status);
        Assert.Equal([OrderEventType.Placed, OrderEventType.Cancelled], order.Timeline.Select(e => e.Type));
        Assert.Empty(await app.Dispatcher().GetJsonAsync<List<OrderSummary>>("/api/v1/orders?status=Searching"));
        await (await client.PostJsonAsync($"/api/v1/orders/{placed.Code}/cancel")).AssertProblemAsync(HttpStatusCode.Conflict, "order_not_cancellable");
    }

    [Fact]
    public async Task Only_its_customer_can_cancel_and_only_before_pickup()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var stranger = await world.CustomerAsync();
        var rider = await world.RiderAsync(restaurant.Location, 300);
        var client = app.Customer(customer.Id);
        var placed = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        var path = $"/api/v1/orders/{placed.Code}/cancel";

        // Someone else's order looks like no order at all, as with GET.
        await (await app.Customer(stranger.Id).PostJsonAsync(path)).AssertProblemAsync(HttpStatusCode.NotFound, "not_found");
        await (await client.PostJsonAsync("/api/v1/orders/DL-9999/cancel")).AssertProblemAsync(HttpStatusCode.NotFound, "not_found");
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Dispatcher().PostJsonAsync(path)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Rider(rider.Id).PostJsonAsync(path)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Client().PostJsonAsync(path)).StatusCode);

        await (await app.Rider(rider.Id).PostJsonAsync("/api/v1/rider/task/pickup")).ReadAsync<RiderTaskView>();

        await (await client.PostJsonAsync(path)).AssertProblemAsync(HttpStatusCode.Conflict, "order_not_cancellable");
        var order = await client.GetJsonAsync<OrderDetails>($"/api/v1/orders/{placed.Code}");
        Assert.Equal((OrderStatus.PickedUp, rider.Id), (order.Status, order.Rider?.Id));
    }
}
