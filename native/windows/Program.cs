using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Windows.Widgets.Providers;
using Windows.Storage;
using WinRT;

[ComImport, Guid("00000001-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IFactory {
    [PreserveSig] int CreateInstance(IntPtr outer, ref Guid iid, out IntPtr instance);
    [PreserveSig] int LockServer(bool value);
}

[ComVisible(true)]
public class Factory : IFactory {
    public int LockServer(bool value) => 0;
    public int CreateInstance(IntPtr outer, ref Guid iid, out IntPtr instance) {
        instance = IntPtr.Zero;
        if (outer != IntPtr.Zero) return unchecked((int)0x80040110);
        var ptr = MarshalInspectable<IWidgetProvider>.FromManaged(Program.Current);
        try { return Marshal.QueryInterface(ptr, in iid, out instance); }
        finally { Marshal.Release(ptr); }
    }
}

record State(int schemaVersion, string title, string artist, string status, string themeId,
    string artwork, bool canToggle, bool canSkip, bool isPlaying, long updatedAt, double progressMs, double durationMs);

sealed partial class Program : IWidgetProvider {
    [DllImport("ole32.dll")]
    static extern int CoRegisterClassObject(in Guid id, [MarshalAs(UnmanagedType.IUnknown)] object factory,
        uint context, uint flags, out uint cookie);
    [DllImport("ole32.dll")] static extern int CoRevokeClassObject(uint cookie);
    internal static readonly Program Current = new();
    static readonly string Root = Path.Combine(ApplicationData.Current.LocalFolder.Path, "NativeWidget");
    static readonly string FilePath = Path.Combine(Root,"state.json");
    static readonly Dictionary<string,Dictionary<string,string>> Themes =
        JsonSerializer.Deserialize<Dictionary<string,Dictionary<string,string>>>(File.ReadAllText(Path.Combine(AppContext.BaseDirectory,"themes.json")));
    readonly HashSet<string> active = new();
    readonly object gate = new();
    long lastUse = Environment.TickCount64;
    static State Read() {
        try {
            if (new FileInfo(FilePath).Length > 400000) return null;
            var s = JsonSerializer.Deserialize<State>(File.ReadAllText(FilePath));
            if (s is {schemaVersion:1, title.Length: <=4096, artist.Length: <=4096, artwork.Length: <=200000}
                && Themes.ContainsKey(s.themeId) && s.durationMs >= 0 && s.durationMs < 1e10
                && s.progressMs >= 0 && s.progressMs <= s.durationMs) return s;
        } catch (Exception) { }
        return null;
    }
    static bool Closed(State s) => s == null || s.status == "closed" ||
        (DateTime.UtcNow-File.GetLastWriteTimeUtc(FilePath)).TotalMinutes > 3;
    static object Action(string verb,string title) => new { type="Action.Execute", verb, title };
    static void Update(string id) {
        var s = Read();
        var actions = new List<object>();
        if (!Closed(s)) {
            if (s.status == "disconnected") actions.Add(Action("connect","Connect Spotify"));
            if (s.canSkip) actions.Add(Action("previous","⏮"));
            if (s.canToggle) actions.Add(Action("toggle", s.isPlaying ? "Ⅱ" : "▶"));
            if (s.canSkip) actions.Add(Action("next","⏭"));
        }
        var body = new List<object>();
        var theme = Themes[s?.themeId ?? "inspo"];
        body.Add(new { type="TextBlock", text="♫ PixelTunes · " + (Closed(s) ? "Open PixelTunes" : s.status),
            weight="Bolder", color=theme["id"] switch { "gameboy" or "mint" => "Good", "amber" => "Warning", _ => "Accent" }, fontType="Monospace" });
        if (s?.artwork.StartsWith("iVBORw0KGgo") == true)
            body.Add(new {type="Image",url="data:image/png;base64,"+s.artwork,size="Small",altText="Cover"});
        body.Add(new {type="TextBlock",text="${title}",weight="Bolder",spacing="Small"});
        body.Add(new {type="TextBlock",text="${artist}",spacing="None",isSubtle=true});
        var options = new WidgetUpdateRequestOptions(id) {
            Template = JsonSerializer.Serialize(new {type="AdaptiveCard",version="1.5",body,actions}),
            Data = JsonSerializer.Serialize(new {title=string.IsNullOrEmpty(s?.title) ? "No track" : s.title,
                artist=s?.artist ?? "", theme=theme["name"]})
        };
        try { WidgetManager.GetDefault().UpdateWidget(options); }
        catch (COMException) { }
    }
    public void OnActionInvoked(WidgetActionInvokedArgs args) {
        var s = Read();
        var verb = args.Verb;
        if (Closed(s) || !(verb switch {
            "next" or "previous" => s.canSkip, "toggle" => s.canToggle,
            "connect" => s.status == "disconnected", _ => false })) return;
        var temp = Path.Combine(Root,Guid.NewGuid().ToString());
        File.WriteAllText(temp,verb);
        File.Move(temp,Path.Combine(Root,"command"),true);
    }
    public void Activate(WidgetContext context) {
        lock(gate) active.Add(context.Id);
        Update(context.Id);
    }
    public void Deactivate(string id) {
        lock(gate) { active.Remove(id); lastUse = Environment.TickCount64; }
    }
    public void CreateWidget(WidgetContext context) => Update(context.Id);
    public void DeleteWidget(string id,string state) => Deactivate(id);
    public void OnWidgetContextChanged(WidgetContextChangedArgs args) => Update(args.WidgetContext.Id);
    void Refresh() {
        string[] ids;
        lock(gate) ids = active.ToArray();
        foreach(var id in ids) Update(id);
    }
    [MTAThread]
    static void Main(string[] args) {
        Directory.CreateDirectory(Root);
        if (args.SequenceEqual(new[]{"--folder"})) {
            using var writer = new StreamWriter(Console.OpenStandardOutput(), new System.Text.UTF8Encoding(false));
            writer.Write(Root);
            return;
        }
        using var watcher = new FileSystemWatcher(Root,"state.json");
        watcher.Renamed += (_,_) => Current.Refresh();
        watcher.Created += (_,_) => Current.Refresh();
        watcher.EnableRaisingEvents = true;
        var id = new Guid("fce61991-7a62-45da-9971-19b212a52eb3");
        Marshal.ThrowExceptionForHR(CoRegisterClassObject(id,new Factory(),4,1,out var cookie));
        while (true) {
            Thread.Sleep(15000);
            lock(Current.gate) if (Current.active.Count == 0 && Environment.TickCount64-Current.lastUse > 60000) break;
        }
        CoRevokeClassObject(cookie);
    }
}
