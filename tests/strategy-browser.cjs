const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const root = process.env.TEST_URL || 'http://127.0.0.1:4192';

(async()=>{
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [], passed = [];
  page.on('pageerror', error => errors.push(error.message));
  const check = label => { passed.push(label); console.log('PASS', label); };
  async function saveStrategy(){
    const response=page.waitForResponse(value=>value.url().includes('/api/strategies/')&&value.request().method()==='PATCH');
    await page.locator('#strategy-save-edit').click();
    const saved=await response;
    assert.equal(saved.ok(),true,JSON.stringify(await saved.json()));
    await page.locator('#strategy-save-edit').waitFor({state:'hidden'});
  }


  await page.goto(root);
  await page.locator('#load-state').waitFor({ state: 'hidden' });
  await page.locator('#tab-strategy').click();
  await page.locator('#strategy-stage').waitFor({ state: 'visible' });
  assert.equal(await page.locator('[data-strategy-node="strategy-root"]').count(), 1);
  assert.equal(await page.locator('#strategy-empty').isVisible(), true);
  check('empty production tree has one strategy root');

  await page.locator('#strategy-new').click();
  await page.locator('#strategy-new-name').fill('Personal Branding');
  await page.locator('#strategy-confirm-new').click();
  await page.locator('#strategy-field-title').waitFor();
  assert.equal(await page.locator('#strategy-field-title').inputValue(), 'Personal Branding');
  await page.locator('#strategy-field-objective').fill('Một chiến lược độc lập.');
  await saveStrategy();
  await page.waitForFunction(() => [...document.querySelectorAll('#strategy-picker option')].some(option => option.textContent === 'Personal Branding'));
  assert.equal(await page.locator('#strategy-picker option').count(), 2);
  await page.locator('#strategy-picker').selectOption({ label: 'Chiến lược nội dung' });
  assert.equal(await page.locator('#strategy-empty').isVisible(), true);
  check('create and switch between independent strategies');

  await page.locator('#strategy-first-line').click();
  await page.locator('#strategy-field-title').fill('Marketing nền tảng');
  await page.locator('#strategy-field-objective').fill('Giúp người đọc hiểu gốc của Marketing.');
  await page.locator('#strategy-field-audience').fill('Người mới làm Marketing');
  await page.locator('#strategy-field-message').fill('Marketing bắt đầu từ thị trường.');
  await saveStrategy();
  await page.locator('.strategy-node-title').filter({ hasText: 'Marketing nền tảng' }).waitFor();
  await page.reload();
  await page.locator('#load-state').waitFor({ state: 'hidden' });
  await page.locator('#tab-strategy').click();
  await page.locator('.strategy-node-title').filter({ hasText: 'Marketing nền tảng' }).waitFor();
  check('create route persists after reload');

  await page.locator('.strategy-node').filter({ hasText: 'Marketing nền tảng' }).click();
  assert.equal(await page.locator('#strategy-add-subline').isVisible(), true);
  assert.equal(await page.locator('#strategy-add-child').isVisible(), true);
  await page.locator('#strategy-add-subline').click();
  await page.locator('#strategy-field-title').fill('Marketing cho người mới');
  await saveStrategy();
  const sublineNode=page.locator('.strategy-node').filter({ hasText: 'Marketing cho người mới' });
  await sublineNode.waitFor();
  assert.match(await sublineNode.locator('.strategy-node-type').textContent(), /Tuyến phụ/i);
  await sublineNode.click();
  await page.locator('#strategy-add-child').click();
  await page.locator('#strategy-field-title').fill('Market + ing');
  await page.locator('#strategy-field-audience').fill('Marketer mới vào nghề');
  await page.locator('#strategy-field-message').fill('Mọi hoạt động đều đi từ thị trường.');
  await page.locator('#strategy-field-notes').fill('Giữ nguyên cách chơi chữ Market + ing.');
  await page.locator('#strategy-field-status').selectOption('ready');
  await saveStrategy();
  await page.locator('.strategy-node-title').filter({ hasText: 'Market + ing' }).waitFor();
  assert.match(await page.locator('#strategy-crumb').textContent(), /Marketing nền tảng.*Marketing cho người mới.*Market \+ ing/);
  check('create sub-line and nested content angle with details');

  await page.locator('#strategy-add-line').click();
  await page.locator('#strategy-field-title').fill('Chuyện đi làm');
  await saveStrategy();
  const secondLine = page.locator('.strategy-node').filter({ hasText: 'Chuyện đi làm' });
  await secondLine.waitFor();
  await page.locator('.strategy-node').filter({ hasText: 'Market + ing' }).click();
  await page.locator('#strategy-edit-node').click();
  await page.locator('#strategy-field-parent').selectOption({ label: 'Chuyện đi làm' });
  await saveStrategy();
  await page.waitForFunction(() => document.querySelector('#strategy-crumb')?.textContent.includes('Chuyện đi làm'));
  assert.match(await page.locator('#strategy-crumb').textContent(), /Chuyện đi làm.*Market \+ ing/);
  check('move angle to another route');

  await page.locator('#strategy-write-node').click();
  await page.locator('#new-writing').waitFor({ state: 'visible' });
  assert.match(await page.locator('#raw-material').inputValue(), /Content angle: Market \+ ing/);
  assert.equal(await page.locator('#must-keep').inputValue(), 'Mọi hoạt động đều đi từ thị trường.');
  assert.equal(await page.locator('#brief-audience').inputValue(), 'Marketer mới vào nghề');
  check('write from angle prefills editable brief');

  await page.locator('#tab-strategy').click();
  await page.locator('.strategy-node').filter({ hasText: 'Market + ing' }).click();
  await page.locator('#strategy-delete-node').click();
  assert.match(await page.locator('#strategy-delete-copy').textContent(), /Market \+ ing/);
  await page.locator('#strategy-confirm-delete').click();
  await page.locator('.strategy-node-title').filter({ hasText: 'Market + ing' }).waitFor({ state: 'detached' });
  await page.locator('#toast-undo').click();
  await page.locator('.strategy-node-title').filter({ hasText: 'Market + ing' }).waitFor();
  await page.reload();
  await page.locator('#load-state').waitFor({ state: 'hidden' });
  await page.locator('#tab-strategy').click();
  await page.locator('.strategy-node-title').filter({ hasText: 'Market + ing' }).waitFor();
  check('delete branch, undo and reload restore the saved tree');

  await page.setViewportSize({ width: 1440, height: 900 });
  const fullscreenButton = page.locator('#strategy-fullscreen');
  await page.locator('#strategy-zoom-in').click();
  const zoomBeforeFullscreen = await page.locator('#strategy-zoom-label').textContent();
  await fullscreenButton.click();
  assert.equal(await fullscreenButton.getAttribute('aria-pressed'), 'true');
  assert.match(await fullscreenButton.getAttribute('aria-label'), /Thu nhỏ bản đồ/i);
  assert.equal(await page.locator('.strategy-workspace').evaluate(element => element.classList.contains('fullscreen')), true);
  assert.equal(await page.locator('#strategy-inspector').evaluate(element => element.classList.contains('open')), false);
  const fullscreenBox = await page.locator('.strategy-workspace').boundingBox();
  assert.ok(fullscreenBox);
  assert.ok(Math.abs(fullscreenBox.x) <= 1 && Math.abs(fullscreenBox.y) <= 1);
  assert.ok(Math.abs(fullscreenBox.width - 1440) <= 1 && Math.abs(fullscreenBox.height - 900) <= 1);
  await page.waitForTimeout(250);
  const hiddenDrawerBox = await page.locator('#strategy-inspector').boundingBox();
  assert.ok(hiddenDrawerBox && hiddenDrawerBox.x >= 1439);
  assert.equal(await page.locator('#strategy-zoom-label').textContent(), zoomBeforeFullscreen);
  await page.locator('.strategy-node').filter({ hasText: 'Market + ing' }).click();
  await page.waitForTimeout(250);
  assert.equal(await page.locator('#strategy-inspector').evaluate(element => element.classList.contains('open')), true);
  const drawerBox = await page.locator('#strategy-inspector').boundingBox();
  assert.ok(drawerBox && drawerBox.x > 900 && drawerBox.width >= 320);
  await page.locator('#strategy-close-inspector').click();
  assert.equal(await page.locator('#strategy-inspector').evaluate(element => element.classList.contains('open')), false);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.strategy-workspace').evaluate(element => element.classList.contains('fullscreen')), false);
  assert.equal(await fullscreenButton.getAttribute('aria-pressed'), 'false');
  check('fullscreen map hides inspector and opens it as a drawer');

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'overflow at ' + width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.strategy-node').filter({ hasText: 'Market + ing' }).click();
  await page.waitForTimeout(250);
  assert.equal(await page.locator('#strategy-inspector').evaluate(element => element.classList.contains('open')), true);
  check('responsive 320–1440px and mobile inspector');

  assert.deepEqual(errors, []);
  check('no browser script errors');
  await browser.close();
  console.log('TOTAL', passed.length);
})().catch(error => { console.error(error); process.exit(1); });
