import SwiftUI
import WidgetKit

private struct Entry: TimelineEntry {
    let date = Date()
}

private struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry() }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(Entry())
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        completion(Timeline(entries: [Entry()], policy: .never))
    }
}

@main
struct PixelTunesWidgets: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "PixelTunes.NowPlaying", provider: Provider()) { _ in
            VStack(spacing: 10) {
                Image(systemName: "music.note")
                    .font(.largeTitle.bold())
                    .padding(10)
                    .background(Color(red: 254/255, green: 197/255, blue: 219/255), in: Circle())
                Text("PixelTunes").font(.headline.monospaced())
            }
            .foregroundStyle(Color(red: 25/255, green: 18/255, blue: 68/255))
            .containerBackground(Color(red: 143/255, green: 162/255, blue: 212/255), for: .widget)
        }
        .configurationDisplayName("PixelTunes")
        .description("PixelTunes widget launch diagnostic.")
        .supportedFamilies([.systemSmall])
    }
}
