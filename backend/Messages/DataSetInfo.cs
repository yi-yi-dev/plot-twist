using System.Text.Json;
namespace plot_twist_back_end.Messages;

public struct DataSetInfo
{
    public string name { get; set; }
    public string[] fields { get; set; }
    // null in the metadata sent to the clients: they load the rows when they need them
    public table? table { get; set; }
    public int? dataSetColorIndex { get; set; }
    public int length { get; set; }
    // column -> "numerical" | "categorical" | "mixed", inferred once by the client that uploads it
    public Dictionary<string, string>? columnTypes { get; set; }
    // set by the server: same name and same hash = same dataset
    public string? hash { get; set; }
}

public class table
{
    public string[] columns { get; set; }
    public List<List<JsonElement>> rows { get; set; }
}
