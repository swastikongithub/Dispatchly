using System.Net;
using Dispatchly.Api.Controllers;
using Dispatchly.Application;
using Dispatchly.Domain.Customers;
using Dispatchly.IntegrationTests.Support;
using Microsoft.EntityFrameworkCore;

namespace Dispatchly.IntegrationTests;

/// <summary>GET /customer/addresses: where the order page centres the map and drops the pin.</summary>
public sealed class CustomerAddressTests(PostgisServer postgis)
{
    private const string Url = "/api/v1/customer/addresses";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_demo_customer_gets_their_home_address()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.DemoCity);
        var id = await app.DemoCustomerIdAsync();

        var addresses = await app.Customer(id).GetJsonAsync<List<CustomerAddress>>(Url);

        var home = Assert.Single(addresses);
        Assert.Equal("Home", home.Label);
        Assert.Equal("B-14, Lajpat Nagar II", home.Address);
        Assert.Equal("Lajpat Nagar II", home.Area);
        // Owned addresses can't be projected without their owner, so load the customer.
        var saved = (await app.QueryAsync(db => db.Customers.AsNoTracking().SingleAsync(c => c.Id == id, Ct))).SavedAddresses;
        Assert.Equal(saved[0].Lat, home.Location.Lat);
        Assert.Equal(saved[0].Lng, home.Location.Lng);
    }

    [Fact]
    public async Task Addresses_come_in_the_order_they_were_saved()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var customer = new Customer("Kabir Rao", "+91 00000 02002",
        [
            new SavedAddress { Label = "Home", Address = "C-9, Nizamuddin East", Area = "Nizamuddin East", Lat = 28.5893, Lng = 77.2510 },
            new SavedAddress { Label = "Work", Address = "F-41, Inner Circle", Area = "Connaught Place", Lat = 28.6328, Lng = 77.2197 },
        ]);
        await app.ExecuteAsync(db =>
        {
            db.Add(customer);
            return db.SaveChangesAsync(Ct);
        });

        var addresses = await app.Customer(customer.Id).GetJsonAsync<List<CustomerAddress>>(Url);

        Assert.Equal(
            [
                new CustomerAddress("Home", "C-9, Nizamuddin East", "Nizamuddin East", new Position(28.5893, 77.2510)),
                new CustomerAddress("Work", "F-41, Inner Circle", "Connaught Place", new Position(28.6328, 77.2197)),
            ],
            addresses);
    }

    [Fact]
    public async Task A_customer_who_no_longer_exists_is_not_found()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);

        var response = await app.Customer(customerId: 999_999).GetAsync(Url, Ct);

        await response.AssertProblemAsync(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Only_a_signed_in_customer_can_read_addresses()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.DemoCity);

        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Client().GetAsync(Url, Ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Dispatcher().GetAsync(Url, Ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Rider(await app.DemoRiderIdAsync()).GetAsync(Url, Ct)).StatusCode);
    }

    [Fact]
    public async Task A_new_customer_saves_their_home_and_can_move_it()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        await new World(app).RestaurantAsync();
        var client = await NewCustomerAsync(app);
        Assert.Empty(await client.GetJsonAsync<List<CustomerAddress>>(Url));

        var saved = await (await client.PostJsonAsync(Url, new { lat = 28.6010, lng = 77.2290, address = "  12, Sujan Singh Park " }))
            .ReadAsync<CustomerAddress>(HttpStatusCode.Created);

        // The area is the nearest restaurant's (Khan Market): the pin comes with no place name.
        var home = new CustomerAddress("Home", "12, Sujan Singh Park", "Khan Market", new Position(28.6010, 77.2290));
        Assert.Equal(home, saved);
        Assert.Equal([home], await client.GetJsonAsync<List<CustomerAddress>>(Url));

        var moved = await (await client.PostJsonAsync(Url, new { lat = 28.5990, lng = 77.2250, address = "4, Golf Links" }))
            .ReadAsync<CustomerAddress>(HttpStatusCode.Created);
        Assert.Equal([moved], await client.GetJsonAsync<List<CustomerAddress>>(Url));
    }

    [Fact]
    public async Task A_home_no_restaurant_delivers_to_or_without_a_street_is_refused()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        await new World(app).RestaurantAsync();
        var client = await NewCustomerAsync(app);

        // About 16 km from the only restaurant: past the 8 km a drop may be from it.
        await (await client.PostJsonAsync(Url, new { lat = 28.70, lng = 77.10, address = "House 3, Rohini" }))
            .AssertProblemAsync(HttpStatusCode.BadRequest, "outside_delivery_area");
        await (await client.PostJsonAsync(Url, new { lat = 28.6010, lng = 77.2290, address = "   " }))
            .AssertProblemAsync(HttpStatusCode.BadRequest);

        Assert.Empty(await client.GetJsonAsync<List<CustomerAddress>>(Url));
    }

    [Fact]
    public async Task Only_a_customer_account_can_save_a_home()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.DemoCity);
        var body = new { lat = 28.6010, lng = 77.2290, address = "12, Sujan Singh Park" };
        var demo = await (await app.Client().PostJsonAsync("/api/v1/auth/demo", new { role = Role.Customer })).ReadAsync<Session>();

        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Client().PostJsonAsync(Url, body)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Dispatcher().PostJsonAsync(Url, body)).StatusCode);
        // The demo customer is everyone's: a visitor can't move her home for the next one.
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Client(demo.Token).PostJsonAsync(Url, body)).StatusCode);
        Assert.Equal("B-14, Lajpat Nagar II", Assert.Single(await app.Client(demo.Token).GetJsonAsync<List<CustomerAddress>>(Url)).Address);
    }

    private static async Task<HttpClient> NewCustomerAsync(TestApp app)
    {
        var session = await (await app.Client().PostJsonAsync("/api/v1/auth/register", new { name = "Rahul Mehta", email = "rahul@example.com", password = "a long password" }))
            .ReadAsync<Session>(HttpStatusCode.Created);
        return app.Client(session.Token);
    }
}
