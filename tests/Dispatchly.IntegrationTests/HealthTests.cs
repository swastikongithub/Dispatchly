using System.Net;
using Dispatchly.IntegrationTests.Support;

namespace Dispatchly.IntegrationTests;

public sealed class HealthTests(PostgisServer postgis)
{
    [Fact]
    public async Task Health_reports_healthy_when_the_database_and_Redis_are_reachable()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None);

        var response = await app.Client().GetAsync("/health", TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("Healthy", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task Health_reports_unhealthy_when_Redis_is_unreachable()
    {
        await using var app = await TestApp.StartAsync(postgis, Seed.None, new Dictionary<string, string?>
        {
            // Nothing listens on port 1.
            ["ConnectionStrings:Redis"] = "127.0.0.1:1,connectTimeout=1000",
        });

        var response = await app.Client().GetAsync("/health", TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("Unhealthy", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
    }
}
