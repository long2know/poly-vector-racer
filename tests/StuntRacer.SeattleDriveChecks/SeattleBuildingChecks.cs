using System.Text.Json;
using StuntRacer.Core;
using StuntRacer.Core.GeographicDrive;

internal static class SeattleBuildingChecks
{
    private const double Step = 1.0 / 120;
    private const long SpawnBuilding = 1154870285;
    private static readonly DriverInput Reverse = new(0, 0, 1, false);

    public static void RunReal(Func<SeattleDrivingSession> make, string buildings)
    {
        using var document = JsonDocument.Parse(buildings);
        var ring = document.RootElement.GetProperty("buildings").EnumerateArray()
            .Single(row => row[0].GetInt64() == SpawnBuilding)[3].EnumerateArray()
            .Select(p => new DrivePoint(p[0].GetDouble(), p[1].GetDouble())).ToArray();
        var game = make();
        Check(game.Activity.BuildingCount == 1456, "The native drive must load the released Seattle footprint inventory.");
        game.Command("start");
        var spawn = game.Snapshot;
        var before = spawn;
        for (var i = 0; i < 480; i++)
        {
            game.Advance(Step, Reverse);
            var sample = game.Snapshot;
            Check(sample.Tick == before.Tick + 1 && Distance(sample, before) < .09 && !game.Activity.TerrainWaiting,
                "The reverse approach must progress at the fixed 120 Hz clock without a pose jump.");
            if (game.Activity.Collision is not null) break;
            before = sample;
        }
        var hit = game.Snapshot;
        var contact = game.Activity.Collision;
        Check(game.Activity is { Status: "collision", Message: "Building collision — steer away or back up.", Autopilot: false } &&
            contact is { BuildingId: SpawnBuilding, Speed: > 4 and < 7 } && contact.Tick == hit.Tick,
            $"Expected a native contact with OSM {SpawnBuilding}, not {game.Activity}.");
        Check(Position(hit) == Position(before) && hit.Player.Yaw == before.Player.Yaw && hit.Player.Speed == 0 &&
            hit.Player.Damage is > 0 and < .12 && hit.Impact > .10,
            "The reverse contact must stop at the previous safe pose and register a modest impact.");
        Check(Distance(spawn, hit) is > 4.8 and < 5.2 && OutsideChassis(hit.Player, ring),
            $"The real reversing chassis must stop just before the mapped wall ({Distance(spawn, hit):F4} m from spawn).");
        var stoppedDistance = game.Activity.DrivenDistance;
        const int reverseTicks = 600;
        for (var i = hit.Tick; i < reverseTicks; i++) game.Advance(Step, Reverse);
        var held = game.Snapshot;
        Check(game.Activity.Status == "collision" && game.Activity.Collision == contact &&
            held.Player.Damage == hit.Player.Damage && held.Impact < .001 && Math.Abs(held.Player.Speed) < .1 &&
            Distance(hit, held) < .08 && game.Activity.DrivenDistance - stoppedDistance < .1 && OutsideChassis(held.Player, ring),
            "Holding reverse after the crash must not repeatedly trigger impacts, damage, or allow wall penetration.");

        var alternate = make();
        alternate.Command("start");
        int[] cadence = [17, 3, 29, 1, 21, 8];
        for (var i = 0; alternate.Snapshot.Tick < reverseTicks; i++)
            alternate.Advance(Step * Math.Min(cadence[i % cadence.Length], reverseTicks - alternate.Snapshot.Tick), Reverse);
        Check(alternate.Activity.Collision == contact && alternate.Activity.DrivenDistance == game.Activity.DrivenDistance &&
            Position(alternate.Snapshot) == Position(held) && alternate.Snapshot.Player.Damage == held.Player.Damage,
            "First contact tick, distance and held position must be independent of display frame cadence.");

        var local = new DriverInput(.25, 1, 0, false);
        for (var i = 0; i < 115; i++) game.Advance(Step, local);
        var away = game.Snapshot;
        Check(game.Activity.Collision is null && game.Activity.Status != "collision" && away.Player.Speed > 5 &&
            Distance(held, away) > 3 && Math.Abs(away.Player.Yaw - hit.Player.Yaw) > .04 &&
            away.Player.Damage == hit.Player.Damage && OutsideChassis(away.Player, ring),
            "Accelerating and steering away must release contact naturally without teleporting or repeating damage.");
        Console.WriteLine($"Real wall {contact!.BuildingId}: tick {contact.Tick}, {contact.Speed:F3} m/s approach, " +
            $"stopped {Distance(spawn, hit):F3} m from spawn at ({hit.Player.X:F3}, {hit.Player.Y:F3}, {hit.Player.Z:F3}), " +
            $"{hit.Player.Damage:P1} damage; held through tick {held.Tick}, left at {away.Player.Speed:F2} m/s.");
    }

    public static void RunSynthetic(string roads)
    {
        var wallAnchor = Local(2.5, 58.04);
        SeattleDrivingSession Make(string? buildings, double? anchor = null) =>
            new(roads, (x, z) => anchor is { } y && CloseTo(x, z, wallAnchor) ? (y, false) : (10, false), buildings);

        var concave = Make(Buildings(101, [(-6, 8), (-2, 8), (-2, 35), (2, 35), (2, 8), (6, 8), (6, 40), (-6, 40)]));
        concave.Command("start");
        var throttle = new DriverInput(0, 1, 0, false);
        var insideBounds = Drive(concave, throttle, 25);
        Check(concave.Activity.Collision is null && Travel(insideBounds) is >= 25 and < 26,
            "An open concave footprint must not block a car traveling through its empty notch.");
        var closedEnd = Drive(concave, throttle, 37);
        Check(concave.Activity.Collision is { BuildingId: 101 } && Travel(closedEnd) is > 32.6 and < 33,
            "The same concave footprint must stop the full chassis when it reaches the actual far wall.");

        var wall = Buildings(102, [(-2, 58), (7, 58), (7, 58.08), (-2, 58.08)]);
        var boost = new DriverInput(0, 1, 0, true);
        var fast = Make(wall);
        fast.Command("start");
        var impact = Drive(fast, boost, 64);
        Check(fast.Activity.Collision is { BuildingId: 102, Speed: > 30 } && impact.Player.Speed == 0 &&
            Travel(impact) is > 55.5 and < 55.85,
            "A fast fixed-step approach must not cross a thin footprint or let the nose enter it.");

        var aboveRoof = Make(wall, anchor: 5);
        aboveRoof.Command("start");
        var over = Drive(aboveRoof, boost, 64);
        Check(aboveRoof.Activity.Collision is null && Travel(over) >= 64,
            "The same car path must clear a footprint when its chassis is above the terrain-anchored roof.");

        var legacy = Make(null);
        legacy.Command("start");
        var noFootprints = Drive(legacy, boost, 64);
        Check(legacy.Activity is { BuildingCount: 0, Collision: null } && Travel(noFootprints) >= 64,
            "A road-only drive must remain usable without a building document.");

        var auto = Make(Buildings(103, [(-8, 6), (8, 6), (8, 6.08), (-8, 6.08)]));
        auto.Command("start");
        auto.Command("destination:great-wheel");
        auto.Command("autopilot-on");
        var plan = auto.Plan;
        for (var i = 0; i < 1200 && auto.Activity.Autopilot; i++) auto.Advance(Step, default);
        Check(auto.Activity is { Autopilot: false, Status: "collision", Collision.BuildingId: 103, Remaining: > 100 } &&
            auto.Plan == plan && auto.Snapshot.Player.Speed == 0,
            $"Autopilot must honor the same building guard without completing GPS progress: {auto.Activity}.");
        var parkedAtWall = auto.Snapshot;
        for (var i = 0; i < 100; i++) auto.Advance(Step, Reverse);
        Check(auto.Activity is { Collision: null, Autopilot: false } && auto.Snapshot.Player.Speed < -2 &&
            Travel(auto.Snapshot) < Travel(parkedAtWall) - 1,
            "The player must be able to reverse off the front bumper after an Autopilot impact.");
        Console.WriteLine($"Synthetic footprints: concave notch clear, thin wall stopped {fast.Activity.Collision!.Speed:F1} m/s, " +
            "roof clearance and Autopilot guard verified.");
    }

    private static GameSnapshot Drive(SeattleDrivingSession game, DriverInput input, double target)
    {
        for (var i = 0; i < 1200 && Travel(game.Snapshot) < target && game.Activity.Collision is null; i++)
            game.Advance(Step, input);
        return game.Snapshot;
    }

    private static bool OutsideChassis(CarSnapshot car, DrivePoint[] ring)
    {
        var (sin, cos) = Math.SinCos(car.Yaw);
        foreach (var right in new[] { -1.05, 0, 1.05 })
        foreach (var forward in new[] { -2.15, 0, 2.15 })
        {
            var x = car.X + cos * right + sin * forward;
            var z = car.Z - sin * right + cos * forward;
            var inside = false;
            for (var i = 0; i < ring.Length; i++)
            {
                var a = ring[i];
                var b = ring[(i + 1) % ring.Length];
                if ((a.Z > z) != (b.Z > z) && x < a.X + (b.X - a.X) * (z - a.Z) / (b.Z - a.Z)) inside = !inside;
            }
            if (inside) return false;
        }
        return true;
    }

    private static string Buildings(long id, (double Right, double Forward)[] outline) => JsonSerializer.Serialize(new
    {
        license = "ODbL-1.0", attribution = "© OpenStreetMap contributors",
        licenseUrl = "https://www.openstreetmap.org/copyright",
        buildings = new object[][] { [id, 3, "height", outline.Select(p => Local(p.Right, p.Forward)).Select(p => new[] { p.X, p.Z })] }
    });

    private static DrivePoint Local(double right, double forward)
    {
        var spawn = SeattleDriveArea.Spawn;
        var (sin, cos) = Math.SinCos(SeattleDriveArea.SpawnHeading);
        return new(spawn.X + cos * right + sin * forward, spawn.Z - sin * right + cos * forward);
    }

    private static double Travel(GameSnapshot snapshot)
    {
        var spawn = SeattleDriveArea.Spawn;
        var (sin, cos) = Math.SinCos(SeattleDriveArea.SpawnHeading);
        return (snapshot.Player.X - spawn.X) * sin + (snapshot.Player.Z - spawn.Z) * cos;
    }

    private static bool CloseTo(double x, double z, DrivePoint target) =>
        Math.Abs(x - target.X) < 1e-6 && Math.Abs(z - target.Z) < 1e-6;
    private static DrivePoint Position(GameSnapshot snapshot) => new(snapshot.Player.X, snapshot.Player.Z);
    private static double Distance(GameSnapshot a, GameSnapshot b) => double.Hypot(a.Player.X - b.Player.X, a.Player.Z - b.Player.Z);
    private static void Check(bool success, string failure)
    {
        if (!success) throw new InvalidOperationException(failure);
    }
}
