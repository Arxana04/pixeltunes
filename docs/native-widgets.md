# PixelTunes WidgetKit recovery

## Remote diagnostics

Use [Native widget development](https://github.com/Arxana04/pixeltunes/actions/workflows/native-widget-dev.yml). GitHub enables Run workflow after the workflow file reaches the default branch. Select the development branch in the ref picker, architecture arm64 or x64, mode minimal or full and signing adhoc. Until then, a push to `widget-dev/recovery` with `[widget-build]` in the commit message requests a minimal arm64 run. No signing secrets are used. The app ZIP is uploaded before regression tests, so check the test step separately.

Xcode builds PixelTunesWidgets as an app extension with a macOS 14 minimum. Only one Swift widget source is compiled per mode. Minimal uses a static music note and no bridge or group. Full retains the original widget and requires Xcode to extract all five playback intents. Full development builds use a dedicated folder. Distribution requires the separately provisioned App Group.

## V1 player

A push marked `[widget-build] [full]` on the development branch requests the full player. Keep the existing PixelTunes.NowPlaying kind when upgrading. The minimal installation was confirmed placeable, but deliberately omitted all native transport, playback state, and interactive buttons.

- The app and extension still use the same bundle IDs. The full development extension requests a temporary macOS sandbox entitlement for only `~/Library/Application Support/io.github.mxhi04.pixeltunes.widget-dev/`. This is a per-user development directory for non-secret widget state. It does not grant access to the Spotify profile. Other unsandboxed processes running as this user can potentially read or modify these files. The directory and session ID are not a security boundary against same-user processes. A signed production build uses the provisioned App Group instead.
- The player renders a still through the existing cover draw functions independently of layout. The renderer sends a version 1 snapshot with additive fields. The Electron process filters it and writes state.json atomically. The Swift WidgetCenter reload function runs inside Electron using a Node-API module so WidgetKit sees the containing app identity. Requests are coalesced on meaningful changes. Neither hidden playback nor timers rely on the widget running continuously.
- The extension uses ordinary AppIntent buttons because the existing Electron controller owns audio. Each intent writes an atomic timestamped UUID command, for up to 32 pending presses. The host rejects expired, duplicate and previous-session requests, serializes dispatch and only records success after the renderer reports a successful command. A successful Spotify HTTP operation confirms acceptance by the service. Device playback may change later. The intent stops waiting after five seconds. Late results remain visible briefly in the command directory. Host timeout is eight seconds. New commands expire after fifteen seconds.
- The widget displays the last known snapshot when availability expires. Open PixelTunes is explicit navigation. macOS controls timeline scheduling. A closed host cannot play until reopened. Use the small size for three primary actions and the large size for shuffle and repeat. When disconnected use the central play button for built-in music or Connect Spotify for the existing connection interface.
- Run `bash native/macos/check-player.sh` after a real press to inspect registration, metadata, snapshots, receipts and recent extension logs without printing song details, paths to artwork, or credentials. A state file by itself does not prove that the sandbox can read it. Check stage=timeline, stage=queued and stage=receipt. Compare before and after snapshots and verify playback separately. Check offline, minimized, hidden, closed, restart and theme changes. Keep screenshots of the two installed sizes for visual review.

## Minimal diagnostic acceptance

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
- electron/main.cjs and the new electron/native.cjs filter the existing main-frame broadcast, replace a private snapshot atomically and watch for short-lived transport commands. No token, URL, local artwork path or independent login is needed. Playback remains subject to the existing Spotify API and device restrictions. Each command has a session ID, unique filename, 15-second expiry and acknowledgement. A running host is required. When stale, reopen PixelTunes. The app updates file modification time once per minute for paused sessions.
- native/macos/Widget.swift provides a systemSmall timeline, timer progress, theme-aware view and extension-local AppIntent. The intent only hands off commands. Audio remains in Electron. Bridge.swift resolves the App Group and asks WidgetCenter to reload on significant changes. build.sh embeds the extension with themes.json, the app icon, Saturn fallback and PixelifySans.ttf with its license. Only Pixelify Sans was bundled. Transport uses system symbols. OS rendering, typography, tint and clipping still need visual review. Art can fall back when PixelCanvas is unmounted or an image disallows canvas access.
- native/windows/Program.cs, Provider.csproj, AppxManifest.xml and package.ps1 define an x64 Windows App SDK COM server, Adaptive Card, LocalState handoff and MSIX build. Windows uses host typography and limited semantic accent colors. The card shows elapsed and total time at snapshot updates and uses a fallback cover for the manifest preview. Replace that preview with a verified screenshot before distribution. The hosted Windows checks cover packaging, installation and COM activation.
- package.json, scripts/package-desktop.mjs and .github/workflows/release.yml integrate packaging. native/macos/release.sh is for ephemeral CI only. Existing portable Windows packaging remains separate.

## Release prerequisites

Use the remote workflow for macOS. The existing production script requires a Developer ID Application identity, host and widget profiles and matching team-prefixed group TEAMID.io.github.mxhi04.pixeltunes.widgets. The development workflow has no access to those credentials. Validate helper and extension group access, hardened runtime, notarization, stapling and Gatekeeper independently on a clean machine.

Run `npm run package:msix` on Windows 11 with PowerShell 7, the Windows SDK, Visual Studio MSBuild with Windows application development tools and .NET 8. Set MSIX_PUBLISHER to the certificate subject and MSIX_CERT_SHA1 to the installed signing certificate thumbprint. Unsigned output is for build checks only. Keep publisher and identity stable and increase the version for upgrades.

Neither production signing path has been exercised here. The diagnostic workflow never publishes a release.

## Outstanding acceptance

PluginKit discovery alone does not demonstrate gallery visibility. Desktop automation could not access Finder or Notification Center. There are no verified OS screenshots. On a signed Mac, check Edit Widgets search, preview, placement, repositioning, removal and re-add. Check extension-side container reads, all themes, animated-cover snapshots, track timing, actual App Intent presses, offline and disconnected states, hide, minimize, quit and restart. Verify existing Spotify sign-in, restricted devices, persistent authorization and reboot restoration. On a Windows 11 desktop verify Win + W discovery, pin, actions, hidden window, restart, upgrade retention and uninstall cleanup. Both platforms remain pending release acceptance.

## First remote build results

[Run 52422249463](https://github.com/Arxana04/pixeltunes/actions/runs/52422249463) built commit cbd51cc on a GitHub-hosted Intel Mac with macOS 26.7.3, Xcode 26.6, Swift 6.3.3 and SDK 26.5. Both arm64 targets compiled. The widget has a sandbox entitlement, the WidgetKit extension point and an LC_MAIN offset of 10164 that resolves to _NSExtensionMain. Both hosts contain identical signed extensions. Deep strict verification passed on the extracted Electron app. No team identity was available. The minimal configuration needs no App Intents. Full mode and Intel output remain untested.

- [Apple Silicon ZIP](https://github.com/Arxana04/pixeltunes/actions/runs/52422249463/artifacts/18102294979) has SHA-256 `59e63afce3c4f59bbcd1f8a0c121408f3dcb2b0ef69b7a8d3d7977331642b5ef`.
- [Diagnostics and Swift control](https://github.com/Arxana04/pixeltunes/actions/runs/52422249463/artifacts/18103942179) have SHA-256 `4cea3dbf71434e02e59147ea7546903417bc91852ac4f938538e788e588d7620`.

Both download hashes matched. The subsequent regression step failed with 58 passed and 11 failed. Six failures in Spotify Connect and rate-limiting checks involved two title matches for Test Track across all three browsers. The cover cycle failed in Chromium and WebKit. Firefox timed out in landing page, lo-fi and theme checks. No test was relaxed. The new build still needs local execution, registration and gallery acceptance. Interaction and distribution remain unverified.

## V1 installed development build

[Run 52485187394](https://github.com/Arxana04/pixeltunes/actions/runs/52485187394) built arm64 commit 056caf5 on macOS 26.7.3 with Xcode 26.6. Both ZIP hashes matched the GitHub digests. All five intent types were present in the extracted metadata. The unpacked app passed deep strict signature verification. The full Chromium, Firefox, WebKit and Electron run passed 75 tests in four minutes. This run used two workers and a 90-second test timeout on the Intel runner. Browser Spotify tests use simulated API responses.

- [Full arm64 development build](https://github.com/Arxana04/pixeltunes/actions/runs/52485187394/artifacts/18129561832) has SHA-256 `093947a696eb075d8f5d7575ea849680ee85c2567d445e7452e955a101a1dfcd`.
- [Build diagnostics](https://github.com/Arxana04/pixeltunes/actions/runs/52485187394/artifacts/18130580101) have SHA-256 `725c0f51272316d812c79d506e37b72a1f7af90e33ad8b00e7771f1307faa490`.

The installed app replaced the minimal diagnostic under ~/Applications. PluginKit returned one extension at the updated path. WidgetKit initially reported missing state twice before the first host write, then logged stage=timeline status=disconnected stale=false at 14:28:35 and stage=timeline status=idle stale=false at 14:29:22. Electron published Spotify as connected with no active controllable device. This verifies the installed state path and startup refresh. Desktop controls, visual comparison, placement changes, live audio, background interaction, and production signing are separate acceptance items. No native press is inferred from queue tests.

### Keeping the same Keychain identity in private Mac test builds

Mac packaging signs the Electron host with the certificate pinned in
`native/macos/private-signing.sha1`. The publisher Mac holds its private key
in the login Keychain. Hosted builds import PT_PRIVATE_P12 and PT_PRIVATE_PASSWORD
only in the signing step using a disposable keychain. Restrict workflow changes
and repository write access to trusted publishers. If the key is unavailable,
packaging must fail instead of distributing an ad hoc update.

To repackage a verified older ad hoc build locally, use
`native/macos/sign-development.sh /path/PixelTunes.app /absolute/new.zip`.
The first migration can require Keychain approval. Keep the bundle ID, signing
certificate and Spotify profile unchanged for subsequent upgrades. Renew before
29 December 2046 and plan an approval migration for a different certificate.
Self-signing provides no Apple notarization. Use Developer ID for public releases.

Push a commit containing `[session-check]` to widget-dev/recovery to run
the isolated three-build Keychain test with simulated Spotify responses.

### Private Mac Spotify sessions

Full private packages use a signed XPC service for the Spotify refresh grant.
The host supplies the initial grant after PKCE login. The service uses the
login Keychain and sends subsequent refresh requests only to Spotify. It
returns short-lived access tokens. Both ends check the peer's bundle ID and
publisher certificate. The service refuses interactive Keychain operations.

Keep the service independent of the host version. Build with Xcode 16.4.
The production signature check in `native/macos/auth/verify.sh` rejects a
different CodeDirectory hash on either architecture. Treat a change as a
credential migration, including when updating the SDK or signing certificate.
Never replace a pin simply to make a failing build pass.

Older encrypted profiles can request Keychain approval on the first migration.
A refusal preserves the encrypted file and stops automatic migration retries
across restarts. Explicit Spotify reconnection replaces it after successful
Keychain storage. Logout removes the grant and records an outstanding deletion
if Keychain is unavailable. An expired or revoked Spotify grant requires login.

Use `[packaged-session]` on widget-dev/recovery for the packaged test. It
verifies the unmodified production service signature separately. A disposable
test build substitutes a synthetic response after forming the Spotify POST
and invokes the main-process session methods instead of launching the UI.
The test never uploads these packages. Use `[verify-service]` to independently
cross-compile and verify both production service signatures.

## Windows tray and widget

The x64 portable archive runs without package registration. Extract the entire
folder and start PixelTunes.exe. The vinyl lives near the clock, sometimes in
the hidden icons menu. Hover for a preview or click to pin. Click again, use
the close control or press Escape with the panel focused to dismiss. Right-click
for playback, window options or Quit. The player hides while the panel is open.

The Widgets board requires the MSIX installation on Windows 11 build 22621 or
newer. Once a trusted signed package is installed, start PixelTunes, press
Win + W, open Add widgets and select PixelTunes. Keep the app running in the
tray. The portable app alone cannot register this widget.

Use the Windows tray and widget workflow on widget-dev/recovery. The artifact
contains a portable zip and an **unsigned validation MSIX**. The workflow signs
only an isolated copy with a temporary, non-exportable test certificate and
removes the test package and certificate afterwards. Never distribute that
certificate. Use the release workflow with a trusted publisher for distribution.
The hosted Windows Server runner has no Widgets board. Its tests exercise the
provider, registration and Electron tray without claiming gallery verification.
