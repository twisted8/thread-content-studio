const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const root=process.env.TEST_URL||'http://127.0.0.1:4192';

(async()=>{
  const browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write']});
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(root);
  await page.locator('#load-state').waitFor({state:'hidden'});
  await page.locator('#tab-write').click();
  await page.locator('#raw-material').fill('Phần user đang viết, không được thay đổi.');

  assert.equal(await page.locator('.sample-guide-strip').count(),0);
  assert.equal(await page.getByText('Chưa biết nên nhập chi tiết đến đâu?').count(),0);
  await page.getByRole('button',{name:'Xem 2 bài mẫu'}).click();
  await page.locator('#sample-guide[open]').waitFor();
  assert.match(await page.locator('#sample-guide-sections').textContent(),/Ví dụ giả định/);
  assert.equal(await page.locator('#sample-guide .sample-guide-section').count(),3);

  await page.locator('#sample-tab-experience').click();
  assert.match(await page.locator('#sample-guide-sections').textContent(),/không phải câu chuyện đã xảy ra/);
  assert.match(await page.locator('#sample-guide-sections').textContent(),/không suy ra tác động doanh thu/);
  await page.locator('.sample-guide-section').first().getByRole('button',{name:'Copy phần này'}).click();
  assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/Đây là hướng dẫn thu thập nguyên liệu/);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#sample-guide').evaluate(dialog=>dialog.open),false);
  assert.equal(await page.locator('#raw-material').inputValue(),'Phần user đang viết, không được thay đổi.');

  await page.getByRole('button',{name:'Xem 2 bài mẫu'}).click();
  await page.locator('#sample-tab-observation').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#sample-tab-experience').getAttribute('aria-selected'),'true');
  await page.keyboard.press('Escape');

  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'form overflow '+width);
    await page.getByRole('button',{name:'Xem 2 bài mẫu'}).click();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'guide overflow '+width);
    if(width===390)await page.screenshot({path:'/tmp/thread-sample-guide-mobile.png',fullPage:true});
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize({width:1440,height:1000});
  await page.getByRole('button',{name:'Xem 2 bài mẫu'}).click();
  await page.screenshot({path:'/tmp/thread-sample-guide-desktop.png',fullPage:true});

  assert.deepEqual(errors,[]);
  await browser.close();
  console.log('PASS sample guide content, copy, no overwrite, keyboard, focus return, responsive 320–1440, no JS errors');
})().catch(error=>{console.error(error);process.exit(1)});
