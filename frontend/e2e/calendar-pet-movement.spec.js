import { expect, test } from '@playwright/test'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'
import { bringPetOut } from './fixtures/screenMode.js'

const PET_KEY = 'calen-pet-companion:v1'
const dock = page => page.locator('.pet-companion__dock')
const avatar = page => page.getByRole('button', { name: '모모 펫 메뉴 열기', exact: true })
const manager = page => page.getByRole('dialog', { name: '펫 관리', exact: true })
const savedPosition = page => page.evaluate(key => JSON.parse(localStorage.getItem(key))?.position, PET_KEY)
const position = page => dock(page).evaluate(el => {
  const rect = el.getBoundingClientRect()
  return { x: Math.round(rect.left), y: Math.round(rect.top) }
})

async function openLedgerWithPet(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(key => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ autoWalk: false, showSpeech: false, position: { x: null, y: null } }))
  }, PET_KEY)
  await mockPersonalization(page)
  await bringPetOut(page)
  await expect(dock(page)).toHaveCSS('position', 'fixed')
}

async function dragAvatar(page, touch, dx, dy) {
  const box = await avatar(page).boundingBox()
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  if (touch) {
    const client = await page.context().newCDPSession(page)
    try {
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
      for (let i = 1; i <= 10; i++) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / 10, y: y + dy * i / 10, id: 1 }] })
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } finally { await client.detach() }
  } else {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 10 })
    await page.mouse.up()
  }
}

test('a floating pet follows drag and touch, keeps the saved point, and still opens its menu', async ({ page }, info) => {
  const touch = info.project.name === 'chromium-mobile'
  await openLedgerWithPet(page)
  const start = await position(page)
  expect(start.x).toBeGreaterThan(page.viewportSize().width / 2)
  await page.evaluate(() => window.scrollTo({ top: 325, behavior: 'instant' }))
  await expect.poll(() => position(page)).toEqual(start)

  await dragAvatar(page, touch, -80, -65)
  const moved = { x: start.x - 80, y: start.y - 65 }
  await expect.poll(() => position(page)).toEqual(moved)
  await expect(avatar(page)).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(async () => {
    const saved = await savedPosition(page)
    return { x: Math.round(saved.x), y: Math.round(saved.y) }
  }).toEqual(moved)

  await page.reload()
  await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
  await expect.poll(() => position(page)).toEqual(moved)
  if (touch) await avatar(page).tap()
  else await avatar(page).click()
  await expect(avatar(page)).toHaveAttribute('aria-expanded', 'true')
  await page.locator('#pet-companion-actions').getByRole('button', { name: '펫 관리', exact: true }).click()
  await expect(manager(page)).toBeVisible()
  await manager(page).getByRole('button', { name: '화면 위치 초기화', exact: true }).click()
  await expect.poll(() => savedPosition(page)).toEqual({ x: null, y: null })
  await manager(page).getByRole('button', { name: '닫기', exact: true }).click()
  await expect.poll(() => position(page)).toEqual(start)
})

test('automatic walking starts only when enabled and pauses while the pet menu is open', async ({ page }) => {
  await page.clock.install()
  await openLedgerWithPet(page)
  const initial = await position(page)
  await page.clock.fastForward(10_000)
  await expect.poll(() => position(page)).toEqual(initial)

  await page.getByRole('button', { name: '펫', exact: true }).click()
  await manager(page).getByRole('checkbox', { name: '가만히 있을 때 산책' }).check()
  await manager(page).getByRole('button', { name: '닫기', exact: true }).click()
  await page.clock.fastForward(9_500)
  await expect.poll(() => position(page)).not.toEqual(initial)
  const walked = await position(page)
  await avatar(page).click()
  await expect(avatar(page)).toHaveAttribute('aria-expanded', 'true')
  await page.clock.fastForward(9_500)
  await expect.poll(() => position(page)).toEqual(walked)
})
