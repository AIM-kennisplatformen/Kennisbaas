import { expect, type Locator, type Page } from '@playwright/test'
import { When, test } from '../fixtures/test'
import { getViewport } from '../support/react-flow-helpers'
import type { GraphPage } from '../fixtures/graph-page'

When('I demonstrate the requested manual topics', async ({ page, graphPage }) => {
  const chapters: Record<string, number[]> = JSON.parse(process.env.HELP_VIDEO_TIMES!)
  const article = chapters['find-box'] || chapters['wiki-format'] || chapters['screen-map']
  test.setTimeout(60000 + Object.keys(chapters).length * 80000)
  // Give the isolated demo a short article without links to cards removed below.
  const closePanel = graphPage.detailPanel.getByRole('button', { name: 'Close panel' })
  if (article) {
    await graphPage.clickNodeByLabel('Luna Rivers')
    const editor = graphPage.detailPanel.locator('[contenteditable=true]').first()
    await expect(editor).toContainText('Luna Rivers emerged')
    await editor.fill('Luna Rivers plays guitar in The Neon Collective. She met Aria Chen at a jazz festival. Together they recorded their first album in Nashville.')
    await editor.press('ControlOrMeta+A')
    await page.getByTestId('wiki-heading-dropdown').selectOption('paragraph')
    await expect(editor.locator('p')).toContainText('Luna Rivers plays guitar')
    await closePanel.click()
    await expect(graphPage.detailPanel).toBeHidden()
  }
  for (const [index, [topic, times]] of Object.entries(chapters).entries()) {
    if (index || article) {
      await page.reload()
      await graphPage.waitForGraphLoaded()
    }
    await record(page, graphPage, topic, times)
    if (await graphPage.detailPanel.isVisible()) {
      await closePanel.click()
      await expect(graphPage.detailPanel).toBeHidden()
    }
  }
})

async function record(page: Page, graphPage: GraphPage, topic: string, times: number[]) {
  const [, press, touch, release] = times
  const end = times.at(-1)!
  const welcome = topic === 'screen-map'
  const filter = topic === 'find-show-only'
  const search = filter || topic === 'find-box'
  const wiki = topic === 'wiki-format'
  const copy = topic === 'concept-copy-paste'
  const row = topic === 'layout-rows-columns'
  const undo = topic === 'undo'
  const titles = welcome ? ['Luna Rivers', 'Guitar', 'The Neon Collective', 'Max Thunder', 'Drums']
    : filter
    ? ['The Neon Collective', 'Crimson Echo', 'Stellar Drift', 'The Midnight Society', 'Luna Rivers', 'Aria Chen', 'Max Thunder']
    : copy ? ['Luna Rivers', 'Aria Chen'] : ['Luna Rivers', 'Aria Chen', 'Max Thunder']
  const positions = welcome ? [[549, 165], [177, 165], [894, 165], [894, 418], [549, 418]]
    : filter ? [[383, 92], [857, 92], [383, 325], [857, 325], [620, 49], [620, 206], [620, 363]]
    : copy ? [[337, 247], [744, 247]]
    : row ? [[485, 398], [676, 521], [983, 366]]
    : undo ? [[422, 376], [725, 384], [981, 465]]
    : wiki ? [[790, 195], [359, 115], [377, 334]]
    : search ? [[546, 96], [389, 357], [605, 357]]
    : topic === 'relation-connect' ? [[288, 245], [790, 245], [548, 425]]
    : [[269, 225], [548, 352], [827, 225]]
  if (search || wiki || welcome) await page.addStyleTag({ content: '[data-testid=identity-panel]{visibility:hidden}' })
  const ids = await Promise.all(titles.map(title => graphPage.resolveNodeUuidByTitle(title)))
  await page.evaluate(async () => { await document.fonts.ready })
  await graphPage.waitForViewportStable()
  await page.mouse.move(640, 360)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -12000)
  await expect.poll(async () => (await getViewport(page)).zoom).toBeCloseTo(2)
  await page.mouse.wheel(0, 300)
  await page.keyboard.up('Control')
  await expect.poll(async () => (await getViewport(page)).zoom).toBeCloseTo(1.32)
  await graphPage.waitForViewportStable()

  await graphPage.graphCanvas.evaluate((canvas, { ids, positions, welcome }) => {
    const viewport = canvas.querySelector('.react-flow__viewport')!
    const inverse = new DOMMatrix(getComputedStyle(viewport).transform).inverse()
    // @ts-expect-error - exposed by the editor for the graph fixtures
    const doc = window.ydoc
    const entities = doc.getMap('entities')
    doc.transact(() => {
      const edges = doc.getMap('edges')
      for (const [id, edge] of edges) {
        if (!welcome || !ids.includes(edge.get('source_concept_uuid')) || !ids.includes(edge.get('target_concept_uuid'))) edges.delete(id)
      }
      for (const id of entities.keys()) {
        const pos = positions[ids.indexOf(id)]
        if (!pos && !welcome) {
          entities.delete(id)
          continue
        }
        // Park later lessons below the map so opening Luna keeps her row at the top.
        const { x, y } = inverse.transformPoint({ x: pos?.[0] ?? -1200, y: pos?.[1] ?? 1200 })
        window.graphRecords.setGraphPosition(entities.get(id), { x, y })
      }
    })
  }, { ids, positions, welcome })
  if (!welcome) await expect(graphPage.getNodes()).toHaveCount(titles.length)
  await graphPage.waitForViewportStable()
  await expect(page.getByTestId('collaboration-status')).toHaveText(/^(Saved|Current changes)/)
  const cards = ids.map(id => graphPage.getNodeById(id))
  for (const [i, card] of cards.entries()) {
    await expect.poll(async () => {
      const rect = await card.boundingBox()
      return rect && [Math.round(rect.x), Math.round(rect.y)]
    }).toEqual(positions[i])
  }
  const first = (await cards[0].boundingBox())!
  const second = (await cards[1].boundingBox())!
  expect(first.width).toBeLessThan(200)
  const start = { x: first.x - 50, y: first.y - 50 }
  const edge = { x: second.x + 2, y: second.y + second.height + 15 }
  if (topic === 'select') await expect(page.evaluate(({ x, y }) =>
    document.elementFromPoint(x, y)?.classList.contains('react-flow__pane'), start)).resolves.toBe(true)
  const selected = () => page.locator('.react-flow__node.selected')
    .evaluateAll(nodes => nodes.map(n => n.getAttribute('data-id')).sort())
  if (copy) {
    await graphPage.dragHandleToHandle(cards[0], 'right', cards[1], 'target-left')
    const label = page.getByTestId('inline-edge-label-input')
    await expect(label).toBeFocused()
    await label.fill('plays with')
    await label.press('Enter')
    await expect(label).toBeHidden()
  }
  const count = topic === 'key-shift-click' ? 1 : copy || row || topic === 'move-together' ? 2 : 0
  for (const card of cards.slice(0, count)) await card.click({ modifiers: ['Shift'] })
  await expect.poll(selected).toEqual(ids.slice(0, count).sort())
  // The black leader and the bottom-left marker are both outside the final edit.
  await page.evaluate(selection => {
    const layer = document.createElement('div')
    layer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;background:black'
    layer.innerHTML = `<i style="position:absolute;bottom:0;width:32px;height:32px;background:black"></i>
      <div style="position:absolute;filter:drop-shadow(0 2px 2px #24211e55)">
        <svg width="32" height="40" viewBox="0 0 32 40">
          <path d="M2 2 L28 22 L17 23 L23 35 L16 38 L10 25 L2 33 Z"
            fill="#24211e" stroke="#fbf8f3" stroke-width="2" stroke-linejoin="round"/>
        </svg>
        <b style="position:absolute;left:-6px;top:-6px;width:13px;height:13px;border-radius:50%;border:2px solid #fbf8f3;background:#24211e;opacity:0"></b>
      </div>`
    document.body.append(layer)
    const cursor = layer.querySelector('div')!
    const dot = layer.querySelector('b')!
    const signal = layer.querySelector('i')!
    window.addEventListener('pointermove', e => {
      cursor.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)'
    }, true)
    window.addEventListener('pointerdown', () => {
      if (selection) signal.style.background = 'black'
      dot.style.opacity = '1'
      dot.animate([{ boxShadow: '0 0 0 0 #24211eaa' }, { boxShadow: '0 0 0 22px #24211e00' }], 260)
    }, true)
    window.addEventListener('pointerup', () => {
      signal.style.background = 'white'
      dot.style.opacity = '0'
    }, true)
    const key = document.createElement('kbd')
    key.style.cssText = 'position:absolute;top:177px;left:595px;padding:5px 16px;border:1px solid #ddd2bf;border-bottom-width:3px;border-radius:9px;color:#292524;background:#fbf8f3;font:600 18px Overpass;opacity:0;transition:opacity .15s'
    layer.append(key)
    window.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && /^[cv]$/i.test(event.key)) {
        const letter = event.key.toUpperCase()
        key.style.left = '555px'
        key.textContent = 'Ctrl+' + letter + '   /   ⌘' + letter
        key.style.opacity = '1'
        setTimeout(() => key.style.opacity = '0', 2800)
        return
      }
      if (event.key !== 'Escape' && event.key !== 'Shift') return
      if (event.key === 'Escape') Object.assign(key.style, { left: '446px', top: '239px' })
      key.textContent = event.key === 'Escape' ? 'Esc' : 'Shift'
      key.style.opacity = '1'
    }, true)
    window.addEventListener('keyup', event => {
      if (event.key === 'Escape' || event.key === 'Shift') setTimeout(() => key.style.opacity = '0', event.key === 'Escape' ? 1100 : 0)
    }, true)
    layer.id = 'video-leader'
  }, topic === 'select')
  const origin = row || undo ? { x: 372, y: 514 } : { x: 245, y: 425 }
  await page.mouse.move(origin.x, origin.y)
  await page.waitForTimeout(800)
  await page.locator('#video-leader').evaluate(layer => {
    layer.style.background = 'transparent'
    layer.querySelector('i')!.style.background = 'white'
  })
  const begin = performance.now()
  const elapsed = () => (performance.now() - begin) / 1000
  async function at(time: number) {
    await page.waitForTimeout(Math.max(0, (time - elapsed()) * 1000))
    if (elapsed() > time + 0.2) throw Error('Recording fell behind at ' + time)
  }
  type Point = { x: number, y: number }
  async function glide(from: Point, to: Point, until: number, curve = 0) {
    const since = elapsed()
    if (since >= until) throw Error('Missed cursor movement')
    for (;;) {
      const t = Math.min(1, (elapsed() - since) / (until - since))
      const p = t * t * (3 - 2 * t)
      await page.mouse.move(from.x + (to.x - from.x) * p + curve * Math.sin(Math.PI * p),
        from.y + (to.y - from.y) * p)
      if (t === 1) break
      await page.waitForTimeout(8)
    }
  }
  async function center(locator: Locator) {
    await expect(locator).toBeVisible()
    const { x, y, width, height } = (await locator.boundingBox())!
    return { x: x + width / 2, y: y + height / 2 }
  }
  let pointer = origin
  async function click(locator: Locator, time: number) {
    const target = await center(locator)
    await glide(pointer, target, time - 0.24, 10)
    await at(time)
    await page.mouse.click(target.x, target.y, { delay: 90 })
    pointer = target
  }
  console.log('Opname', topic)
  await at(0.6)
  if (welcome) {
    const [, subject, arrows, article, drag, name, find, help] = times
    await expect(page.locator('.react-flow__edge')).toHaveCount(4)
    const luna = await center(cards[0])
    await at(subject + 0.4)
    await glide(origin, luna, arrows - 1)
    await at(arrows + 0.4)
    pointer = await center(cards[2])
    await glide(luna, pointer, arrows + 3, -12)
    await at(article - 1.2)
    await click(cards[0], article + 0.7)
    await expect(graphPage.detailPanel).toContainText('Luna Rivers plays guitar')
    await at(article + 2.3)
    await click(graphPage.detailPanel.getByRole('button', { name: 'Close panel' }), drag - 0.45)
    await expect(graphPage.detailPanel).toBeHidden()
    await graphPage.waitForViewportStable()
    const from = await center(graphPage.getSourceHandle(cards[0], 'bottom'))
    expect(from.y).toBeLessThan(150)
    await glide(pointer, from, drag + 1.9)
    await at(drag + 2.35)
    await page.mouse.down()
    pointer = { x: 644, y: 336 }
    await glide(from, pointer, drag + 4.5, -20)
    await page.mouse.up()
    await click(page.getByTestId('tsm-type-song'), name + 0.8)
    const label = page.getByTestId('inline-edge-label-input')
    await expect(label).toBeFocused()
    await at(name + 1.3)
    await label.pressSequentially('wrote', { delay: 115 })
    await label.press('Tab')
    const title = page.getByRole('textbox', { name: /Rename/ })
    await expect(title).toBeFocused()
    await at(name + 2.8)
    await title.pressSequentially('Blue Sky', { delay: 125 })
    await title.press('Enter')
    await expect(graphPage.getNodeByLabel('Blue Sky')).toBeVisible()
    await expect(page.locator('.react-flow__edge')).toHaveCount(5)
    await at(find - 1)
    await click(graphPage.searchHandle, find + 0.7)
    await expect(graphPage.searchInput).toBeFocused()
    await at(find + 1.1)
    await page.keyboard.type('Blue', { delay: 160 })
    if (await graphPage.searchInput.getAttribute('aria-expanded') === 'true') await page.keyboard.press('Escape')
    await click(graphPage.getConceptSuggestion('Blue Sky'), find + 3.5)
    await expect(graphPage.detailPanel).toContainText('Blue Sky')
    await at(help - 1.2)
    await glide(pointer, await center(page.getByTestId('help-button')), help + 2.1, 36)
    await expect(page.getByRole('tooltip')).toContainText('Help and manual')
    await at(end + 0.3)
    return
  }
  if (copy) {
    const source = { x: 511, y: 361 }
    const target = { x: 666, y: 475 }
    await glide(origin, source, 2.6, -12)
    await at(press + 1.1)
    await page.keyboard.press('ControlOrMeta+c')
    await at(touch + 0.25)
    await glide(source, target, touch + 2.5, 35)
    await at(release + 1.25)
    await page.keyboard.press('ControlOrMeta+v')
    await expect(graphPage.getNodes()).toHaveCount(4)
    await expect(page.locator('.react-flow__edge')).toHaveCount(2)
    for (const title of titles) await expect(graphPage.getNodeByLabel(title + ' (copy)')).toHaveClass(/\bselected\b/)
    await glide(target, { x: 547, y: 567 }, release + 3.3)
    await at(end + 0.3)
    return
  }
  if (row) {
    pointer = { x: 605, y: 510 }
    await glide(origin, pointer, 2.5)
    await at(press)
    await click(page.getByLabel('Selection layout', { exact: true }), press + 2.2)
    await at(touch)
    await click(page.getByRole('menuitem', { name: 'Make row', exact: true }), touch + 2.25)
    await expect.poll(async () => Math.round((await cards[1].boundingBox())!.y)).toBe(positions[0][1])
    await expect.poll(selected).toEqual(ids.slice(0, 2).sort())
    await glide(pointer, { x: 873, y: 562 }, release + 1)
    const last = (await cards[2].boundingBox())!
    expect([Math.round(last.x), Math.round(last.y)]).toEqual(positions[2])
    await at(end + 0.3)
    return
  }
  if (undo) {
    const card = await center(cards[0])
    const to = { x: card.x + 120, y: card.y + 140 }
    await glide(origin, card, 1.35)
    await page.mouse.down()
    await glide(card, to, 3.05)
    await page.mouse.up()
    expect((await cards[0].boundingBox())!.y).toBeGreaterThan(first.y + 120)
    const button = page.getByTestId('undo-button')
    await expect(button).toHaveAttribute('aria-label', /Undo move/)
    const target = await center(button)
    await at(press + 0.2)
    await glide(to, target, press + 2.25, 18)
    await at(touch + 1.5)
    await page.mouse.click(target.x, target.y, { delay: 90 })
    await expect.poll(async () => {
      const rect = (await cards[0].boundingBox())!
      return [Math.round(rect.x), Math.round(rect.y)]
    }).toEqual(positions[0])
    await glide(target, to, release + 0.4)
    await at(end + 0.3)
    return
  }
  if (search) {
    await click(graphPage.searchHandle, 2)
    await expect(graphPage.searchInput).toBeFocused()
    await at(2.45)
    await glide(pointer, { x: 301, y: 145 }, press, -45)
    pointer = { x: 301, y: 145 }
    if (filter) {
      // Match the pauses in both narrations, including the space before “a”.
      const step = touch - press
      for (const [fraction, text] of [[0.12, 'is'], [0.27, ' '], [0.38, 'a'], [0.55, ':'], [0.67, 'band']] as const) {
        await at(press + fraction * step)
        await page.keyboard.type(text, { delay: 160 })
      }
      await expect(graphPage.searchInput).toHaveValue('is a:band')
      await at(press + 0.88 * step)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('heading', { name: '4 matches:' })).toBeVisible()
      await at(touch - 0.6)
      await click(page.getByRole('button', { name: 'Filter', exact: true }), touch + 1.1)
      await expect(graphPage.filterCount).toContainText('4 of 7')
      for (const [i, card] of cards.entries()) await expect(card).toBeVisible({ visible: i < 4 })
      await at(release + 0.25)
      await page.keyboard.press('Escape')
      await click(graphPage.filterRow.getByRole('button', { name: 'Clear', exact: true }), release + 1.85)
      await expect(graphPage.filterRow).toBeHidden()
      for (const card of cards) await expect(card).toBeVisible()
    } else {
      await at(press + 0.4)
      await page.keyboard.type('Luna', { delay: 200 })
      if (await graphPage.searchInput.getAttribute('aria-expanded') === 'true') await page.keyboard.press('Escape')
      await at(touch - 0.6)
      await click(graphPage.getConceptSuggestion('Luna Rivers'), touch + 1.2)
      await expect(graphPage.detailPanel).toHaveAttribute('data-node-id', ids[0])
    }
    await glide(pointer, filter ? { x: 345, y: 135 } : { x: 487, y: 259 }, elapsed() + 1.3)
    await at(end + 0.3)
    return
  }
  if (topic === 'key-shift-click') {
    await glide(origin, { x: first.x + 60, y: first.y + 56 }, 2)
    pointer = { x: first.x + 60, y: first.y + 56 }
    await at(press + 0.3)
    await page.keyboard.down('Shift')
    await click(cards[1], press + 2.4)
    await expect.poll(selected).toEqual(ids.slice(0, 2).sort())
    await at(touch + 1.9)
    await page.mouse.click(pointer.x, pointer.y, { delay: 100 })
    await expect.poll(selected).toEqual([ids[0]])
    await at(release - 0.6)
    await page.keyboard.up('Shift')
    await glide(pointer, { x: 495, y: 465 }, release + 1.1)
    await at(end + 0.3)
    return
  }
  if (topic === 'move-together' || topic === 'relation-connect') {
    const move = topic === 'move-together'
    const card = await center(cards[0])
    await glide(origin, card, 2.5)
    await at(press)
    const from = move ? card : await center(graphPage.getSourceHandle(cards[0], 'right'))
    if (!move) await glide(card, from, press + 1.4)
    await at(press + 1.9)
    await page.mouse.down()
    await at(touch)
    const to = move ? { x: from.x + 183, y: from.y + 67 } : await center(graphPage.getTargetHandle(cards[1], 'target-left'))
    await glide(from, to, touch + 2.6, 8)
    await at(touch + 3)
    await page.mouse.up()
    if (move) {
      const moved = (await cards[0].boundingBox())!
      const dx = moved.x - first.x
      const dy = moved.y - first.y
      expect(dx).toBeGreaterThan(175)
      expect(dy).toBeGreaterThan(60)
      const next = (await cards[1].boundingBox())!
      expect(next.x - second.x).toBeCloseTo(dx, 0)
      expect(next.y - second.y).toBeCloseTo(dy, 0)
      const last = (await cards[2].boundingBox())!
      expect([Math.round(last.x), Math.round(last.y)]).toEqual(positions[2])
    } else {
      await expect(page.locator('.react-flow__edge')).toHaveCount(1)
      const label = page.getByTestId('inline-edge-label-input')
      await expect(label).toBeFocused()
      await at(release + 0.3)
      await label.pressSequentially('plays with', { delay: 110 })
      await label.press('Enter')
      await expect(label).toBeHidden()
      await expect(graphPage.detailPanel).toBeHidden()
    }
    await glide(to, { x: 476, y: 405 }, release + (move ? 0.9 : 3))
    await at(end + 0.3)
    return
  }
  if (wiki) {
    await click(cards[0], 1.6)
    const editor = graphPage.detailPanel.locator('[contenteditable=true]')
    await expect(editor).toContainText('Luna Rivers plays guitar')
    await at(press)
    const { x, y, width } = await editor.evaluate(el => {
      const start = el.querySelector('p span')!.firstChild!
      const range = document.createRange()
      range.setStart(start, 0)
      range.setEnd(start, 'Luna Rivers'.length)
      const rect = range.getBoundingClientRect()
      return { x: rect.x, y: rect.y + rect.height / 2, width: rect.width }
    })
    const until = { x: x + width, y }
    await glide(pointer, { x, y }, press + 1.6, -30)
    await page.mouse.down()
    await glide({ x, y }, until, press + 3)
    await page.mouse.up()
    pointer = until
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('Luna Rivers')
    await at(touch + 0.25)
    await click(page.getByRole('button', { name: 'Bold', exact: true }), touch + 1.7)
    await expect(editor.locator('strong, b').first()).toHaveText('Luna Rivers')
    await glide(pointer, { x: 477, y: 116 }, release)
    await page.mouse.click(477, 116)
    await at(end + 0.3)
    return
  }
  if (topic !== 'select') throw Error(topic)
  await glide(origin, start, press - 0.6, -19)
  await at(press)
  await page.mouse.down()
  await at(press + 0.45)
  const near = { x: edge.x - 38, y: edge.y - 24 }
  await glide(start, near, touch - 0.9)
  const box = page.locator('.react-flow__selection')
  await expect(box).toBeVisible()
  await expect.poll(selected).toEqual([ids[0]])
  await glide(near, edge, touch + 0.5)
  await expect.poll(selected).toEqual(ids.slice(0, 2).sort())
  await expect(box).toBeVisible()
  await at(release + 0.45)
  await page.mouse.up()
  await expect(box).toBeHidden()
  await expect.poll(selected).toEqual(ids.slice(0, 2).sort())
  await at(release + 1.2)
  await glide(edge, { x: 434, y: 455 }, release + 2.6, 12)
  await at(end + 0.3)
}
