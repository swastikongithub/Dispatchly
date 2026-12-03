using Dispatchly.Domain.Geo;

namespace Dispatchly.Domain.Zones;

/// <summary>
/// An area riders are dispatched within (PLAN.md §3.3): an order's rider comes from its
/// restaurant's zone, so nobody is sent across the Yamuna to fetch it.
/// </summary>
public sealed class Zone
{
    public Zone(string name, IReadOnlyList<GeoPoint> boundary)
    {
        Name = name;
        Boundary = boundary;
    }

    private Zone()
    {
    }

    public int Id { get; private set; }

    /// <summary>"West bank", "East bank".</summary>
    public string Name { get; private set; } = "";

    /// <summary>The outer ring, anticlockwise; its last point is its first.</summary>
    public IReadOnlyList<GeoPoint> Boundary { get; private set; } = [];

    public void Redraw(IReadOnlyList<GeoPoint> boundary) => Boundary = boundary;
}
