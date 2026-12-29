namespace StuntRacer.Core;

// Both Modern solvers already integrate momentum. Use the actual velocity in the tire
// plane as feedback rather than maintaining a second heading or rotating the velocity.
internal struct DriftGrip
{
    private const double BreakawaySteer = 0.6;
    private double _brakeSeconds;

    public static double Steer(double current, double requested, double rate, double dt, double forward, double side)
    {
        if (Sliding(forward, side) && side * requested >= 0)
            rate = Math.Max(rate, requested == 0 ? 8 : 10);
        return current + Math.Clamp(requested - current, -rate * dt, rate * dt);
    }

    public (double YawRate, double Grip, double Brake) Turn(double dt, DriverInput input, double wheel,
        double forward, double side, double yawRate, double lateralLimit)
    {
        var counter = side * input.Steer > 0.5;
        var turning = input.Steer * wheel > 0 && !counter;
        // A brief overlap of both pedals while steering is the handbrake gesture.
        // A service brake alone keeps its full stopping force and reverse behavior.
        var tap = turning && forward >= 9 && Math.Abs(input.Steer) > BreakawaySteer &&
            input.Throttle > 0.5 && input.Brake > 0.25;
        _brakeSeconds = !turning || forward < 6 ? 0 : tap ? 1 : Math.Max(0, _brakeSeconds - dt);
        var brake = tap ? input.Brake * 0.3 : input.Brake;
        if (counter && Sliding(forward, side))
            return (Math.Clamp(3 * side / forward, -0.9, 0.9) * Math.Abs(input.Steer), 1, brake);

        var power = Math.Clamp((forward - 18) / 10, 0, 1);
        var assist = Math.Min(1, _brakeSeconds / 0.4) * Math.Clamp((forward - 6) / 7, 0, 1);
        var deep = Math.Clamp((Math.Abs(wheel) - BreakawaySteer) / (1 - BreakawaySteer), 0, 1);
        var demand = deep * Math.Max(power, assist);
        if (!turning || demand == 0)
            return (yawRate, 1, brake);

        // Break traction progressively, then settle near a bounded outward slip angle.
        // The grip limit bounds how fast the tires can bend the path, not the chassis.
        var grip = 1 - deep * Math.Max(0.13 * power, 0.55 * assist);
        var target = -Math.CopySign(deep * Math.Max(0.25 * power, 0.55 * assist), wheel);
        var error = Math.Atan2(side, forward) - target;
        var pathRate = grip * lateralLimit / forward;
        var slideRate = Math.Clamp(yawRate, -pathRate, pathRate) + Math.Clamp(4 * error, -1, 1);
        return (yawRate + (slideRate - yawRate) * Math.Min(1, 2 * demand), grip, brake);
    }

    private static bool Sliding(double forward, double side) => forward > 8 && Math.Abs(side) > 1.5;
}
