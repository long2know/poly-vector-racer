using System.Text.Json;
using StuntRacer.Core;
using StuntRacer.Core.Stunts;

internal static class HardDrivingGearboxChecks
{
    private const double Step = 1d / 120;
    private static readonly DriverInput Idle = new(0, 0, 0, false);
    private static readonly DriverInput Throttle = new(0, 1, 0, false);
    private static readonly DriverInput Boost = new(0, 1, 0, true);
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    public static void Run()
    {
        CommandsAndResets();
        AutomaticAndReverse();
        MovingSelectionAndOverspeed();
        FullLoop();
        HoldingFirst();
    }

    private static void CommandsAndResets()
    {
        var stunts = new StuntParkSession();
        var legacy = new GameSimulation(HardDrivingCourse.Create());
        foreach (var command in new[] { "transmission:manual", "transmission:auto", "shift-up", "shift-down" })
        {
            Reject(stunts, command);
            Reject(legacy, command);
        }
        using var ordinary = JsonDocument.Parse(JsonSerializer.Serialize(stunts.Challenge, Json));
        Require(!ordinary.RootElement.TryGetProperty("transmission", out _), "Stunts serialized a transmission");

        var game = StuntParkSession.CreateHardDriving();
        CheckJson(game, "automatic", 0, 0, false);
        Reject(game, "transmission:invalid");
        var ready = RunState(game);
        game.Command("transmission:manual");
        Require(ready == RunState(game), "Ready selection moved the car or reset the run");
        var idle = Transmission(game).Rpm;
        Require(idle > 0, "Manual did not report idle RPM");
        CheckJson(game, "manual", 1, idle, false);
        Reject(game, "shift-up");
        game.Command("start");
        Reject(game, "transmission:auto");
        var countdown = RunState(game);
        game.Command("shift-down");
        Require(Transmission(game).Gear == 1, "Downshift went below first");
        for (var i = 0; i < 5; i++)
            game.Command("shift-up");
        Require(Transmission(game).Gear == 4 && countdown == RunState(game),
            "Countdown did not allow shifts, exceeded fourth, or moved/spent countdown time");

        StartDriving(game);
        Reject(game, "transmission:auto");
        var first = Start(manual: true);
        for (var i = 0; i < 240; i++)
        {
            game.Advance(Step, Throttle);
            first.Advance(Step, Throttle);
        }
        Require(game.Snapshot.Player.Speed > 5 && Transmission(game).Gear == 4 &&
            first.Snapshot.Player.Speed > game.Snapshot.Player.Speed + 1,
            "Fourth did not stay selected or first failed to pull away faster from the grid");
        var time = game.Snapshot.Time;
        game.Command("recover"); // The browser's R action.
        Require(game.Snapshot is { Recoveries: 1, Player.Speed: 0 } && game.Snapshot.Time == time + 5,
            "R did not retain the stopped, penalized recovery");
        CheckJson(game, "manual", 1, idle, false);

        game.Command("shift-up");
        Require(Transmission(game).Gear == 2, "Shift did not work after recovery");
        game.Command("restart");
        Require(game.Snapshot is { Phase: "countdown", Recoveries: 0, Player.Speed: 0, Time: 0 },
            "Restart did not reset the car and run");
        CheckJson(game, "manual", 1, idle, false);
        game.Command("shift-up");
        game.Command("garage");
        Require(game.Snapshot is { Phase: "ready", Player.Speed: 0, Time: 0 }, "Garage did not return to the grid");
        CheckJson(game, "manual", 1, idle, false);

        game.Command("start");
        StartDriving(game);
        for (var i = 0; i < 100 && game.Snapshot.Phase == "racing"; i++)
            game.Advance(0.25, Idle);
        Require(game.Snapshot is { Phase: "finished", Trial.TimeRemaining: 0 }, "Idle run did not time out");
        var finished = RunState(game);
        Reject(game, "shift-down");
        game.Command("transmission:auto");
        CheckJson(game, "automatic", 0, 0, false);
        Require(finished == RunState(game), "Finished selection discarded the result or moved the car");
    }

    private static void AutomaticAndReverse()
    {
        var stock = Start();
        var selected = StuntParkSession.CreateHardDriving();
        selected.Command("transmission:manual");
        selected.Command("transmission:auto");
        selected.Command("start");
        Reject(selected, "shift-up");
        StartDriving(selected);
        foreach (var (input, ticks) in new[] { (Throttle, 250), (Boost, 175), (new DriverInput(0.06, 0, 0.6, false), 180) })
        {
            for (var i = 0; i < ticks; i++)
            {
                stock.Advance(Step, input);
                selected.Advance(Step, input);
            }
            Require(RunState(stock) == RunState(selected), "Selecting automatic changed the stock trajectory or trial");
        }

        stock = Start();
        var manual = Start(manual: true);
        for (var i = 0; i < 180; i++)
        {
            stock.Advance(Step, new(0, 0, 1, false));
            manual.Advance(Step, new(0, 0, 1, false));
        }
        Require(stock.Snapshot.Player.Speed < -4 && RunState(stock) == RunState(manual),
            "Manual changed the stock brake/reverse path");
    }

    private static void MovingSelectionAndOverspeed()
    {
        var game = Start();
        var coasting = Start();
        for (var i = 0; i < 480; i++)
        {
            game.Advance(Step, Throttle);
            coasting.Advance(Step, Throttle);
        }
        game.Command("pause");
        var paused = RunState(game);
        var speed = game.Snapshot.Player.Speed;
        Require(speed is > 24 and < 33, $"Expected a moving third-gear setup, got {speed:F2} m/s");
        game.Command("transmission:manual");
        var third = Transmission(game);
        Require(third is { Gear: 3, Rpm: > 4_000, ShiftUp: false } && paused == RunState(game),
            "Moving selection failed to engage a usable gear without disturbing the paused run");
        Reject(game, "shift-up");
        Reject(game, "shift-down");
        game.Advance(10, Boost);
        Require(paused == RunState(game) && third == Transmission(game), "Manual pause changed revs, pose, or clock");
        game.Command("resume");
        var beforeShift = RunState(game);
        game.Command("shift-down");
        game.Command("shift-down");
        Require(Transmission(game) is { Gear: 1, ShiftUp: true } && Transmission(game).Rpm > third.Rpm &&
            beforeShift == RunState(game), "Overspeed downshift failed to cue an upshift without a speed/pose rewrite");

        for (var i = 0; i < 60; i++)
        {
            game.Advance(Step, Boost);
            coasting.Advance(Step, Idle);
        }
        Require(game.Snapshot.Player.Speed is > 20 && game.Snapshot.Player.Speed < speed &&
            RunState(game) == RunState(coasting),
            "An overspeed lower gear did not cut all positive drive, or it braked the car instead of letting it coast");
    }

    private static void FullLoop()
    {
        var game = Start(manual: true);
        var shifts = new List<double>();
        var previous = game.Snapshot.Player;
        var entrySpeed = 0d;
        var inverted = false;
        for (var i = 0; i < 2_400 && game.Snapshot.Phase == "racing" && game.Challenge.LoopsCompleted == 0; i++)
        {
            var before = Transmission(game);
            if (before.ShiftUp)
            {
                CheckJson(game, "manual", before.Gear, before.Rpm, true);
                var preShift = RunState(game);
                game.Command("shift-up");
                var after = Transmission(game);
                Require(after.Gear == before.Gear + 1 && after.Rpm < before.Rpm && !after.ShiftUp &&
                    preShift == RunState(game), "Upshift did not drop revs at the same instant/road speed");
                shifts.Add(previous.Speed);
            }
            game.Advance(Step, Throttle);
            var current = game.Snapshot;
            var car = current.Player;
            Require(current.Recoveries == 0 && car.Grounded && Distance(car, previous) < 0.8 &&
                Math.Abs(car.Pitch - previous.Pitch) < 0.1,
                $"Manual loop was not a continuous supported drive at {current.Time:F2}s / {car.Speed:F2} m/s");
            if (entrySpeed == 0 && current.Progress * game.Track.Length >= game.Features.LoopStart)
                entrySpeed = car.Speed;
            inverted |= car.Y > 40 && Math.Cos(car.Pitch) * Math.Cos(car.Roll) < -0.8;
            previous = car;
        }
        Require(shifts.Count == 3 && Transmission(game).Gear == 4 && entrySpeed >= 38 && inverted &&
            game.Challenge is { LoopsCompleted: 1, GatesPassed: > 0, CleanRun: true },
            $"Cue-shifted manual missed the full Hard loop; entry {entrySpeed:F2} m/s, {shifts.Count} shifts");
        Console.WriteLine($"  Manual 1→4 at {string.Join(" / ", shifts.Select(s => $"{s:F2}"))} m/s; " +
            $"loop entry {entrySpeed:F2} m/s, exit {game.Snapshot.Player.Speed:F2} m/s");
    }

    private static void HoldingFirst()
    {
        var game = Start(manual: true);
        var top = 0d;
        var farthest = 0d;
        var cueSeen = false;
        var boosted = false;
        for (var i = 0; i < 5_400 && game.Snapshot is { Phase: "racing", Recoveries: 0 }; i++)
        {
            game.Advance(Step, Boost);
            var snapshot = game.Snapshot;
            var distance = snapshot.Progress * game.Track.Length;
            if (distance < game.Features.LoopStart && snapshot.Player.Grounded)
                top = Math.Max(top, snapshot.Player.Speed);
            farthest = Math.Max(farthest, distance);
            cueSeen |= Transmission(game).ShiftUp;
            boosted |= snapshot.Player.Boosting;
        }
        Require(Transmission(game).Gear == 1 && cueSeen && boosted && farthest > 150 && top is > 11 and < 18 &&
            game.Challenge.LoopsCompleted == 0, $"Boosted first reached {top:F2} m/s or bypassed proper shifting");
        Console.WriteLine($"  First plus boost peaks at {top:F2} m/s on the runway, no full loop");
    }

    private static StuntParkSession Start(bool manual = false)
    {
        var game = StuntParkSession.CreateHardDriving();
        if (manual)
            game.Command("transmission:manual");
        game.Command("start");
        StartDriving(game);
        return game;
    }

    private static void StartDriving(StuntParkSession game)
    {
        for (var i = 0; i < 12; i++)
            game.Advance(0.25, Idle);
        Require(game.Snapshot.Phase == "racing", "Countdown did not reach racing");
    }

    private static StuntTransmissionSnapshot Transmission(StuntParkSession game) => game.Challenge.Transmission
        ?? throw new InvalidOperationException("Hard HUD omitted its transmission");

    private static void CheckJson(StuntParkSession game, string mode, int gear, int rpm, bool shiftUp)
    {
        using var document = JsonDocument.Parse(JsonSerializer.Serialize(game.Challenge, Json));
        var transmission = document.RootElement.GetProperty("transmission");
        Require(transmission.GetProperty("mode").GetString() == mode && transmission.GetProperty("gear").GetInt32() == gear &&
            transmission.GetProperty("rpm").GetInt32() == rpm && transmission.GetProperty("shiftUp").GetBoolean() == shiftUp,
            $"Hard HUD transmission was not {mode}, gear {gear}, {rpm} rpm, shift cue {shiftUp}");
    }

    private static string RunState(StuntParkSession game) => JsonSerializer.Serialize(new
    {
        game.Snapshot,
        Challenge = game.Challenge with { Transmission = null }
    }, Json);

    private static double Distance(CarSnapshot a, CarSnapshot b) =>
        Math.Sqrt(Math.Pow(a.X - b.X, 2) + Math.Pow(a.Y - b.Y, 2) + Math.Pow(a.Z - b.Z, 2));

    private static void Reject(IGameSession game, string command)
    {
        try { game.Command(command); }
        catch (ArgumentException) { return; }
        throw new InvalidOperationException($"Expected '{command}' to be rejected in {game.Snapshot.Phase}");
    }

    private static void Require(bool condition, string message)
    {
        if (!condition)
            throw new InvalidOperationException(message);
    }
}
