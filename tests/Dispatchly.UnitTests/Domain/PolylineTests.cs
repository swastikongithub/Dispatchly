using Dispatchly.Domain.Geo;

namespace Dispatchly.UnitTests.Domain;

public sealed class PolylineTests
{
    // An L: 1 km east, then 1 km north.
    private static readonly GeoPoint Start = Build.KhanMarket;
    private static readonly GeoPoint Corner = Start.Move(90, 1_000);
    private static readonly GeoPoint End = Corner.Move(0, 1_000);
    private static readonly GeoPoint[] L = [Start, Corner, End];

    [Fact]
    public void A_lines_length_is_the_sum_of_its_parts()
    {
        Assert.Equal(2_000, Polyline.Length(L), 0.5);
    }

    [Fact]
    public void Locating_finds_the_nearest_point_how_far_along_and_how_far_off()
    {
        var at = Corner.Move(0, 400).Move(90, 120);

        var fix = Polyline.Locate(L, at);

        Assert.Equal(1, fix.Segment);
        Assert.Equal(1_400, fix.Along, 1.0);
        Assert.Equal(120, fix.Off, 1.0);
        Assert.Equal(0, fix.Point.DistanceTo(Corner.Move(0, 400)), 1.0);
    }

    [Fact]
    public void A_position_before_the_start_locates_at_the_start()
    {
        var fix = Polyline.Locate(L, Start.Move(270, 50));

        Assert.Equal(0, fix.Along, 0.01);
        Assert.Equal(50, fix.Off, 0.5);
    }

    [Fact]
    public void A_point_along_turns_the_corner_and_stops_at_the_end()
    {
        Assert.Equal(0, Polyline.PointAlong(L, 1_250).DistanceTo(Corner.Move(0, 250)), 1.0);
        Assert.Equal(End, Polyline.PointAlong(L, 5_000));
        Assert.Equal(Start, Polyline.PointAlong(L, 0));
    }

    [Fact]
    public void Simplifying_drops_points_on_the_way_and_keeps_the_corners()
    {
        GeoPoint[] dense = [Start, Start.Move(90, 300), Start.Move(90, 600).Move(0, 1), Corner, Corner.Move(0, 500), End];

        Assert.Equal(L, Polyline.Simplify(dense, toleranceMeters: 2));
    }
}
