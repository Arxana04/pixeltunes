# PixelTunes WidgetKit recovery

## Remote diagnostics

Use [Native widget development](https://github.com/Arxana04/pixeltunes/actions/workflows/native-widget-dev.yml). GitHub enables Run workflow after the workflow file reaches the default branch. Select the development branch in the ref picker, architecture arm64 or x64, mode minimal or full and signing adhoc. Until then, a push to `widget-dev/recovery` with `[widget-build]` in the commit message requests a minimal arm64 run. No signing secrets are used. The app ZIP is uploaded before regression tests, so check the test step separately.

Xcode builds PixelTunesWidgets as an app extension with a macOS 14 minimum. Only one Swift widget source is compiled per mode. Minimal uses a static music note and no bridge or group. Full retains the original widget and requires Xcode to extract the Transport App Intent. The LOCALBUILD group is an experimental placeholder. Keep full mode out of distribution.

## Local acceptance

1. Download the matching PixelTunes-macOS-arm64-widget-minimal.zip and PixelTunes-native-diagnostics.zip from the same run. Compare `shasum -a 256` of the app ZIP to SHA256.txt in diagnostics. Keep DiagnosticHost.zip compressed.
2. Quit PixelTunes completely. Keep a compressed backup of the prior application. Extract the new ZIP in Finder and replace the old app in ~/Applications. Use a single installed copy. Leave preferences and login data alone.
3. Launch PixelTunes once. If macOS blocks the ad hoc build, record the exact warning and stop. Do not change system security settings. A successful codesign check alone cannot establish trust.
4. Right-click the desktop, choose Edit Widgets, search for PixelTunes and capture the gallery result with Shift-Command-4. Add the small music note widget. Check placement, moving, removal and re-adding. The minimal widget has no playback controls.
5. Within three minutes of opening the gallery, run the following from the repository with Command Line Tools. Review the output for private information before sharing. Pass the app path as the first argument if installed elsewhere.

```sh
bash native/macos/inspect.sh "$HOME/Applications/PixelTunes.app" > "$HOME/Desktop/pixeltunes-check.txt" 2>&1
```

6. If discovery fails, quit the app and move the test copy to Trash before extracting DiagnosticHost.zip. Install DiagnosticHost.app alone, launch it once, repeat the gallery check and pass its path to the script. Both hosts use the same identifiers. Check the PluginKit paths before drawing conclusions. Remove the control after testing and restore PixelTunes from its ZIP.

Compare control.txt and electron.txt for host differences. The workflow compares the signed extensions byte for byte. Success only under the control points toward host integration. Failure in both warrants checking trust, runtime logs and extension startup. Never reset widget databases. Restore artwork, state and controls in separate stages only after gallery acceptance.

## Evidence from the old app

On macOS 26.5.2 the registered extension launched at 06:06:26.427, reached sandbox initialization and exited at 06:06:26.691. At 06:06:26.705 chronod reported descriptor error 4099. There was no matching crash report. The old LC_MAIN offset 76860 leads to _main. Calendar, Quick Note and Excel widget executables instead enter through _NSExtensionMain. The new check verifies that stub against LC_MAIN. This evidence suggests a startup issue but cannot prove the cause.

Separately, containermanagerd rejected WidgetBridge access to LOCALBUILD.io.github.mxhi04.pixeltunes.widgets because the signature did not authorize the protected group. An earlier successful write does not establish permission for every process. There is no evidence yet that a paid account is needed for the static diagnostic.

## Earlier locally compiled build

On macOS 26.5.2 arm64, the development build was installed in ~/Applications and launched. The command `pluginkit -m -p com.apple.widgetkit-extension -i io.github.mxhi04.pixeltunes.widgets -v` returned one plug-in.

```
io.github.mxhi04.pixeltunes.widgets(1.2.2)
1AF70163-592B-4AA0-BEF5-51A4AF1433FC
~/Applications/PixelTunes.app/Contents/PlugIns/PixelTunesWidgets.appex
```

The Swift compiler, TypeScript/Vite build and deep strict ad-hoc signature verification succeeded. The Swift bridge resolved the development App Group. In a separate temporary player profile the installed app wrote schema 1, disconnected, inspo and then closed on quit. A muted lo-fi test started playback and hid the window. Writing commands atomically into the group produced these observed results.

| Input | Snapshot | PNG base64 length |
|---|---|---:|
| Player Play | Playing · Fly Me to the Moon | 2196 |
| toggle | Paused · Fly Me to the Moon | 2196 |
| next | Paused · Midnight Orbit | 2072 |
| previous | Paused · Fly Me to the Moon | 1988 |
| toggle | Playing · Fly Me to the Moon | 1988 |

Five tests passed with `npx playwright test tests/native.spec.ts tests/widget.spec.ts`. The new tests cover filtering, bounds, credential exclusion and command authorization. The other three cover desktop widget behavior. The full regression suite was not run.

## Integration and files

- PlayerApp owns preferences, Spotify authorization recovery and polling. RetroWindow already publishes state for the menu bar and dispatches to Spotify or the built-in engine. Card, capsule, iPod and classic views share this controller. PixelCanvas renders album images, rotating covers and generated scenes. The existing Electron widget handles window geometry and visibility separately.
- Changes in src/app/components/RetroWindow.tsx and PixelCanvas.tsx supply theme, connectivity, capability hints and a small PNG. SettingsModal.tsx shows platform instructions and inherited preferences. electron/preload.cjs and src/types/electron.d.ts expose platform availability.
- electron/main.cjs and the new electron/native.cjs filter the existing main-frame broadcast, replace a private snapshot atomically and watch for short-lived transport commands. No token, URL, local artwork path or independent login is needed. Playback remains subject to the existing Spotify API and device restrictions. A single command file can coalesce rapid presses. A running host is required. When stale, reopen PixelTunes. The app updates file modification time once per minute for paused sessions.
- native/macos/Widget.swift provides a systemSmall timeline, timer progress, theme-aware view and extension-local AppIntent. The intent only hands off commands. Audio remains in Electron. Bridge.swift resolves the App Group and asks WidgetCenter to reload on significant changes. build.sh embeds the extension with themes.json, the app icon, Saturn fallback and PixelifySans.ttf with its license. Only Pixelify Sans was bundled. Transport uses system symbols. OS rendering, typography, tint and clipping still need visual review. Art can fall back when PixelCanvas is unmounted or an image disallows canvas access.
- native/windows/Program.cs, Provider.csproj, AppxManifest.xml and package.ps1 define an x64 Windows App SDK COM server, Adaptive Card, LocalState handoff and MSIX build. Windows uses host typography and limited semantic accent colors. The card lacks timed progress and uses a fallback cover for manifest preview. Replace that preview with a verified screenshot before distribution. No Windows build or runtime test was performed.
- package.json, scripts/package-desktop.mjs and .github/workflows/release.yml integrate packaging. native/macos/release.sh is for ephemeral CI only. Existing portable Windows packaging remains separate.

## Release prerequisites

Use the remote workflow for macOS. The existing production script requires a Developer ID Application identity, host and widget profiles and matching team-prefixed group TEAMID.io.github.mxhi04.pixeltunes.widgets. The development workflow has no access to those credentials. Validate helper and extension group access, hardened runtime, notarization, stapling and Gatekeeper independently on a clean machine.

Run `npm run package:msix` on Windows 11 with PowerShell 7, the Windows SDK and .NET 8. Set MSIX_PUBLISHER to the certificate subject and MSIX_CERT_SHA1 to the installed signing certificate thumbprint. Unsigned output is for build checks only. Keep publisher and identity stable and increase the version for upgrades.

Neither production signing path has been exercised here. The diagnostic workflow never publishes a release.

## Outstanding acceptance

PluginKit discovery alone does not demonstrate gallery visibility. Desktop automation could not access Finder or Notification Center. There are no verified OS screenshots. On a signed Mac, check Edit Widgets search, preview, placement, repositioning, removal and re-add. Check extension-side container reads, all themes, animated-cover snapshots, track timing, actual App Intent presses, offline and disconnected states, hide, minimize, quit and restart. Verify existing Spotify sign-in, restricted devices, persistent authorization and reboot restoration. On Windows verify MSIX install, Win + W discovery, pin, actions, hidden window, restart, upgrade retention and uninstall cleanup. Both platforms remain pending release acceptance.

## First remote build results

[Run 52422249463](https://github.com/Arxana04/pixeltunes/actions/runs/52422249463) built commit cbd51cc on a GitHub-hosted Intel Mac with macOS 26.7.3, Xcode 26.6, Swift 6.3.3 and SDK 26.5. Both arm64 targets compiled. The widget has a sandbox entitlement, the WidgetKit extension point and an LC_MAIN offset of 10164 that resolves to _NSExtensionMain. Both hosts contain identical signed extensions. Deep strict verification passed on the extracted Electron app. No team identity was available. The minimal configuration needs no App Intents. Full mode and Intel output remain untested.

- [Apple Silicon ZIP](https://github.com/Arxana04/pixeltunes/actions/runs/52422249463/artifacts/18102294979) has SHA-256 `59e63afce3c4f59bbcd1f8a0c121408f3dcb2b0ef69b7a8d3d7977331642b5ef`.
- [Diagnostics and Swift control](https://github.com/Arxana04/pixeltunes/actions/runs/52422249463/artifacts/18103942179) have SHA-256 `4cea3dbf71434e02e59147ea7546903417bc91852ac4f938538e788e588d7620`.

Both download hashes matched. The subsequent regression step failed with 58 passed and 11 failed. Six failures in Spotify Connect and rate-limiting checks involved two title matches for Test Track across all three browsers. The cover cycle failed in Chromium and WebKit. Firefox timed out in landing page, lo-fi and theme checks. No test was relaxed. The new build still needs local execution, registration and gallery acceptance. Interaction and distribution remain unverified.
