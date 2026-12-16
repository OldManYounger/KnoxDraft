// SPDX-License-Identifier: MPL-2.0
// Run through basements_ui.py. All edits use the editor's public UI.
const assert=require("node:assert/strict")
const path=require("node:path")
const {chromium}=require(process.env.PLAYWRIGHT_PATH||"playwright")
const root=process.env.MAPPER_BASEMENTS_DIR,url=process.env.MAPPER_BASEMENTS_URL
assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/#[-\w]{43}$/)
assert.equal(path.dirname(root),path.resolve(__dirname,"../build/basement-tests"))

async function run(){
  const browser=await chromium.launch({headless:true,channel:process.env.CHROME_CHANNEL||"chrome"})
  const page=await browser.newPage({viewport:{width:1536,height:900}})
  page.setDefaultTimeout(25000)
  const errors=[]
  page.on("pageerror",e=>errors.push(String(e)))
  page.on("response",r=>{if(r.status()>=400)errors.push(r.status()+" "+new URL(r.url()).pathname)})
  await page.route("**/api/launch?*",r=>{errors.push("Unexpected game launch");return r.abort()})
  const loc=q=>page.locator(q)
  const click=q=>loc(q).click()
  const act=k=>click('[data-action="'+k+'"]:visible')
  const input=(q,v)=>loc(q).fill(String(v))
  const pick=(q,v)=>loc(q).selectOption(v)
  const press=k=>page.keyboard.press(k)
  const read=k=>page.evaluate(k=>mapper.state.world.doc[k],k)
  const ready=()=>page.waitForFunction(()=>window.mapper&&!mapper.view.frame)
  const shot=async name=>{await ready();await page.screenshot({path:path.join(root,name+".png")})}
  const saveReload=async()=>{
    const id=await read("id")
    await act("save");await page.waitForFunction(()=>document.querySelector("#saved").textContent==="Saved")
    await page.reload();await ready()
    assert.equal(await read("id"),id)
  }
  const apply=async button=>{
    await click(button)
    await page.waitForFunction(()=>!document.querySelector("dialog").open||document.querySelector("#problem").textContent)
    assert.ok(!await loc("dialog").isVisible(),await loc("#problem").textContent())
  }
  const point=(x,y)=>page.evaluate(([x,y])=>{
    const c=document.querySelector("#scene"),r=c.getBoundingClientRect()
    const [a,b]=mapper.view.project(x+.5,y+.5)
    if(document.elementFromPoint(a+r.left,b+r.top)!==c)throw Error("Obstructed canvas tile "+x+","+y)
    return [a+r.left,b+r.top]
  },[x,y])
  const go=async(x,y)=>{
    await act("goto")
    await input("#gx",8960+x);await input("#gy",8960+y);await input("#gz",0)
    await click('button[form="location"]');await ready()
  }
  const configure=async()=>{
    await act("features");await pick("#zone-kind","basement")
    assert.ok(await loc("#zone-add").isHidden())
    await click("#zone-configure");await loc("#basement-direction").waitFor()
  }
  const building=async(x,levels,only=false)=>{
    await act("buildings")
    if(only)await loc("#b-basement-only").check()
    else await loc("#b-replace").check()
    await input("#b-width",8);await input("#b-height",7)
    await input("#b-basements",levels)
    await input("#b-x",8960+x);await input("#b-y",8960+108)
    if(levels){
      await pick("#b-level","-1")
      assert.equal(await loc("#b-cellar").inputValue(),"storage")
      const button=await loc("#b-place").boundingBox()
      assert.ok(button&&button.y+button.height<=page.viewportSize().height)
      await shot(only?"retrofit":"fixed")
    }
    await apply("#b-place")
  }
  const opening=async action=>{
    await act("buildings");await click('.building-tabs [data-action="floorOpenings"]')
    for(const [key,value] of Object.entries({x:9074,y:9069,w:1,h:3,z:0}))await input("#b-opening-"+key,value)
    await pick("#b-opening-action",action)
    await shot(action);await apply("#b-opening-apply")
  }
  const stairTiles=()=>page.evaluate(()=>[109,110,111].map(y=>{
    const w=mapper.state.world
    return [w.doc.voids?.["114,"+y]??0,w.tile("0_Floor",114,y)??null,w.tile("-1_Furniture",114,y)]
  }))
  try{
    await page.goto(url);await ready()
    await configure()
    await pick("#basement-direction","W")
    await input("#basement-x",1);await input("#basement-y",3)
    await pick("#basement-access","ba_interior_west_02")
    await apply("#zone-apply")
    const marker=(await read("gameplay")).at(-1)
    assert.equal(marker.value,"W")
    assert.equal(marker.access,"ba_interior_west_02")
    await saveReload()
    assert.deepEqual((await read("gameplay")).at(-1),marker)
    console.log("PASS procedural basement on an authored project")

    await act("atlas");await loc("#atlas").waitFor()
    for(const [id,n] of Object.entries({ax:35,ay:35,aw:1,ah:1}))await input("#"+id,n)
    await click("#copy-cells")
    await page.waitForFunction(()=>mapper.state.world.doc.vanilla?.roomVersion===1)
    const before=await read("rooms")
    await building(108,2)
    const added=(await read("rooms")).slice(before.length)
    assert.deepEqual(added.map(r=>r.z),[-2,-1,0])
    const open=[42,41,40].map(n=>[1,null,"fixtures_stairs_01_"+n])
    assert.deepEqual(await stairTiles(),open)
    await opening("fill")
    const closed=await stairTiles()
    assert.ok(closed.every(([hole,id,stair])=>!hole&&id&&stair))
    await opening("cut")
    assert.deepEqual(await stairTiles(),open)
    await act("undo");assert.deepEqual(await stairTiles(),closed)
    await act("redo");assert.deepEqual(await stairTiles(),open)
    await building(124,0)
    const houses=await read("rooms")
    await building(124,1,true)
    const excavated=await read("rooms")
    assert.deepEqual(excavated.slice(0,-1),houses)
    assert.equal(excavated.at(-1).z,-1)
    await act("undo");assert.deepEqual(await read("rooms"),houses)
    console.log("PASS imported two-level basement, manual openings, retrofit and undo/redo")

    await act("iso");await go(128,111);await press("v")
    await page.mouse.move(...await point(124,108));await page.mouse.down()
    await page.mouse.move(...await point(131,114),{steps:5});await page.mouse.up()
    await configure()
    assert.equal(await loc("#zone-w").inputValue(),"8")
    assert.equal(await loc("#zone-h").inputValue(),"7")
    await input("#basement-x",8)
    assert.ok(await loc("#zone-apply").isDisabled())
    assert.match(await loc("#basement-result").innerText(),/stair tiles/)
    await click("#basement-suggest")
    assert.ok(await loc("#zone-apply").isEnabled())
    await input("#zone-x",9068)
    assert.match(await loc("#basement-result").innerText(),/fixed basement/)
    await input("#zone-x",8970);await input("#zone-y",9193)
    assert.match(await loc("#basement-result").innerText(),/marker overlaps/)
    await input("#zone-x",9084);await input("#zone-y",9068)
    await click("#basement-preview")
    assert.equal(await loc("#basement-y").inputValue(),"3")
    await input("#basement-x",1);await input("#basement-y",1)
    await pick("#basement-access","ba_interior_north_06")
    await shot("settings")
    await page.setViewportSize({width:860,height:570})
    for(const id of ["#zone-apply","#basement-result"]){
      const bounds=await loc(id).boundingBox()
      assert.ok(bounds&&bounds.y>=0&&bounds.y+bounds.height<=570)
    }
    await shot("compact")
    await page.setViewportSize({width:1536,height:900})
    await apply("#zone-apply")
    const created={kind:"basement",box:[124,108,8,7],value:"N",stairX:1,stairY:1,access:"ba_interior_north_06"}
    assert.deepEqual(await read("gameplay"),[created])
    await click('[data-toolbutton="zones"]');await pick("#zone-filter","basement")
    await ready();await page.mouse.click(...await point(126,110))
    assert.match(await loc("#zone-selection").innerText(),/Procedural basement/)
    await shot("picked");await act("zoneEdit")
    await input("#zone-x",9085);await input("#zone-w",7)
    await pick("#basement-direction","W")
    assert.equal(await loc("#basement-access").inputValue(),"")
    await input("#basement-x",1);await input("#basement-y",3)
    await apply("#zone-apply")
    const edited={kind:"basement",box:[125,108,7,7],value:"W",stairX:1,stairY:3}
    assert.deepEqual(await read("gameplay"),[edited])
    await act("features");await input("#zone-search","basement")
    await click("#zone-list [data-zone-edit]")
    assert.equal(await loc("#basement-direction").inputValue(),"W")
    await press("Escape");await ready()
    await page.mouse.click(...await point(126,110));await act("zoneDelete")
    assert.deepEqual(await read("gameplay"),[])
    await act("undo");assert.deepEqual(await read("gameplay"),[edited])
    await go(13,237);await pick("#zone-filter","basement")
    await page.mouse.click(...await point(13,237))
    assert.match(await loc("#zone-selection").innerText(),/Vanilla zone · Basement/)
    await act("zoneDelete");assert.equal((await read("removedZones")).length,1)
    await act("undo");assert.deepEqual(await read("removedZones")??[],[])
    await saveReload()
    assert.deepEqual(await read("gameplay"),[edited])
    assert.deepEqual(await read("rooms"),houses)
    assert.deepEqual(await stairTiles(),open)
    console.log("PASS marker placement, validation, preview, move, resize, access, search, selection, deletion and save/reopen")

    if(!process.argv.includes("--tools-only")){
      await act("export");await loc('dialog [data-action="build"],dialog .log .error').first().waitFor()
      assert.equal(await loc("dialog .log .error").count(),0,await loc("dialog").innerText())
      await click('dialog [data-action="build"]')
      await loc("#job .good,#job .error").first().waitFor({timeout:120000})
      assert.equal(await loc("#job .error").count(),0,await loc("#job").innerText())
      await shot("export")
    }
    assert.deepEqual(errors,[])
  }catch(error){
    console.error(errors,(await loc("#dialog").innerText({timeout:500}).catch(()=>"")).slice(0,1200),await loc("#notice").textContent())
    await page.screenshot({path:path.join(root,"failure.png")})
    throw error
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
