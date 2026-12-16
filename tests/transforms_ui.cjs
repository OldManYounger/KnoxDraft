// SPDX-License-Identifier: MPL-2.0
// Started by test_variants.py with a fresh, disposable loopback workspace.
const assert=require("node:assert/strict")
const {chromium}=require(process.env.PLAYWRIGHT_PATH||"playwright")

async function main(){
  const url=process.argv[2]
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/#[-\w]{43}$/)
  const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||"chrome",headless:true})
  try {
    const page=await browser.newPage({viewport:{width:1480,height:920}})
    page.setDefaultTimeout(10000)
    const errors=[]
    page.on("pageerror",e=>errors.push(e.message))
    const press=k=>page.keyboard.press(k)
    const choose=id=>page.locator('[data-id="'+id+'"]').click()
    const tile=()=>page.evaluate(()=>mapper.state.tile)
    const button=key=>page.locator('[data-transform="'+key+'"]')
    const preview=async id=>{
      await page.waitForFunction(id=>{
        const el=document.querySelector("#transforms canvas")
        return el.dataset.tile===id&&el.getContext("2d").getImageData(0,0,el.width,el.height).data.some(Boolean)
      },id)
      assert.equal(await page.locator("#activeTile canvas").getAttribute("data-pic"),id)
      return page.locator("#transforms canvas").evaluate(el=>el.toDataURL())
    }
    await page.goto(url)
    await page.waitForFunction(()=>window.mapper)
    assert.equal(await button("cw").isDisabled(),true)
    const fixed=await tile()
    await press("r")
    assert.equal(await tile(),fixed)
    assert.match(await page.locator("#notice").innerText(),/rotation/)
    const chair="furniture_seating_indoor_03_"
    await choose(chair+40)
    const before=await preview(chair+40)
    await press("r")
    assert.notEqual(await preview(chair+41),before)
    await press("Shift+r")
    assert.equal(await tile(),chair+40)
    await press("x")
    assert.equal(await tile(),chair+41)
    const [x,y]=await page.evaluate(()=>{
      const box=document.querySelector("#scene").getBoundingClientRect()
      const [u,v]=mapper.view.project(124.5,128.5)
      return [box.left+u,box.top+v]
    })
    await page.mouse.click(x,y)
    const painted=()=>page.evaluate(()=>mapper.state.world.tile("0_Furniture",124,128))
    assert.equal(await painted(),chair+41)
    await press("Control+s")
    await page.waitForFunction(()=>document.querySelector("#saved").textContent==="Saved")
    await press("u")
    assert.equal(await page.evaluate(()=>mapper.state.tool),"rect")
    await choose("fencing_01_5")
    await button("cw").click()
    assert.equal(await tile(),"fencing_01_4")
    await page.fill("#search","walls_house_brick_01_0")
    await choose("walls_house_brick_01_0")
    assert.equal(await button("cw").isDisabled(),true)
    await button("mirror").click()
    await preview("walls_house_brick_01_MIRRORED_1")
    await page.locator("#search").focus()
    await press("x")
    assert.equal(await tile(),"walls_house_brick_01_MIRRORED_1")
    await page.click("#project")
    await page.locator("[data-load]").first().click()
    await page.waitForFunction(()=>!document.querySelector("dialog").open)
    assert.equal(await painted(),chair+41)
    assert.deepEqual(errors,[])
  } finally {
    await browser.close()
  }
}
main().catch(err=>{console.error(err);process.exitCode=1})
