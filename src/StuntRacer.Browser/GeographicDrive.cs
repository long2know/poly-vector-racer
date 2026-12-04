using System.Buffers.Binary;
using System.Runtime.InteropServices.JavaScript;
using System.Text.Json;
using StuntRacer.Core.GeographicDrive;
using StuntRacer.Flight;

namespace StuntRacer.Browser;

public static partial class Browser
{
    [JSExport]
    public static string SeattleDriveAreaInfo() => JsonSerializer.Serialize(new
    {
        SeattleDriveArea.Spawn, SeattleDriveArea.Bounds, SeattleDriveArea.Tiles
    }, Json);

    [JSExport]
    public static string SelectSeattleDrive(string roadJson, string terrainSeed, string? buildingsJson)
    {
        RequireTrackChangeBoundary();
        const int base64Length = ((WorldFlightElevation.TileLength + 2) / 3) * 4;
        var required = SeattleDriveArea.Tiles;
        var maximumTiles = required.Count + (buildingsJson is null ? 0 : 32);
        if (terrainSeed.Length < required.Count * (base64Length + 1) - 1 ||
            terrainSeed.Length > maximumTiles * (base64Length + 1) - 1)
            throw new InvalidDataException("Seattle Drive requires all ten detailed elevation tiles.");
        var seeds = terrainSeed.Split(';');
        if (seeds.Length < required.Count || seeds.Length > maximumTiles || seeds.Any(seed => seed.Length != base64Length))
            throw new InvalidDataException("Seattle Drive terrain has invalid elevation tile seeds.");
        var terrain = new WorldFlightElevation();
        for (var i = 0; i < required.Count; i++)
        {
            var tile = required[i];
            terrain.AddTile(tile.Level, tile.X, tile.Z, Convert.FromBase64String(seeds[i]));
        }
        var tileKeys = required.ToHashSet();
        for (var i = required.Count; i < seeds.Length; i++)
        {
            var data = Convert.FromBase64String(seeds[i]);
            if (data.Length != WorldFlightElevation.TileLength)
                throw new InvalidDataException("Seattle building elevation has invalid tile dimensions.");
            var tile = new DriveTile(BinaryPrimitives.ReadInt32LittleEndian(data.AsSpan(4)),
                BinaryPrimitives.ReadInt32LittleEndian(data.AsSpan(8)), BinaryPrimitives.ReadInt32LittleEndian(data.AsSpan(12)));
            if (tile.Level != 8 || !tileKeys.Add(tile))
                throw new InvalidDataException("Seattle building elevation has a duplicate or non-detailed tile.");
            terrain.AddTile(tile.Level, tile.X, tile.Z, data);
        }
        var next = new SeattleDrivingSession(roadJson, terrain.Sample, buildingsJson);
        Game = next;
        flight = null;
        experience = SeattleDriveArea.Id;
        worldElevation = new WorldFlightElevation();
        importedGeometry = sourceTrackActive = classicPhysics = false;
        authoredTrackId = null;
        return Initialize();
    }

    [JSExport]
    public static string SeattleDrivePlan() =>
        JsonSerializer.Serialize((Game as SeattleDrivingSession)?.Plan, Json);

    private static string SeattleDriveDefinition(SeattleDrivingSession drive) => JsonSerializer.Serialize(new
    {
        kind = SeattleDriveArea.Id,
        name = SeattleDriveArea.Name,
        world = new
        {
            name = SeattleDriveArea.Name, coverage = SeattleDriveArea.Coverage, SeattleDriveArea.Spawn, SeattleDriveArea.Bounds,
            drive.Destinations, streets = drive.MapStreets
        }
    }, Json);
}
