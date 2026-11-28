using System.Net;
using Dispatchly.Application;
using Dispatchly.Application.Live;
using Dispatchly.Domain.Orders;
using Dispatchly.Domain.Support;
using Dispatchly.IntegrationTests.Support;

namespace Dispatchly.IntegrationTests;

/// <summary>
/// GET/POST /orders/{code}/support, /orders/{code}/support/rider and GET /support: the customer and
/// the dispatchers, and the rider and the dispatchers, about one order.
/// </summary>
public sealed class SupportChatTests(PostgisServer postgis)
{
    [Fact]
    public async Task The_customers_first_message_gets_one_automatic_reply_and_reaches_the_dispatchers_live()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var client = app.Customer(customer.Id);
        var placed = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        var path = $"/api/v1/orders/{placed.Code}/support";
        Assert.Empty(await client.GetJsonAsync<List<SupportMessageView>>(path));
        await using var dispatch = await LiveClient.ConnectAsync(app, app.Token(Role.Dispatcher));
        await dispatch.InvokeAsync("JoinDispatch");
        await using var tracking = await LiveClient.ConnectAsync(app, app.Token(Role.Customer, customerId: customer.Id));
        await tracking.InvokeAsync("JoinOrder", placed.Code);

        var chat = await (await client.PostJsonAsync(path, new { body = "  Can you ask them to ring the bell?  " })).ReadAsync<List<SupportMessageView>>();

        Assert.Equal(
            [(SupportSender.Customer, "Can you ask them to ring the bell?"), (SupportSender.Automatic, SupportMessage.AutomaticReply)],
            chat.Select(m => (m.Sender, m.Body)));
        Assert.All(chat, m => Assert.Equal(placed.Code, m.Code));
        var toCustomer = await tracking.WaitForCountAsync(LiveMessages.SupportMessage, 2, TimeSpan.FromSeconds(5));
        Assert.Equal(chat.Select(m => m.Id), toCustomer.Select(m => m.Payload<SupportMessageView>().Id));
        var rows = await dispatch.WaitForCountAsync(LiveMessages.SupportChanged, 2, TimeSpan.FromSeconds(5));
        var row = rows[^1].Payload<SupportChat>();
        Assert.Equal(
            (placed.Code, SupportParty.Customer, customer.Name, null, restaurant.Name, true),
            (row.Code, row.Party, row.CustomerName, row.RiderName, row.RestaurantName, row.AwaitingReply));
        Assert.Equal(SupportSender.Automatic, row.LastMessage.Sender);

        // A second message is just a message.
        chat = await (await client.PostJsonAsync(path, new { body = "Thanks" })).ReadAsync<List<SupportMessageView>>();
        Assert.Equal([SupportSender.Customer, SupportSender.Automatic, SupportSender.Customer], chat.Select(m => m.Sender));
    }

    [Fact]
    public async Task A_dispatcher_answers_from_the_inbox_and_the_customer_sees_it_live()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var client = app.Customer(customer.Id);
        var first = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        var second = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        await (await client.PostJsonAsync($"/api/v1/orders/{first.Code}/support", new { body = "Where is it?" })).ReadAsync<List<SupportMessageView>>();
        await (await client.PostJsonAsync($"/api/v1/orders/{second.Code}/support", new { body = "Wrong address" })).ReadAsync<List<SupportMessageView>>();
        var dispatcher = app.Dispatcher();
        await using var tracking = await LiveClient.ConnectAsync(app, app.Token(Role.Customer, customerId: customer.Id));
        await tracking.InvokeAsync("JoinOrder", first.Code);

        var inbox = await dispatcher.GetJsonAsync<List<SupportChat>>("/api/v1/support");
        Assert.Equal([(second.Code, true), (first.Code, true)], inbox.Select(c => (c.Code, c.AwaitingReply)));

        var chat = await (await dispatcher.PostJsonAsync($"/api/v1/orders/{first.Code}/support", new { body = "Two minutes away." })).ReadAsync<List<SupportMessageView>>();

        Assert.Equal([SupportSender.Customer, SupportSender.Automatic, SupportSender.Dispatcher], chat.Select(m => m.Sender));
        var reply = (await tracking.WaitForAsync(LiveMessages.SupportMessage)).Payload<SupportMessageView>();
        Assert.Equal((SupportSender.Dispatcher, "Two minutes away."), (reply.Sender, reply.Body));
        inbox = await dispatcher.GetJsonAsync<List<SupportChat>>("/api/v1/support");
        Assert.Equal([(first.Code, false), (second.Code, true)], inbox.Select(c => (c.Code, c.AwaitingReply)));
        Assert.Equal(chat.Select(m => m.Id), (await client.GetJsonAsync<List<SupportMessageView>>($"/api/v1/orders/{first.Code}/support")).Select(m => m.Id));
    }

    [Fact]
    public async Task A_chat_stays_open_after_the_order_is_done()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var client = app.Customer(customer.Id);
        var placed = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        await (await client.PostJsonAsync($"/api/v1/orders/{placed.Code}/cancel")).ReadAsync<OrderDetails>();

        var chat = await (await client.PostJsonAsync($"/api/v1/orders/{placed.Code}/support", new { body = "Was I charged?" })).ReadAsync<List<SupportMessageView>>();

        Assert.Equal(2, chat.Count);
        var row = Assert.Single(await app.Dispatcher().GetJsonAsync<List<SupportChat>>("/api/v1/support"));
        Assert.Equal(OrderStatus.Cancelled, row.Status);
    }

    [Fact]
    public async Task Only_the_orders_customer_and_dispatchers_can_chat_about_it()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var stranger = await world.CustomerAsync();
        var rider = await world.RiderAsync(restaurant.Location, 300);
        var client = app.Customer(customer.Id);
        var placed = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        var path = $"/api/v1/orders/{placed.Code}/support";
        var message = new { body = "Hello" };

        // Someone else's order looks like no order at all, as with GET /orders/{code}.
        await (await app.Customer(stranger.Id).GetAsync(path, TestContext.Current.CancellationToken)).AssertProblemAsync(HttpStatusCode.NotFound, "not_found");
        await (await app.Customer(stranger.Id).PostJsonAsync(path, message)).AssertProblemAsync(HttpStatusCode.NotFound, "not_found");
        await (await client.PostJsonAsync("/api/v1/orders/DL-9999/support", message)).AssertProblemAsync(HttpStatusCode.NotFound, "not_found");
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Rider(rider.Id).PostJsonAsync(path, message)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/v1/support", TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Client().PostJsonAsync(path, message)).StatusCode);

        // A message has text, and not too much of it.
        await (await client.PostJsonAsync(path, new { body = "   " })).AssertProblemAsync(HttpStatusCode.BadRequest);
        await (await client.PostJsonAsync(path, new { body = new string('a', SupportMessage.MaxLength + 1) })).AssertProblemAsync(HttpStatusCode.BadRequest);
        Assert.Empty(await client.GetJsonAsync<List<SupportMessageView>>(path));

        // A dispatcher may write first; then the customer gets no automatic reply.
        await (await app.Dispatcher().PostJsonAsync(path, new { body = "Your rider is close." })).ReadAsync<List<SupportMessageView>>();
        var chat = await (await client.PostJsonAsync(path, message)).ReadAsync<List<SupportMessageView>>();
        Assert.Equal([SupportSender.Dispatcher, SupportSender.Customer], chat.Select(m => m.Sender));
    }

    [Fact]
    public async Task The_rider_reports_a_problem_in_their_own_chat_and_the_dispatcher_answers_them_live()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var rider = await world.RiderAsync(restaurant.Location, 300);
        var client = app.Customer(customer.Id);
        var placed = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        Assert.Equal(rider.Id, placed.Rider?.Id);
        var path = $"/api/v1/orders/{placed.Code}/support/rider";
        var riderClient = app.Rider(rider.Id);
        await (await client.PostJsonAsync($"/api/v1/orders/{placed.Code}/support", new { body = "Ring the bell" })).ReadAsync<List<SupportMessageView>>();
        await using var dispatch = await LiveClient.ConnectAsync(app, app.Token(Role.Dispatcher));
        await dispatch.InvokeAsync("JoinDispatch");
        await using var riderApp = await LiveClient.ConnectAsync(app, app.Token(Role.Rider, riderId: rider.Id));
        await riderApp.InvokeAsync("JoinRider");
        await using var tracking = await LiveClient.ConnectAsync(app, app.Token(Role.Customer, customerId: customer.Id));
        await tracking.InvokeAsync("JoinOrder", placed.Code);

        var chat = await (await riderClient.PostJsonAsync(path, new { body = "The café is closed" })).ReadAsync<List<SupportMessageView>>();

        // A chat of its own, apart from the customer's, with its own automatic reply.
        Assert.Equal([SupportSender.Rider, SupportSender.Automatic], chat.Select(m => m.Sender));
        Assert.All(chat, m => Assert.Equal(SupportParty.Rider, m.Party));
        var rows = await dispatch.WaitForCountAsync(LiveMessages.SupportChanged, 2, TimeSpan.FromSeconds(5));
        var row = rows[^1].Payload<SupportChat>();
        Assert.Equal((SupportParty.Rider, rider.Name, true), (row.Party, row.RiderName, row.AwaitingReply));
        var inbox = await app.Dispatcher().GetJsonAsync<List<SupportChat>>("/api/v1/support");
        Assert.Equal([SupportParty.Rider, SupportParty.Customer], inbox.Select(c => c.Party));
        Assert.All(inbox, c => Assert.Equal(placed.Code, c.Code));

        chat = await (await app.Dispatcher().PostJsonAsync(path, new { body = "Wait five minutes, we're calling them." })).ReadAsync<List<SupportMessageView>>();

        Assert.Equal([SupportSender.Rider, SupportSender.Automatic, SupportSender.Dispatcher], chat.Select(m => m.Sender));
        var toRider = await riderApp.WaitForCountAsync(LiveMessages.SupportMessage, 3, TimeSpan.FromSeconds(5));
        Assert.Equal(chat.Select(m => m.Id), toRider.Select(m => m.Payload<SupportMessageView>().Id));
        Assert.Equal(chat.Select(m => m.Id), (await riderClient.GetJsonAsync<List<SupportMessageView>>(path)).Select(m => m.Id));
        // The customer's chat and its live messages don't change.
        Assert.Equal(2, (await client.GetJsonAsync<List<SupportMessageView>>($"/api/v1/orders/{placed.Code}/support")).Count);
        Assert.Empty(tracking.Received(LiveMessages.SupportMessage));
    }

    [Fact]
    public async Task Only_the_orders_rider_and_dispatchers_can_use_the_riders_chat()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        var customer = await world.CustomerAsync();
        var rider = await world.RiderAsync(restaurant.Location, 300);
        var placed = await (await app.Customer(customer.Id).PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        var other = await world.RiderAsync(restaurant.Location, 900);
        var path = $"/api/v1/orders/{placed.Code}/support/rider";
        var message = new { body = "Hello" };

        // Another rider's order looks like no order at all.
        await (await app.Rider(other.Id).GetAsync(path, TestContext.Current.CancellationToken)).AssertProblemAsync(HttpStatusCode.NotFound, "not_found");
        await (await app.Rider(other.Id).PostJsonAsync(path, message)).AssertProblemAsync(HttpStatusCode.NotFound, "not_found");
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Customer(customer.Id).PostJsonAsync(path, message)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Rider(rider.Id).PostJsonAsync($"/api/v1/orders/{placed.Code}/support", message)).StatusCode);

        // A dispatcher may write first; then the rider gets no automatic reply.
        await (await app.Dispatcher().PostJsonAsync(path, new { body = "The kitchen is running late." })).ReadAsync<List<SupportMessageView>>();
        var chat = await (await app.Rider(rider.Id).PostJsonAsync(path, message)).ReadAsync<List<SupportMessageView>>();
        Assert.Equal([SupportSender.Dispatcher, SupportSender.Rider], chat.Select(m => m.Sender));
    }
}
