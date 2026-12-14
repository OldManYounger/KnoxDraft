// SPDX-License-Identifier: MPL-2.0
// Validate the complete native map workflow through user-facing events in an isolated browser.
const assert=require("node:assert/strict")
const fs=require("node:fs")
const path=require("node:path")
const {chromium}=require(process.env.PLAYWRIGHT_PATH||"playwright")
const base=path.resolve(__dirname,"../build/world-tests")
const file=name=>path.join(base,name)
const url=process.env.MAPPER_TEST_URL
assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/)
async function test(){
  const errors=[]
  // Repeated canvas reads can migrate between GPU and software and round channels
  // differently. Pick one rasterizer for strict full-frame pixel comparisons.
  const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||"chrome",headless:true,
    args:["--disable-accelerated-2d-canvas"]})
  const page=await browser.newPage({viewport:{width:1536,height:940}})
  page.setDefaultTimeout(30000)
  page.on("pageerror",e=>errors.push(e.stack))
  page.on("response",r=>{if(r.status()>=400)errors.push(r.url())})
  const loc=q=>page.locator(q)
  const click=q=>loc(q).click()
  const close=()=>click("dialog h2 button")
  const act=a=>click('[data-action="'+a+'"]:visible')
  const map=async a=>{await click('[data-menu="Map"]');await click('#menu [data-action="'+a+'"]')}
  const ready=()=>page.waitForFunction(()=>window.mapper&&!mapper.view.frame&&[...mapper.view.tex.cache.values()].every(i=>i.ok))
  const shot=async name=>{await ready();await page.screenshot({path:file(name+".png")})}
  const waitSaved=()=>page.waitForFunction(()=>document.querySelector("#saved").textContent==="Saved")
  const pos=(x,y)=>page.evaluate(([x,y])=>{
    const [u,v]=mapper.view.project(x+.5,y+.5)
    const rect=document.querySelector("#scene").getBoundingClientRect()
    return [u+rect.left,v+rect.top]
  },[x,y])
  const build=async()=>{
    await act("export")
    const note=loc("dialog[open] .distribution-warning")
    assert.match(await note.innerText(),/vanilla map data.*complete cells.*redistribute/is)
    assert.equal(await note.locator("a").getAttribute("href"),"https://projectzomboid.com/blog/support/terms-conditions/")
    await act("build")
    await loc("#job .good, #job .error").first().waitFor({timeout:120000})
    assert.match(await loc("#job .distribution-warning").innerText(),/vanilla map data.*complete cells/is)
    const folder=await loc("#job p small").first().textContent({timeout:2500})
    assert.equal(path.dirname(folder),file("build/editor"))
    const report=JSON.parse(fs.readFileSync(path.join(folder,"vanilla-report.json"),"utf8"))
    const checks=JSON.parse(fs.readFileSync(path.join(folder,"checks.json"),"utf8"))
    assert.equal(report.sourceVerified,true)
    console.log("Build",folder,checks.summary.native)
    return {folder,report,summary:checks.summary}
  }
  try{
    await page.goto(url);await page.waitForFunction(()=>window.mapper)
    // A previous run may already have left a vanilla copy in this folder.
    await click('[data-menu="File"]');await click('#menu [data-action="starter"]')
    await loc("#dialog").waitFor({state:"hidden"})
    await shot("editor")
    await act("atlas")
    await loc("#atlas").waitFor()
    await page.waitForResponse(r=>r.url().endsWith("atlas.png"),{timeout:2500}).catch(()=>{})
    await page.fill("#ax","24");await page.fill("#ay","42")
    assert.match(await loc("#conflicts").textContent(),/ZMTestOverlap/)
    await shot("atlas")
    await page.fill("#ax","35");await page.fill("#ay","35");await page.fill("#aw","2")
    await click("#copy-cells")
    await page.waitForFunction(()=>mapper.state.world.doc.vanilla)
    const id=await page.evaluate(()=>mapper.state.world.doc.id)
    await act("save");await waitSaved()
    await page.reload();await ready()
    assert.equal(await page.evaluate(()=>mapper.state.world.doc.id),id)
    assert.equal(await loc("#saved").textContent(),"Saved")
    let downloads=0
    page.on("download",()=>downloads++)
    for(const action of ["backup","editable"]){
      await click('[data-menu="File"]');await click('#menu [data-action="'+action+'"]')
      assert.match(await loc("dialog[open] .distribution-warning").innerText(),/vanilla map layout/)
      if(action==="editable")await close()
      else{
        const [copy]=await Promise.all([page.waitForEvent("download"),click("#save-source")])
        assert.equal(copy.suggestedFilename(),id+".zmap")
      }
    }
    assert.equal(downloads,1,"Cancelling the direct source export must not download anything")
    console.log("PASS vanilla distribution warning, backup and cancelled editable export")
    const a=await build()
    assert.equal(a.summary.native.identical,6)
    assert.equal(a.summary.native.edits,0)
    assert.equal(a.summary.heatChanges?.chunks??0,0)
    assert.equal(await loc("#heat-changes").count(),0)
    assert.equal(a.report.cells.length,2)
    const [download]=await Promise.all([page.waitForEvent("download"),click('dialog a[href*="native=1"]')])
    await download.saveAs(file("native.zip"))
    assert.deepEqual(fs.readFileSync(file("native.zip")),fs.readFileSync(path.join(a.folder,"native.zip")))
    await shot("unchanged");await close()
    console.log("PASS persisted 2-cell copy and zero-edit export")
    await act("goto")
    await page.fill("#gx","8973");await page.fill("#gy","9198")
    await click('button[form="location"]')
    await click('[data-id="floors_interior_carpet_01_0"]')
    await page.mouse.move(80,148);await ready()
    const snapshot=async()=>{
      const png=await page.evaluate(()=>document.querySelector("#scene").toDataURL())
      return png
    }
    const before=await snapshot()
    await shot("native")
    await page.mouse.click(...await pos(14,238))
    await page.mouse.move(80,148);await ready()
    const after=await snapshot()
    assert.ok(before!==after)
    await act("undo");await ready()
    assert.equal(await page.evaluate(()=>mapper.state.world.tile("0_Floor",14,238)),"floors_interior_tilesandwood_01_40")
    assert.ok(before===await snapshot(),"Undo must restore identical rendered pixels")
    await act("redo");await ready()
    assert.equal(await page.evaluate(()=>mapper.state.world.tile("0_Floor",14,238)),"floors_interior_carpet_01_0")
    assert.ok(after===await snapshot(),"Redo must restore exact changed image")
    await click("#source")
    await loc("[data-change]").first().waitFor()
    assert.equal(await loc("[data-change]").count(),1)
    await close()
    console.log("PASS pixel-identical undo/redo and source comparison")
    await click('[data-toolbutton="select"]')
    await page.mouse.move(...await pos(16,239));await page.mouse.down()
    await page.mouse.move(...await pos(18,242));await page.mouse.up()
    for(const [kind,value] of [["parking","E"],["biome","96"],["heat","208"],["zone","TownZone"],["street","Maple Avenue"],["map","forest"]]){
      await act("features")
      await page.selectOption("#zone-kind",kind)
      if(kind==="heat"){
        // The 3 × 4 tile selection straddles the boundary between chunk rows 29 and 30.
        const input=loc("#zone-value")
        assert.equal(await input.getAttribute("min"),"0")
        assert.equal(await input.getAttribute("max"),"255")
        assert.equal(await input.inputValue(),"2")
        assert.match(await loc("#explain").textContent(),/2 chunks of 8 × 8 tiles.*1–5.*0 for no base heat.*thousands/)
        for(const [n,valid] of [["256",false],["255",true],["0",true]]){
          await input.fill(n)
          assert.equal(await input.evaluate(e=>e.checkValidity()),valid)
        }
        await click("#zone-add")
        assert.deepEqual(await page.evaluate(()=>["2,29","2,30"].map(k=>mapper.state.world.doc.heat[k]??0)),[0,0])
        await act("features")
        await page.selectOption("#zone-kind",kind)
        assert.equal(await input.inputValue(),"1","Unpainted chunks suggest a low starting intensity")
      }
      if(["heat","street"].includes(kind))await page.fill("#zone-value",value)
      else await page.selectOption("#zone-value",value)
      await click("#zone-add")
    }
    await map("loot")
    await page.selectOption("#loot-room","kitchen")
    assert.ok((await loc("#lot-preview").textContent()).length>50)
    await close();await map("modsettings")
    await page.fill("#credit","Mapper Test");await click("#apply-mod")
    await loc("dialog").waitFor({state:"hidden"})
    await act("save");await waitSaved()
    await shot("features")
    await act("check")
    const warning=loc("dialog .warn").filter({hasText:"High zombie heat"})
    await warning.first().waitFor()
    assert.equal(await warning.count(),1)
    assert.match(await warning.textContent(),/2 changed chunks.*208\/255.*thousands/)
    await warning.locator("[data-jump]").click()
    assert.deepEqual(await page.evaluate(()=>[mapper.view.x,mapper.view.y]),[20.5,236.5])
    const b=await build()
    assert.equal(b.summary.native.edits,1)
    assert.equal(b.summary.heatChanges.chunks,2)
    assert.equal(b.summary.heatChanges.peak,208)
    assert.match(await loc("#heat-changes").textContent(),/2 chunks changed.*208\/255/)
    assert.match(await loc("#job .warn").first().textContent(),/thousands/)
    assert.match(await loc("#job").textContent(),/new save to test the heat changes/)
    console.log("PASS heat range, zero clearing, low default, validation jump and nonblocking build guidance")
    assert.equal(b.summary.companions.zoneRecords,2)
    assert.equal(b.summary.companions.worldmap,"merged")
    assert.equal(b.summary.companions.biomeOverrides.length,1)
    assert.equal(b.summary.companions.streets,"additive")
    assert.deepEqual(errors,[])
    console.log("PASS gameplay, zones, loot preview, heat, biome, streets, custom map layers and edited export")
    fs.writeFileSync(file("results.json"),JSON.stringify({zero:a,edited:b,errors},null,2))
  }catch(err){
    console.error(errors,await loc("dialog").textContent())
    await page.screenshot({path:file("failure.png")});throw err
  }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
