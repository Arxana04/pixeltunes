import Foundation
import WidgetKit

let group = CommandLine.arguments[1]
guard let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { exit(1) }
if CommandLine.arguments.contains("--reload") {
    WidgetCenter.shared.reloadTimelines(ofKind: "PixelTunes.NowPlaying")
} else {
    print(url.path)
}
