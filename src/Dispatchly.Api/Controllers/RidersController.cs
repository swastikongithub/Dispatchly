using System.ComponentModel.DataAnnotations;
using Dispatchly.Api.Auth;
using Dispatchly.Application;
using Dispatchly.Infrastructure.Identity;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Dispatchly.Api.Controllers;

/// <summary>A new rider and the email and password the dispatcher sends them to sign in with.</summary>
public sealed record AddRiderRequest(
    [Required, StringLength(100)] string Name,
    [Required, StringLength(254)] string Email,
    [Required, StringLength(128)] string Password,
    [Required, StringLength(32)] string Phone,
    [Required, StringLength(60)] string Vehicle,
    [Required, StringLength(20)] string Plate);

public sealed record AddedRider(int RiderId, string Name, string Email);

[ApiController]
[Route("api/v1/riders")]
[Authorize(Roles = nameof(Role.Dispatcher), Policy = Policies.Account)]
public sealed class RidersController(AccountStore accounts) : ControllerBase
{
    /// <summary>
    /// Adds a rider with their account (riders don't sign up). They start off shift; the demo
    /// dispatcher can't add riders.
    /// </summary>
    [HttpPost]
    [ProducesResponseType(StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<AddedRider>> Add(AddRiderRequest request, CancellationToken ct)
    {
        var account = await accounts.AddRiderAsync(
            new NewRider(request.Name, request.Email, request.Password, request.Phone, request.Vehicle, request.Plate), ct);
        return StatusCode(StatusCodes.Status201Created, new AddedRider(account.RiderId!.Value, account.Name, request.Email.Trim()));
    }
}
