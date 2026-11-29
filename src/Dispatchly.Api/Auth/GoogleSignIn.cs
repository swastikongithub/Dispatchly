using System.Net.Http.Json;
using System.Text.Json.Serialization;
using Dispatchly.Application;
using Dispatchly.Infrastructure.Identity;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace Dispatchly.Api.Auth;

/// <summary>
/// Sign in with Google, on an OAuth client of type "Web application". Its ID and secret come from
/// user-secrets or the environment (Google__ClientId, Google__ClientSecret), never from source.
/// Without both, there's no Google sign-in and the web app hides its button.
/// </summary>
public sealed class GoogleOptions
{
    public const string Section = "Google";

    public string? ClientId { get; init; }
    public string? ClientSecret { get; init; }

    public bool Enabled => !string.IsNullOrWhiteSpace(ClientId) && !string.IsNullOrWhiteSpace(ClientSecret);
}

public interface IGoogleSignIn
{
    /// <summary>
    /// The Google account behind a code from Google's sign-in popup: the code is exchanged for an
    /// ID token, which has to be Google's, for our client, and current.
    /// </summary>
    Task<GoogleIdentity> ExchangeAsync(string code, CancellationToken ct);
}

public sealed class GoogleSignIn : IGoogleSignIn
{
    public const string TokenEndpoint = "https://oauth2.googleapis.com/token";
    public const string Metadata = "https://accounts.google.com/.well-known/openid-configuration";
    private static readonly string[] Issuers = ["https://accounts.google.com", "accounts.google.com"];

    private readonly GoogleOptions _options;
    private readonly HttpClient _http;
    private readonly ILogger<GoogleSignIn> _logger;
    private readonly ConfigurationManager<OpenIdConnectConfiguration> _google;
    private readonly JsonWebTokenHandler _tokens = new();

    public GoogleSignIn(GoogleOptions options, HttpClient http, ILogger<GoogleSignIn> logger)
    {
        _options = options;
        _http = http;
        _logger = logger;
        // Google's signing keys, fetched once and refreshed as Google rotates them.
        _google = new ConfigurationManager<OpenIdConnectConfiguration>(
            Metadata, new OpenIdConnectConfigurationRetriever(), new HttpDocumentRetriever(http));
    }

    public async Task<GoogleIdentity> ExchangeAsync(string code, CancellationToken ct)
    {
        using var response = await _http.PostAsync(TokenEndpoint, new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["code"] = code,
            ["client_id"] = _options.ClientId!,
            ["client_secret"] = _options.ClientSecret!,
            // The code came to Google's script in the popup, not to a redirect.
            ["redirect_uri"] = "postmessage",
            ["grant_type"] = "authorization_code",
        }), ct);
        if (!response.IsSuccessStatusCode)
        {
            // Google's error (invalid_grant, invalid_client, …) says what to fix; it has no secrets in it.
            _logger.LogWarning("Google refused the sign-in code: {Status} {Body}", (int)response.StatusCode, await response.Content.ReadAsStringAsync(ct));
            throw Failed();
        }
        var idToken = (await response.Content.ReadFromJsonAsync<TokenResponse>(ct))?.IdToken;
        if (string.IsNullOrEmpty(idToken))
        {
            throw Failed();
        }

        var result = await ValidateAsync(idToken, ct);
        if (result.Exception is SecurityTokenSignatureKeyNotFoundException)
        {
            // Signed with a key newer than ours: fetch Google's keys again, once.
            _google.RequestRefresh();
            result = await ValidateAsync(idToken, ct);
        }
        if (!result.IsValid)
        {
            _logger.LogWarning(result.Exception, "Google's ID token didn't validate");
            throw Failed();
        }
        var email = Claim(result, "email");
        var subject = Claim(result, "sub");
        if (email is null || subject is null)
        {
            throw Failed();
        }
        var verified = result.Claims.TryGetValue("email_verified", out var value)
            && (value is true || value is string text && bool.TryParse(text, out var parsed) && parsed);
        return new GoogleIdentity(subject, email, verified, Claim(result, "name"));
    }

    private async Task<TokenValidationResult> ValidateAsync(string idToken, CancellationToken ct)
    {
        var google = await _google.GetConfigurationAsync(ct);
        return await _tokens.ValidateTokenAsync(idToken, new TokenValidationParameters
        {
            ValidIssuers = Issuers,
            ValidAudience = _options.ClientId,
            IssuerSigningKeys = google.SigningKeys,
            ClockSkew = TimeSpan.FromMinutes(1),
        });
    }

    private static string? Claim(TokenValidationResult result, string type) =>
        result.Claims.TryGetValue(type, out var value) && value is string { Length: > 0 } text ? text : null;

    private static SignInException Failed() =>
        new("google_failed", "Google sign-in didn't go through. Try again.");

    private sealed record TokenResponse([property: JsonPropertyName("id_token")] string? IdToken);
}

public static class GoogleSignInServices
{
    public static IServiceCollection AddGoogleSignIn(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddSingleton(configuration.GetSection(GoogleOptions.Section).Get<GoogleOptions>() ?? new GoogleOptions());
        // One long-lived client that still follows DNS changes.
        services.AddSingleton<IGoogleSignIn>(provider => new GoogleSignIn(
            provider.GetRequiredService<GoogleOptions>(),
            new HttpClient(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(5) }) { Timeout = TimeSpan.FromSeconds(10) },
            provider.GetRequiredService<ILogger<GoogleSignIn>>()));
        return services;
    }
}
