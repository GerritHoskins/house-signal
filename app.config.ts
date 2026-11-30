import type { ExpoConfig } from 'expo/config';

const canvas = '#F5EFE3';

// Store builds take versionCode/buildNumber from EAS (appVersionSource "remote").
// Local delivery scripts override them per build; these values only seed prebuild.
const config: ExpoConfig = {
  name: 'HouseSignal',
  slug: 'house-signal',
  version: '0.1.0',
  scheme: 'housesignal',
  orientation: 'default',
  userInterfaceStyle: 'light',
  icon: './assets/app/icon.png',
  backgroundColor: canvas,
  ios: {
    bundleIdentifier: 'dev.housesignal.app',
    buildNumber: '1',
    // iPhone only: avoids the iPad screenshot and layout-review requirement for the first release.
    supportsTablet: false,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      // Aggregate of the required-reason APIs declared by React Native and Expo modules.
      NSPrivacyAccessedAPITypes: [
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1', '0A2A.1', '3B52.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1', '85F4.1'] },
      ],
      // Sign-in email, account ID, display name and household reports, used only to run the app.
      NSPrivacyCollectedDataTypes: [
        { NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeEmailAddress', NSPrivacyCollectedDataTypeLinked: true, NSPrivacyCollectedDataTypeTracking: false, NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'] },
        { NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeUserID', NSPrivacyCollectedDataTypeLinked: true, NSPrivacyCollectedDataTypeTracking: false, NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'] },
        { NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeName', NSPrivacyCollectedDataTypeLinked: true, NSPrivacyCollectedDataTypeTracking: false, NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'] },
        { NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeOtherUserContent', NSPrivacyCollectedDataTypeLinked: true, NSPrivacyCollectedDataTypeTracking: false, NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'] },
      ],
    },
  },
  android: {
    package: 'dev.housesignal.app',
    versionCode: 1,
    allowBackup: false,
    adaptiveIcon: { foregroundImage: './assets/app/adaptive-icon.png', backgroundColor: canvas },
    // Never requested by the app; some come from library or dev-client manifests.
    blockedPermissions: [
      'android.permission.RECORD_AUDIO',
      'android.permission.CAMERA',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
  },
  plugins: ['expo-sqlite', 'expo-secure-store', 'expo-sharing', ['expo-splash-screen', {
    image: './assets/app/splash-icon.png',
    imageWidth: 200,
    resizeMode: 'contain',
    backgroundColor: canvas,
  }], ['expo-build-properties', {
    ios: { deploymentTarget: '16.4' },
    android: { minSdkVersion: 26 },
  }], './plugins/withWindowsCmakePaths'],
};
export default config;
