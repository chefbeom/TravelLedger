import { expect } from '@playwright/test'

// Compare rendered text against its composited solid background, including transparent ancestors.
export async function expectTextContrast(locator, minimum = 4.5) {
  const result = await locator.evaluate((element) => {
    const parse = value => (value.match(/[\d.]+/g) || []).map(Number)
    const blend = (front, back) => {
      const alpha = front[3] ?? 1
      return front.slice(0, 3).map((channel, index) => channel * alpha + back[index] * (1 - alpha))
    }
    const backgrounds = []
    for (let node = element; node; node = node.parentElement) {
      const color = parse(getComputedStyle(node).backgroundColor)
      if (color.length >= 3 && (color[3] ?? 1) > 0) backgrounds.push(color)
    }
    let background = [255, 255, 255]
    for (const color of backgrounds.reverse()) background = blend(color, background)
    const style = getComputedStyle(element)
    const foreground = blend(parse(style.webkitTextFillColor || style.color), background)
    const luminance = rgb => rgb.reduce((sum, channel, index) => {
      const n = channel / 255
      return sum + [0.2126, 0.7152, 0.0722][index] * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
    }, 0)
    const a = luminance(foreground)
    const b = luminance(background)
    return { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), text: element.textContent?.trim(), foreground, background }
  })
  expect(result.ratio, JSON.stringify(result)).toBeGreaterThanOrEqual(minimum)
}
