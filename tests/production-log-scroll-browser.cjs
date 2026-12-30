const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const root = process.env.TEST_URL || 'http://127.0.0.1:4192';

async function request(path, options = {}) {
  const response = await fetch(root + path, {
    ...options,
    headers: options.body ? { 'content-type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const value = await response.json();
  assert.equal(response.ok, true, JSON.stringify(value));
  return value;
}

async function createStory(index) {
  const created = await request('/api/stories', {
    method: 'POST',
    body: {
      raw: `Bài kiểm thử cuộn ${index}`,
      mustKeep: '',
      audience: 'Người làm marketing',
      takeaway: 'Duyệt một bài dài mà không bị lạc vị trí',
      reference: '',
      preferredCount: '5-7',
      clarification: '',
      useStyleProfile: false,
      requestId: `scroll-ux-${index}`,
    },
  });
  const paragraph = `Đây là nội dung kiểm thử cho thread ${index}. Mỗi post có nhiều dòng để tạo chiều dài thực tế khi người dùng đọc và duyệt bài.\n\nPhần tiếp theo giữ nhịp đọc đủ dài nhưng vẫn dưới giới hạn năm trăm ký tự.`;
  return request('/api/stories/' + created.story.id, {
    method: 'PATCH',
    body: {
      action: 'set-posts',
      revision: created.story.revision,
      posts: Array.from({ length: 5 }, (_, post) => `${paragraph}\n\nPost số ${post + 1}.`),
      label: 'Dữ liệu kiểm thử cuộn',
    },
  });
}

(async () => {
  const stories = [];
  for (let index = 1; index <= 7; index += 1) stories.push((await createStory(index)).story);

  const recentlyUpdated = await request('/api/stories/' + stories[2].id, {
    method: 'PATCH',
    body: {
      action: 'edit-post',
      revision: stories[2].revision,
      index: 0,
      text: stories[2].posts[0] + '\n\nCập nhật sau cùng.',
    },
  });
  stories[2] = recentlyUpdated.story;

  const browser = await chromium.launch({ headless: true });
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  desktop.setDefaultTimeout(10000);
  await desktop.goto(root);
  await desktop.locator('#load-state').waitFor({ state: 'hidden' });

  const firstStoryTitle = await desktop.locator('#story-list .nav-item').first().textContent();
  assert.match(firstStoryTitle, /Bài kiểm thử cuộn 3/, 'the most recently updated story should appear first');

  const desktopLayout = await desktop.evaluate(() => {
    const workspace = document.querySelector('#log-view');
    const sidebar = document.querySelector('.log-sidebar');
    const detail = document.querySelector('#detail-column');
    return {
      bodyLocked: document.body.classList.contains('log-active'),
      documentHeight: document.documentElement.scrollHeight,
      viewportHeight: innerHeight,
      workspaceBottom: workspace.getBoundingClientRect().bottom,
      sidebar: { client: sidebar.clientHeight, scroll: sidebar.scrollHeight },
      detail: { client: detail.clientHeight, scroll: detail.scrollHeight },
    };
  });
  assert.equal(desktopLayout.bodyLocked, true, 'Production Log should own the viewport instead of the document');
  assert.ok(desktopLayout.documentHeight <= desktopLayout.viewportHeight + 1, 'document itself should not be a long scroll surface');
  assert.ok(desktopLayout.workspaceBottom <= desktopLayout.viewportHeight + 1, 'workspace should stay inside the viewport');
  assert.ok(desktopLayout.sidebar.scroll > desktopLayout.sidebar.client, 'story library should scroll independently');
  assert.ok(desktopLayout.detail.scroll > desktopLayout.detail.client, 'story detail should scroll independently');

  await desktop.locator('#detail-column').evaluate(element => { element.scrollTop = 900; });
  await desktop.locator('#story-list .nav-item').filter({ hasText: 'Bài kiểm thử cuộn 2' }).click();
  assert.equal(await desktop.locator('#detail-column').evaluate(element => element.scrollTop), 0, 'switching stories should start at the hook');

  await desktop.evaluate(() => {
    const sidebar = document.querySelector('.log-sidebar');
    const detail = document.querySelector('#detail-column');
    sidebar.scrollTop = 140;
    detail.scrollTop = 800;
  });
  await desktop.waitForTimeout(100);
  const independentScroll = await desktop.evaluate(() => ({
    sidebar: document.querySelector('.log-sidebar').scrollTop,
    detail: document.querySelector('#detail-column').scrollTop,
    toolbarTop: document.querySelector('#detail-scroll-tools').getBoundingClientRect().top,
    detailTop: document.querySelector('#detail-column').getBoundingClientRect().top,
    progress: document.querySelector('#scroll-story-progress').textContent,
  }));
  assert.equal(independentScroll.sidebar, 140, 'reading a story must not move the library');
  assert.ok(independentScroll.detail >= 790, 'detail pane should keep its own scroll position');
  assert.ok(Math.abs(independentScroll.toolbarTop - independentScroll.detailTop) <= 1, 'local controls should remain sticky in the detail pane');
  assert.notEqual(independentScroll.progress, '1/5', 'thread progress should follow the current reading position');

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
  mobile.setDefaultTimeout(10000);
  await mobile.goto(root);
  await mobile.locator('#load-state').waitFor({ state: 'hidden' });
  assert.equal(await mobile.locator('.log-sidebar').isVisible(), true, 'mobile opens on the library');
  assert.equal(await mobile.locator('#detail-column').isVisible(), false, 'mobile does not stack detail below the library');

  await mobile.locator('#story-list .nav-item').first().click();
  assert.equal(await mobile.locator('.log-sidebar').isVisible(), false, 'opening a story replaces the mobile library');
  assert.equal(await mobile.locator('#detail-column').isVisible(), true, 'story detail gets its own mobile screen');
  assert.equal(await mobile.evaluate(() => scrollY), 0, 'opening a story should not animate the document hundreds of pixels');
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), 'mobile document should remain viewport-bound');

  await mobile.locator('#mobile-log-back').click();
  assert.equal(await mobile.locator('.log-sidebar').isVisible(), true, 'back returns to the mobile library');
  assert.equal(await mobile.locator('#detail-column').isVisible(), false, 'detail closes without a long upward swipe');
  const mobileCards = await mobile.locator('#story-list .nav-item').evaluateAll(cards => cards.slice(0, 2).map(card => card.getBoundingClientRect().toJSON()));
  assert.ok(mobileCards[1].top > mobileCards[0].bottom, 'mobile library uses a vertical list, not a horizontal card strip');

  await browser.close();
  console.log('PASS Production Log scroll ownership on desktop and mobile');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
