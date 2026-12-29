import Foundation
import WidgetKit

@_cdecl("reloadPixelTunes")
public func reloadPixelTunes() {
    WidgetCenter.shared.reloadTimelines(ofKind: "PixelTunes.NowPlaying")
}
