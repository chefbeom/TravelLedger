import { expect, test } from '@playwright/test'

// 새 장소 카드·시트·추가 메뉴를 지도 없이 직접 마운트해 확인한다.
// 로그인 화면 위에 `.unified-map` 상자와 지도 출처(.leaflet-bottom) 대역을 만든다.
const PLANS = [
  { id: 11, name: '가을 제주 여행', startDate: '2026-10-03', endDate: '2026-10-07' },
  { id: 12, name: '기간을 아직 정하지 않았고 이름이 아주 긴 다음 가족 여행 계획 모음', startDate: null, endDate: null },
]
const ADDRESS = '서울특별시 마포구 월드컵북로 396 누리꿈스퀘어 연구개발타워 지하 1층 푸드코트 가장 안쪽 왼편 작은 가게'
const DRAFT = { latitude: 37.5563, longitude: 126.922, name: '', country: '', region: '', address: '', source: 'tap' }
const isPhone = info => info.project.name.includes('mobile')

async function mount(page, { theme = 'default', draft = {}, card = {}, show = 'card', fullscreen = false } = {}) {
  await page.addInitScript(value => localStorage.setItem('calen-theme-mode', value), theme)
  await page.route('**/api/**', route => route.fulfill({ status: 401, json: { message: 'fixture' } }))
  await page.route('**/*.tile.openstreetmap.org/**', route => route.abort())
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible()
  await page.evaluate(async ({ theme, draft, card, show, fullscreen }) => {
    document.documentElement.dataset.theme = theme
    const { createApp, h, reactive, ref } = await import('/node_modules/.vite/deps/vue.js')
    const { default: Card } = await import('/src/components/record-map/PlaceQuickCard.vue')
    const { default: Menu } = await import('/src/components/record-map/MapAddMenu.vue')
    const { default: Sheet } = await import('/src/components/record-map/MapSheet.vue')
    const style = document.createElement('style')
    style.textContent = `
      /* 떠 있는 금액 컨트롤은 실제 홈에서는 지도 도구의 자리로 옮겨 가므로 여기서는 숨긴다. */
      .amount-privacy-control { display: none !important; }
      #quick-fixture { position: fixed; z-index: 9000; inset: 70px 0 0; }
      @media (max-width: 760px) { #quick-fixture { inset: 128px 0 0; } }
      #quick-fixture .record-map-hub, #quick-fixture .unified-map { position: relative; width: 100%; height: 100%; margin: 0; padding: 0; background: var(--surface-soft-strong, #ddd); }
      :where(#quick-fixture .leaflet-bottom) { position: absolute; right: 0; bottom: 0; font-size: 12px; }`
    document.head.append(style)
    const shell = document.querySelector('.app-shell')
    const host = document.createElement('div')
    host.id = 'quick-fixture'
    host.innerHTML = '<div class="record-map-hub"><div class="unified-map"><div class="leaflet-bottom leaflet-right"><div class="leaflet-control-attribution">© OpenStreetMap contributors</div></div><button type="button" id="fixture-opener">추가</button><div id="fixture-mount"></div></div></div>'
    if (fullscreen) host.setAttribute('role', 'dialog')
    shell.append(host)
    const state = window.fixture = reactive({ show, draft, plans: [], activeMap: null, defaultPlanId: null, saving: false, error: '', menuOpen: false, ...card })
    const events = window.events = []
    const log = name => value => events.push([name, value === undefined ? null : value])
    const cardRef = window.cardRef = ref(null)
    createApp({
      render: () => [
        h('div', { style: 'position: absolute; top: 8px; left: 8px; z-index: 1100' }, [
          h('div', { style: 'position: relative; width: 300px; max-width: calc(100vw - 16px)', id: 'fixture-add' }, [
            h('button', { type: 'button', style: 'margin-left: 220px; height: 44px', onClick: () => { state.menuOpen = !state.menuOpen } }, '추가 열기'),
            h(Menu, { open: state.menuOpen, plans: state.plans, defaultPlanId: state.defaultPlanId,
              onPlace: log('place'), onRoute: log('route'), 'onCreate-trip': log('create-trip'),
              onPhotos: value => events.push(['photos', { planId: value.planId, files: value.files.map(file => file.name) }]),
              onClose: () => { events.push(['menu-close', null]); state.menuOpen = false } }),
          ]),
        ]),
        state.show === 'card' ? h(Card, { ref: cardRef, draft: state.draft, plans: state.plans, activeMap: state.activeMap, defaultPlanId: state.defaultPlanId, saving: state.saving, error: state.error,
          onSave: log('save'), onDetails: log('details'), 'onCreate-trip': log('create-trip'), 'onUpdate:name': log('name'),
          onClose: () => { events.push(['close', null]); state.show = '' } }) : null,
        state.show === 'list' ? h(Sheet, { label: '목록', side: 'left', size: 'list', onClose: () => { state.show = '' } }, {
          header: () => h('strong', '목록'),
          default: () => Array.from({ length: 40 }, (_, index) => h('p', `항목 ${index + 1}`)),
          footer: () => h('button', { type: 'button' }, '바닥 버튼'),
        }) : null,
      ],
    }).mount(host.querySelector('#fixture-mount'))
  }, { theme, draft: { ...DRAFT, ...draft }, card: { plans: PLANS, ...card }, show, fullscreen })
}

const events = (page, name) => page.evaluate(name => window.events.filter(event => event[0] === name).map(event => event[1]), name)
const card = page => page.getByRole('region', { name: '새 장소' })
const nameInput = page => card(page).getByLabel('이름', { exact: true })
const set = (page, patch) => page.evaluate(patch => Object.assign(window.fixture, patch), patch)

// 보이는 글자마다 실제 글자색(-webkit-text-fill-color)과 뒤 배경의 대비를 잰다.
async function lowContrast(locator) {
  return locator.evaluate(root => {
    const rgba = value => (value.match(/[\d.]+/g) || []).map(Number)
    const blend = (top, bottom) => { const a = top[3] ?? 1; return [0, 1, 2].map(i => top[i] * a + bottom[i] * (1 - a)) }
    const backdrop = element => {
      const layers = []
      for (let node = element; node; node = node.parentElement) {
        const color = rgba(getComputedStyle(node).backgroundColor)
        if (color.length && (color[3] ?? 1) > 0) { layers.push(color); if ((color[3] ?? 1) === 1) break }
      }
      return layers.reverse().reduce((base, layer) => blend(layer, base), [255, 255, 255])
    }
    const luminance = color => color.slice(0, 3).map(v => v / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
    const failures = []
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!element.getClientRects().length || element.tagName === 'OPTION' || element.disabled) continue
      const own = [...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())
      if (!own && !['SELECT'].includes(element.tagName) && !(element.tagName === 'INPUT' && element.type !== 'checkbox')) continue
      const background = backdrop(element)
      const text = blend(rgba(getComputedStyle(element).webkitTextFillColor), background)
      const [a, b] = [luminance(text), luminance(background)].sort((x, y) => y - x)
      const ratio = (a + .05) / (b + .05)
      if (ratio < 4.5) failures.push(`${element.tagName}.${element.className} "${element.textContent.trim().slice(0, 20)}" ${ratio.toFixed(2)}`)
    }
    return failures
  })
}

async function checkSheet(page, info, label) {
  const sheet = card(page)
  await expect(sheet).toBeVisible()
  expect(await lowContrast(sheet), label).toEqual([])
  const box = await sheet.boundingBox()
  const view = page.viewportSize()
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(view.width)
  expect(box.y + box.height).toBeLessThanOrEqual(view.height)
  const attribution = await page.locator('#quick-fixture .leaflet-control-attribution').boundingBox()
  if (isPhone(info)) {
    expect(attribution.y + attribution.height, '출처가 시트 위에 있다').toBeLessThanOrEqual(box.y + .5)
    expect(box.width).toBe(view.width)
    expect(box.height).toBeLessThanOrEqual(view.height * .45 + 1)
    for (const control of await sheet.locator('button, select, input:not([type=checkbox]), .place-card-link').all()) {
      expect((await control.boundingBox()).height, await control.evaluate(element => element.outerHTML.slice(0, 80))).toBeGreaterThanOrEqual(44)
    }
  }
  // 저장 버튼은 스크롤 없이 항상 보인다.
  await expect(sheet.locator('.place-card-save')).toBeInViewport({ ratio: 1 })
  if (!isPhone(info)) expect(box.y + box.height, '데스크톱 카드는 출처 위에서 끝난다').toBeLessThanOrEqual(attribution.y + .5)
  // 옆으로 잘리는 글자가 없다.
  expect(await sheet.locator('.map-sheet__body').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0)
  await page.screenshot({ path: info.outputPath(`${label}.png`) })
}

for (const theme of ['default', 'toss']) {
  test(`카드의 모든 상태가 읽히고 출처를 덮지 않는다 (${theme})`, async ({ page }, info) => {
    await mount(page, { theme })
    await checkSheet(page, info, `${theme}-empty`)
    // 주 버튼은 두 테마 모두 강조색으로 채운다(전역 버튼 규칙에 덮이지 않는다).
    await expect(card(page).locator('.place-card-save')).toHaveCSS('background-color', theme === 'toss' ? 'rgb(155, 211, 163)' : 'rgb(58, 90, 64)')
    await card(page).getByRole('button', { name: '저장', exact: true }).click()
    await expect(card(page).getByText('이름을 입력해 주세요.')).toBeVisible()
    await checkSheet(page, info, `${theme}-name-error`)
    await nameInput(page).fill('이름이 아주 긴 동네 빵집 '.repeat(8).trim())
    await checkSheet(page, info, `${theme}-long-name`)
    await set(page, { draft: { ...DRAFT, address: ADDRESS, name: '동네 빵집', source: 'search' }, activeMap: { id: 3, name: '주말마다 천천히 걸어 다니는 산책 지도' } })
    await expect(card(page).getByText(ADDRESS)).toBeVisible()
    await checkSheet(page, info, `${theme}-long-address`)
    await card(page).getByLabel('저장할 곳').selectOption('11')
    await expect(card(page).getByLabel('날짜')).toHaveValue('2026-10-03')
    await checkSheet(page, info, `${theme}-trip`)
    await set(page, { error: '저장하지 못했습니다. 네트워크 연결을 확인한 뒤 다시 시도해 주세요.' })
    await expect(card(page).getByRole('alert')).toBeVisible()
    await checkSheet(page, info, `${theme}-error`)
    await set(page, { error: '', saving: true })
    await expect(card(page).getByRole('button', { name: '저장 중…' })).toBeDisabled()
    await checkSheet(page, info, `${theme}-saving`)
  })

  test(`추가 메뉴 두 단계가 읽히고 버튼 바로 아래에 열린다 (${theme})`, async ({ page }, info) => {
    await mount(page, { theme, show: '' })
    const opener = page.getByRole('button', { name: '추가 열기' })
    await opener.click()
    const menu = page.getByRole('group', { name: '추가 메뉴' })
    await expect(menu.locator('.map-add-menu__item')).toHaveCount(3)
    for (const [title, help] of [['장소', '지도에서 고르거나 검색'], ['사진', '사진 위치로 기록'], ['경로', '선 그리기·GPX']]) {
      const item = menu.getByRole('button', { name: title, exact: true })
      await expect(item).toHaveAccessibleDescription(help)
      expect((await item.boundingBox()).height).toBeGreaterThanOrEqual(44)
    }
    await expect(menu.getByRole('button', { name: '장소', exact: true })).toBeFocused()
    const [button, box] = [await opener.boundingBox(), await menu.boundingBox()]
    expect(box.y - (button.y + button.height)).toBeGreaterThanOrEqual(0)
    expect(box.y - (button.y + button.height)).toBeLessThanOrEqual(8)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width)
    expect(await lowContrast(menu)).toEqual([])
    await page.screenshot({ path: info.outputPath(`${theme}-menu-1.png`) })
    await menu.getByRole('button', { name: '사진', exact: true }).click()
    await expect(menu.getByLabel('어디에 넣을까요?')).toBeFocused()
    await menu.getByLabel('어디에 넣을까요?').selectOption('12')
    for (const control of await menu.locator('button, select').all()) expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44)
    expect(await lowContrast(menu)).toEqual([])
    await page.screenshot({ path: info.outputPath(`${theme}-menu-2.png`) })
  })

  test(`전체 화면(role=dialog) 안에서도 글자가 읽힌다 (${theme})`, async ({ page }) => {
    await mount(page, { theme, fullscreen: true, draft: { address: ADDRESS }, card: { activeMap: { id: 3, name: '주말 산책' }, error: '저장하지 못했습니다.' } })
    expect(await lowContrast(card(page))).toEqual([])
    await card(page).getByLabel('저장할 곳').selectOption('11')
    expect(await lowContrast(card(page))).toEqual([])
    await page.getByRole('button', { name: '추가 열기' }).click()
    const menu = page.getByRole('group', { name: '추가 메뉴' })
    expect(await lowContrast(menu)).toEqual([])
    await menu.getByRole('button', { name: '경로', exact: true }).click()
    expect(await lowContrast(menu)).toEqual([])
  })
}

test('이름만으로 Enter 저장하고, 지도에 담기 선택을 함께 보낸다', async ({ page }) => {
  await mount(page, { card: { activeMap: { id: 3, name: '주말 산책' } } })
  await nameInput(page).press('Enter')
  await expect(card(page).getByText('이름을 입력해 주세요.')).toBeVisible()
  await expect(nameInput(page)).toHaveAttribute('aria-invalid', 'true')
  expect(await events(page, 'save')).toEqual([])
  await nameInput(page).fill('  동네 빵집 ')
  await expect(card(page).getByText('이름을 입력해 주세요.')).toHaveCount(0)
  // 한글 조합 중 Enter는 양식 제출을 막는다.
  expect(await nameInput(page).evaluate(input => !input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })))).toBe(true)
  await nameInput(page).press('Enter')
  const linked = card(page).getByLabel('‘주말 산책’ 지도에도 담기')
  await expect(linked).toBeChecked()
  await linked.uncheck()
  await card(page).getByRole('button', { name: '저장', exact: true }).click()
  await card(page).getByRole('button', { name: '자세히', exact: true }).click()
  expect(await events(page, 'save')).toEqual([
    { name: '동네 빵집', planId: null, date: null, linkToMap: true },
    { name: '동네 빵집', planId: null, date: null, linkToMap: false },
  ])
  expect(await events(page, 'details')).toEqual([{ name: '동네 빵집', planId: null, date: null, linkToMap: false }])
  expect((await events(page, 'name')).at(-1)).toBe('  동네 빵집 ')
})

test('여행을 고르면 날짜가 나오고 새 여행 만들기는 선택을 바꾸지 않는다', async ({ page }) => {
  await mount(page, { card: { activeMap: { id: 3, name: '주말 산책' } } })
  const where = card(page).getByLabel('저장할 곳')
  await expect(where.locator('option')).toHaveText(['내 장소', PLANS[0].name, PLANS[1].name, '＋ 새 여행 만들기'])
  await expect(card(page).getByLabel('날짜')).toHaveCount(0)
  await where.selectOption('11')
  await expect(card(page).getByRole('checkbox')).toHaveCount(0)
  await card(page).getByRole('button', { name: '저장 후 자세히' }).click()
  expect(await events(page, 'details')).toEqual([])
  await nameInput(page).fill('숙소')
  await card(page).getByLabel('날짜').fill('')
  await nameInput(page).press('Enter')
  await expect(card(page).getByText('날짜를 선택해 주세요.')).toBeVisible()
  expect(await events(page, 'save')).toEqual([])
  await card(page).getByLabel('날짜').fill('2026-10-05')
  await nameInput(page).press('Enter')
  await card(page).getByRole('button', { name: '저장 후 자세히' }).click()
  const expected = { name: '숙소', planId: 11, date: '2026-10-05', linkToMap: false }
  expect(await events(page, 'save')).toEqual([expected])
  expect(await events(page, 'details')).toEqual([expected])
  await where.selectOption('new')
  await expect(where).toHaveValue('11')
  expect(await events(page, 'create-trip')).toEqual([null])
  // 새로 만든 여행은 호출한 쪽이 목록과 기본값으로 알려 준다.
  await set(page, { plans: [...PLANS, { id: 13, name: '새 여행', startDate: null, endDate: null }], defaultPlanId: 13 })
  await expect(where).toHaveValue('13')
  await expect(card(page).getByLabel('날짜')).not.toHaveValue('')
  await expect(nameInput(page)).toHaveValue('숙소')
})

test('저장 중에는 다시 보내거나 닫을 수 없고, 오류 뒤에도 입력이 남는다', async ({ page }) => {
  await mount(page)
  await nameInput(page).fill('빵집')
  await set(page, { saving: true })
  await nameInput(page).press('Enter')
  await page.keyboard.press('Escape')
  await expect(card(page).getByRole('button', { name: '닫기' })).toBeDisabled()
  await expect(card(page).getByLabel('저장할 곳')).toBeDisabled()
  await expect(nameInput(page)).toHaveAttribute('readonly', '')
  expect(await page.evaluate(() => window.cardRef.value.requestClose())).toBe(false)
  expect(await events(page, 'save')).toEqual([])
  expect(await events(page, 'close')).toEqual([])
  await set(page, { saving: false, error: '저장하지 못했습니다.' })
  await expect(card(page).getByRole('alert')).toHaveText('저장하지 못했습니다.')
  await expect(nameInput(page)).toHaveValue('빵집')
  await nameInput(page).press('Enter')
  expect(await events(page, 'save')).toHaveLength(1)
})

test('직접 입력한 이름이 있을 때만 닫기 전에 묻고, 핀을 옮겨도 입력이 남는다', async ({ page }) => {
  await mount(page, { draft: { name: '검색한 곳', source: 'search' } })
  const asked = []
  let accept = false
  page.on('dialog', dialog => { asked.push(dialog.message()); return accept ? dialog.accept() : dialog.dismiss() })
  // 검색이 채운 이름 그대로면 묻지 않는다.
  await card(page).getByRole('button', { name: '닫기' }).click()
  await expect(card(page)).toHaveCount(0)
  expect(asked).toEqual([])
  await set(page, { show: 'card', draft: { ...DRAFT } })
  await expect(nameInput(page)).toHaveValue('')
  await nameInput(page).fill('내가 쓴 이름')
  await set(page, { draft: { ...DRAFT, latitude: 37.6 } })
  await expect(nameInput(page)).toHaveValue('내가 쓴 이름')
  await nameInput(page).press('Escape')
  await expect.poll(() => asked).toEqual(['작성 중인 장소를 지울까요?'])
  await expect(nameInput(page)).toHaveValue('내가 쓴 이름')
  accept = true
  await card(page).getByRole('button', { name: '닫기' }).click()
  await expect(card(page)).toHaveCount(0)
  expect(await events(page, 'close')).toHaveLength(2)
})

test('초점은 데스크톱에서 이름 입력, 휴대폰에서는 지도 탭이면 옮기지 않는다', async ({ page }, info) => {
  await mount(page, { show: '' })
  const opener = page.locator('#fixture-opener')
  await opener.focus()
  await set(page, { show: 'card' })
  if (isPhone(info)) {
    await expect(card(page)).toBeVisible()
    await expect(opener).toBeFocused()
    await set(page, { show: '' })
    await set(page, { show: 'card', draft: { ...DRAFT, source: 'center' } })
    await expect(card(page).getByRole('heading', { name: '새 장소' })).toBeFocused()
  } else {
    await expect(nameInput(page)).toBeFocused()
  }
  // 닫으면 연 버튼으로 돌아간다.
  await card(page).getByRole('button', { name: '닫기' }).click()
  await expect(opener).toBeFocused()
})

test('메뉴의 선택은 저장할 곳을 함께 보내고 사진은 계속에서 파일 선택창을 연다', async ({ page }) => {
  await mount(page, { show: '', card: { defaultPlanId: 11 } })
  const opener = page.getByRole('button', { name: '추가 열기' })
  const menu = page.getByRole('group', { name: '추가 메뉴' })
  await expect(page.locator('[data-map-photo-input]')).toHaveCount(1)

  await opener.click()
  await menu.getByRole('button', { name: '장소', exact: true }).click()
  await expect(menu).toBeHidden()
  expect(await events(page, 'place')).toEqual([null])

  await opener.click()
  await menu.getByRole('button', { name: '경로', exact: true }).click()
  const where = menu.getByLabel('어디에 넣을까요?')
  await expect(where).toHaveValue('11')
  await expect(where.locator('option').first()).toHaveText('내 경로')
  await where.selectOption('')
  await menu.getByRole('button', { name: '계속' }).click()
  expect(await events(page, 'route')).toEqual([{ planId: null }])

  await opener.click()
  await menu.getByRole('button', { name: '사진', exact: true }).click()
  await expect(where.locator('option').first()).toHaveText('내 장소')
  const chooser = page.waitForEvent('filechooser')
  await menu.getByRole('button', { name: '계속' }).click()
  await expect(menu).toBeVisible()
  await (await chooser).setFiles([{ name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('a') }])
  await expect(menu).toBeHidden()
  expect(await events(page, 'photos')).toEqual([{ planId: 11, files: ['a.jpg'] }])

  await opener.click()
  await menu.getByRole('button', { name: '경로', exact: true }).click()
  await where.selectOption('new')
  await menu.getByRole('button', { name: '계속' }).click()
  expect(await events(page, 'create-trip')).toEqual([null])
  await expect(menu).toBeHidden()
})

test('Esc는 메뉴를 먼저 닫고 연 버튼으로 돌아간 뒤 카드를 닫는다', async ({ page }) => {
  await mount(page)
  const opener = page.getByRole('button', { name: '추가 열기' })
  await opener.click()
  const menu = page.getByRole('group', { name: '추가 메뉴' })
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(opener).toBeFocused()
  await expect(card(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)
})

test('시트 높이를 지도에 알리고, 닫으면 지운다', async ({ page }, info) => {
  await mount(page, { show: 'list' })
  const map = page.locator('#quick-fixture .unified-map')
  const sheet = page.getByRole('region', { name: '목록' })
  const height = () => map.evaluate(element => element.style.getPropertyValue('--map-sheet-height'))
  const box = await sheet.boundingBox()
  await expect.poll(height).toBe(`${Math.round(box.height)}px`)
  const attribution = page.locator('#quick-fixture .leaflet-control-attribution')
  const credit = await attribution.boundingBox()
  if (isPhone(info)) {
    expect(box.height).toBeLessThanOrEqual(page.viewportSize().height * .55 + 1)
    expect(credit.y + credit.height).toBeLessThanOrEqual(box.y + .5)
  } else {
    expect(box.width).toBe(360)
    expect(box.x + box.width).toBeLessThan(credit.x)
  }
  // 안쪽만 스크롤하고 바닥 버튼은 남는다.
  expect(await sheet.locator('.map-sheet__body').evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
  await expect(sheet.getByRole('button', { name: '바닥 버튼' })).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath('list-sheet.png') })
  await set(page, { show: 'card' })
  await expect.poll(async () => Number.parseInt(await height(), 10)).toBe(Math.round((await card(page).boundingBox()).height))
  await set(page, { show: '' })
  await expect.poll(height).toBe('')
  const rest = await attribution.boundingBox()
  const bounds = await map.boundingBox()
  expect(Math.round(rest.y + rest.height)).toBe(Math.round(bounds.y + bounds.height))
})

test('내 장소를 고른 뒤에는 여행 목록이 다시 와도 저장할 곳이 바뀌지 않는다', async ({ page }) => {
  await mount(page, { card: { defaultPlanId: 11 } })
  const target = card(page).getByLabel('저장할 곳')
  await expect(target).toHaveValue('11')
  await target.selectOption('')
  await set(page, { plans: PLANS.map(plan => ({ ...plan })) })
  await expect(target).toHaveValue('')
  // 새로 만든 여행은 그대로 고른다.
  await set(page, { plans: [...PLANS, { id: 13, name: '새 여행', startDate: null, endDate: null }], defaultPlanId: 13 })
  await expect(target).toHaveValue('13')
})
