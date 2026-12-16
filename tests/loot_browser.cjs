// SPDX-License-Identifier: MPL-2.0
// Run from tests/loot_ui.py against disposable local projects.
const assert=require("node:assert/strict")
const path=require("node:path")
const {chromium}=require(process.env.PLAYWRIGHT_PATH||"playwright")
const [url,root,native]=process.argv.slice(2)
assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/#[-\w]{43}$/)
assert.equal(path.dirname(root),path.resolve(__dirname,"../build/loot-tests"))

async function run(){
  const browser=await chromium.launch({headless:true,channel:process.env.CHROME_CHANNEL||"chrome"})
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on("pageerror",e=>{errors.push(String(e));console.error(e)})
  page.on("response",r=>{if(r.status()>=400)errors.push(r.status()+" "+r.url())})
  const shot=name=>page.screenshot({path:path.join(root,name+".png")})
  const click=q=>page.locator(q).click()
  const act=k=>click('[data-action="'+k+'"]:visible')
  const close=()=>click("dialog h2 button")
  const menu=async (name,action)=>{await click('[data-menu="'+name+'"]');await click('#menu [data-action="'+action+'"]')}
  const ready=()=>page.waitForFunction(()=>{
    const v=window.mapper?.view
    return v&&!v.frame&&v.w===v.canvas.clientWidth&&v.h===v.canvas.clientHeight
  })
  async function go(x,y,z=0){
    await act("goto")
    for(const [id,value] of Object.entries({gx:x,gy:y,gz:z}))await page.fill("#"+id,String(value))
    await click('button[form="location"]')
    await ready()
  }
  async function point(x,y){
    await ready()
    const [a,b]=await page.evaluate(([x,y])=>{
      const v=mapper.view,r=v.canvas.getBoundingClientRect()
      const [a,b]=v.project(x+.5,y+.5)
      return [r.left+a,r.top+b]
    },[x,y])
    await page.mouse.move(a,b)
    await page.mouse.click(a,b)
  }
  const pool=async text=>{
    await page.locator("#loot-results > .loot-card").first().waitFor()
    assert.match(await page.locator("#loot-results > .loot-card").allTextContents().then(t=>t.join(" ")),text)
    assert.equal(await page.textContent("#problem"),"")
  }
  const unchanged=()=>page.evaluate(()=>[mapper.state.world.revision,mapper.state.world.undoStack.length])
  try{
    await page.goto(url)
    await ready()
    assert.equal(await page.evaluate(()=>mapper.state.world.doc.id),"KD_LootTest")
    const initial=await page.evaluate(()=>JSON.stringify(mapper.state.world.doc))
    await go(11128,8312)
    await page.keyboard.press("q")
    await point(120,120)
    await pool(/KitchenBook/)
    assert.match(await page.textContent(".loot-info"),/kitchen/)
    assert.match(await page.textContent(".loot-reason"),/furniture_shelving_01_23/)
    assert.match(await page.textContent(".loot-other"),/KitchenBottles/)
    await shot("shelf")
    await page.fill("#loot-search","cOoKiNg1")
    assert.match(await page.innerText("#loot-results"),/BookCooking1/)
    assert.doesNotMatch(await page.innerText("#loot-results"),/BookFarming1/)
    await page.fill("#loot-search","doesnt-exist")
    assert.match(await page.innerText("#loot-results"),/No matching items/)
    await close()
    await point(121,120)
    await pool(/kitchen\./)
    await click("#loot-compare")
    await pool(/all\.fridge/)
    assert.match(await page.innerText("#loot-pools"),/Global comparison only/)
    await click("#loot-compare")
    await pool(/kitchen\.other/)
    assert.deepEqual(await page.locator("#loot-container option").allTextContents(),
      ["fridge · Furniture","freezer · Furniture"])
    await page.selectOption("#loot-container","1")
    await pool(/kitchen\.freezer/)
    await shot("freezer")
    // Delay the fridge response until after another freezer selection.
    let release,started
    const waiting=new Promise(resolve=>{release=resolve})
    const requested=new Promise(resolve=>{started=resolve})
    await page.route("**/api/container-loot",async route=>{
      started()
      await waiting
      await route.continue()
    },{times:1})
    await page.selectOption("#loot-container","0")
    await requested
    await page.selectOption("#loot-container","1")
    await pool(/kitchen\.freezer/)
    const late=page.waitForResponse(r=>r.url().endsWith("/api/container-loot"))
    release()
    await (await late).finished()
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    await pool(/kitchen\.freezer/)
    await act("loot")
    await page.waitForSelector("#loot-room")
    await act("inspectLoot")
    await point(122,120)
    await pool(/KitchenBook/)
    assert.equal(await page.locator("#loot-container option").count(),2)
    await page.selectOption("#loot-container","1")
    await pool(/KitchenBook/)
    assert.match(await page.textContent("#loot-sprite"),/location_shop_generic_01_0/)
    await close()
    // A hidden shelf still participates in rules on the underlying square.
    const eye='[data-layer="Furniture2"] .eye'
    await click(eye)
    await point(122,120)
    await pool(/KitchenBook/)
    assert.equal(await page.locator("#loot-container option").count(),1)
    await close()
    await click(eye)
    await point(126,120)
    await pool(/all\.fridge/)
    assert.match(await page.textContent("#loot-pools"),/global rules/)
    await close()
    await point(124,120)
    await page.waitForSelector("#notice")
    assert.match(await page.textContent("#notice"),/No visible container/)

    // This square has hardwood, a shop counter and a shelf on separate layers.
    const layer=name=>click('[data-layer="'+name+'"] .choose')
    const sampled=()=>page.evaluate(()=>{
      const {layer,tile,tool}=mapper.state
      return [layer,tile,tool]
    })
    const top=async()=>{
      await page.keyboard.down("Alt")
      try{await point(122,120)}finally{await page.keyboard.up("Alt")}
    }
    await layer("Floor")
    await page.keyboard.press("i")
    await point(122,120)
    const wood="floors_interior_tilesandwood_01_45"
    assert.deepEqual(await sampled(),["Floor",wood,"brush"])
    await layer("FloorOverlay")
    await click('[data-toolbutton="pick"]')
    await point(122,120)
    assert.match(await page.textContent("#notice"),/No tile on Floor detail/)
    assert.deepEqual(await sampled(),["FloorOverlay",wood,"pick"])
    await top()
    assert.deepEqual(await sampled(),["Furniture2","furniture_shelving_01_23","brush"])
    await click(eye)
    await page.keyboard.press("i")
    await point(122,120)
    assert.match(await page.textContent("#notice"),/Furniture 2 is hidden/)
    assert.deepEqual(await sampled(),["Furniture2","furniture_shelving_01_23","pick"])
    await top()
    assert.deepEqual(await sampled(),["Furniture","location_shop_generic_01_0","brush"])
    await click(eye)
    await layer("Floor")
    await top()
    assert.deepEqual(await sampled(),["Furniture2","furniture_shelving_01_23","brush"])
    await layer("Furniture")
    await click('[data-layer="Furniture"] .lock')
    await page.keyboard.press("i")
    await point(122,120)
    assert.deepEqual(await sampled(),["Furniture","location_shop_generic_01_0","brush"])
    await click('[data-layer="Furniture"] .lock')
    assert.deepEqual(await unchanged(),[0,0])
    console.log("PASS sampling stacked tiles, empty, hidden and locked layers, and Alt override")

    await page.keyboard.press("i")
    await point(120,120)
    await act("sampleLoot")
    await pool(/KitchenBook/)
    await close()
    await menu("Map","inspectLoot")
    await page.keyboard.press("PageUp")
    await point(120,120)
    await pool(/empty\.all/)
    assert.match(await page.innerText("#loot-pools"),/No items listed/)
    await page.setViewportSize({width:800,height:500})
    await shot("compact")
    assert.ok(await page.locator("dialog").evaluate(d=>d.scrollWidth<=d.clientWidth))
    await close()
    await page.setViewportSize({width:1440,height:900})
    assert.equal(await page.evaluate(()=>JSON.stringify(mapper.state.world.doc)),initial)
    assert.deepEqual(await unchanged(),[0,0])
    if(native==="1"){
      await menu("File","projects")
      await page.locator("[data-load]").filter({hasText:"Kentucky 35-35"}).click()
      await page.waitForFunction(()=>!!mapper.state.world.doc.vanilla)
      await go(8970,9196)
      await click('[data-toolbutton="inspect"]')
      await point(10,236)
      await pool(/kitchen\./)
      assert.match(await page.textContent("#loot-sprite"),/appliances_refrigeration_01_29/)
      await page.selectOption("#loot-container","1")
      await pool(/kitchen\.freezer/)
      await shot("native")
      await close()
      await go(8973,9200,1)
      await point(13,240)
      await pool(/bathroom\.counter/)
      assert.match(await page.textContent("#loot-context"),/kitchen/)
      assert.doesNotMatch(await page.textContent("#loot-context"),/estimated/)
      await shot("bathroom")
      assert.deepEqual(await unchanged(),[0,0])
    }
    assert.deepEqual(errors,[])
    console.log("Loot inspector passed on authored"+(native==="1"?" and imported":"")+" projects.")
  }catch(err){
    await shot("error")
    console.error(await page.locator("dialog").textContent().then(v=>v.slice(0,400)))
    throw err
  }finally{await browser.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1})
