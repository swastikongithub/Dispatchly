using System.Net;
using System.Text;
using Dispatchly.Domain.Dispatch;
using Dispatchly.Domain.Geo;
using Dispatchly.Infrastructure.Routing;
using Microsoft.Extensions.Logging.Abstractions;

namespace Dispatchly.IntegrationTests;

/// <summary>Reading OSRM's answers, and a straight line when there's no good one (PLAN.md §3.8).</summary>
public sealed class OsrmRoutePlannerTests
{
    private static readonly DispatchPolicy Policy = new();
    private static readonly GeoPoint From = new(28.6003, 77.2270);
    private static readonly GeoPoint To = new(28.5900, 77.2300);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_way_is_the_roads_between_with_the_exact_ends_joined_on()
    {
        string? asked = null;
        // OSRM's way starts and ends on the roads nearest, a few metres off the ends asked for.
        var planner = Planner(request =>
        {
            asked = request.RequestUri?.PathAndQuery;
            return Json("""
                {"code":"Ok","routes":[{"duration":300.5,"geometry":{"coordinates":[
                  [77.2271,28.6002],[77.2271,28.5950],[77.2271,28.5930],[77.2299,28.5930],[77.2299,28.5901]
                ]}}]}
                """);
        });

        var way = await planner.PlanAsync(From, To, Ct);

        Assert.Equal("/route/v1/driving/77.227,28.6003;77.23,28.59?overview=full&geometries=geojson", asked);
        // The ends asked for, and the corners; the point along the straight is dropped.
        Assert.Equal(
            [From, new(28.6002, 77.2271), new(28.593, 77.2271), new(28.593, 77.2299), new(28.5901, 77.2299), To],
            way.Points);
        Assert.Equal(Polyline.Length(way.Points), way.Meters);
        var joins = From.DistanceTo(way.Points[1]) + way.Points[^2].DistanceTo(To);
        Assert.Equal(TimeSpan.FromSeconds(300.5) + Policy.Travel(joins), way.Duration);
    }

    public static TheoryData<string, HttpStatusCode, string> NoGoodAnswers => new()
    {
        { "no way between", HttpStatusCode.BadRequest, """{"code":"NoRoute","message":"Impossible route between points"}""" },
        { "no routes", HttpStatusCode.OK, """{"code":"Ok","routes":[]}""" },
        { "a way of one point", HttpStatusCode.OK, """{"code":"Ok","routes":[{"duration":0,"geometry":{"coordinates":[[77.227,28.6]]}}]}""" },
        { "not JSON", HttpStatusCode.BadGateway, "<html>Bad Gateway</html>" },
    };

    [Theory]
    [MemberData(nameof(NoGoodAnswers))]
    public async Task Without_a_good_answer_the_way_is_a_straight_line(string _, HttpStatusCode status, string body)
    {
        var planner = Planner(_ => Json(body, status));

        Assert.Equal(Policy.StraightRoute(From, To), await planner.PlanAsync(From, To, Ct), RouteComparer);
    }

    [Fact]
    public async Task Without_OSRM_the_way_is_a_straight_line()
    {
        var planner = Planner(_ => throw new HttpRequestException("Connection refused"));

        Assert.Equal(Policy.StraightRoute(From, To), await planner.PlanAsync(From, To, Ct), RouteComparer);
    }

    [Fact]
    public async Task An_order_waits_for_OSRM_no_longer_than_the_timeout()
    {
        var planner = Planner(_ => Json("{}"), slow: true);
        var started = TimeProvider.System.GetTimestamp();

        var way = await planner.PlanAsync(From, To, Ct);

        Assert.Equal(Policy.StraightRoute(From, To), way, RouteComparer);
        Assert.InRange(TimeProvider.System.GetElapsedTime(started), OsrmRoutePlanner.Timeout, OsrmRoutePlanner.Timeout * 2);
    }

    private static readonly RouteEquality RouteComparer = new();

    private static OsrmRoutePlanner Planner(Func<HttpRequestMessage, HttpResponseMessage> answer, bool slow = false) =>
        new(new HttpClient(new Stub(answer, slow)) { BaseAddress = new Uri("http://osrm.test/") }, Policy, NullLogger<OsrmRoutePlanner>.Instance);

    private static HttpResponseMessage Json(string body, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    /// <summary>Answers as told; a slow one never answers, until it's given up on.</summary>
    private sealed class Stub(Func<HttpRequestMessage, HttpResponseMessage> answer, bool slow) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            if (slow)
            {
                await Task.Delay(Timeout.Infinite, ct);
            }
            return answer(request);
        }
    }

    private sealed class RouteEquality : IEqualityComparer<RoutePlan>
    {
        public bool Equals(RoutePlan? x, RoutePlan? y) =>
            x is not null && y is not null && x.Points.SequenceEqual(y.Points) && x.Meters == y.Meters && x.Duration == y.Duration;

        public int GetHashCode(RoutePlan obj) => obj.Points.Count;
    }
}
