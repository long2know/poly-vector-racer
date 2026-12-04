using System.Text.Json;

namespace StuntRacer.Core.GeographicDrive;

internal sealed class SeattleBuildingIndex
{
    private const int CellSize = 32;
    private const double HalfWidth = 1.05, HalfLength = 2.15;
    private readonly Dictionary<(int X, int Z), List<Building>> _cells = [];

    public SeattleBuildingIndex(string json, SeattleTerrain surface)
    {
        if (json.Length is 0 or > 4 * 1024 * 1024)
            throw new InvalidDataException("Seattle building data is empty or exceeds four MiB.");
        using var document = Parse(json);
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object || !StringIs(root, "license", "ODbL-1.0") ||
            !StringIs(root, "attribution", "© OpenStreetMap contributors") ||
            !StringIs(root, "licenseUrl", "https://www.openstreetmap.org/copyright") ||
            !root.TryGetProperty("buildings", out var rows) || rows.ValueKind != JsonValueKind.Array ||
            rows.GetArrayLength() is < 1 or > 30000)
            throw new InvalidDataException("Seattle building data or its OpenStreetMap attribution is missing or invalid.");

        var ids = new HashSet<long>();
        var area = SeattleDriveArea.Bounds;
        var drive = new Extent(area.MinX - 3, area.MinZ - 3, area.MaxX + 3, area.MaxZ + 3);
        var cellEntries = 0;
        foreach (var row in rows.EnumerateArray())
        {
            if (row.ValueKind != JsonValueKind.Array || row.GetArrayLength() != 4 ||
                row[0].ValueKind != JsonValueKind.Number || !row[0].TryGetInt64(out var id) ||
                id is < 1 or > 9007199254740991 || !ids.Add(id) ||
                !Number(row[1], 3, 360, out var height) ||
                row[2].ValueKind != JsonValueKind.String || row[2].GetString() is not ("height" or "levels" or "estimated") ||
                row[3].ValueKind != JsonValueKind.Array || row[3].GetArrayLength() is < 3 or > 200)
                throw new InvalidDataException("Seattle building data contains an invalid building row.");

            var ring = new DrivePoint[row[3].GetArrayLength()];
            double x = 0, z = 0;
            var i = 0;
            foreach (var point in row[3].EnumerateArray())
            {
                if (point.ValueKind != JsonValueKind.Array || point.GetArrayLength() != 2 ||
                    !Number(point[0], -40000, 40000, out var px) || !Number(point[1], -40000, 40000, out var pz))
                    throw new InvalidDataException($"Seattle building {id} has an invalid footprint coordinate.");
                ring[i++] = new(px, pz);
                x += px;
                z += pz;
            }
            if (!IsSimpleRing(ring))
                throw new InvalidDataException($"Seattle building {id} does not have a simple, nondegenerate footprint.");

            // Same anchor and flat roof/base as WorldScenery, including on sloping terrain.
            var anchor = surface.At(x / ring.Length, z / ring.Length) ??
                throw new InvalidDataException($"Seattle building {id} is missing the underlying elevation tile.");
            var bounds = new Extent(ring.Min(p => p.X), ring.Min(p => p.Z), ring.Max(p => p.X), ring.Max(p => p.Z));
            if (!bounds.Intersects(drive)) continue;
            var building = new Building(id, ring, bounds, anchor.Height - 5, anchor.Height + height);
            for (var iz = Cell(Math.Max(bounds.MinZ, drive.MinZ)); iz <= Cell(Math.Min(bounds.MaxZ, drive.MaxZ)); iz++)
            for (var ix = Cell(Math.Max(bounds.MinX, drive.MinX)); ix <= Cell(Math.Min(bounds.MaxX, drive.MaxX)); ix++)
            {
                if (++cellEntries > 200_000)
                    throw new InvalidDataException("Seattle building footprints exceed the supported collision index size.");
                if (!_cells.TryGetValue((ix, iz), out var list)) _cells.Add((ix, iz), list = []);
                list.Add(building);
            }
        }
        Count = ids.Count;
    }

    public int Count { get; }

    public long? Hit(in GameSimulation.Vehicle from, in GameSimulation.Vehicle to)
    {
        var sweep = new SweptChassis(from, to);
        var bounds = sweep.Bounds;
        for (var iz = Cell(bounds.MinZ); iz <= Cell(bounds.MaxZ); iz++)
        for (var ix = Cell(bounds.MinX); ix <= Cell(bounds.MaxX); ix++)
        {
            if (!_cells.TryGetValue((ix, iz), out var list)) continue;
            foreach (var building in list)
                if (bounds.Intersects(building.Bounds) && sweep.Intersects(building))
                    return building.Id;
        }
        return null;
    }

    private static int Cell(double value) => (int)Math.Floor(value / CellSize);

    private static bool StringIs(JsonElement element, string property, string value) =>
        element.TryGetProperty(property, out var entry) && entry.ValueKind == JsonValueKind.String &&
        entry.GetString() == value;

    private static bool Number(JsonElement element, double min, double max, out double value)
    {
        value = 0;
        return element.ValueKind == JsonValueKind.Number && element.TryGetDouble(out value) &&
            double.IsFinite(value) && value >= min && value <= max;
    }

    private static JsonDocument Parse(string json)
    {
        try { return JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 8 }); }
        catch (JsonException error) { throw new InvalidDataException("Seattle building data contains invalid JSON.", error); }
    }

    private static bool IsSimpleRing(DrivePoint[] ring)
    {
        if (ring.Distinct().Count() != ring.Length) return false;
        double area = 0;
        for (var i = 0; i < ring.Length; i++)
        {
            var a = ring[i];
            var b = ring[(i + 1) % ring.Length];
            area += Cross(ring[0], a, b);
            for (var j = i + 2; j < (i == 0 ? ring.Length - 1 : ring.Length); j++)
            {
                var c = ring[j];
                var d = ring[(j + 1) % ring.Length];
                if (Math.Max(a.X, b.X) < Math.Min(c.X, d.X) || Math.Min(a.X, b.X) > Math.Max(c.X, d.X) ||
                    Math.Max(a.Z, b.Z) < Math.Min(c.Z, d.Z) || Math.Min(a.Z, b.Z) > Math.Max(c.Z, d.Z))
                    continue;
                if (Cross(a, b, c) * Cross(a, b, d) <= 0 && Cross(c, d, a) * Cross(c, d, b) <= 0)
                    return false;
            }
        }
        return Math.Abs(area) > 1e-8;
    }

    private static double Cross(DrivePoint a, DrivePoint b, DrivePoint c) =>
        (b.X - a.X) * (c.Z - a.Z) - (b.Z - a.Z) * (c.X - a.X);

    private readonly record struct Extent(double MinX, double MinZ, double MaxX, double MaxZ)
    {
        public bool Intersects(Extent other) =>
            MinX <= other.MaxX && MaxX >= other.MinX && MinZ <= other.MaxZ && MaxZ >= other.MinZ;
    }

    private sealed record Building(long Id, DrivePoint[] Ring, Extent Bounds, double Bottom, double Top);

    private readonly struct SweptChassis
    {
        private readonly double _x, _z, _sin, _cos, _dx, _dz, _width, _length, _side, _bottom, _top;

        public SweptChassis(in GameSimulation.Vehicle from, in GameSimulation.Vehicle to)
        {
            _x = from.X;
            _z = from.Z;
            var yaw = SeattleStreetGraph.Angle(to.Yaw - from.Yaw);
            (_sin, _cos) = Math.SinCos(from.Yaw + yaw * 0.5);
            var x = to.X - _x;
            var z = to.Z - _z;
            _dx = _cos * x - _sin * z;
            _dz = _sin * x + _cos * z;
            // Sweep a fixed midpoint heading, conservatively enclosing the small in-tick yaw change.
            var yawPad = Math.Sin(Math.Abs(yaw) * 0.5);
            _width = HalfWidth + HalfLength * yawPad;
            _length = HalfLength + HalfWidth * yawPad;
            _side = Math.Abs(_dz) * _width + Math.Abs(_dx) * _length;
            var width = Math.Abs(_cos) * _width + Math.Abs(_sin) * _length;
            var length = Math.Abs(_sin) * _width + Math.Abs(_cos) * _length;
            Bounds = new(Math.Min(_x, to.X) - width, Math.Min(_z, to.Z) - length,
                Math.Max(_x, to.X) + width, Math.Max(_z, to.Z) + length);

            var tilt = HalfLength * Math.Sin(Math.Max(Math.Abs(from.Pitch), Math.Abs(to.Pitch))) +
                HalfWidth * Math.Sin(Math.Max(Math.Abs(from.Roll), Math.Abs(to.Roll)));
            _bottom = Math.Min(from.Y, to.Y) - 1.0 - tilt;
            _top = Math.Max(from.Y, to.Y) + 1.15 + tilt;
        }

        public Extent Bounds { get; }

        public bool Intersects(Building building)
        {
            if (_bottom > building.Top || _top < building.Bottom) return false;
            var inside = false;
            var a = building.Ring[^1];
            foreach (var b in building.Ring)
            {
                if ((a.Z > _z) != (b.Z > _z) && _x < (b.X - a.X) * (_z - a.Z) / (b.Z - a.Z) + a.X)
                    inside = !inside;
                if (ClipsEdge(a, b)) return true;
                a = b;
            }
            // With no boundary crossing, the entire swept chassis can still be inside a footprint.
            return inside;
        }

        private bool ClipsEdge(DrivePoint a, DrivePoint b)
        {
            var xa = _cos * (a.X - _x) - _sin * (a.Z - _z);
            var za = _sin * (a.X - _x) + _cos * (a.Z - _z);
            var xb = _cos * (b.X - _x) - _sin * (b.Z - _z);
            var zb = _sin * (b.X - _x) + _cos * (b.Z - _z);
            double enter = 0, exit = 1;
            // The swept rectangle is the intersection of its two box slabs and a slab parallel to travel.
            return Clip(xa, xb, Math.Min(0, _dx) - _width, Math.Max(0, _dx) + _width, ref enter, ref exit) &&
                Clip(za, zb, Math.Min(0, _dz) - _length, Math.Max(0, _dz) + _length, ref enter, ref exit) &&
                Clip(_dx * za - _dz * xa, _dx * zb - _dz * xb, -_side, _side, ref enter, ref exit);
        }

        private static bool Clip(double a, double b, double min, double max, ref double enter, ref double exit)
        {
            if (a == b) return a >= min && a <= max;
            var t0 = (min - a) / (b - a);
            var t1 = (max - a) / (b - a);
            enter = Math.Max(enter, Math.Min(t0, t1));
            exit = Math.Min(exit, Math.Max(t0, t1));
            return enter <= exit;
        }
    }
}
