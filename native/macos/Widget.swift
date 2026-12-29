import WidgetKit
import SwiftUI
import AppIntents
import CoreText

let storage = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier:
    Bundle.main.object(forInfoDictionaryKey: "WidgetGroup") as! String)

struct Transport: AppIntent {
    static var title: LocalizedStringResource = "Control PixelTunes"
    @Parameter(title: "Action") var action: String
    init() {}
    init(_ command: String) { action = command }
    func perform() async throws -> some IntentResult {
        if let storage, ["previous","toggle","next","connect","open"].contains(action) {
            try Data(action.utf8).write(to: storage.appendingPathComponent("command"), options: .atomic)
        }
        return .result()
    }
}

struct Snapshot: Decodable {
    let schemaVersion: Int
    let title, artist, source, status, themeId, artwork: String
    let isPlaying, canSkip, canToggle: Bool
    let durationMs, progressMs, updatedAt: Double
}
struct Entry: TimelineEntry {
    let date: Date
    let state: Snapshot?
    let image: NSImage?
    var stale: Bool = false
}
struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date: Date(), state: nil, image: nil) }
    func read() -> Entry {
        guard let storage,
              let data = try? Data(contentsOf: storage.appendingPathComponent("state.json")),
              data.count < 400000, let s = try? JSONDecoder().decode(Snapshot.self, from: data),
              s.schemaVersion == 1, s.progressMs >= 0, s.durationMs >= 0, s.durationMs < 1e10,
              s.updatedAt > 0 else { return Entry(date: Date(), state: nil, image: nil, stale: true) }
        let image = Data(base64Encoded: s.artwork).flatMap { NSImage(data: $0) }
        let modified = try? storage.appendingPathComponent("state.json").resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
        return Entry(date: Date(), state: s, image: image, stale: Date().timeIntervalSince(modified ?? .distantPast) > 180 || s.status == "closed")
    }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) { completion(read()) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        let entry = read()
        completion(Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(300))))
    }
}

private let palettes = try! JSONDecoder().decode([String:[String:String]].self,
    from: Data(contentsOf: Bundle.main.url(forResource: "themes", withExtension: "json")!))
struct Square: View {
    let entry: Entry
    @Environment(\.widgetRenderingMode) var mode
    var s: Snapshot? { entry.state }
    func ink(_ key: String) -> Color {
        let theme = palettes[s?.themeId ?? "inspo"] ?? palettes["inspo"]!
        let n = Int(theme[key]!.dropFirst(), radix: 16)!
        return Color(red: Double(n >> 16)/255, green: Double(n >> 8 & 255)/255, blue: Double(n & 255)/255)
    }
    var fg: Color { mode == .fullColor ? ink("textColor") : .primary }
    func clock(_ ms: Double) -> String { String(format: "%d:%02d", Int(ms/60000), Int(ms/1000)%60) }
    @ViewBuilder func progress(_ state: Snapshot) -> some View {
        let start = Date(timeIntervalSince1970: (state.updatedAt-state.progressMs)/1000)
        let end = start.addingTimeInterval(state.durationMs/1000)
        HStack(spacing: 4) {
            if state.isPlaying && !entry.stale && state.status == "playing" && end > Date() {
                Text(timerInterval: start...end, countsDown: false).frame(width: 38)
                ProgressView(timerInterval: start...end, countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() }
            } else {
                Text(clock(state.progressMs))
                ProgressView(value: min(state.progressMs/state.durationMs, 1))
            }
            Text(clock(state.durationMs))
        }.tint(fg).font(.system(size: 10, design: .monospaced))
    }
    func key(_ action: String, _ icon: String, _ side: CGFloat) -> some View {
        Button(intent: Transport(action)) {
            Image(systemName: icon).font(.system(size: side*0.46, weight: .black))
                .frame(width: side*1.18, height: side)
                .foregroundStyle(ink("controlBtnText")).background(ink("controlBtnBg"))
                .border(fg, width: 2).shadow(color: fg, radius: 0, y: 2)
        }.buttonStyle(.plain).accessibilityLabel(action)
         .disabled(!(action == "toggle" ? s?.canToggle == true : s?.canSkip == true))
    }
    var body: some View {
        GeometryReader { box in
            let u = min(box.size.width, box.size.height)/160
            VStack(spacing: 4*u) {
                HStack(spacing: 3*u) {
                    Image(nsImage: NSImage(contentsOf: Bundle.main.url(forResource:"icon", withExtension:"png")!)!)
                        .interpolation(.none).resizable().frame(width: 17*u, height: 17*u)
                    Text("PixelTunes").bold().widgetAccentable()
                    Spacer(minLength: 0)
                    Text(s?.source == "spotify" ? "Spotify" : s?.source == "lofi" ? "Lo-fi" : "").font(.system(size: 10*u))
                }.padding(3*u).foregroundStyle(ink("controlBtnText")).background(ink("titleBarBg")).border(fg)
                HStack(spacing: 6*u) {
                    Image(nsImage: entry.image ?? NSImage(contentsOf: Bundle.main.url(forResource:"cover", withExtension:"png")!)!)
                        .interpolation(.none).resizable().scaledToFill().frame(width: 52*u,height: 52*u).clipped()
                        .border(ink("titleBarBg"),width: 2).padding(1).border(fg)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(s?.title.isEmpty == false ? s!.title : s == nil && !entry.stale ? "Loading…" : "No track").bold().lineLimit(2)
                        Text(s?.artist ?? "").lineLimit(1)
                        Text(entry.stale ? "Last known" : s?.status.capitalized ?? "").font(.system(size: 10*u))
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }
                if let s, s.durationMs > 0 { progress(s) }
                Spacer(minLength: 0)
                if entry.stale { Text("Open PixelTunes").bold() }
                else if s?.status == "disconnected" {
                    Button("Connect Spotify", intent: Transport("connect")).buttonStyle(.plain)
                } else {
                    HStack(spacing: 11*u) {
                        key("previous","backward.end.fill",25*u)
                        key("toggle",s?.isPlaying == true ? "pause.fill" : "play.fill",31*u)
                        key("next","forward.end.fill",25*u)
                    }
                }
            }.font(.custom("PixelifySans-Regular", fixedSize: 13*u)).foregroundStyle(fg)
             .minimumScaleFactor(0.76).padding(10*u).frame(width: box.size.width,height: box.size.height)
             .overlay(RoundedRectangle(cornerRadius: 14*u).strokeBorder(fg,lineWidth: 2))
             .padding(0).overlay(RoundedRectangle(cornerRadius: 11*u).strokeBorder(ink("titleBarBg"),lineWidth: 2).padding(3))
        }.containerBackground(ink("windowBg"), for: .widget)
    }
}
@main struct PixelTunesWidgets: Widget {
    init() {
        if let font = Bundle.main.url(forResource: "PixelifySans", withExtension: "ttf") {
            CTFontManagerRegisterFontsForURL(font as CFURL, .process, nil)
        }
    }
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "PixelTunes.NowPlaying", provider: Provider()) { Square(entry: $0) }
            .configurationDisplayName("PixelTunes — Now Playing")
            .description("Control Spotify and lo-fi playback. Open PixelTunes to reconnect.")
            .supportedFamilies([.systemSmall]).contentMarginsDisabled()
    }
}
