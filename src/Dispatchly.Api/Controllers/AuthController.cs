using System.ComponentModel.DataAnnotations;
using Dispatchly.Api.Auth;
using Dispatchly.Application;
using Dispatchly.Application.Abstractions;
using Dispatchly.Infrastructure.Identity;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Dispatchly.Api.Controllers;

public sealed record DemoSignInRequest(Role Role);

/// <summary>Sign up: customers only. Riders are added by a dispatcher, and dispatchers are seeded.</summary>
public sealed record RegisterRequest(
    [Required, StringLength(100)] string Name,
    [Required, StringLength(254)] string Email,
    [Required, StringLength(128)] string Password,
    /// <summary>Optional; a customer needs one before they can order.</summary>
    [StringLength(32)] string? Phone);

public sealed record SignInRequest(
    [Required, StringLength(254)] string Email,
    [Required, StringLength(128)] string Password);

/// <summary>The code from Google's sign-in popup.</summary>
public sealed record GoogleSignInRequest([Required, StringLength(2048)] string Code);

/// <summary>Google's OAuth client ID for the sign-in popup; null when Google sign-in isn't set up.</summary>
public sealed record GoogleSettings(string? ClientId);

/// <summary>A signed-in session: an account's, or a demo one (PLAN.md §1.3) with <c>demo</c> set.</summary>
public sealed record Session(
    string Token,
    DateTimeOffset ExpiresAt,
    Role Role,
    string Name,
    int? RiderId,
    int? CustomerId,
    bool Demo);

[ApiController]
[Route("api/v1/auth")]
[AllowAnonymous]
public sealed class AuthController(TokenIssuer tokens, IDemoAccounts demo, AccountStore accounts) : ControllerBase
{
    /// <summary>One-click demo sign-in (PLAN.md §1.3): a token for the seeded account of that role.</summary>
    [HttpPost("demo")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<Session>> Demo(DemoSignInRequest request, CancellationToken ct)
    {
        switch (request.Role)
        {
            case Role.Dispatcher:
                return DemoSession(Role.Dispatcher, "Dispatcher");
            case Role.Rider:
                var rider = await demo.RiderAsync(ct) ?? throw new NotFoundException("The demo rider isn't seeded.");
                return DemoSession(Role.Rider, rider.Name, riderId: rider.Id);
            case Role.Customer:
                var customer = await demo.CustomerAsync(ct) ?? throw new NotFoundException("The demo customer isn't seeded.");
                return DemoSession(Role.Customer, customer.Name, customerId: customer.Id);
            default:
                return ValidationProblem($"Unknown role {request.Role}.");
        }
    }

    /// <summary>Sign up as a customer with an email and a password of at least 8 characters.</summary>
    [HttpPost("register")]
    [ProducesResponseType(StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<Session>> Register(RegisterRequest request, CancellationToken ct)
    {
        var account = await accounts.RegisterCustomerAsync(request.Name, request.Email, request.Password, request.Phone, ct);
        return StatusCode(StatusCodes.Status201Created, AccountSession(account));
    }

    /// <summary>Sign in with an email and password: a customer, a rider or a dispatcher.</summary>
    [HttpPost("login")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status429TooManyRequests)]
    public async Task<Session> Login(SignInRequest request, CancellationToken ct) =>
        AccountSession(await accounts.SignInAsync(request.Email, request.Password, ct));

    /// <summary>What the web app needs to open Google's sign-in popup.</summary>
    [HttpGet("google")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public GoogleSettings GoogleSettings([FromServices] GoogleOptions google) =>
        new(google.Enabled ? google.ClientId : null);

    /// <summary>
    /// Sign in with Google: into the account with that Google account or its email, or as a new
    /// customer (who adds a phone number before ordering).
    /// </summary>
    [HttpPost("google")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<Session> Google(
        GoogleSignInRequest request,
        [FromServices] GoogleOptions google,
        [FromServices] IGoogleSignIn signIn,
        CancellationToken ct)
    {
        if (!google.Enabled)
        {
            throw new NotFoundException("Google sign-in isn't set up.");
        }
        var identity = await signIn.ExchangeAsync(request.Code, ct);
        return AccountSession(await accounts.GoogleAsync(identity, ct));
    }

    private Session AccountSession(Account account)
    {
        var (token, expiresAt) = tokens.Issue(account.Role, account.Name, account.RiderId, account.CustomerId, account.UserId);
        return new Session(token, expiresAt, account.Role, account.Name, account.RiderId, account.CustomerId, Demo: false);
    }

    private Session DemoSession(Role role, string name, int? riderId = null, int? customerId = null)
    {
        var (token, expiresAt) = tokens.Issue(role, name, riderId, customerId);
        return new Session(token, expiresAt, role, name, riderId, customerId, Demo: true);
    }
}
