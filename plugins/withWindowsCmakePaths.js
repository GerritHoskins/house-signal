const { withAppBuildGradle } = require('expo/config-plugins');

const start = '// @generated begin house-signal-windows-cmake-paths';
const end = '// @generated end house-signal-windows-cmake-paths';

/**
 * Keep generated C++ object paths below Windows Ninja's 260-character limit.
 * 240 leaves room for CMake's hash and the object name: a smaller limit such as
 * 180 cannot fit this project's codegen target directory, disabling shortening.
 * https://cmake.org/cmake/help/latest/variable/CMAKE_OBJECT_PATH_MAX.html
 */
module.exports = function withWindowsCmakePaths(config) {
  return withAppBuildGradle(config, mod => {
    if (mod.modResults.language !== 'groovy') {
      throw new Error('HouseSignal Windows CMake path configuration requires a Groovy app build.gradle.');
    }
    const existing = mod.modResults.contents;
    const generated = `${start}
if (System.getProperty('os.name').toLowerCase().contains('windows')) {
    android {
        defaultConfig {
            externalNativeBuild {
                cmake {
                    arguments '-DCMAKE_OBJECT_PATH_MAX=240'
                }
            }
        }
    }
}
${end}`;
    const previous = new RegExp(`${start}[\\s\\S]*?${end}\\r?\\n?`, 'g');
    mod.modResults.contents = `${existing.replace(previous, '').trimEnd()}\n\n${generated}\n`;
    return mod;
  });
};
