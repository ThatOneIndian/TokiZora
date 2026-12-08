const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

if (!config.resolver.assetExts.includes('wasm')) {
  config.resolver.assetExts.push('wasm');
}

// Use Node's native watcher instead of Watchman to avoid macOS ~/Documents TCC EPERM errors
config.resolver.useWatchman = false;

module.exports = config;
