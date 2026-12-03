using System.ComponentModel.DataAnnotations;
using Dispatchly.Api.Auth;
using Dispatchly.Application;
using Dispatchly.Infrastructure.Identity;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Dispatchly.Api.Controllers;

/// <summary>Whoever is signed in. <c>phone</c> is null until a customer adds one, and they can't order before.</summary>
public sealed record Profile(Role Role, string Name, string? Email, string? Phone, bool Demo);

public sealed record ChangePhoneRequest([Required, StringLength(32)] string Phone);

[ApiController]
[Route("api/v1/me")]
[Authorize]
public sealed class MeController(AccountStore accounts) : ControllerBase
{
    [HttpGet]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public Task<Profile> Get(CancellationToken ct) => ProfileAsync(ct);

    /// <summary>A customer adds or changes their phone number: ten digits, with or without +91.</summary>
    [HttpPatch]
    [Authorize(Roles = nameof(Role.Customer), Policy = Policies.Account)]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<Profile> ChangePhone(ChangePhoneRequest request, CancellationToken ct)
    {
        await accounts.ChangePhoneAsync(User.CustomerId(), request.Phone, ct);
        return await ProfileAsync(ct);
    }

    private async Task<Profile> ProfileAsync(CancellationToken ct)
    {
        var viewer = User.ToViewer();
        var userId = User.UserId();
        var (email, phone) = await accounts.ContactAsync(userId, viewer.CustomerId, viewer.RiderId, ct);
        return new Profile(viewer.Role, User.Identity?.Name ?? "", email, phone, Demo: userId is null);
    }
}
