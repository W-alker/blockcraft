const path = require('node:path')

module.exports = function (config) {
  config.set({
    basePath: '',
    frameworks: ['jasmine', '@angular-devkit/build-angular'],
    plugins: [
      require('karma-jasmine'),
      require('karma-chrome-launcher'),
      require('karma-jasmine-html-reporter'),
      require('karma-coverage'),
      require('@angular-devkit/build-angular/plugins/karma'),
    ],
    client: {
      jasmine: {},
      clearContext: true,
    },
    jasmineHtmlReporter: {
      suppressAll: true,
    },
    coverageReporter: {
      dir: path.join(__dirname, '..', 'coverage', 'verify-editor'),
      subdir: '.',
      reporters: [{type: 'text-summary'}],
    },
    reporters: ['progress'],
    browsers: ['ChromeHeadless'],
    // 5200+ 单测包含重型分页/协同同步用例，适当放宽心跳与断连窗口，避免 CPU 抖动导致误判 DISCONNECTED。
    pingTimeout: 30000,
    browserNoActivityTimeout: 120000,
    browserDisconnectTimeout: 10000,
    browserDisconnectTolerance: 2,
    captureTimeout: 60000,
    singleRun: true,
    restartOnFileChange: false,
  })
}
