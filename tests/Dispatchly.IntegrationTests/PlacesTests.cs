using System.Net;
using Dispatchly.Api.Places;
using Dispatchly.Application;
using Dispatchly.Domain.Geo;
using Dispatchly.IntegrationTests.Support;
using Microsoft.Extensions.DependencyInjection;

namespace Dispatchly.IntegrationTests;

/// <summary>GET /places: the address search as the customer types.</summary>
public sealed class PlacesTests(PostgisServer postgis)
{
    private const string Url = "/api/v1/places";

    private static readonly PlaceSuggestion SujanSinghPark =
        new("Sujan Singh Park", "Subramania Bharti Marg, New Delhi", new Position(28.6006, 77.2277));

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_customer_gets_the_places_matching_what_they_type()
    {
        var places = new FakePlaces { Answer = [SujanSinghPark] };
        await using var app = await StartAsync(places);

        var found = await app.Customer(customerId: 1).GetJsonAsync<List<PlaceSuggestion>>($"{Url}?q=sujan%20singh&near=28.6315,77.2167");

        Assert.Equal([SujanSinghPark], found);
        Assert.Equal(("sujan singh", (GeoPoint?)new GeoPoint(28.6315, 77.2167)), places.Asked.Single());
    }

    [Fact]
    public async Task A_search_needs_three_characters_and_near_as_lat_lng()
    {
        var places = new FakePlaces();
        await using var app = await StartAsync(places);
        var customer = app.Customer(customerId: 1);

        foreach (var url in new[] { Url, $"{Url}?q=su", $"{Url}?q=%20%20su%20", $"{Url}?q={new string('a', 101)}", $"{Url}?q=sujan&near=north" })
        {
            await (await customer.GetAsync(url, Ct)).AssertProblemAsync(HttpStatusCode.BadRequest);
        }
        Assert.Empty(places.Asked);
        // Without near, the search just isn't biased.
        await customer.GetJsonAsync<List<PlaceSuggestion>>($"{Url}?q=sujan");
        Assert.Equal(("sujan", (GeoPoint?)null), places.Asked.Single());
    }

    [Fact]
    public async Task Only_customers_search_for_places()
    {
        await using var app = await StartAsync(new FakePlaces());

        Assert.Equal(HttpStatusCode.Unauthorized, (await app.Client().GetAsync($"{Url}?q=sujan", Ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Dispatcher().GetAsync($"{Url}?q=sujan", Ct)).StatusCode);
    }

    [Fact]
    public async Task A_search_that_cannot_reach_the_places_says_so()
    {
        var places = new FakePlaces { Failure = new PlaceSearchUnavailableException(new HttpRequestException("down")) };
        await using var app = await StartAsync(places);

        await (await app.Customer(customerId: 1).GetAsync($"{Url}?q=sujan", Ct))
            .AssertProblemAsync(HttpStatusCode.ServiceUnavailable, "places_unavailable");
    }

    private Task<TestApp> StartAsync(FakePlaces places) =>
        TestApp.StartAsync(postgis, Seed.None, services: services => services.AddSingleton<IPlaceSearch>(places));

    private sealed class FakePlaces : IPlaceSearch
    {
        public IReadOnlyList<PlaceSuggestion> Answer { get; init; } = [];
        public Exception? Failure { get; init; }
        public List<(string Query, GeoPoint? Near)> Asked { get; } = [];

        public Task<IReadOnlyList<PlaceSuggestion>> SearchAsync(string query, GeoPoint? near, CancellationToken ct)
        {
            Asked.Add((query, near));
            return Failure is null ? Task.FromResult(Answer) : Task.FromException<IReadOnlyList<PlaceSuggestion>>(Failure);
        }
    }
}
