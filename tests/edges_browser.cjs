// SPDX-License-Identifier: MPL-2.0
// Real keyboard and pointer events against the temporary store in edges_ui.py.
const assert=require("node:assert/strict")
const path=require("node:path")
const {chromium}=require(process.env.PLAYWRIGHT_PATH||"playwright")
const [url,root]=process.argv.slice(2)
assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/#[-\w]{43}$/)
assert.equal(path.dirname(root),path.resolve(__dirname,"../build/edge-tests"))

async function run(){
  const browser=await chromium.launch({headless:true,channel:process.env.CHROME_CHANNEL||"chrome"})
  const page=await browser.newPage({viewport:{width:1536,height:960}})
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on("pageerror",e=>{errors.push(String(e));console.error(e)})
  page.on("response",r=>{if(r.status()>=400)errors.push(r.status()+" "+new URL(r.url()).pathname)})
  const click=q=>page.locator(q).click()
  const press=k=>page.keyboard.press(k)
  const act=k=>click('[data-action="'+k+'"]:visible')
  const layer=k=>click('[data-layer="'+k+'"] .choose')
  const edge=k=>click('[data-edge="'+k+'"]')
  const ready=()=>page.waitForFunction(()=>window.mapper&&!mapper.view.frame)
  const shot=async name=>{await ready();await page.screenshot({path:path.join(root,name+".png")})}
  const selected=()=>page.evaluate(()=>[mapper.state.layer,mapper.state.tile])
  const square=(x,y)=>page.evaluate(([x,y])=>({...mapper.state.world.stackAt(x,y)}),[x,y])
  const choose=async id=>{
    await page.fill("#search",id)
    await click('#tiles .tile[data-id="'+id+'"]')
  }
  const target=(x,y,side)=>page.evaluate(([x,y,side])=>{
    const c=document.querySelector("#scene"),r=c.getBoundingClientRect()
    const [u,v]=mapper.view.project(x+(side==="W"?.12:.55),y+(side==="N"?.12:.55))
    const a=u+r.left,b=v+r.top
    if(document.elementFromPoint(a,b)!==c)throw Error("Obstructed canvas")
    return [a,b]
  },[x,y,side])
  const put=async(x,y,side)=>page.mouse.click(...await target(x,y,side))
  const drag=async(a,b,y,side)=>{
    await page.mouse.move(...await target(a,y,side))
    await page.mouse.down()
    await page.mouse.move(...await target(b,y,side),{steps:12})
    await page.mouse.up()
    await ready()
  }
  const go=async(x,y)=>{
    const [ox,oy]=await page.evaluate(()=>mapper.state.world.doc.origin)
    await act("goto")
    await page.fill("#gx",String(ox*256+x));await page.fill("#gy",String(oy*256+y))
    await click('button[form="location"]');await ready()
  }
  const reopen=async()=>{
    await act("save")
    await page.waitForFunction(()=>document.querySelector("#saved").textContent==="Saved")
    await page.reload();await ready()
  }
  const opening="walls_interior_house_01_11",west="walls_interior_house_01_16"
  const frame="fixtures_doors_frames_01_7",door="fixtures_doors_02_5"
  const corner={"0_Walls":opening,"0_Walls2":west,"0_Frames":frame,"0_Doors":door}
  try{
    await page.goto(url);await ready()
    await click('[data-menu="File"]');await click('#menu [data-action="new"]')
    await page.fill("#name","Corner test")
    await click('button[form="settings"]')
    await page.waitForFunction(()=>mapper.state.world.doc.name==="Corner test")
    await go(120,120)
    for(const id of [opening,frame,door,west]){
      await choose(id);await put(120,120)
    }
    assert.deepEqual(await square(120,120),corner)
    assert.equal(await page.locator('[data-layer="Walls2"]').count(),0)
    const sample=async(x,y,aim,expectedSide,expected)=>{
      await press("i");await page.mouse.move(...await target(x,y,aim))
      await ready()
      assert.equal(await page.evaluate(()=>mapper.state.edgePreview?.side),expectedSide)
      await put(x,y,aim)
      assert.deepEqual(await selected(),["Walls",expected])
    }
    await sample(120,120,"N","N",opening)
    await sample(120,120,"W","W",west)
    await press("e");await page.mouse.move(...await target(120,120,"W"));await shot("corner")
    await put(120,120,"W")
    const withoutWest={...corner};delete withoutWest["0_Walls2"]
    assert.deepEqual(await square(120,120),withoutWest)
    await press("Control+z");await act("plan");await edge("N")
    await sample(120,120,"W","N",opening)
    await press("e");await put(120,120,"W")
    const withoutNorth={...corner};delete withoutNorth["0_Walls"]
    assert.deepEqual(await square(120,120),withoutNorth)
    await press("Control+z");await press("Control+y");await press("Control+z")
    await press("v");await put(120,120)
    await press("Control+c");await press("Control+v");await put(121,120)
    assert.deepEqual(await square(121,120),{"0_Walls":opening})
    await edge("W");await press("v");await put(120,120)
    await press("Delete");assert.deepEqual(await square(120,120),withoutWest)
    await press("Control+z")
    await act("buildings");await click('.building-tabs [data-action="openings"]')
    assert.equal(await page.inputValue("#b-edge-side"),"W")
    await page.selectOption("#b-edge","window");await shot("wall-openings")
    await click("#b-renovate")
    const withWindow={...corner,"0_Walls2":"walls_interior_house_01_24","0_Windows":"fixtures_windows_01_56"}
    assert.deepEqual(await square(120,120),withWindow)
    await reopen()
    assert.deepEqual(await square(120,120),withWindow)
    console.log("PASS corner, fixtures, automatic and pinned selection, erase, area operations, undo, change opening and reopen")
    await layer("Walls");await sample(120,120,"W","W",withWindow["0_Walls2"])
    await choose("walls_interior_house_01_2");await put(122,120)
    await choose(opening);await put(122,120)
    assert.deepEqual(Object.values(await square(122,120)).sort(),["walls_interior_house_01_0",opening])
    await press("Control+z")
    assert.deepEqual(await square(122,120),{"0_Walls":"walls_interior_house_01_2"})
    await page.setViewportSize({width:1024,height:700});await ready()
    await press("i");await page.mouse.move(...await target(120,120,"N"))
    await shot("compact")
    assert.ok(await page.locator("#edge-target").evaluate(el=>el.scrollWidth<=el.clientWidth&&el.getBoundingClientRect().bottom<innerHeight))
    await page.setViewportSize({width:1536,height:960})
    console.log("PASS split a native single corner, restore original and compact controls")

    // Brush and fill the same side through both possible slot orders.
    const solid="walls_interior_house_01_1"
    await choose(west);await put(118,122)
    await choose(solid);await press("l");await drag(118,120,122,"N")
    await choose(west);await press("u");await drag(119,120,122,"W")
    const walls=async ids=>{
      for(let x=118;x<=120;x++)
        assert.deepEqual(Object.values(await square(x,122)).sort(),[...ids].sort())
    }
    await walls([solid,west])
    await choose(opening);await press("k");await put(118,122,"N")
    await walls([opening,west])
    await press("e");await drag(118,120,122,"N")
    await walls([west])
    await press("Control+z")
    await walls([opening,west])
    await press("v");await put(118,122)
    await press("Control+c");await press("Control+v");await put(119,123)
    assert.deepEqual(Object.values(await square(119,123)).sort(),[opening,west].sort())
    await press("Escape")
    await click('[data-layer="Walls"] .lock')
    await press("e");await put(118,122,"N")
    await walls([opening,west])
    await click('[data-layer="Walls"] .lock')
    console.log("PASS line, rectangle, edge fill, eraser drag, two-edge copy and layer lock")

    await act("atlas");await page.waitForSelector("#atlas")
    for(const [key,n] of Object.entries({ax:32,ay:46,aw:1,ah:1}))await page.fill("#"+key,String(n))
    await click("#copy-cells")
    await page.waitForFunction(()=>mapper.state.world.doc.vanilla?.roomVersion===1,null,{timeout:50000})
    await go(238,119)
    await layer("Walls")
    const original=await square(238,119)
    assert.equal(original["0_Stack02"],"walls_interior_house_04_75")
    await sample(238,119,"W","W",original["0_Walls"])
    await sample(238,119,"N","N",original["0_Stack02"])
    await choose(west);await put(238,119)
    const patched={...original,"0_Walls":west}
    assert.deepEqual(await square(238,119),patched)
    await press("e");await put(238,119,"N")
    const deleted={...patched};delete deleted["0_Stack02"]
    assert.deepEqual(await square(238,119),deleted)
    await press("Control+z");await press("Control+z")
    assert.deepEqual(await square(238,119),original)
    await press("Control+y")
    await reopen()
    assert.deepEqual(await square(238,119),patched)
    assert.deepEqual(errors,[])
    console.log("PASS Rosewood 32,46 imported west wall and north doorway, preserving both trim pieces, frame and door")
  }catch(error){
    console.error("Editor",await selected(),await page.textContent("#notice"),await page.textContent("#problem"))
    await page.screenshot({path:path.join(root,"error.png")})
    throw error
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
