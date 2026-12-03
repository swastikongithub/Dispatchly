using System.Text.Json;
using System.Text.Json.Serialization;
using Dispatchly.Api;
using Dispatchly.Api.Auth;
using Dispatchly.Api.Live;
using Dispatchly.Api.Places;
using Dispatchly.Application;
using Dispatchly.Application.Abstractions;
using Dispatchly.Application.Customers;
using Dispatchly.Application.Live;
using Dispatchly.Application.Orders;
using Dispatchly.Application.Riders;
using Dispatchly.Application.Support;
using Dispatchly.Domain.Dispatch;
using Dispatchly.Infrastructure;
using Dispatchly.Infrastructure.Identity;
using Dispatchly.Simulator;

var builder = WebApplication.CreateBuilder(args);
var configuration = builder.Configuration;

// Secrets (connection string, JWT key) come from user-secrets in Development and from the
// environment elsewhere (ConnectionStrings__Dispatchly, Jwt__SigningKey). See README.
var connectionString = configuration.GetConnectionString("Dispatchly");
if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException(
        "Set ConnectionStrings:Dispatchly (user-secrets or the ConnectionStrings__Dispatchly environment variable). See README.");
}
// Road routes (PLAN.md §3.8): OSRM from docker compose. Unset, ways are straight lines.
var osrm = configuration["Routing:OsrmUrl"];
builder.Services.AddInfrastructure(connectionString, string.IsNullOrWhiteSpace(osrm) ? null : new Uri(osrm));
// Live positions and the SignalR backplane (PLAN.md §3.1): Redis from docker compose.
var redis = configuration.GetConnectionString("Redis");
if (string.IsNullOrWhiteSpace(redis))
{
    throw new InvalidOperationException("Set ConnectionStrings:Redis (the ConnectionStrings__Redis environment variable). See README.");
}
// Everything this deployment keeps in Redis starts with it, so others can share the server.
var redisPrefix = configuration["Redis:Prefix"] is { Length: > 0 } prefix ? prefix : "dispatchly";
// One connection for both, made before the app starts, so the first live message doesn't wait for it.
var redisConnection = await InfrastructureServices.ConnectRedisAsync(redis, redisPrefix);
builder.Services.AddLivePositions(redisConnection, redisPrefix);

builder.Services.AddSingleton(configuration.GetSection("Dispatch").Get<DispatchPolicy>() ?? new DispatchPolicy());
builder.Services.AddSingleton(TimeProvider.System);
// Live (PLAN.md §3.6): use cases publish through ILiveEvents after they commit. Through Redis, a
// message reaches clients on every API instance.
builder.Services.AddSignalR()
    .AddJsonProtocol(o => Json(o.PayloadSerializerOptions))
    .AddStackExchangeRedis(o => o.ConnectionFactory = _ => Task.FromResult(redisConnection));
builder.Services.AddSingleton<ILiveHub, SignalRLiveHub>();
builder.Services.AddScoped<LivePublisher>();
builder.Services.AddScoped<ILiveEvents, SafeLiveEvents>();
builder.Services.AddScoped<LiveQueries>();
builder.Services.AddScoped<LiveBroadcaster>();
builder.Services.AddSingleton<LiveBroadcastState>();
builder.Services.AddSingleton(configuration.GetSection(LiveOptions.Section).Get<LiveOptions>() ?? new LiveOptions());
builder.Services.AddScoped<AssignmentService>();
builder.Services.AddScoped<OrderService>();
builder.Services.AddScoped<RiderService>();
builder.Services.AddScoped<SupportService>();
builder.Services.AddScoped<RestaurantQueries>();
builder.Services.AddScoped<CustomerQueries>();
builder.Services.AddScoped<CustomerService>();
builder.Services.AddScoped<StatsQueries>();
if (configuration.GetValue("Workers:AssignmentRetry", defaultValue: true))
{
    builder.Services.AddHostedService<AssignmentRetryWorker>();
}
// The 2 s live tick. Run it on one instance only: through Redis, each one's tick reaches every client.
if (configuration.GetValue("Workers:LiveBroadcast", defaultValue: true))
{
    builder.Services.AddHostedService<LiveBroadcastWorker>();
}
// The city simulator (PLAN.md §3.7). Run it on one instance only: each one would add its own orders.
builder.Services.AddCitySimulator(configuration.GetSection(SimulatorOptions.Section));

builder.Services.AddDispatchlyAuth(configuration);
// The address search's places (OpenStreetMap, through Photon).
builder.Services.AddPlaceSearch(configuration);

// Enums travel as their names ("Searching"), numbers only as JSON numbers: in requests,
// responses and the OpenAPI document (which reads the HTTP JSON options).
builder.Services.AddControllers().AddJsonOptions(o => Json(o.JsonSerializerOptions));
builder.Services.ConfigureHttpJsonOptions(o => Json(o.SerializerOptions));
builder.Services.AddProblemDetails();
builder.Services.AddExceptionHandler<ErrorHandler>();
builder.Services.AddDispatchlyOpenApi();
builder.Services.AddHealthChecks().AddCheck<DatabaseHealthCheck>("database").AddCheck<RedisHealthCheck>("redis");

var app = builder.Build();

if (configuration.GetValue("Database:Migrate", defaultValue: false))
{
    await app.Services.InitializeDatabaseAsync(seed: configuration.GetValue("Database:Seed", defaultValue: false), CancellationToken.None);
}
// Dispatchers don't sign up: this one is seeded, its password from user-secrets or the
// environment (Accounts__Dispatcher__Email, Accounts__Dispatcher__Password). See README.
if (configuration["Accounts:Dispatcher:Email"] is { Length: > 0 } dispatcherEmail
    && configuration["Accounts:Dispatcher:Password"] is { Length: > 0 } dispatcherPassword)
{
    await using var scope = app.Services.CreateAsyncScope();
    await scope.ServiceProvider.GetRequiredService<AccountStore>().EnsureDispatcherAsync(dispatcherEmail, dispatcherPassword);
}

app.UseExceptionHandler();
app.UseStatusCodePages();
if (!app.Environment.IsProduction())
{
    app.MapOpenApi();
}
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();
app.MapHub<LiveHub>(LiveHub.Path, o => o.CloseOnAuthenticationExpiration = true);
app.MapHealthChecks("/health");

await app.RunAsync();

static void Json(JsonSerializerOptions options)
{
    options.Converters.Add(new JsonStringEnumConverter());
    options.NumberHandling = JsonNumberHandling.Strict;
}
