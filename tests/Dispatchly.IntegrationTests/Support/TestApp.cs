using System.Net.Http.Headers;
using System.Security.Cryptography;
using Dispatchly.Api.Auth;
using Dispatchly.Application;
using Dispatchly.Infrastructure.Data;
using Dispatchly.Infrastructure.Seeding;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Dispatchly.IntegrationTests.Support;

/// <summary>
/// The real API in memory, on a database of its own and on Redis under a prefix of its own. The
/// retry worker, the live tick and the simulator are off unless a test turns them on, so what a
/// test sees is what its own requests did.
/// </summary>
public sealed class TestApp : WebApplicationFactory<Program>
{
    private readonly IReadOnlyDictionary<string, string?> _settings;
    private readonly Action<IServiceCollection>? _services;

    private TestApp(
        string connectionString, string redis, IReadOnlyDictionary<string, string?> settings, Action<IServiceCollection>? services)
    {
        ConnectionString = connectionString;
        Redis = redis;
        _settings = settings;
        _services = services;
    }

    public string ConnectionString { get; }

    public string Redis { get; }

    public static async Task<TestApp> StartAsync(
        PostgisServer postgis,
        Seed seed,
        IReadOnlyDictionary<string, string?>? settings = null,
        Action<IServiceCollection>? services = null)
    {
        var connectionString = await postgis.CreateDatabaseAsync(seed, TestContext.Current.CancellationToken);
        return Start(connectionString, postgis.RedisConnectionString, settings, services);
    }

    /// <summary>Another API instance on the same database and Redis, as when the API is scaled out.</summary>
    public TestApp Another(IReadOnlyDictionary<string, string?>? settings = null, Action<IServiceCollection>? services = null) =>
        Start(ConnectionString, Redis, settings, services);

    private static TestApp Start(
        string connectionString, string redis, IReadOnlyDictionary<string, string?>? settings, Action<IServiceCollection>? services)
    {
        var app = new TestApp(connectionString, redis, settings ?? new Dictionary<string, string?>(), services);
        _ = app.Server;
        return app;
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        // Not Development: no user-secrets, no migrate-and-seed on start.
        builder.UseEnvironment("Testing");
        builder.UseSetting("ConnectionStrings:Dispatchly", ConnectionString);
        builder.UseSetting("ConnectionStrings:Redis", Redis);
        // The database's name: its apps share their riders' positions and live messages, and nobody else's.
        builder.UseSetting("Redis:Prefix", new NpgsqlConnectionStringBuilder(ConnectionString).Database);
        builder.UseSetting("Jwt:SigningKey", Convert.ToBase64String(RandomNumberGenerator.GetBytes(48)));
        builder.UseSetting("Workers:AssignmentRetry", "false");
        builder.UseSetting("Workers:LiveBroadcast", "false");
        builder.UseSetting("Simulator:Enabled", "false");
        foreach (var (key, value) in _settings)
        {
            builder.UseSetting(key, value);
        }
        // appsettings.json sets Default to Information; warnings and errors are enough here.
        builder.UseSetting("Logging:LogLevel:Default", "Warning");
        if (_services is not null)
        {
            builder.ConfigureTestServices(_services);
        }
    }

    public HttpClient Client(string? token = null)
    {
        var client = CreateClient();
        if (token is not null)
        {
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }
        return client;
    }

    public HttpClient Dispatcher() => As(Role.Dispatcher);

    public HttpClient Customer(int customerId) => As(Role.Customer, customerId: customerId);

    public HttpClient Rider(int riderId) => As(Role.Rider, riderId: riderId);

    public string Token(Role role, int? riderId = null, int? customerId = null) =>
        Services.GetRequiredService<TokenIssuer>().Issue(role, role.ToString(), riderId, customerId).Token;

    public async Task<T> QueryAsync<T>(Func<DispatchlyDbContext, Task<T>> query)
    {
        await using var scope = Services.CreateAsyncScope();
        return await query(scope.ServiceProvider.GetRequiredService<DispatchlyDbContext>());
    }

    public async Task ExecuteAsync(Func<DispatchlyDbContext, Task> work)
    {
        await using var scope = Services.CreateAsyncScope();
        await work(scope.ServiceProvider.GetRequiredService<DispatchlyDbContext>());
    }

    // ---- The demo city (Seed.DemoCity) ----------------------------------------------------------

    public Task<int> DemoRiderIdAsync() =>
        QueryAsync(db => db.Riders.Where(r => r.Name == DemoSeeder.DemoRiderName).Select(r => r.Id).SingleAsync(TestContext.Current.CancellationToken));

    public Task<int> DemoCustomerIdAsync() =>
        QueryAsync(db => db.Customers.Where(c => c.Name == DemoSeeder.DemoCustomerName).Select(c => c.Id).SingleAsync(TestContext.Current.CancellationToken));

    public Task<string> DeliveryCodeAsync(string orderCode) =>
        QueryAsync(db => db.Orders.Where(o => o.Code == orderCode).Select(o => o.DeliveryCode).SingleAsync(TestContext.Current.CancellationToken));

    private HttpClient As(Role role, int? riderId = null, int? customerId = null) =>
        Client(Token(role, riderId, customerId));
}
