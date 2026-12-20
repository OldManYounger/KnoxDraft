// SPDX-License-Identifier: MPL-2.0
const assert=require("node:assert/strict")
const path=require("node:path")
const {chromium}=require(process.env.PLAYWRIGHT_PATH||"playwright")
const [url,root]=process.argv.slice(2)
assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/#[-\w]{43}$/)
assert.equal(path.dirname(root),path.resolve(__dirname,"../build/roof-tests"))

async function run(){
  const browser=await chromium.launch({headless:true,channel:process.env.CHROME_CHANNEL||"chrome"})
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  const errors=[]
  page.setDefaultTimeout(12000)
  page.on("pageerror",e=>{errors.push(String(e));console.error(e)})
  page.on("response",r=>{if(r.status()>=400)errors.push(r.status()+" "+new URL(r.url()).pathname)})
  const click=q=>page.locator(q).click()
  const act=k=>click('[data-action="'+k+'"]:visible')
  const ready=()=>page.waitForFunction(()=>window.mapper&&!mapper.view.frame)
  const open=async()=>{await act("buildings");await act("roofs");await page.waitForSelector("#r-panel")}
  const shot=async name=>{
    await page.screenshot({path:path.join(root,name+".png")})
  }
  const art=async()=>{
    await click("#r-art")
    await page.waitForFunction(()=>document.querySelector("#r-canvas").dataset.ready==="yes")
  }
  const enabled=async()=>{
    assert.equal(await page.isDisabled("#r-apply"),false,
      await page.textContent("#problem")+" "+await page.textContent("#r-notes"))
  }
  const cell=async(i,j,button="left")=>{
    // The builder default has an eight by seven interior, plus three
    // editing squares of padding on every side in the roof plan.
    const r=await page.locator("#r-canvas").boundingBox()
    const scale=Math.min(r.width/980,r.height/720)
    const unit=scale*Math.min(964/14,704/13)
    await page.mouse.click(r.x+r.width/2+(i-3.5)*unit,r.y+r.height/2+(j-3)*unit,{button})
  }
  const getRoof=()=>page.evaluate(()=>Object.fromEntries(Object.entries(mapper.state.world.doc.layers).filter(([k,t])=>k.includes("Roof")&&Object.keys(t).length)))
  try{
    await page.goto(url);await ready()
    await click('[data-menu="File"]');await click('#menu [data-action="new"]')
    await page.fill("#name","Roof sample")
    await click('button[form="settings"]')
    await page.waitForFunction(()=>mapper.state.world.doc.name==="Roof sample")
    await act("buildings");await click("#b-place");await ready()
    const before=await getRoof()
    assert.equal(Object.keys(before["1_Roof"]).length,56)
    await open();await art()
    assert.equal(await page.isDisabled("#r-apply"),true)
    await page.check("#r-replace");await enabled()
    await shot("gable")
    await click("#r-footprint");await cell(0,0,"right")
    assert.match(await page.textContent("#r-stats"),/^55 squares/)
    await cell(0,0)
    assert.match(await page.textContent("#r-stats"),/^56 squares/)
    await click("#r-sections");await cell(3,3);await page.selectOption("#r-style","flat")
    assert.equal(await page.inputValue("#r-target"),"0")
    await shot("section");await click("#r-remove")
    await click("#r-pieces");await cell(3,3)
    assert.match(await page.textContent("#r-stats"),/1 manual/)
    await click("#r-restore");await cell(3,3)
    assert.doesNotMatch(await page.textContent("#r-stats"),/manual/)
    // Level 0 is available for the eaves outside this room. Its interior
    // also appears in the grid because the roof covers it on level 1.
    await click("#r-restore")
    await page.selectOption("#r-base","0")
    await page.selectOption("#r-role",{label:"Plain eaves"})
    await cell(3,3)
    assert.match(await page.textContent("#r-notes"),/occupied room or stair/)
    assert.equal(await page.isDisabled("#r-apply"),true)
    assert.deepEqual(await getRoof(),before)
    await click("#r-restore");await cell(3,3);await enabled()
    await page.selectOption("#r-base","1")
    await art()
    for(const [style,pitch] of [["hip","30"],["gable","standard"],["shed","shallow"],["flat","30"]]){
      await page.selectOption("#r-pitch",pitch)
      await page.selectOption("#r-style",style)
      await art();await enabled();await shot(style+"-"+pitch)
    }
    await page.selectOption("#r-style","gable")
    await page.selectOption("#r-overhang","1");await art();await shot("overhang")
    await page.selectOption("#r-overhang","0")
    assert.deepEqual(await getRoof(),before)
    await click("#r-apply");await ready()
    const after=await getRoof()
    assert.ok(after["0_RoofEaves"]&&after["1_RoofTrim"]&&after["1_RoofGable"])
    await page.keyboard.press("Control+z");assert.deepEqual(await getRoof(),before)
    await page.keyboard.press("Control+y");assert.deepEqual(await getRoof(),after)
    await act("save")
    await page.waitForFunction(()=>document.querySelector("#saved").textContent==="Saved")
    await page.reload();await ready();assert.deepEqual(await getRoof(),after)
    console.log("PASS live art, four shapes, three pitches, footprint changes, sections, manual eave safety, piece reset, undo, redo, saved roof")
    await page.setViewportSize({width:1240,height:720})
    await open()
    await page.selectOption("#r-floor","0")
    await page.check("#r-replace")
    await page.selectOption("#r-style","hip")
    await enabled();await art();await shot("compact")
    await click("#r-pick")
    const pos=await page.evaluate(()=>{
      const {x,y}=mapper.state.world.doc.rooms[0],r=document.querySelector("#scene").getBoundingClientRect()
      const [u,v]=mapper.view.project(x+3.5,y+3.5)
      return [r.left+u,r.top+v]
    })
    await page.mouse.click(...pos)
    await page.waitForSelector("#r-panel")
    await page.selectOption("#r-floor","0")
    assert.match(await page.textContent("#r-stats"),/^56 squares/)
    await page.keyboard.press("Escape")
    assert.deepEqual(await getRoof(),after)
    await act("atlas");await page.waitForSelector("#atlas")
    for(const [key,n] of Object.entries({ax:32,ay:46,aw:1,ah:1}))await page.fill("#"+key,String(n))
    await click("#copy-cells")
    await page.waitForFunction(()=>mapper.state.world.doc.vanilla?.roomVersion===1,null,{timeout:50000})
    const old=await page.evaluate(()=>{
      const s=mapper.state
      const room=s.world.doc.rooms.find(t=>t.z===0&&t.w>2&&t.h>2&&!t.name.includes("outside"))
      s.floor=0;s.selection=[room.x+1,room.y+1,1,1]
      return JSON.stringify(s.world.doc.layers)
    })
    await open();await page.check("#r-replace")
    // This Rosewood building spans several native room IDs. Its first
    // room alone reaches only 27 squares when ownership is unavailable.
    assert.match(await page.textContent("#r-stats"),/^54 squares/)
    await page.selectOption("#r-style","hip")
    await art();await shot("import");await enabled()
    await click("#r-apply")
    await page.keyboard.press("Control+z")
    assert.deepEqual(await page.evaluate(()=>JSON.parse(JSON.stringify(mapper.state.world.doc.layers),(k,v)=>
      k&&typeof v==="object"&&!Object.keys(v).length?undefined:v)),JSON.parse(old))
    await page.keyboard.press("Control+y")
    await act("save")
    await page.waitForFunction(()=>document.querySelector("#saved").textContent==="Saved")
    assert.deepEqual(errors,[])
    console.log("PASS compact layout, map picker, cancel, Rosewood import and complete undo")
  }catch(error){
    console.error("Editor",await page.evaluate(()=>["notice","problem","r-notes","r-stats"].map(id=>document.getElementById(id)?.textContent)))
    await shot("error")
    throw error
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
