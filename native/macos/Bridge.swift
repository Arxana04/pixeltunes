import Foundation
import WidgetKit

#if WIDGET_RELOAD
@_cdecl("reloadPixelTunes")
public func reloadPixelTunes() {
    WidgetCenter.shared.reloadTimelines(ofKind: "PixelTunes.NowPlaying")
}
#else
let group = CommandLine.arguments[1]
guard let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { exit(1) }
print(url.path)
#endif
