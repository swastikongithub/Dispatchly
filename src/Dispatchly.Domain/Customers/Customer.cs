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

    /// <summary>
    /// Saves an address under a name: "Home", "Work" or one the customer chooses. The address they
    /// already have by that name (in any case) is replaced where it is; a new one goes last. The
    /// first is where the order page starts.
    /// </summary>
    public void SaveAddress(string label, string address, string area, double lat, double lng)
    {
        label = label.Trim();
        if (label.Length is 0 or > MaxLabelLength)
        {
            throw new DomainException("invalid_label", "Name the address, for example Home or Work.");
        }
        var saved = new SavedAddress { Label = label, Address = address, Area = area, Lat = lat, Lng = lng };
        var index = _savedAddresses.FindIndex(a => Same(a.Label, label));
        if (index >= 0)
        {
            _savedAddresses[index] = saved;
            return;
        }
        if (_savedAddresses.Count >= MaxAddresses)
        {
            throw new DomainException("too_many_addresses", $"Up to {MaxAddresses} addresses can be saved. Delete one first.");
        }
        _savedAddresses.Add(saved);
    }

    /// <summary>Deletes the address with this name (in any case); false when there's none.</summary>
    public bool RemoveAddress(string label) => _savedAddresses.RemoveAll(a => Same(a.Label, label.Trim())) > 0;

    private static bool Same(string a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);

    public const int MaxAddresses = 10;
    public const int MaxLabelLength = 40;
}

public sealed class SavedAddress
{
    /// <summary>"Home", "Work" or the customer's own name for it, shown on the drop pin.</summary>
    public required string Label { get; init; }

    public required string Address { get; init; }
    public required string Area { get; init; }
    public required double Lat { get; init; }
    public required double Lng { get; init; }
}
