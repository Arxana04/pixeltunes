import { version } from '../../../package.json';

const repo = 'https://github.com/Arxana04/pixeltunes';
const tag = `v${version}`;
const download = `${repo}/releases/download/${tag}`;

export const DOWNLOAD_LINKS = {
  macArm64: `${download}/PixelTunes-macos-arm64.dmg`,
  macX64: `${download}/PixelTunes-macos-x64.dmg`,
  windowsX64: `${download}/PixelTunes-Setup-x64.exe`,
  latestRelease: `${repo}/releases/tag/${tag}`,
  allReleases: `${repo}/releases`,
  repo,
  version: tag,
};
