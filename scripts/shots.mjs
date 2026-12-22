import { chromium } from 'playwright'
import fs from 'node:fs'

const out = '/opt/cursor/artifacts'
fs.mkdirSync(out, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
page.setDefaultTimeout(20000)
page.on('pageerror', (error) => console.error('PAGE', error.message))

async function shot(name) {
  await page.mouse.move(0, 0)
  await page.evaluate(async () => {
    const pending = document.getAnimations().map((animation) => animation.finished.catch(() => undefined))
    await Promise.all(pending)
  })
  await page.screenshot({ path: `${out}/${name}.png`, animations: 'disabled' })
  console.log('saved', name)
}

await page.goto('http://127.0.0.1:8787/login')
await page.getByRole('button', { name: /Sofia Laurent/ }).click()
await page.getByText('Adult Drill').waitFor()
await shot('my-week')

await page.getByRole('button', { name: /^Alerts/ }).click()
await page.getByRole('heading', { name: 'Alerts' }).waitFor()
await page.getByText('Junior Match Play moved to 4:00 PM').waitFor()
await shot('alerts')

await page.getByRole('button', { name: 'Settings' }).click()
await page.getByRole('button', { name: 'Sign out' }).click()
await page.getByRole('heading', { name: 'Sign in to your week' }).waitFor()
await page.getByRole('button', { name: /Dorian Porada/ }).click()
await page.getByRole('button', { name: 'Admin', exact: true }).click()
await page.getByRole('button', { name: 'Publish Week & Notify' }).waitFor()
await page.getByText('Marcus Lee').waitFor()
await shot('admin-publish')

await page.getByRole('tab', { name: 'Send Alert' }).click()
await page.getByLabel(/^Title/).fill('Junior Match Play moved to 4:00 PM')
await page.getByLabel(/^Short note/).fill('Today’s start is 4:00 PM on Courts 5–8. Was 3:30.')
await shot('admin-alert')

await page.getByRole('button', { name: 'Settings' }).click()
await page.getByRole('button', { name: 'Sign out' }).click()
await page.getByRole('heading', { name: 'Sign in to your week' }).waitFor()
await page.getByRole('button', { name: /Sofia Laurent/ }).click()
await page.getByRole('button', { name: 'Lessons', exact: true }).click()
await page.getByText('Open · visible to members').first().waitFor()
await shot('availability')

await page.goto('http://127.0.0.1:8787/book/sofia-laurent')
await page.getByRole('button', { name: '1:00', exact: true }).click()
await page.getByRole('button', { name: 'Continue · 1:00' }).waitFor()
await shot('book-lesson')

await page.getByRole('button', { name: 'Continue · 1:00' }).click()
await page.getByLabel('Member name').fill('Sarah Mitchell')
await page.getByLabel('Email', { exact: true }).fill('sarah@example.com')
await page.getByLabel('Notes').fill('Serve & return focus')
await page.getByRole('button', { name: 'Confirm Booking' }).click()
await page.getByRole('heading', { name: "You're booked" }).waitFor()
await shot('book-confirm')
await page.getByRole('heading', { name: 'Enable Push Reminders' }).scrollIntoViewIfNeeded()
await page.waitForTimeout(200)
await shot('book-confirm-push')

await page.evaluate(() => localStorage.removeItem('occ_token'))
await page.goto('http://127.0.0.1:8787/login')
await page.getByRole('button', { name: /Dorian Porada/ }).click()
await page.getByRole('button', { name: 'Admin', exact: true }).click()
await page.getByRole('button', { name: 'Add a shift for Sofia Laurent' }).click()
await page.getByLabel('Title', { exact: true }).fill('Court hold')
await page.getByRole('button', { name: 'Add shift' }).click()
await page.getByText('R. Alvarez is already booked').waitFor()
await shot('admin-conflict')

await browser.close()
