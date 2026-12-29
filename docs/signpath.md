# Windows MSIX signing

Apply at https://signpath.org/apply for the public MIT repository Arxana04/pixeltunes. Disclose the Electron player, bundled third-party dependencies, Spotify integration and native Windows widget. Check https://signpath.org/terms before accepting. No grant is assumed.

After approval, authorize the SignPath GitHub integration for this repository only. Configure a trusted GitHub Actions build for .github/workflows/release.yml on refs/heads/main with the owner as release approver. The default artifact configuration must process the GitHub ZIP containing exactly PixelTunes-windows-x64.msix as an MSIX and return the same path. Confirm the approved certificate subject before shipping. A publisher change can break package upgrade identity.

Set the repository variables SIGNPATH_ORGANIZATION_ID, SIGNPATH_PROJECT_SLUG, SIGNPATH_POLICY_SLUG and MSIX_PUBLISHER to the assigned values. Store a submitter-only token as the Actions secret SIGNPATH_API_TOKEN. Never commit it or provide it in chat. Enable SIGNPATH_ENABLED=true last. This switch is independent of macOS signing and takes precedence over the legacy PFX path.

Review the commit and signing request within 30 minutes. An approval timeout or failed Windows trust check blocks publication. The intermediate signing-input artifact is unsigned and excluded from release downloads. Development runs use only disposable certificates on hosted VMs. Never ask users to install a test certificate.
