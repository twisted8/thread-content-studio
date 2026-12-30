const {chromium}=require('playwright');
const assert=require('node:assert/strict');

(async()=>{
  const root=process.env.TEST_URL||'http://127.0.0.1:4191';
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(root);await page.locator('#load-state').waitFor({state:'hidden'});
    await page.locator('#tab-style').click();await page.locator('#style-view').waitFor({state:'visible'});
    await page.locator('#style-principles').fill('Giữ quan sát thật và quyết định cụ thể.');
    await page.locator('#style-avoid').fill('Không copy câu chữ.');
    await page.locator('#style-hypotheses').fill('Cần thêm bài để kiểm chứng.');
    await page.locator('#style-enabled').check();
    await page.locator('#style-save').click();
    await page.locator('#style-version').filter({hasText:'Phiên bản 2'}).waitFor();
    let state=await(await fetch(root+'/api/state')).json();assert.equal(state.styleProfile.enabled,true);assert.equal(state.styleProfile.principles[0],'Giữ quan sát thật và quyết định cụ thể.');
    if(process.env.STYLE_SCREENSHOT)await page.screenshot({path:process.env.STYLE_SCREENSHOT,fullPage:true});
    await page.reload();await page.locator('#load-state').waitFor({state:'hidden'});await page.locator('#tab-style').click();assert.equal(await page.locator('#style-enabled').isChecked(),true);
    await page.locator('#tab-write').click();assert.equal(await page.locator('#brief-use-style').isChecked(),true);
    await page.locator('#raw-material').fill('Một quyết định cần đi từ điều khách hàng gặp phải.');await page.locator('#find-angle').click();await page.locator('#angle-preview').waitFor({state:'visible'});
    state=await(await fetch(root+'/api/state')).json();assert.equal(state.jobs.at(-1).styleProfile.revision,2);
    page.once('dialog',dialog=>dialog.accept());await page.locator('#reset-brief').click();
    await page.locator('#raw-material').fill('Một nguyên liệu khác để kiểm tra tắt giọng.');await page.locator('#brief-use-style').uncheck();await page.locator('#find-angle').click();await page.locator('#angle-preview').waitFor({state:'visible'});
    state=await(await fetch(root+'/api/state')).json();assert.equal(state.jobs.at(-1).styleProfile,null);assert.equal(state.stories.at(-1).brief.useStyleProfile,false);
    const sourceId=state.stories.at(-1).id;
    await page.locator('#generate-button').click();await page.locator('#log-view').waitFor({state:'visible'});await page.locator('#ready-button').click();await page.locator('#story-status').filter({hasText:'Sẵn sàng'}).waitFor();
    await page.locator('#tab-style').click();await page.locator('#style-source-select').selectOption(sourceId);await page.locator('#style-analyze').click();await page.locator('.style-suggestion').first().waitFor();
    state=await(await fetch(root+'/api/state')).json();assert.equal(state.styleSuggestions.at(-1).status,'pending');assert.equal(state.styleProfile.revision,2);
    await page.locator('.style-suggestion').first().getByRole('button',{name:'Thêm vào profile'}).click();await page.locator('#style-version').filter({hasText:'Phiên bản 3'}).waitFor();
    state=await(await fetch(root+'/api/state')).json();assert.equal(state.styleSuggestions.at(-1).status,'accepted');assert.equal(state.styleProfile.revision,3);
    await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('#style-view').isVisible(),true);
    assert.deepEqual(errors,[]);console.log('PASS style profile edit/persist, job snapshot, per-story opt-out, mobile, no JS errors');
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
