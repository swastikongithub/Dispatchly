using System.ComponentModel.DataAnnotations;
using Dispatchly.Api.Places;
using Dispatchly.Application;
using Dispatchly.Domain.Geo;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Dispatchly.Api.Controllers;

[ApiController]
[Route("api/v1/places")]
[Authorize(Roles = nameof(Role.Customer))]
public sealed class PlacesController(IPlaceSearch places) : ControllerBase
{
    /// <summary>
    /// The address search: places in Delhi matching what's typed so far (<paramref name="q"/>, 3
    /// characters or more), at most 6, nearest to <paramref name="near"/> ("lat,lng") first when
    /// given. From OpenStreetMap (Photon); 503 <c>places_unavailable</c> when it can't be reached.
    /// </summary>
    [HttpGet]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<ActionResult<IReadOnlyList<PlaceSuggestion>>> Search(
        [FromQuery, Required, StringLength(100, MinimumLength = 3)] string q,
        [FromQuery] string? near,
        CancellationToken ct)
    {
        GeoPoint? from = null;
        if (near is not null)
        {
            if (!NearQuery.TryParse(near, out var point))
            {
                ModelState.AddModelError(nameof(near), NearQuery.Format);
                return ValidationProblem(ModelState);
            }
            from = point;
        }
        if (q.Trim().Length < 3)
        {
            ModelState.AddModelError(nameof(q), "Type 3 characters or more.");
            return ValidationProblem(ModelState);
        }
        return Ok(await places.SearchAsync(q, from, ct));
    }
}
