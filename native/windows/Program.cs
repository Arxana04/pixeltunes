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
        Program.Trace("Factory " + iid);
        var ptr = MarshalInspectable<IWidgetProvider>.FromManaged(Program.Current);
        try { return Marshal.QueryInterface(ptr, in iid, out instance); }
        finally { Marshal.Release(ptr); }
    }
}

record State(int schemaVersion, string title, string artist, string status, string themeId,
    string artwork, bool canToggle, bool canPrevious, bool canNext, bool isPlaying, long updatedAt, double progressMs, double durationMs, string session, string source);

sealed partial class Program : IWidgetProvider {
    [DllImport("ole32.dll")]
    static extern int CoRegisterClassObject(in Guid id, [MarshalAs(UnmanagedType.IUnknown)] object factory,
        uint context, uint flags, out uint cookie);
    [DllImport("ole32.dll")] static extern int CoRevokeClassObject(uint cookie);
    internal static readonly Program Current = new();
    internal static void Trace(string message) {
        try {
            if (Root != null && File.Exists(Path.Combine(Root, "trace.enabled")))
                File.AppendAllText(Path.Combine(Root, "provider.log"), message + Environment.NewLine);
        } catch (IOException) { }
    }
    static string Root;
    static string FilePath => Path.Combine(Root,"state.json");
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
    static (string template,string data) Card(State s) {
        var actions = new List<object>();
        if (!Closed(s)) {
            if (s.status == "disconnected") actions.Add(Action("connect","Connect Spotify"));
            if (s.canPrevious) actions.Add(Action("previous","⏮"));
            if (s.canToggle && s.status != "disconnected") actions.Add(Action("toggle", s.isPlaying ? "Ⅱ" : "▶"));
            if (s.canNext) actions.Add(Action("next","⏭"));
        }
        var body = new List<object>();
        var theme = Themes[s?.themeId ?? "inspo"];
        body.Add(new { type="TextBlock", text="♫ PixelTunes · " + (Closed(s) ? "Open PixelTunes" : s.status),
            weight="Bolder", color=theme["id"] switch { "gameboy" or "mint" => "Good", "amber" => "Warning", _ => "Accent" }, fontType="Monospace" });
        var columns = new List<object>();
        if (s?.artwork.StartsWith("iVBORw0KGgo") == true)
            columns.Add(new { type="Column",width="auto",items=new[] {
                new {type="Image",url="data:image/png;base64,"+s.artwork,size="Small",altText="Cover"}
            }});
        columns.Add(new { type="Column",width="stretch",items=new object[] {
            new {type="TextBlock",text="${title}",weight="Bolder",maxLines=1},
            new {type="TextBlock",text="${artist}",spacing="None",isSubtle=true,maxLines=1}
        }});
        body.Add(new {type="ColumnSet",columns});
        if (!Closed(s) && s.durationMs > 0) {
            string Clock(double ms) => $"{(int)(ms/60000)}:{(int)(ms/1000)%60:00}";
            body.Add(new {type="TextBlock", text=Clock(s.progressMs)+" / "+Clock(s.durationMs),
                fontType="Monospace",size="Small",spacing="Small",isSubtle=true});
        }
        var card = new Dictionary<string,object> {
            ["type"]="AdaptiveCard", ["version"]="1.5", ["body"]=body, ["actions"]=actions
        };
        if (!Closed(s) && s.source == "spotify" && s.canToggle && !s.isPlaying)
            card["selectAction"] = Action("play","Play on Spotify");
        return (JsonSerializer.Serialize(card),
            JsonSerializer.Serialize(new {title=string.IsNullOrEmpty(s?.title) ? "No track" : s.title,
                artist=s?.artist ?? "", theme=theme["name"]}));
    }
    static void Update(string id) {
        Trace("Update");
        try {
        var (template,data) = Card(Read());
        var options = new WidgetUpdateRequestOptions(id) { Template = template, Data = data };
        WidgetManager.GetDefault().UpdateWidget(options);
        Trace("Updated");
        } catch (Exception ex) { Trace($"Update failed {ex.GetType().Name} {ex.HResult:X8} {ex.Message}"); }
    }
    public void OnActionInvoked(WidgetActionInvokedArgs args) => Queue(args.Verb);
    static long lastStamp;
    static void Queue(string verb) {
        lock (Current.gate) {
            var s = Read();
            if (Closed(s) || !Guid.TryParse(s.session, out _) || !(verb switch {
                "next" => s.canNext, "previous" => s.canPrevious,
                "play" => s.source == "spotify" && s.canToggle && !s.isPlaying,
                "toggle" => s.canToggle && s.status != "disconnected",
                "connect" => s.status == "disconnected", _ => false })) return;
            var stamp = lastStamp = Math.Max(lastStamp + 1,
                (DateTime.UtcNow.Ticks - DateTime.UnixEpoch.Ticks) / 10);
            long created = stamp / 1000;
            var id = Guid.NewGuid().ToString();
            var dir = Path.Combine(Root,"commands");
            var temp = Path.Combine(dir,id+".tmp");
            try {
                Directory.CreateDirectory(dir);
                File.WriteAllText(temp,JsonSerializer.Serialize(new {
                    id, created, expires=created+15000, action=verb, s.session
                }));
                File.Move(temp,Path.Combine(dir,$"{stamp:D16}-{id}.json"));
            } catch (IOException) { }
        }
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
        if (args.SequenceEqual(new[]{"--self-test"})) {
            Root = Directory.CreateTempSubdirectory("PixelTunesTest").FullName;
            try {
                var state = new State(1,"Track","Artist","playing","inspo","",true,false,true,true,
                    0,12000,125000,Guid.NewGuid().ToString(),"spotify");
                File.WriteAllText(FilePath,JsonSerializer.Serialize(state));
                var card = Card(Read());
                if (!card.template.Contains("toggle") || !card.template.Contains("next") ||
                    card.template.Contains("previous") || !card.data.Contains("Track")) throw new Exception("Invalid card");
                var paused = Card(state with {isPlaying=false,status="paused"});
                if (!paused.template.Contains("selectAction") || card.template.Contains("selectAction"))
                    throw new Exception("Unexpected widget body action");
                Queue("next"); Queue("toggle"); Queue("previous"); Queue("unknown");
                var files = Directory.GetFiles(Path.Combine(Root,"commands"),"*.json").Order().ToArray();
                if (files.Length!=2 || !File.ReadAllText(files[0]).Contains("next")) throw new Exception("Bad queue");
                File.SetLastWriteTimeUtc(FilePath,DateTime.UtcNow.AddMinutes(-4));
                if (Card(Read()).template.Contains("toggle")) throw new Exception("Stale action");
            } finally { Directory.Delete(Root,true); }
            return;
        }
        Root = Path.Combine(ApplicationData.Current.LocalFolder.Path, "NativeWidget");
        Directory.CreateDirectory(Root);
        if (args.SequenceEqual(new[]{"--folder"})) {
            using var writer = new StreamWriter(Console.OpenStandardOutput(), new System.Text.UTF8Encoding(false));
            writer.Write(Root);
            return;
        }
        ComWrappersSupport.InitializeComWrappers();
        Trace("Started");
        using var watcher = new FileSystemWatcher(Root,"state.json");
        watcher.Renamed += (_,_) => Current.Refresh();
        watcher.Created += (_,_) => Current.Refresh();
        watcher.EnableRaisingEvents = true;
        var id = new Guid("fce61991-7a62-45da-9971-19b212a52eb3");
        Marshal.ThrowExceptionForHR(CoRegisterClassObject(id,new Factory(),4,1,out var cookie));
        // Registration can race the board persisting a newly pinned widget.
        _ = Task.Run(async () => {
            foreach (var delay in new[] { 0, 1500, 5000 }) {
                await Task.Delay(delay);
                try {
                    var widgets = WidgetManager.GetDefault().GetWidgetInfos();
                    Trace($"Registered widgets {widgets.Count()}");
                    foreach (var info in widgets) {
                        if (info.WidgetContext.DefinitionId == "PixelTunesNowPlaying")
                            Update(info.WidgetContext.Id);
                    }
                    if (widgets.Count() > 0) break;
                } catch (Exception ex) { Trace($"Discovery failed {ex.HResult:X8} {ex.Message} {ex.StackTrace}"); }
            }
        });
        while (true) {
            Thread.Sleep(15000);
            if (Closed(Read())) Current.Refresh();
            lock(Current.gate) if (Current.active.Count == 0 && Environment.TickCount64-Current.lastUse > 120000) break;
        }
        CoRevokeClassObject(cookie);
    }
}
