import path from 'node:path'
import os from 'node:os'

export default {
  testDir: './e2e', testMatch: 't08-amount-privacy-independent.spec.js',
  timeout: 45000, reporter: [['list']], outputDir: path.join(os.tmpdir(), 'calen-t08-qa-results'),
  use: { baseURL: 'http://127.0.0.1:4179', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  webServer: { command: process.env.T08_BUILD_DIR ? `node node_modules/vite/bin/vite.js preview --outDir "${process.env.T08_BUILD_DIR}" --host 127.0.0.1 --port 4179 --strictPort` : 'npm run preview -- --host 127.0.0.1 --port 4179 --strictPort', url: 'http://127.0.0.1:4179', timeout: 30000, reuseExistingServer: false },
}
