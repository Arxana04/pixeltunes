# Windows MSIX signing

Apply at https://signpath.org/apply for the public MIT repository Arxana04/pixeltunes. Disclose the Electron player, bundled third-party dependencies, Spotify integration and native Windows widget. Check https://signpath.org/terms before accepting. No grant is assumed.

After approval, authorize the SignPath GitHub integration for this repository only. Configure a trusted GitHub Actions build for .github/workflows/release.yml on refs/heads/main with the owner as release approver. The default artifact configuration must process the GitHub ZIP containing exactly PixelTunes-windows-x64.msix as an MSIX and return the same path. Confirm the approved certificate subject before shipping. A publisher change can break package upgrade identity.

Set the repository variables SIGNPATH_ORGANIZATION_ID, SIGNPATH_PROJECT_SLUG, SIGNPATH_POLICY_SLUG and MSIX_PUBLISHER to the assigned values. Store a submitter-only token as the Actions secret SIGNPATH_API_TOKEN. Never commit it or provide it in chat. Enable SIGNPATH_ENABLED=true last. This switch is independent of macOS signing and takes precedence over the legacy PFX path.

Review the commit and signing request within 30 minutes. An approval timeout or failed Windows trust check blocks publication. The intermediate signing-input artifact is unsigned and excluded from release downloads. Development runs use only disposable certificates on hosted VMs. Never ask users to install a test certificate.

## Single Windows installer

The release job builds Setup after signing. With SignPath enabled, a missing or untrusted package stops the build. Only the EXE and portable ZIP are Windows release downloads. The EXE contains the trusted MSIX and a classic player for older Windows versions. Signing the inner package does not sign the outer EXE. Without a configured signing path, builds remain desktop-only.

For a local release build with an already signed package, run `pwsh -File native/windows/installer.ps1 -BundleWidget` after packaging. Windows 11 build 22621 and newer uses the per-user MSIX registration and its Start menu and uninstall entries. Windows 10 and older Windows 11 builds use the classic player. The system Widgets board must be available and enabled. Pin PixelTunes once using Win + W and Add widgets.

## Free Windows 11 checks

The Windows tray and widget workflow builds the package on Windows Server and passes the same run's artifact to the GitHub-hosted windows-11-arm runner. The x64 player runs under Windows emulation. The runner signs a disposable copy, installs it, activates the provider and opens the real Widgets board via Win+W or the registered shell protocols. The picker check requires a visible PixelTunes entry and Connect Spotify control. A missing picker is a failed UI check, even if installation passed. The script never presses Connect Spotify. The separate Server test injects a synthetic connection command with Spotify launch disabled.
