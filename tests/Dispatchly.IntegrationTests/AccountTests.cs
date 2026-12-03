using System.Net;
using Dispatchly.Api.Auth;
using Dispatchly.Api.Controllers;
using Dispatchly.Application;
using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Orders;
using Dispatchly.Domain.Riders;
using Dispatchly.Infrastructure.Identity;
using Dispatchly.IntegrationTests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Dispatchly.IntegrationTests;

/// <summary>Accounts (W8): sign up, sign in, Google, the signed-in account, and riders added by a dispatcher.</summary>
public sealed class AccountTests(PostgisServer postgis)
{
    private const string DispatcherEmail = "ops@dispatchly.test";
    private const string DispatcherPassword = "seeded dispatcher password";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly Dictionary<string, string?> SeededDispatcher = new()
    {
        ["Accounts:Dispatcher:Email"] = DispatcherEmail,
        ["Accounts:Dispatcher:Password"] = DispatcherPassword,
    };

    [Fact]
    public async Task A_customer_signs_up_and_signs_in_again()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);

        var signedUp = await (await app.Client().PostJsonAsync("/api/v1/auth/register", new
        {
            name = "  Rahul Mehta ",
            email = "Rahul@Example.com",
            password = "a long password",
            phone = "98100-12345",
        })).ReadAsync<Session>(HttpStatusCode.Created);

        Assert.Equal(Role.Customer, signedUp.Role);
        Assert.Equal("Rahul Mehta", signedUp.Name);
        Assert.False(signedUp.Demo);
        Assert.NotNull(signedUp.CustomerId);
        Assert.Null(signedUp.RiderId);
        var me = await app.Client(signedUp.Token).GetJsonAsync<Profile>("/api/v1/me");
        Assert.Equal(new Profile(Role.Customer, "Rahul Mehta", "Rahul@Example.com", "+91 98100 12345", Demo: false), me);
        Assert.Equal(HttpStatusCode.OK, (await app.Client(signedUp.Token).GetAsync("/api/v1/restaurants?near=28.6,77.2", Ct)).StatusCode);

        // Emails match whatever their case.
        var signedIn = await (await app.Client().PostJsonAsync("/api/v1/auth/login", new { email = " rahul@example.COM ", password = "a long password" }))
            .ReadAsync<Session>();
        Assert.Equal(signedUp.CustomerId, signedIn.CustomerId);
        Assert.False(signedIn.Demo);
    }

    [Fact]
    public async Task Sign_up_says_what_is_wrong_and_saves_nothing()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var client = app.Client();
        await (await client.PostJsonAsync("/api/v1/auth/register", new { name = "Rahul Mehta", email = "rahul@example.com", password = "a long password" }))
            .ReadAsync<Session>(HttpStatusCode.Created);

        (object Request, HttpStatusCode Status, string? Code)[] refused =
        [
            (new { name = "Rahul Two", email = "RAHUL@example.com", password = "a long password" }, HttpStatusCode.Conflict, "email_taken"),
            (new { name = "Rahul Mehta", email = "not-an-email", password = "a long password" }, HttpStatusCode.BadRequest, "invalid_email"),
            (new { name = "Rahul Mehta", email = "short@example.com", password = "seven77" }, HttpStatusCode.BadRequest, "weak_password"),
            (new { name = "Rahul Mehta", email = "phone@example.com", password = "a long password", phone = "12345" }, HttpStatusCode.BadRequest, "invalid_phone"),
            (new { name = " ", email = "blank@example.com", password = "a long password" }, HttpStatusCode.BadRequest, null),
            (new { name = "Rahul Mehta", password = "a long password" }, HttpStatusCode.BadRequest, null),
        ];
        foreach (var (request, status, code) in refused)
        {
            await (await client.PostJsonAsync("/api/v1/auth/register", request)).AssertProblemAsync(status, code);
        }

        Assert.Equal(1, await app.QueryAsync(db => db.Users.CountAsync(Ct)));
        Assert.Equal(1, await app.QueryAsync(db => db.Customers.CountAsync(Ct)));
    }

    [Fact]
    public async Task Five_wrong_passwords_lock_the_account_for_a_while()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var client = app.Client();
        await (await client.PostJsonAsync("/api/v1/auth/register", new { name = "Rahul Mehta", email = "rahul@example.com", password = "a long password" }))
            .ReadAsync<Session>(HttpStatusCode.Created);

        await (await client.PostJsonAsync("/api/v1/auth/login", new { email = "nobody@example.com", password = "a long password" }))
            .AssertProblemAsync(HttpStatusCode.Unauthorized, "wrong_credentials");
        for (var attempt = 0; attempt < 5; attempt++)
        {
            await (await client.PostJsonAsync("/api/v1/auth/login", new { email = "rahul@example.com", password = "a wrong password" }))
                .AssertProblemAsync(HttpStatusCode.Unauthorized, "wrong_credentials");
        }

        // Even the right password waits now.
        await (await client.PostJsonAsync("/api/v1/auth/login", new { email = "rahul@example.com", password = "a long password" }))
            .AssertProblemAsync(HttpStatusCode.TooManyRequests, "too_many_attempts");
    }

    [Fact]
    public async Task A_customer_adds_a_phone_number_before_their_first_order()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);
        var world = new World(app);
        var restaurant = await world.RestaurantAsync();
        await world.RiderAsync(restaurant.Location, 300);
        var session = await (await app.Client().PostJsonAsync("/api/v1/auth/register", new { name = "Rahul Mehta", email = "rahul@example.com", password = "a long password" }))
            .ReadAsync<Session>(HttpStatusCode.Created);
        var client = app.Client(session.Token);
        Assert.Null((await client.GetJsonAsync<Profile>("/api/v1/me")).Phone);

        await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).AssertProblemAsync(HttpStatusCode.Conflict, "phone_required");
        await (await client.PatchJsonAsync("/api/v1/me", new { phone = "98100" })).AssertProblemAsync(HttpStatusCode.BadRequest, "invalid_phone");
        var me = await (await client.PatchJsonAsync("/api/v1/me", new { phone = "+91 98100 12345" })).ReadAsync<Profile>();

        Assert.Equal("+91 98100 12345", me.Phone);
        var order = await (await client.PostJsonAsync("/api/v1/orders", World.OrderFrom(restaurant))).ReadAsync<OrderDetails>(HttpStatusCode.Created);
        Assert.Equal(OrderStatus.Assigned, order.Status);
    }

    [Fact]
    public async Task Demo_sessions_see_their_account_but_cannot_change_it()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.DemoCity);
        var session = await (await app.Client().PostJsonAsync("/api/v1/auth/demo", new { role = Role.Customer })).ReadAsync<Session>();
        var client = app.Client(session.Token);

        var me = await client.GetJsonAsync<Profile>("/api/v1/me");

        Assert.Equal(Role.Customer, me.Role);
        Assert.Equal("Priya Nair", me.Name);
        Assert.Null(me.Email);
        Assert.NotNull(me.Phone);
        Assert.True(me.Demo);
        // The demo customer is everyone's: a visitor can't give her (and the next visitor's rider) their number.
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PatchJsonAsync("/api/v1/me", new { phone = "98100 12345" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Client().GetAsync("/api/v1/me", Ct)).StatusCode);
    }

    [Fact]
    public async Task The_seeded_dispatcher_adds_a_rider_who_signs_in_and_goes_on_shift()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None, SeededDispatcher);
        var dispatcher = await (await app.Client().PostJsonAsync("/api/v1/auth/login", new { email = DispatcherEmail, password = DispatcherPassword }))
            .ReadAsync<Session>();
        Assert.Equal(Role.Dispatcher, dispatcher.Role);
        Assert.False(dispatcher.Demo);

        var added = await (await app.Client(dispatcher.Token).PostJsonAsync("/api/v1/riders", new
        {
            name = "Imran Qureshi",
            email = "imran@example.com",
            password = "first day password",
            phone = "98100 54321",
            vehicle = "TVS Jupiter",
            plate = "dl 8s ab 1234",
        })).ReadAsync<AddedRider>(HttpStatusCode.Created);

        var rider = await app.QueryAsync(db => db.Riders.SingleAsync(r => r.Id == added.RiderId, Ct));
        Assert.Equal(("Imran Qureshi", "+91 98100 54321", "DL 8S AB 1234", RiderStatus.Offline), (rider.Name, rider.Phone, rider.Plate, rider.Status));
        var session = await (await app.Client().PostJsonAsync("/api/v1/auth/login", new { email = "imran@example.com", password = "first day password" }))
            .ReadAsync<Session>();
        Assert.Equal((Role.Rider, added.RiderId, "Imran Qureshi"), (session.Role, session.RiderId, session.Name));
        Assert.Equal(HttpStatusCode.OK, (await app.Client(session.Token).PutJsonAsync("/api/v1/rider/status", new { online = true })).StatusCode);

        await (await app.Client(dispatcher.Token).PostJsonAsync("/api/v1/riders", new
        {
            name = "Imran Again",
            email = "IMRAN@example.com",
            password = "first day password",
            phone = "98100 54321",
            vehicle = "TVS Jupiter",
            plate = "DL 8S AB 1235",
        })).AssertProblemAsync(HttpStatusCode.Conflict, "email_taken");
    }

    [Fact]
    public async Task The_simulator_leaves_people_with_accounts_to_themselves()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.DemoCity, SeededDispatcher);
        var customer = await (await app.Client().PostJsonAsync("/api/v1/auth/register", new { name = "Rahul Mehta", email = "rahul@example.com", password = "a long password" }))
            .ReadAsync<Session>(HttpStatusCode.Created);
        var dispatcher = await (await app.Client().PostJsonAsync("/api/v1/auth/login", new { email = DispatcherEmail, password = DispatcherPassword }))
            .ReadAsync<Session>();
        var rider = await (await app.Client(dispatcher.Token).PostJsonAsync("/api/v1/riders", new
        {
            name = "Imran Qureshi",
            email = "imran@example.com",
            password = "first day password",
            phone = "98100 54321",
            vehicle = "TVS Jupiter",
            plate = "DL 8S AB 1234",
        })).ReadAsync<AddedRider>(HttpStatusCode.Created);

        await using var scope = app.Services.CreateAsyncScope();
        var reader = scope.ServiceProvider.GetRequiredService<ISimulationReader>();
        var city = await reader.CityAsync(Ct);
        var riders = await reader.RidersAsync(Ct);

        Assert.DoesNotContain(customer.CustomerId!.Value, city.CustomerIds);
        Assert.Contains(await app.DemoCustomerIdAsync(), city.CustomerIds);
        Assert.Equal([rider.RiderId], riders.Where(r => r.HasAccount).Select(r => r.Id));
    }

    [Fact]
    public async Task Only_a_dispatcher_with_an_account_adds_riders()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.DemoCity);
        var demoDispatcher = await (await app.Client().PostJsonAsync("/api/v1/auth/demo", new { role = Role.Dispatcher })).ReadAsync<Session>();
        var customer = await (await app.Client().PostJsonAsync("/api/v1/auth/register", new { name = "Rahul Mehta", email = "rahul@example.com", password = "a long password" }))
            .ReadAsync<Session>(HttpStatusCode.Created);
        var riders = await app.QueryAsync(db => db.Riders.CountAsync(Ct));

        foreach (var token in new[] { demoDispatcher.Token, customer.Token })
        {
            var response = await app.Client(token).PostJsonAsync("/api/v1/riders", new { });
            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        }
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Client().PostJsonAsync("/api/v1/riders", new { })).StatusCode);
        Assert.Equal(riders, await app.QueryAsync(db => db.Riders.CountAsync(Ct)));
    }

    [Fact]
    public async Task Seeding_the_dispatcher_again_keeps_the_account()
    {
        await using var first = await TestApp.StartAsync(postgis, Seed.None, SeededDispatcher);
        await using var again = TestApp.Start(first.ConnectionString, new Dictionary<string, string?>
        {
            ["Accounts:Dispatcher:Email"] = DispatcherEmail,
            ["Accounts:Dispatcher:Password"] = "a different password",
        });

        Assert.Equal(1, await again.QueryAsync(db => db.Users.CountAsync(Ct)));
        Assert.Equal(HttpStatusCode.OK, (await again.Client().PostJsonAsync("/api/v1/auth/login", new { email = DispatcherEmail, password = DispatcherPassword })).StatusCode);
    }

    // ---- Google ---------------------------------------------------------------------------------

    private static readonly Dictionary<string, string?> GoogleClient = new()
    {
        ["Google:ClientId"] = "dispatchly-test.apps.googleusercontent.com",
        ["Google:ClientSecret"] = "test-secret",
    };

    [Fact]
    public async Task Google_sign_in_is_off_until_it_is_set_up()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);

        Assert.Null((await app.Client().GetJsonAsync<GoogleSettings>("/api/v1/auth/google")).ClientId);
        await (await app.Client().PostJsonAsync("/api/v1/auth/google", new { code = "4/abc" })).AssertProblemAsync(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_new_Google_account_becomes_a_customer_and_signs_into_it_again()
    {
        var google = new FakeGoogle { ["4/first"] = new("google-1", "meera@gmail.com", true, "Meera Iyer"), ["4/again"] = new("google-1", "meera@gmail.com", true, "Meera Iyer") };
        await using var app = await GoogleAppAsync(google);

        Assert.Equal("dispatchly-test.apps.googleusercontent.com", (await app.Client().GetJsonAsync<GoogleSettings>("/api/v1/auth/google")).ClientId);
        var first = await (await app.Client().PostJsonAsync("/api/v1/auth/google", new { code = "4/first" })).ReadAsync<Session>();
        var again = await (await app.Client().PostJsonAsync("/api/v1/auth/google", new { code = "4/again" })).ReadAsync<Session>();

        Assert.Equal((Role.Customer, "Meera Iyer", false), (first.Role, first.Name, first.Demo));
        Assert.Equal(first.CustomerId, again.CustomerId);
        var me = await app.Client(first.Token).GetJsonAsync<Profile>("/api/v1/me");
        Assert.Equal(("meera@gmail.com", (string?)null), (me.Email, me.Phone));
        Assert.Equal(1, await app.QueryAsync(db => db.Customers.CountAsync(Ct)));
    }

    [Fact]
    public async Task Google_signs_a_rider_into_the_account_their_dispatcher_made()
    {
        var google = new FakeGoogle { ["4/rider"] = new("google-2", "imran@example.com", true, "Imran Q") };
        await using var app = await GoogleAppAsync(google, SeededDispatcher);
        var dispatcher = await (await app.Client().PostJsonAsync("/api/v1/auth/login", new { email = DispatcherEmail, password = DispatcherPassword })).ReadAsync<Session>();
        var added = await (await app.Client(dispatcher.Token).PostJsonAsync("/api/v1/riders", new
        {
            name = "Imran Qureshi",
            email = "imran@example.com",
            password = "first day password",
            phone = "98100 54321",
            vehicle = "TVS Jupiter",
            plate = "DL 8S AB 1234",
        })).ReadAsync<AddedRider>(HttpStatusCode.Created);

        var session = await (await app.Client().PostJsonAsync("/api/v1/auth/google", new { code = "4/rider" })).ReadAsync<Session>();

        Assert.Equal((Role.Rider, added.RiderId, "Imran Qureshi"), (session.Role, session.RiderId, session.Name));
        // The dispatcher vouched for the email, so the password still works too.
        Assert.Equal(HttpStatusCode.OK, (await app.Client().PostJsonAsync("/api/v1/auth/login", new { email = "imran@example.com", password = "first day password" })).StatusCode);
        Assert.Equal(0, await app.QueryAsync(db => db.Customers.CountAsync(Ct)));
    }

    [Fact]
    public async Task Google_takes_over_a_signed_up_email_from_whoever_set_its_password()
    {
        var google = new FakeGoogle { ["4/owner"] = new("google-3", "rahul@example.com", true, "Rahul Mehta") };
        await using var app = await GoogleAppAsync(google);
        var signedUp = await (await app.Client().PostJsonAsync("/api/v1/auth/register", new { name = "Rahul Mehta", email = "rahul@example.com", password = "someone's password" }))
            .ReadAsync<Session>(HttpStatusCode.Created);

        var session = await (await app.Client().PostJsonAsync("/api/v1/auth/google", new { code = "4/owner" })).ReadAsync<Session>();

        Assert.Equal(signedUp.CustomerId, session.CustomerId);
        await (await app.Client().PostJsonAsync("/api/v1/auth/login", new { email = "rahul@example.com", password = "someone's password" }))
            .AssertProblemAsync(HttpStatusCode.Unauthorized, "wrong_credentials");
    }

    [Fact]
    public async Task Google_refuses_unverified_emails_and_failed_codes()
    {
        var google = new FakeGoogle { ["4/unverified"] = new("google-4", "someone@example.com", false, "Someone") };
        await using var app = await GoogleAppAsync(google);

        await (await app.Client().PostJsonAsync("/api/v1/auth/google", new { code = "4/unverified" }))
            .AssertProblemAsync(HttpStatusCode.Unauthorized, "google_email_unverified");
        await (await app.Client().PostJsonAsync("/api/v1/auth/google", new { code = "4/expired" }))
            .AssertProblemAsync(HttpStatusCode.Unauthorized, "google_failed");
        Assert.Equal(0, await app.QueryAsync(db => db.Users.CountAsync(Ct)));
    }

    private Task<TestApp> GoogleAppAsync(FakeGoogle google, Dictionary<string, string?>? settings = null)
    {
        var all = new Dictionary<string, string?>(GoogleClient);
        foreach (var (key, value) in settings ?? new Dictionary<string, string?>())
        {
            all[key] = value;
        }
        return TestApp.StartAsync(postgis, Seed.None, all, services => services.AddSingleton<IGoogleSignIn>(google));
    }

    /// <summary>Google, as far as the API sees it: codes from the popup and the accounts they sign in.</summary>
    private sealed class FakeGoogle : Dictionary<string, GoogleIdentity>, IGoogleSignIn
    {
        public Task<GoogleIdentity> ExchangeAsync(string code, CancellationToken ct) =>
            TryGetValue(code, out var identity)
                ? Task.FromResult(identity)
                : Task.FromException<GoogleIdentity>(new SignInException("google_failed", "Google refused the code."));
    }
}
