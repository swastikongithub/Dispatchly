namespace Dispatchly.Domain.Customers;

public sealed class Customer
{
    private readonly List<SavedAddress> _savedAddresses = [];

    public Customer(string name, string phone, IEnumerable<SavedAddress> savedAddresses)
    {
        Name = name;
        Phone = phone;
        _savedAddresses.AddRange(savedAddresses.Select(a => new SavedAddress
        {
            Label = a.Label,
            Address = a.Address,
            Area = a.Area,
            Lat = a.Lat,
            Lng = a.Lng,
        }));
    }

    private Customer()
    {
    }

    public int Id { get; private set; }
    public string Name { get; private set; } = "";
    /// <summary>The number their rider calls; empty until they add one (an account made with Google).</summary>
    public string Phone { get; private set; } = "";

    public IReadOnlyList<SavedAddress> SavedAddresses => _savedAddresses;

    /// <summary>A customer can't order without a number for their rider to call.</summary>
    public bool HasPhone => Phone.Length > 0;

    /// <summary>A new number, as the customer typed it (see <see cref="PhoneNumber.Normalize"/>).</summary>
    public void ChangePhone(string phone) =>
        Phone = PhoneNumber.Normalize(phone) ?? throw new DomainException("invalid_phone", "Enter a 10-digit mobile number.");

    /// <summary>Where they live, saved as "Home" in place of the Home they had. It comes first: the order page starts there.</summary>
    public void SaveHome(string address, string area, double lat, double lng)
    {
        _savedAddresses.RemoveAll(a => a.Label == HomeLabel);
        _savedAddresses.Insert(0, new SavedAddress { Label = HomeLabel, Address = address, Area = area, Lat = lat, Lng = lng });
    }

    public const string HomeLabel = "Home";
}

public sealed class SavedAddress
{
    /// <summary>e.g. "Home", shown on the drop pin.</summary>
    public required string Label { get; init; }

    public required string Address { get; init; }
    public required string Area { get; init; }
    public required double Lat { get; init; }
    public required double Lng { get; init; }
}
