using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Customers;
using Dispatchly.Domain.Dispatch;
using Dispatchly.Domain.Geo;

namespace Dispatchly.Application.Customers;

public sealed class CustomerService(IDispatchStore store, IDispatchReader reader, DispatchPolicy policy)
{
    /// <summary>
    /// Saves where a customer lives as their Home, the order page's start. A restaurant must be
    /// close enough to deliver there. The pin comes with no place name, so its area is the
    /// nearest restaurant's.
    /// </summary>
    public async Task<CustomerAddress> SaveHomeAsync(int customerId, SaveHomeRequest request, CancellationToken ct)
    {
        var location = new GeoPoint(request.Lat, request.Lng);
        var nearest = await reader.RestaurantsNearAsync(location, 1, ct);
        if (nearest.Count == 0 || nearest[0].DistanceMeters > policy.MaxDeliveryMeters)
        {
            throw new InvalidRequestException("outside_delivery_area", "No restaurant delivers there yet.");
        }
        var customer = await store.FindCustomerAsync(customerId, ct)
            ?? throw new NotFoundException($"Customer {customerId} not found.");

        var address = request.Address.Trim();
        var area = nearest[0].Restaurant.Area;
        customer.SaveHome(address, area, location.Lat, location.Lng);
        await store.SaveChangesAsync(ct);
        return new CustomerAddress(Customer.HomeLabel, address, area, new Position(location.Lat, location.Lng));
    }
}
