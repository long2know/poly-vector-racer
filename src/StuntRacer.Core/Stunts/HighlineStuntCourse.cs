using static System.Math;
using static StuntRacer.Core.Stunts.AlternateStuntCourses;
using static StuntRacer.Core.Stunts.StuntParkCourse;

namespace StuntRacer.Core.Stunts;

internal static class HighlineStuntCourse
{
    public static Course Build()
    {
        const double low = 10, width = 17, west = -PI / 2, south = -PI, east = PI / 2;
        const double crossingZ = -140;
        var b = new Builder();
        b.Add(new(0, low, -300), new(1, 0, 0), 0, width);
        b.Feature("Lower runway", "SPEED RUNWAY — stay straight under the deck; build 140–150 km/h for the loop");
        b.Line(new(0, low, -110), 0, width);
        b.Gate("Lower crossing", b.Distance - 18);
        b.Feature("Loop approach", "LOOP AHEAD — keep straight at 140–150 km/h");
        b.Line(new(0, low, -15), 0, width);
        var (loopStart, loopEnd) = Loop(b, 19.5, 24, width, "Highline loop");
        b.Feature("Loop runout", "LOOP EXIT — brake to 95–105 km/h; long left banking ahead");
        b.Line(new(0, low, 40), 0, width);
        b.Gate("Loop exit", loopEnd + 5);
        b.Line(new(0, low, 150), 0, width);

        b.Feature("Rim banking", "RIM BANKING — steer left at 95–105 km/h");
        b.Turn(0, 150, 80, 0, low, width, -PI / 2, 0.39);
        b.Feature("Rim traverse", "RIM TRAVERSE — another left leads down to the quarry");
        b.Line(new(-255, low, 230), west, width);
        b.Feature("Quarry banking", "QUARRY BANKING — steer left at 95–105 km/h, then straighten for the gap");
        b.Turn(-255, 230, 75, west, low, width, -PI / 2, 0.39);
        b.Gate("Quarry entry", b.Distance - 5);
        b.Feature("Quarry runway", "GAP AHEAD — line up at 110–125 km/h");
        b.Line(new(-330, low, 115), south, width);
        var (rampEnd, landingStart, landingEnd) = Jump(b, south, width, 30, 26, 52, 52, 0.23,
            "QUARRY JUMP — keep straight over the 26 m gap",
            "LANDING RUNWAY — settle, then brake to 95–105 km/h for the left bend");
        b.Line(new(-330, low, -60), south, width);
        b.Feature("Lift bend", "LIFT BEND — steer left; straighten to climb onto the Highline");
        b.Turn(-330, -60, 80, south, low, width, -PI / 2, 0.39);
        b.Gate("Highline entry", b.Distance - 5);

        Bridge(b, east, width, 135, 200, 18, 13.5, "Highline overpass",
            "HIGHLINE — carry 110–120 km/h straight over the start lane");
        b.Feature("East approach", "BRAKE to 95–105 km/h for the right bend");
        b.Line(new(250, low, crossingZ), east, width);
        b.Feature("East banking", "EAST BANKING — steer right at 95–105 km/h");
        b.Turn(250, crossingZ, 80, east, low, width, PI / 2, 0.39);
        b.Gate("East terrace", b.Distance - 5);
        b.Feature("East terrace", "EAST TERRACE — build speed; brake for the next right at the end");
        b.Line(new(330, low, -295), south, width);
        b.Feature("South approach", "BRAKE to 95–105 km/h for the south banking");
        b.Line(new(330, low, -364), south, width);
        b.Feature("South banking", "SOUTH BANKING — steer right, then sprint toward the flag");
        b.Turn(330, -364, 76, south, low, width, PI / 2, 0.39);
        b.Feature("Home sprint", "HOME SPRINT — keep right for the final banking");
        b.Line(new(155, low, -440), west, width);
        b.Gate("Home sprint", b.Distance - 12);
        b.Feature("Home approach", "BRAKE to 95–105 km/h for the final right");
        b.Line(new(80, low, -440), west, width);
        b.Feature("Home banking", "HOME BANKING — steer right and accelerate to the flag");
        b.Turn(80, -440, 80, west, low, width, PI / 2, 0.39);
        b.Feature("Finish straight", "FINISH — clear the loop, jump and every checkpoint before time expires");
        b.Line(new(0, low, -300), 0, width);
        return b.Finish(loopStart, loopEnd, rampEnd, landingStart, landingEnd,
            "Highline Stunt Circuit — authored Hard Drivin' timed challenge", width, checkpointSlack: 1.5, checkpointPace: 32);
    }
}
