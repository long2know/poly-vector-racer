namespace StuntRacer.Core.Stunts;

internal sealed class HardDrivingGearbox
{
    private const int IdleRpm = 1_000, RedlineRpm = 7_200;
    private const double CueAt = 0.88, LimiterAt = 0.90, ClutchSeconds = 0.16;
    private static readonly (double RedlineSpeed, double Drive, double Boost)[] Ratios =
        [(15, 1.30, 0.20), (26, 1.16, 0.40), (38, 1.08, 0.68), (57, 1.00, 1.00)];

    private int _gear = 1;
    private double _clutch = 1;

    public bool IsManual { get; private set; }

    public void SetMode(bool manual, double speed)
    {
        if (manual == IsManual)
            return;
        IsManual = manual;
        ResetGear();
        if (manual)
            while (_gear < Ratios.Length && Revs(speed) >= CueAt)
                _gear++;
    }

    public void ResetGear()
    {
        _gear = 1;
        _clutch = 1;
    }

    public void Shift(int direction)
    {
        var next = Math.Clamp(_gear + direction, 1, Ratios.Length);
        if (next != _gear)
        {
            _gear = next;
            _clutch = 0;
        }
    }

    public void Step(double dt) => _clutch = Math.Min(1, _clutch + dt / ClutchSeconds);

    public (double Throttle, double Boost) DriveFactors(double speed)
    {
        var ratio = Ratios[_gear - 1];
        var revs = Revs(speed);
        var torque = 0.62 + 0.38 * Math.Clamp(revs / 0.43, 0, 1);
        // A downshift above redline cuts power until speed falls back into range;
        // neither the limiter nor the clutch can directly change wheel speed.
        var engaged = _clutch * Math.Clamp((1 - revs) / (1 - LimiterAt), 0, 1);
        return (ratio.Drive * torque * engaged, ratio.Boost * engaged);
    }

    public StuntTransmissionSnapshot Snapshot(double speed)
    {
        if (!IsManual)
            return new("automatic", 0, 0, false);
        var revs = Revs(speed);
        var rpm = IdleRpm + (int)Math.Round((RedlineRpm - IdleRpm) * Math.Min(revs, 1));
        return new("manual", _gear, rpm, _gear < Ratios.Length && revs >= CueAt);
    }

    private double Revs(double speed) => Math.Max(0, speed) / Ratios[_gear - 1].RedlineSpeed;
}
