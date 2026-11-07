#!/usr/bin/env ruby
# Generate only a local UI-test runner; the installed HouseSignal app is external.
require 'fileutils'
require 'pathname'
require 'xcodeproj'

team = ENV.fetch('HS_DEVELOPMENT_TEAM') { abort 'Set HS_DEVELOPMENT_TEAM.' }.strip
email = ENV.fetch('HS_SMOKE_EMAIL') { abort 'Set HS_SMOKE_EMAIL.' }.strip
abort 'HS_DEVELOPMENT_TEAM must be a ten-character Apple team ID.' unless team.match?(/\A[A-Z0-9]{10}\z/)
abort 'HS_SMOKE_EMAIL must be the authorized test email address.' unless email.match?(/\A[^\s@]+@[^\s@]+\.[^\s@]+\z/) && email.length <= 254

repo_root = File.expand_path('../..', __dir__)
output = File.join(repo_root, '.local', 'ios-smoke')
source = File.join(__dir__, 'HouseSignalSmokeTests.swift')
abort 'Tracked Swift harness is missing.' unless File.file?(source)
FileUtils.mkdir_p(output)

project = Xcodeproj::Project.new(File.join(output, 'HouseSignalSmoke.xcodeproj'))
target = project.new_target(:ui_test_bundle, 'HouseSignalSmokeUITests', :ios, '16.4')
# Reference the tracked file directly so subsequent test builds use current source.
source_reference = Pathname.new(source).relative_path_from(Pathname.new(output)).to_s
target.add_file_references([project.main_group.new_file(source_reference)])
target.add_system_framework('UIKit')

target.build_configurations.each do |configuration|
  configuration.build_settings.merge!(
    'PRODUCT_BUNDLE_IDENTIFIER' => 'dev.housesignal.smokeuitests',
    'PRODUCT_NAME' => '$(TARGET_NAME)',
    'DEVELOPMENT_TEAM' => team,
    'CODE_SIGN_STYLE' => 'Automatic',
    'CODE_SIGN_IDENTITY[sdk=iphoneos*]' => 'Apple Development',
    'GENERATE_INFOPLIST_FILE' => 'YES',
    'IPHONEOS_DEPLOYMENT_TARGET' => '16.4',
    'TARGETED_DEVICE_FAMILY' => '1',
    'SUPPORTED_PLATFORMS' => 'iphoneos',
    'SWIFT_VERSION' => '5.0',
    'CLANG_ENABLE_MODULES' => 'YES',
    'ENABLE_TESTING_SEARCH_PATHS' => 'YES',
    'ALWAYS_EMBED_SWIFT_STANDARD_LIBRARIES' => 'YES',
    'LD_RUNPATH_SEARCH_PATHS' => [
      '$(inherited)', '@executable_path/Frameworks', '@loader_path/Frameworks'
    ],
    'SKIP_INSTALL' => 'YES'
  )
  %w[TEST_HOST TEST_TARGET_NAME BUNDLE_LOADER].each do |key|
    configuration.build_settings.delete(key)
  end
end

project.root_object.attributes['TargetAttributes'] = {
  target.uuid => {
    'DevelopmentTeam' => team,
    'ProvisioningStyle' => 'Automatic'
  }
}
project.save

scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(target, false)
scheme.add_test_target(target)
scheme.test_action.build_configuration = 'Debug'
scheme.test_action.should_use_launch_scheme_args_env = false
scheme.test_action.code_coverage_enabled = false
scheme.build_action.xml_element.attributes['buildImplicitDependencies'] = 'NO'
variables = scheme.test_action.xml_element.add_element('EnvironmentVariables')
variables.add_element('EnvironmentVariable', {
  'key' => 'HS_SMOKE_EMAIL', 'value' => email, 'isEnabled' => 'YES'
})
if ENV['HS_ALLOW_HOSTED_TEST_WRITES'] == '1'
  variables.add_element('EnvironmentVariable', {
    'key' => 'HS_ALLOW_HOSTED_TEST_WRITES', 'value' => '1', 'isEnabled' => 'YES'
  })
end
scheme.save_as(project.path, 'HouseSignalSmoke', true)
puts 'Generated .local/ios-smoke/HouseSignalSmoke.xcodeproj (runner only).'
