using Dispatchly.Api.Auth;
using Dispatchly.Application;
using Dispatchly.Application.Customers;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Dispatchly.Api.Controllers;

[ApiController]
[Route("api/v1/customer")]
[Authorize(Roles = nameof(Role.Customer))]
public sealed class CustomerController(CustomerQueries customers, CustomerService service) : ControllerBase
{
    /// <summary>The signed-in customer's saved addresses ("Home", "Work", …), in the order they were saved.</summary>
    [HttpGet("addresses")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public Task<IReadOnlyList<CustomerAddress>> Addresses(CancellationToken ct) =>
        customers.AddressesAsync(User.CustomerId(), ct);

    /// <summary>
    /// The signed-in customer's orders still under way (not delivered or cancelled), newest first:
    /// the order page links back to tracking them.
    /// </summary>
    [HttpGet("orders")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public Task<IReadOnlyList<OrderSummary>> ActiveOrders(CancellationToken ct) =>
        customers.ActiveOrdersAsync(User.CustomerId(), ct);

    /// <summary>
    /// A customer saves an address under a name ("Home", "Work" or their own), in place of the one
    /// they have by that name (in any case); a new one goes last, up to 10 (else 400
    /// <c>too_many_addresses</c>). A restaurant must deliver there (else 400
    /// <c>outside_delivery_area</c>); the area is the nearest restaurant's.
    /// </summary>
    [HttpPost("addresses")]
    [Authorize(Policy = Policies.Account)]
    [ProducesResponseType(StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<CustomerAddress>> SaveAddress(SaveAddressRequest request, CancellationToken ct) =>
        StatusCode(StatusCodes.Status201Created, await service.SaveAddressAsync(User.CustomerId(), request, ct));

    /// <summary>Deletes the customer's address with this name (in any case).</summary>
    [HttpDelete("addresses/{label}")]
    [Authorize(Policy = Policies.Account)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> RemoveAddress(string label, CancellationToken ct)
    {
        await service.RemoveAddressAsync(User.CustomerId(), label, ct);
        return NoContent();
    }
}
