import { expect, test } from '@playwright/test'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'
import { expectTextContrast } from './fixtures/contrast.js'

test('audit household workspace in both themes', async ({ page }, info) => {
  await mockPersonalization(page)
  await page.route('**/api/record-shares?*', route => route.fulfill({ json: { items: [], totalElements: 0, totalPages: 0 } }))
  await page.route('**/api/record-shares/groups', route => route.fulfill({ json: [] }))
  await page.route('**/api/recurring-ledger/**', route => route.fulfill({ json: [] }))
  await page.route('**/api/statistics/ai-analysis/status', route => route.fulfill({ json: { configured: true, provider: 'openai', model: 'text-pro' } }))
  await page.route('**/api/statistics/ai-analysis/history?*', route => route.fulfill({ json: { content: [], totalElements: 0, totalPages: 0, page: 0 } }))
  for (const theme of ['default', 'toss']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
    const dateInput = page.locator('#household-workspace input[type=date]').first()
    await expect(dateInput).toHaveCSS('color-scheme', theme === 'toss' ? 'dark' : 'light')
    if (theme === 'toss') {
      await expect.poll(() => dateInput.evaluate(el => getComputedStyle(el, '::-webkit-calendar-picker-indicator').filter)).toBe('none')
    }
    for (const label of ['대시보드', '달력 가계부', '정기결제', '기록 공유', '여행 가계부', '가계부 분석', '검색', '휴지통', 'Data', '분류 관리']) {
      await page.locator('.household-primary-tabs').getByRole('button', { name: label, exact: true }).click()
      const workspace = page.locator('.household-workspace')
      await expect(workspace).toBeVisible()
      await workspace.screenshot({ path: info.outputPath(`${theme}-${label}.png`) })
      const bad = await workspace.evaluate(root => {
        const parse = value => (value.match(/[\d.]+/g) || []).map(Number)
        const blend = (fg, bg) => fg.slice(0, 3).map((x, i) => x * (fg[3] ?? 1) + bg[i] * (1 - (fg[3] ?? 1)))
        const lum = rgb => rgb.reduce((sum, c, i) => { c /= 255; return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) }, 0)
        return [...root.querySelectorAll('strong, h2, h3, h4, .field__label, p, small')].filter(el => {
          const s = getComputedStyle(el); const r = el.getBoundingClientRect()
          return r.width > 0 && r.height > 0 && s.visibility === 'visible' && s.display !== 'none' && el.textContent.trim() && !el.closest('[disabled], [aria-hidden="true"]') && !el.querySelector('*')
        }).map(el => {
          const layers = []
          for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0) layers.push(c) }
          let bg = [255, 255, 255]; for (const c of layers.reverse()) bg = blend(c, bg)
          const color = parse(getComputedStyle(el).webkitTextFillColor); const fg = blend(color, bg)
          const a = lum(fg), b = lum(bg); const ratio = (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
          return { text: el.textContent.trim().slice(0, 45), ratio: Math.round(ratio * 10) / 10, class: el.className }
        }).filter(x => x.ratio < 3).slice(0, 8)
      })
      expect(bad, `${theme} ${label}의 주요 텍스트 대비`).toEqual([])
      if (label === '가계부 분석') {
        for (const view of ['인사이트', '비교', 'AI 분석']) {
          await workspace.getByRole('button', { name: view, exact: true }).click()
          if (view === 'AI 분석') {
            const modal = page.getByRole('dialog', { name: 'AI 분석 및 기록 관리' })
            await expect(modal).toBeVisible()
            await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
            await expect(modal.locator('.ai-analysis-controls')).toHaveCSS('background-color', theme === 'toss' ? 'rgb(17, 28, 22)' : 'rgb(241, 246, 241)')
            await expect(modal.locator('.ai-analysis-status')).toHaveCSS('background-color', theme === 'toss' ? 'rgb(26, 48, 35)' : 'rgb(228, 243, 232)')
            await expectTextContrast(modal.locator('.ai-analysis-status strong'))
            await modal.screenshot({ path: info.outputPath(`${theme}-AI-모달.png`) })
            await modal.getByRole('button', { name: '분석 기록 확인', exact: true }).click()
            await expect(modal.getByText('저장된 AI 분석 기록이 없습니다.')).toBeVisible()
            await modal.screenshot({ path: info.outputPath(`${theme}-AI-기록.png`) })
            await modal.getByRole('button', { name: '분석 초점 정하기', exact: true }).click()
            await expect(modal.getByText('분석 요청 초점 사용')).toBeVisible()
            await modal.screenshot({ path: info.outputPath(`${theme}-AI-초점.png`) })
            await modal.getByRole('button', { name: '닫기', exact: true }).click()
            const launch = workspace.locator('#ledger-ai-launch-panel')
            const cards = launch.locator('.ai-analysis-launch-grid article')
            await expect(cards).toHaveCount(3)
            await expect(cards.first()).toHaveCSS('background-color', theme === 'toss' ? 'rgb(11, 17, 14)' : 'rgb(255, 255, 255)')
            await expectTextContrast(cards.first().locator('strong'))
            await expectTextContrast(launch.getByRole('button', { name: 'AI 분석 열기' }))
          }
          await workspace.screenshot({ path: info.outputPath(`${theme}-분석-${view}.png`) })
        }
      }
    }
  }
})
