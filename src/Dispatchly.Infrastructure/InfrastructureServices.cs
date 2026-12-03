using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Dispatch;
using Dispatchly.Infrastructure.Data;
using Dispatchly.Infrastructure.Identity;
using Dispatchly.Infrastructure.Routing;
using Dispatchly.Infrastructure.Seeding;
using Dispatchly.Infrastructure.Streets;
using Dispatchly.Infrastructure.Zones;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Dispatchly.Infrastructure;

public static class InfrastructureServices
{
    /// <param name="osrm">Where OSRM answers; without it, ways are straight lines.</param>
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, string connectionString, Uri? osrm)
    {
        services.AddDbContext<DispatchlyDbContext>(options =>
            options.UseNpgsql(connectionString, npgsql => npgsql.UseNetTopologySuite()));
        services.AddScoped<IDispatchStore, EfDispatchStore>();
        services.AddScoped<IDispatchReader, EfDispatchReader>();
        services.AddScoped<IDemoAccounts, EfDemoAccounts>();
        services.AddScoped<ISimulationReader, EfSimulationReader>();
        services.AddScoped<DemoSeeder>();
        services
            .AddIdentityCore<AppUser>(options =>
            {
                options.User.RequireUniqueEmail = true;
                // The user name is the email, and emails can have more than the default characters.
                options.User.AllowedUserNameCharacters = "";
                // Length is what makes a password strong; the form asks for that alone.
                options.Password.RequiredLength = AccountStore.MinPasswordLength;
                options.Password.RequiredUniqueChars = 1;
                options.Password.RequireDigit = false;
                options.Password.RequireLowercase = false;
                options.Password.RequireUppercase = false;
                options.Password.RequireNonAlphanumeric = false;
                options.Lockout.MaxFailedAccessAttempts = 5;
                options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(5);
            })
            .AddEntityFrameworkStores<DispatchlyDbContext>();
        services.AddScoped<AccountStore>();
        // Read once, on first use; the index is read-only after that.
        services.AddSingleton<IStreetNames>(_ => StreetData.Load());
        if (osrm is null)
        {
            services.AddSingleton<IRoutePlanner, StraightRoutePlanner>();
        }
        else
        {
            // One client for the app's life; its connections are renewed now and then.
            services.AddSingleton<IRoutePlanner>(provider => new OsrmRoutePlanner(
                new HttpClient(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(5) })
                {
                    BaseAddress = osrm,
                },
                provider.GetRequiredService<DispatchPolicy>(),
                provider.GetRequiredService<ILogger<OsrmRoutePlanner>>()));
        }
        return services;
    }

    /// <summary>
    /// Applies pending migrations, brings the zones up to date and, if asked, seeds an empty
    /// database with the demo city.
    /// </summary>
    public static async Task InitializeDatabaseAsync(this IServiceProvider services, bool seed, CancellationToken ct)
    {
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<DispatchlyDbContext>();
        await db.Database.MigrateAsync(ct);
        await ZoneData.SyncAsync(db, ct);
        if (seed)
        {
            await scope.ServiceProvider.GetRequiredService<DemoSeeder>().SeedAsync(ct);
        }
    }

    /// <summary>For the health check: can we reach the database?</summary>
    public static Task<bool> CanConnectAsync(IServiceProvider scopedServices, CancellationToken ct) =>
        scopedServices.GetRequiredService<DispatchlyDbContext>().Database.CanConnectAsync(ct);

    private sealed class EfDemoAccounts(DispatchlyDbContext db) : IDemoAccounts
    {
        public Task<DemoAccount?> RiderAsync(CancellationToken ct) =>
            db.Riders
                .Where(r => r.Name == DemoSeeder.DemoRiderName)
                .OrderBy(r => r.Id)
                .Select(r => new DemoAccount(r.Id, r.Name))
                .FirstOrDefaultAsync(ct);

        public Task<DemoAccount?> CustomerAsync(CancellationToken ct) =>
            db.Customers
                .Where(c => c.Name == DemoSeeder.DemoCustomerName)
                .OrderBy(c => c.Id)
                .Select(c => new DemoAccount(c.Id, c.Name))
                .FirstOrDefaultAsync(ct);
    }
}
