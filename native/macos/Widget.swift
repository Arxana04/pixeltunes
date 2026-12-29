import WidgetKit
import SwiftUI
import AppIntents
import CoreText
import OSLog
import Darwin

private let log = Logger(subsystem: "io.github.mxhi04.pixeltunes.widgets", category: "player")
private let storage: URL? = {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "WidgetGroup") as? String else { return nil }
    if group == "development" {
        // Resolve the real user home rather than the extension's container home.
        guard let path = getpwuid(getuid())?.pointee.pw_dir else { return nil }
        return URL(fileURLWithPath: String(cString: path), isDirectory: true)
            .appendingPathComponent("Library/Application Support/io.github.mxhi04.pixeltunes.widget-dev", isDirectory: true)
    }
    return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
}()

struct Snapshot: Decodable {
    let schemaVersion: Int
    let title, artist, source, status, themeId, artwork: String
    let isPlaying, canSkip, canToggle: Bool
    let durationMs, progressMs, updatedAt: Double
    let session, trackId, repeatMode: String?
    let canNext, canPrevious, canShuffle, canRepeat, shuffle, restricted: Bool?
}

private func readState() throws -> Snapshot {
    guard let storage else { throw TransportError.unavailable }
    let data = try Data(contentsOf: storage.appendingPathComponent("state.json"))
    guard data.count < 400000 else { throw TransportError.unavailable }
    let s = try JSONDecoder().decode(Snapshot.self, from: data)
    guard s.schemaVersion == 1, s.progressMs >= 0, s.durationMs >= 0,
          s.durationMs < 1e10, s.updatedAt > 0 else { throw TransportError.unavailable }
    return s
}

private enum TransportError: LocalizedError {
    case unavailable, busy, rejected
    var errorDescription: String? {
        switch self {
        case .unavailable: return "Open PixelTunes to reconnect."
        case .busy: return "PixelTunes is busy. Try again shortly."
        case .rejected: return "Playback could not be confirmed. Check PixelTunes."
        }
    }
}

private struct Command: Encodable {
    let id, action, session: String
    let created, expires: Int64
}
private struct Receipt: Decodable { let id, result: String }

private actor Transport {
    static let shared = Transport()
    private var lastStamp: Int64 = 0
    func enqueue(_ action: String) throws -> (URL,String) {
        let state = try readState()
        guard let folder = storage?.appendingPathComponent("commands"), let session = state.session,
              state.status != "closed" else { throw TransportError.unavailable }
        let files = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        guard files.filter({ $0.hasSuffix(".json") }).count < 32 else { throw TransportError.busy }
        let stamp = max(lastStamp + 1, Int64(Date().timeIntervalSince1970 * 1_000_000))
        lastStamp = stamp
        let id = UUID().uuidString.lowercased()
        let command = Command(id:id, action:action, session:session, created:stamp/1000, expires:stamp/1000+15000)
        try JSONEncoder().encode(command).write(to:folder.appendingPathComponent("\(stamp)-\(id).json"),options:.atomic)
        log.info("stage=queued action=\(action, privacy: .public) id=\(id, privacy: .public)")
        return (folder.appendingPathComponent(id+".ack"),id)
    }
}

private func sendCommand(_ action: String) async throws {
    do {
        let (file,id) = try await Transport.shared.enqueue(action)
        for _ in 0..<50 {
            try await Task.sleep(nanoseconds: 100_000_000)
            if let data = try? Data(contentsOf:file),
               let ack = try? JSONDecoder().decode(Receipt.self, from:data), ack.id == id {
                log.info("stage=receipt id=\(id, privacy: .public) result=\(ack.result, privacy: .public)")
                if ack.result != "ok" { throw TransportError.rejected }
                return
            }
        }
        throw TransportError.unavailable
    } catch {
        log.error("stage=intent action=\(action, privacy: .public) code=\((error as NSError).code)")
        throw error
    }
}

struct PlayPauseIntent: AppIntent {
    static var title: LocalizedStringResource = "Play or pause"
    static var isDiscoverable: Bool = false
    func perform() async throws -> some IntentResult {
        try await sendCommand("toggle")
        return .result()
    }
}

struct PreviousTrackIntent: AppIntent {
    static var title: LocalizedStringResource = "Previous track"
    static var isDiscoverable: Bool = false
    func perform() async throws -> some IntentResult {
        try await sendCommand("previous")
        return .result()
    }
}

struct NextTrackIntent: AppIntent {
    static var title: LocalizedStringResource = "Next track"
    static var isDiscoverable: Bool = false
    func perform() async throws -> some IntentResult {
        try await sendCommand("next")
        return .result()
    }
}

struct ShuffleIntent: AppIntent {
    static var title: LocalizedStringResource = "Toggle shuffle"
    static var isDiscoverable: Bool = false
    func perform() async throws -> some IntentResult {
        try await sendCommand("shuffle")
        return .result()
    }
}

struct RepeatIntent: AppIntent {
    static var title: LocalizedStringResource = "Cycle repeat"
    static var isDiscoverable: Bool = false
    func perform() async throws -> some IntentResult {
        try await sendCommand("repeat")
        return .result()
    }
}

struct Entry: TimelineEntry {
    let date: Date
    let state: Snapshot?
    let image: NSImage?
    var stale: Bool
}
struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date:Date(),state:nil,image:nil,stale:false) }
    func read() -> Entry {
        do {
            let s = try readState()
            let image = Data(base64Encoded:s.artwork).flatMap { NSImage(data:$0) }
            let modified = try storage?.appendingPathComponent("state.json").resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate
            let stale = s.status == "closed" || Date().timeIntervalSince(modified ?? .distantPast) > 180
            log.info("stage=timeline status=\(s.status, privacy: .public) stale=\(stale)")
            return Entry(date: Date(),state:s,image:image,stale:stale)
        } catch {
            log.error("stage=read code=\((error as NSError).code)")
            return Entry(date:Date(),state:nil,image:nil,stale:true)
        }
    }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) { completion(read()) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        let first = read()
        var entries = [first]
        if !first.stale {
            // Freeze even if the host crashes and WidgetKit defers the next reload.
            if let state = first.state, state.status == "playing" {
                for delta in stride(from:15,to:240,by:15) {
                    guard state.progressMs + Double(delta)*1000 < state.durationMs else { break }
                    entries.append(Entry(date:first.date.addingTimeInterval(Double(delta)),state:state,image:first.image,stale:false))
                }
            }
            entries.append(Entry(date:first.date.addingTimeInterval(240), state:first.state, image:first.image, stale:true))
        }
        completion(Timeline(entries:entries,policy:.after(first.date.addingTimeInterval(150))))
    }
}

private let palettes: [String:[String:String]] = {
    guard let file = Bundle.main.url(forResource:"themes",withExtension:"json"),
          let data = try? Data(contentsOf:file) else { return [:] }
    return (try? JSONDecoder().decode([String:[String:String]].self,from:data)) ?? [:]
}()

private struct StepBox: Shape {
    var cut: CGFloat
    func path(in rect: CGRect) -> Path {
        let c = min(cut,min(rect.width,rect.height)/4)
        var path = Path()
        path.addRect(rect.insetBy(dx:c,dy:0))
        path.addRect(rect.insetBy(dx:c/2,dy:c/2))
        path.addRect(rect.insetBy(dx:0,dy:c))
        return path
    }
}

// Each row is a nine-pixel mask. All symbols stay on the same grid as the keys.
private struct Glyph: Shape {
    let name: String
    func path(in rect:CGRect) -> Path {
        let rows: [Int]
        switch name {
        case "pause": rows = Array(repeating:0b011000110,count:9)
        case "play": rows = [128,224,248,254,255,254,248,224,128]
        case "previous": rows = [385,391,415,511,511,511,415,391,385]
        case "next": rows = [259,451,499,511,511,511,499,451,259]
        case "shuffle": rows = [4,391,206,108,56,108,206,391,4]
        case "repeat": rows = [4,255,390,256,0,1,195,510,64]
        case "star": rows = [0,16,16,56,254,56,16,16,0]
        case "moon": rows = [112,24,12,6,6,262,398,252,120]
        case "spotify": rows = [124,254,259,508,263,504,387,252,124]
        default: rows = [31,31,17,17,17,119,247,112,0]
        }
        var path = Path()
        let unit = rect.width/9
        for (y,row) in rows.enumerated() {
            for x in 0..<9 where (row & (256 >> x)) != 0 {
                path.addRect(CGRect(x:CGFloat(x)*unit,y:CGFloat(y)*unit,width:unit,height:unit))
            }
        }
        return path
    }
}

private struct Clouds: Shape {
    func path(in rect:CGRect) -> Path {
        let heights: [CGFloat] = [3,4,4,6,7,7,6,4,3,2,3,4,4,3,2,2,1,1,0,0,0,0,0,1,1,2,3,4,4,3,2,2,1,1,0,0,1,2,3,5]
        var p = Path()
        let w = rect.width/CGFloat(heights.count)
        for (i,h) in heights.enumerated() where h > 0 {
            let height = h * rect.height/7
            p.addRect(CGRect(x:CGFloat(i)*w,y:rect.height-height,width:w+0.2,height:height))
        }
        return p
    }
}

private struct Square: View {
    let entry: Entry
    @Environment(\.widgetFamily) var family
    private var small: Bool { family == .systemSmall }
    private var s: Snapshot? { entry.state }
    private var playing: Bool { !entry.stale && s?.status == "playing" }
    private var spotify: Bool { s?.source == "spotify" }
    private func ink(_ key:String, _ fallback:Int) -> Color {
        let theme = palettes[s?.themeId ?? "inspo"] ?? palettes["inspo"]
        let n = Int((theme?[key] ?? "").dropFirst(),radix:16) ?? fallback
        return Color(red:Double(n >> 16)/255,green:Double(n >> 8 & 255)/255,blue:Double(n & 255)/255)
    }
    private var dark: Color { ink("accentNavy",0x191244) }
    private var pink: Color { ink("accentPink",0xfec5db) }
    private var blue: Color { ink("accentPeriwinkle",0x8fa2d4) }
    private var light: Color {
        guard let rgb = NSColor(pink).usingColorSpace(.sRGB) else { return pink }
        return Color(red:0.36+0.64*rgb.redComponent,green:0.36+0.64*rgb.greenComponent,blue:0.36+0.64*rgb.blueComponent)
    }
    private var surface: Color { blue.opacity(0.25) }
    private var status: String {
        if entry.stale { return "Unavailable" }
        if s?.status == "offline" { return "Offline" }
        if s?.restricted == true { return "Check device" }
        if s?.status == "disconnected" { return "Disconnected" }
        if s?.status == "idle" { return "No track" }
        return playing ? "Playing" : "Paused"
    }
    private func font(_ size:CGFloat) -> Font { .custom("PixelifySans-Regular",fixedSize:size) }
    private func asset(_ name:String) -> NSImage {
        if let url = Bundle.main.url(forResource:name,withExtension:"png"), let image = NSImage(contentsOf:url) { return image }
        return NSImage(size:NSSize(width:1,height:1))
    }
    private func frameArt(_ u:CGFloat) -> some View {
        ZStack {
            StepBox(cut:10*u).fill(dark)
            StepBox(cut:9*u).fill(blue).padding(1.5*u)
            StepBox(cut:8*u).fill(pink).padding(3*u)
            StepBox(cut:7*u).fill(dark).padding(4.5*u)
            StepBox(cut:6*u).fill(dark).padding(6*u)
            StepBox(cut:6*u).fill(surface).padding(6*u)
        }
    }
    private func header(_ u:CGFloat) -> some View {
        VStack(spacing:0) {
            HStack(spacing:2*u) {
                Image(nsImage:asset("icon")).resizable().interpolation(.none).frame(width:12*u,height:12*u)
                Glyph(name:"note").fill(blue).frame(width:8*u,height:8*u)
                Text("PixelTunes").font(font(11*u)).bold().widgetAccentable()
                Spacer(minLength:0)
                Text(spotify ? "Spotify" : "Lo-fi").font(font(8*u)).foregroundStyle(blue)
            }.padding(.horizontal,5*u).frame(height:16*u).background(dark.opacity(0.42))
            light.frame(height:u)
            blue.frame(height:1.5*u)
            dark.frame(height:u)
        }.frame(width:148*u).clipShape(StepBox(cut:4*u))
    }
    private func info(_ u:CGFloat) -> some View {
        HStack(spacing:6*u) {
            ZStack {
                StepBox(cut:6*u).fill(dark)
                StepBox(cut:5*u).fill(light).padding(u)
                StepBox(cut:4*u).fill(dark).padding(2*u)
                Image(nsImage:entry.image ?? asset("cover")).resizable().interpolation(.none)
                    .scaledToFill().frame(width:51*u,height:51*u).clipShape(StepBox(cut:3*u))
            }.frame(width:57*u,height:57*u)
            VStack(alignment:.leading,spacing:2*u) {
                HStack(spacing:3*u) {
                    Glyph(name:spotify ? "spotify" : "note").fill(spotify ? .green : pink).frame(width:8*u,height:8*u)
                    Text(status).font(font((small ? 9 : 7)*u)).foregroundStyle(light)
                }
                Text(s?.title.isEmpty == false ? s?.title ?? "" : "PixelTunes")
                    .font(font((small ? 11 : 10)*u)).bold().lineLimit(2).minimumScaleFactor(0.86)
                Text(s?.artist.isEmpty == false ? s?.artist ?? "" : spotify ? "Select a song" : "Lo-fi radio")
                    .font(font((small ? 9 : 8)*u)).foregroundStyle(light).lineLimit(1)
                Spacer(minLength:0)
                HStack(alignment:.bottom,spacing:1.6*u) {
                    ForEach(0..<13,id:\.self) { i in
                        let count = playing ? [2,3,6,2,3,5,7,3,2,2,5,3,2][i] : 1+i%2
                        VStack(spacing:0.6*u) {
                            ForEach(0..<count,id:\.self) { _ in Rectangle().frame(width:3.2*u,height:u) }
                        }
                    }
                }.foregroundStyle(pink).opacity(playing ? 1:0.45).accessibilityHidden(true)
            }.frame(width:70*u,height:54*u,alignment:.topLeading)
        }
    }
    private func clock(_ ms:Double) -> String { String(format:"%d:%02d",Int(ms/60000),Int(ms/1000)%60) }
    private func progress(_ u:CGFloat) -> some View {
        let total = s?.durationMs ?? 0
        let stamp = (s?.updatedAt ?? 0)/1000
        let advance = s?.status == "playing" ? max(0,min(240,entry.date.timeIntervalSince1970-stamp)) : 0
        let value = min(total,(s?.progressMs ?? 0)+advance*1000)
        let w = 130*u*CGFloat(value/max(total,1))
        let start = entry.date.addingTimeInterval(-value/1000)
        let end = min(start.addingTimeInterval(total/1000),Date(timeIntervalSince1970:stamp+240))
        return VStack(spacing:u) {
            ZStack(alignment:.leading) {
                blue.frame(width:130*u,height:3*u)
                pink.frame(width:w,height:3*u)
                light.frame(width:5*u,height:6*u).border(dark,width:u).offset(x:w-2.5*u)
            }.background(dark.frame(width:133*u,height:5*u))
            HStack(spacing:0) {
                if playing && end > entry.date {
                    Text(timerInterval:start...end,countsDown:false).multilineTextAlignment(.leading)
                } else { Text(clock(value)) }
                Spacer(minLength:0)
                Text(clock(total))
            }.font(font((small ? 9 : 7)*u)).frame(width:132*u,height:9*u)
        }
    }
    private func key<I:AppIntent>(_ intent:I,_ icon:String,_ enabled:Bool,_ side:CGFloat,_ secondary:Bool = false) -> some View {
        let c = secondary ? blue : pink
        return Button(intent:intent) {
            ZStack {
                StepBox(cut:side*0.2).fill(dark)
                StepBox(cut:side*0.16).fill(c).padding(side*0.06)
                StepBox(cut:side*0.16).fill(dark.opacity(0.3)).padding(side*0.06)
                StepBox(cut:side*0.16).fill(c).padding(side*0.06).padding(.bottom,side*0.10)
                Rectangle().fill(.white.opacity(0.6)).frame(width:side*0.6,height:side*0.06).offset(y:-side*0.39)
                Glyph(name:icon).fill(dark).frame(width:side*0.43,height:side*0.43).offset(y:-side*0.04)
                if icon == "repeat" && s?.repeatMode == "track" { Text("1").font(font(side*0.31)).foregroundStyle(dark) }
            }.frame(width:side,height:side).contentShape(Rectangle())
        }.buttonStyle(.plain).disabled(!enabled).opacity(enabled ? 1:0.48).accessibilityLabel(Text(icon))
    }
    @ViewBuilder private func controls(_ u:CGFloat) -> some View {
        if entry.stale || s == nil || s?.status == "idle" || s?.restricted == true {
            Link(destination:URL(string:"pixeltunes-widget://open")!) {
                Text("Open PixelTunes").font(font(10*u)).foregroundStyle(dark)
                    .frame(width:112*u,height:21*u).background(StepBox(cut:3*u).fill(pink))
            }
        } else {
            HStack(spacing:(small ? 7:5)*u) {
                if s?.status == "disconnected" {
                    Link(destination:URL(string:"pixeltunes-widget://connect")!) {
                        Text("Connect Spotify").font(font(9*u)).foregroundStyle(dark)
                            .frame(width:88*u,height:20*u).background(StepBox(cut:3*u).fill(blue))
                    }
                } else {
                    if !small { key(ShuffleIntent(),"shuffle",s?.canShuffle == true,20*u,s?.shuffle != true) }
                    key(PreviousTrackIntent(),"previous",s?.canPrevious == true,(small ? 23:20)*u)
                }
                key(PlayPauseIntent(),playing ? "pause":"play",s?.canToggle == true,(small ? 31:28)*u)
                if s?.status != "disconnected" {
                    key(NextTrackIntent(),"next",s?.canNext == true,(small ? 23:20)*u)
                    if !small { key(RepeatIntent(),"repeat",s?.canRepeat == true,20*u,s?.repeatMode == "off") }
                }
            }
        }
    }
    private func footer(_ u:CGFloat) -> some View {
        ZStack(alignment:.bottomLeading) {
            Clouds().fill(light).frame(height:11*u)
            Clouds().fill(pink).frame(height:8*u)
            Clouds().fill(blue).frame(height:4*u)
            Glyph(name:"star").fill(light).frame(width:5*u,height:5*u).offset(x:34*u,y:-7*u)
            Glyph(name:"star").fill(pink).frame(width:4*u,height:4*u).offset(x:111*u,y:-8*u)
            Glyph(name:"moon").fill(light).frame(width:11*u,height:11*u).offset(x:121*u,y:-2*u)
        }.frame(width:143*u).accessibilityHidden(true)
    }
    var body: some View {
        GeometryReader { box in
            let u = min(box.size.width,box.size.height)/160
            ZStack {
                frameArt(u)
                header(u).position(x:80*u,y:16*u)
                info(u).position(x:80*u,y:58*u)
                progress(u).position(x:80*u,y:98*u)
                controls(u).position(x:80*u,y:123*u)
                footer(u).position(x:80*u,y:147*u)
            }.frame(width:160*u,height:160*u).foregroundStyle(light)
             .frame(width:box.size.width,height:box.size.height)
        }.containerBackground(dark,for:.widget)
         .widgetURL(URL(string:"pixeltunes-widget://open"))
    }
}

@main struct PixelTunesWidgets: Widget {
    init() {
        if let font = Bundle.main.url(forResource:"PixelifySans",withExtension:"ttf") {
            CTFontManagerRegisterFontsForURL(font as CFURL,.process,nil)
        }
    }
    var body: some WidgetConfiguration {
        StaticConfiguration(kind:"PixelTunes.NowPlaying",provider:Provider()) { Square(entry:$0) }
            .configurationDisplayName("PixelTunes")
            .description("Control Spotify and lo-fi from your desktop.")
            .supportedFamilies([.systemSmall,.systemLarge]).contentMarginsDisabled()
    }
}
