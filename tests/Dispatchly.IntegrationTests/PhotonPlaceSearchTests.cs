using System.Net;
using System.Text;
using Dispatchly.Api.Places;
using Dispatchly.Application;
using Dispatchly.Domain.Geo;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;

namespace Dispatchly.IntegrationTests;

/// <summary>Photon as the place search sees it: what it's asked, and how its answers become suggestions.</summary>
public sealed class PhotonPlaceSearchTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task It_asks_for_places_in_Delhi_near_the_customer_in_English()
    {
        var photon = new FakePhoton("""{ "features": [] }""");

        await Search(photon).SearchAsync(" 12, Sujan Singh ", new GeoPoint(28.6315, 77.2167), Ct);

        Assert.Equal(
            "https://photon.example/api/?q=12%2C%20Sujan%20Singh&limit=12&lang=en&bbox=76.84,28.40,77.35,28.89&lat=28.6315&lon=77.2167",
            photon.Asked.Single());
    }

    [Fact]
    public async Task Each_place_gets_a_name_and_where_it_is()
    {
        var photon = new FakePhoton("""
            { "features": [
              { "geometry": { "coordinates": [77.2277, 28.6006] },
                "properties": { "name": "Sujan Singh Park", "street": "Subramania Bharti Marg", "district": "Khan Market", "city": "New Delhi", "state": "Delhi" } },
              { "geometry": { "coordinates": [77.2372, 28.5672] },
                "properties": { "housenumber": "B-14", "street": "Lajpat Nagar Road", "locality": "Lajpat Nagar II", "city": "New Delhi" } },
              { "geometry": { "coordinates": [77.2278, 28.6007] },
                "properties": { "name": "Sujan Singh Park", "street": "Subramania Bharti Marg", "district": "Khan Market", "city": "New Delhi" } },
              { "geometry": { "coordinates": [77.2206, 28.6277] }, "properties": { "name": "Connaught Lane;Tolstoy Lane", "city": "New Delhi" } },
              { "geometry": { "coordinates": [77.2, 28.6] }, "properties": { "name": "Delhi", "state": "Delhi" } },
              { "geometry": { "coordinates": [77.1, 28.7] }, "properties": { "city": "New Delhi" } },
              { "properties": { "name": "Nowhere" } }
            ] }
            """);

        var places = await Search(photon).SearchAsync("sujan", null, Ct);

        Assert.Equal(
            [
                new PlaceSuggestion("Sujan Singh Park", "Subramania Bharti Marg, Khan Market, New Delhi", new Position(28.6006, 77.2277)),
                new PlaceSuggestion("B-14 Lajpat Nagar Road", "Lajpat Nagar II, New Delhi", new Position(28.5672, 77.2372)),
                new PlaceSuggestion("Connaught Lane", "New Delhi", new Position(28.6277, 77.2206)),
                // Nothing to add to its name but the state.
                new PlaceSuggestion("Delhi", "Delhi", new Position(28.6, 77.2)),
            ],
            places);
    }

    [Fact]
    public async Task Six_places_at_most_and_the_same_search_is_answered_from_memory()
    {
        var features = string.Join(",", Enumerable.Range(1, 12).Select(i =>
            $$"""{ "geometry": { "coordinates": [77.2, 28.6] }, "properties": { "name": "Place {{i}}", "city": "New Delhi" } }"""));
        var photon = new FakePhoton($$"""{ "features": [{{features}}] }""");
        var search = Search(photon);

        var first = await search.SearchAsync("place", new GeoPoint(28.6315, 77.2167), Ct);
        var again = await search.SearchAsync("PLACE ", new GeoPoint(28.6321, 77.2171), Ct);

        Assert.Equal(PhotonPlaceSearch.Limit, first.Count);
        Assert.Equal(first, again);
        Assert.Single(photon.Asked);
    }

    [Theory]
    [InlineData(HttpStatusCode.InternalServerError, """{ "features": [] }""")]
    [InlineData(HttpStatusCode.OK, "<html>Bad gateway</html>")]
    [InlineData(HttpStatusCode.OK, """{ "features": [ """)]
    public async Task A_place_search_that_fails_is_unavailable(HttpStatusCode status, string body)
    {
        var search = Search(new FakePhoton(body, status));

        await Assert.ThrowsAsync<PlaceSearchUnavailableException>(() => search.SearchAsync("sujan", null, Ct));
    }

    [Fact]
    public async Task A_place_search_that_takes_too_long_is_unavailable()
    {
        var photon = new FakePhoton("""{ "features": [] }""") { Delay = TimeSpan.FromSeconds(5) };

        await Assert.ThrowsAsync<PlaceSearchUnavailableException>(() =>
            Search(photon, timeout: TimeSpan.FromMilliseconds(50)).SearchAsync("sujan", null, Ct));
    }

    private static PhotonPlaceSearch Search(FakePhoton photon, TimeSpan? timeout = null) => new(
        new HttpClient(photon) { Timeout = timeout ?? TimeSpan.FromSeconds(5) },
        new PlaceSearchOptions { BaseUrl = "https://photon.example/" },
        new MemoryCache(new MemoryCacheOptions()),
        NullLogger<PhotonPlaceSearch>.Instance);

    private sealed class FakePhoton(string body, HttpStatusCode status = HttpStatusCode.OK) : HttpMessageHandler
    {
        public List<string> Asked { get; } = [];
        public TimeSpan Delay { get; init; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Asked.Add(request.RequestUri!.AbsoluteUri);
            await Task.Delay(Delay, ct);
            var type = body.StartsWith('<') ? "text/html" : "application/json";
            return new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, type) };
        }
    }
}
