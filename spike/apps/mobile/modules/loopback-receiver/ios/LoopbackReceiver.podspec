Pod::Spec.new do |s|
  s.name           = 'LoopbackReceiver'
  s.version        = '0.0.1'
  s.summary        = 'Loopback HTTP receiver for the browser sign-in redirect (Xolo spike #22)'
  s.description    = s.summary
  s.license        = 'UNLICENSED'
  s.author         = 'Xolo'
  s.homepage       = 'https://github.com/AzaelCC/hermes-xolo'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = "**/*.swift"
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
end
