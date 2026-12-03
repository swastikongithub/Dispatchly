using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Customers;
using Dispatchly.Domain.Dispatch;
using Dispatchly.Domain.Geo;

namespace Dispatchly.Application.Customers;

public sealed class CustomerService(IDispatchStore store, IDispatchReader reader, DispatchPolicy policy)
{
    /// <summary>
    /// Saves an address under its name, in place of the one by that name. A restaurant must be
    /// close enough to deliver there. The pin comes with no place name, so its area is the nearest
    /// restaurant's.
    /// </summary>
    public async Task<CustomerAddress> SaveAddressAsync(int customerId, SaveAddressRequest request, CancellationToken ct)
    {
        var location = new GeoPoint(request.Lat, request.Lng);
        var nearest = await reader.RestaurantsNearAsync(location, 1, ct);
        if (nearest.Count == 0 || nearest[0].DistanceMeters > policy.MaxDeliveryMeters)
        {
            throw new InvalidRequestException("outside_delivery_area", "No restaurant delivers there yet.");
        }
        var customer = await FindAsync(customerId, ct);

        var label = request.Label.Trim();
        var address = request.Address.Trim();
        var area = nearest[0].Restaurant.Area;
        customer.SaveAddress(label, address, area, location.Lat, location.Lng);
        await store.SaveChangesAsync(ct);
        return new CustomerAddress(label, address, area, new Position(location.Lat, location.Lng));
    }

    /// <summary>Deletes the customer's address with this name.</summary>
    public async Task RemoveAddressAsync(int customerId, string label, CancellationToken ct)
    {
        var customer = await FindAsync(customerId, ct);
        if (!customer.RemoveAddress(label))
        {
            throw new NotFoundException($"No address is saved as {label}.");
        }
        await store.SaveChangesAsync(ct);
    }

    private async Task<Customer> FindAsync(int customerId, CancellationToken ct) =>
        await store.FindCustomerAsync(customerId, ct) ?? throw new NotFoundException($"Customer {customerId} not found.");
}
