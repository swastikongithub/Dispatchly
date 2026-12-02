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
    /// <summary>The signed-in customer's saved addresses ("Home"), in the order they were saved.</summary>
    [HttpGet("addresses")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public Task<IReadOnlyList<CustomerAddress>> Addresses(CancellationToken ct) =>
        customers.AddressesAsync(User.CustomerId(), ct);

    /// <summary>
    /// A customer saves where they live as Home, first among their addresses, in place of the Home
    /// they had. A restaurant must deliver there (else 400 <c>outside_delivery_area</c>); the area
    /// is the nearest restaurant's.
    /// </summary>
    [HttpPost("addresses")]
    [Authorize(Policy = Policies.Account)]
    [ProducesResponseType(StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<CustomerAddress>> SaveHome(SaveHomeRequest request, CancellationToken ct) =>
        StatusCode(StatusCodes.Status201Created, await service.SaveHomeAsync(User.CustomerId(), request, ct));
}
