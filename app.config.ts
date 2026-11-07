import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'HouseSignal',
  slug: 'house-signal',
  version: '0.1.0',
  scheme: 'housesignal',
  orientation: 'default',
  userInterfaceStyle: 'light',
  ios: {
    bundleIdentifier: 'dev.housesignal.app',
    supportsTablet: true,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  android: {
    package: 'dev.housesignal.app',
    allowBackup: false,
    blockedPermissions: ['android.permission.RECORD_AUDIO', 'android.permission.CAMERA'],
  },
  plugins: ['expo-sqlite', 'expo-secure-store', 'expo-sharing', ['expo-build-properties', {
    ios: { deploymentTarget: '16.4' },
    android: { minSdkVersion: 26 },
  }], './plugins/withWindowsCmakePaths'],
};
export default config;
