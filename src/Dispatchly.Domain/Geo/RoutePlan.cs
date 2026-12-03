namespace Dispatchly.Domain.Geo;

/// <summary>
/// A way along the roads (PLAN.md §3.8): its points, its length and how long it takes to ride. From
/// OSRM, or a straight line when routing can't answer.
/// </summary>
public sealed record RoutePlan(IReadOnlyList<GeoPoint> Points, double Meters, TimeSpan Duration);

/// <summary>Where a position is relative to a line: the nearest point on it, how far along, how far off.</summary>
/// <param name="Segment">The index of the vertex starting the segment the nearest point is on.</param>
/// <param name="Along">Metres along the line from its start to <paramref name="Point"/>.</param>
/// <param name="Off">Metres from the position to <paramref name="Point"/>.</param>
public readonly record struct LineFix(int Segment, double Along, double Off, GeoPoint Point);

/// <summary>Lines of positions, such as routes. Over a few kilometres a flat projection is plenty.</summary>
public static class Polyline
{
    public static double Length(IReadOnlyList<GeoPoint> line)
    {
        var meters = 0d;
        for (var i = 1; i < line.Count; i++)
        {
            meters += line[i - 1].DistanceTo(line[i]);
        }
        return meters;
    }

    /// <summary>The point on <paramref name="line"/> nearest to <paramref name="at"/>.</summary>
    public static LineFix Locate(IReadOnlyList<GeoPoint> line, GeoPoint at)
    {
        ArgumentOutOfRangeException.ThrowIfZero(line.Count);
        if (line.Count == 1)
        {
            return new LineFix(0, 0, at.DistanceTo(line[0]), line[0]);
        }
        var k = Math.Cos(at.Lat * Math.PI / 180);
        var (segment, share, nearest) = (0, 0d, double.MaxValue);
        for (var i = 0; i < line.Count - 1; i++)
        {
            var (ax, ay) = (line[i].Lng * k, line[i].Lat);
            var (dx, dy) = (line[i + 1].Lng * k - ax, line[i + 1].Lat - ay);
            var (px, py) = (at.Lng * k - ax, at.Lat - ay);
            var length = dx * dx + dy * dy;
            var t = length > 0 ? Math.Clamp((px * dx + py * dy) / length, 0, 1) : 0;
            var d = Math.Pow(t * dx - px, 2) + Math.Pow(t * dy - py, 2);
            if (d < nearest)
            {
                (segment, share, nearest) = (i, t, d);
            }
        }
        var (a, b) = (line[segment], line[segment + 1]);
        var point = new GeoPoint(a.Lat + (b.Lat - a.Lat) * share, a.Lng + (b.Lng - a.Lng) * share);
        var along = a.DistanceTo(point);
        for (var i = 0; i < segment; i++)
        {
            along += line[i].DistanceTo(line[i + 1]);
        }
        return new LineFix(segment, along, at.DistanceTo(point), point);
    }

    /// <summary>The point <paramref name="meters"/> along <paramref name="line"/>, or its end.</summary>
    public static GeoPoint PointAlong(IReadOnlyList<GeoPoint> line, double meters)
    {
        ArgumentOutOfRangeException.ThrowIfZero(line.Count);
        if (meters <= 0)
        {
            return line[0];
        }
        for (var i = 1; i < line.Count; i++)
        {
            var gap = line[i - 1].DistanceTo(line[i]);
            if (meters <= gap)
            {
                return gap > 0 ? line[i - 1].Move(line[i - 1].BearingTo(line[i]), meters) : line[i];
            }
            meters -= gap;
        }
        return line[^1];
    }

    /// <summary>
    /// Douglas–Peucker: drops the points closer than <paramref name="toleranceMeters"/> to the line
    /// the others make, so a route keeps its corners in fewer points.
    /// </summary>
    public static IReadOnlyList<GeoPoint> Simplify(IReadOnlyList<GeoPoint> line, double toleranceMeters)
    {
        if (line.Count < 3)
        {
            return line;
        }
        var keep = new bool[line.Count];
        keep[0] = keep[^1] = true;
        var spans = new Stack<(int First, int Last)>();
        spans.Push((0, line.Count - 1));
        while (spans.Count > 0)
        {
            var (first, last) = spans.Pop();
            var span = new[] { line[first], line[last] };
            var (farthest, off) = (-1, toleranceMeters);
            for (var i = first + 1; i < last; i++)
            {
                var d = Locate(span, line[i]).Off;
                if (d > off)
                {
                    (farthest, off) = (i, d);
                }
            }
            if (farthest >= 0)
            {
                keep[farthest] = true;
                spans.Push((first, farthest));
                spans.Push((farthest, last));
            }
        }
        return [.. line.Where((_, i) => keep[i])];
    }
}
