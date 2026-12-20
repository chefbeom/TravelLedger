import config from './playwright.config.js'

// Optional local Chrome path for environments without Playwright's bundled browser.
export default { ...config, use: { ...config.use, video: 'off', launchOptions: { executablePath: process.env.DIARY_TEST_BROWSER } } }
