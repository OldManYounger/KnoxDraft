// SPDX-License-Identifier: MPL-2.0
// Run via zones_ui.py. All edits below use the editor's controls and canvas.
const assert=require("node:assert/strict")
const fs=require("node:fs")
const path=require("node:path")
const {chromium}=require(process.env.PLAYWRIGHT_PATH||"playwright")
const root=process.env.MAPPER_ZONES_DIR,url=process.env.MAPPER_ZONES_URL
assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/)
assert.equal(path.dirname(root),path.resolve(__dirname,"../build/zone-tests"))
const file=name=>path.join(root,name)

async function run(){
  const browser=await chromium.launch({headless:true,channel:process.env.CHROME_CHANNEL||"chrome"})
  const page=await browser.newPage({viewport:{width:1600,height:960}})
  page.setDefaultTimeout(25000)
  const errors=[],results={}
  page.on("pageerror",e=>errors.push(String(e)))
  page.on("response",r=>{if(r.status()>=400)errors.push(r.status()+" "+r.url())})
  await page.route("**/api/launch?*",r=>{errors.push("Unexpected game launch");return r.abort()})
  const loc=q=>page.locator(q)
  const click=q=>loc(q).click()
  const press=k=>page.keyboard.press(k)
  const act=a=>click('[data-action="'+a+'"]:visible')
  const input=(q,v)=>loc(q).fill(String(v))
  const ready=()=>page.waitForFunction(()=>window.mapper&&!mapper.view.frame)
  const shot=async name=>{
    await ready()
    const panel=await loc("#zone-selection").boundingBox(),notice=await loc("#notice").boundingBox()
    if(panel&&notice)assert.ok(panel.y+panel.height<=notice.y||notice.y+notice.height<=panel.y,
      "A notice covers the zone selection panel ("+name+")")
    await page.screenshot({path:file(name+".png")})
  }
  const field=k=>page.evaluate(k=>mapper.state.world.doc[k],k)
  const tiles=()=>page.evaluate(async()=>{
    const {layers,ground,voids}=mapper.state.world.doc
    const bytes=new TextEncoder().encode(JSON.stringify([layers,ground,voids]))
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)))
  })
  const go=async(x,y,z=0)=>{
    const [a,b]=await field("origin")
    await act("goto")
    await input("#gx",a*256+x);await input("#gy",b*256+y);await input("#gz",z)
    await click('button[form="location"]')
    await ready()
  }
  const point=(x,y)=>page.evaluate(([x,y])=>{
    const c=document.querySelector("#scene"),r=c.getBoundingClientRect()
    const [u,v]=mapper.view.project(x+.5,y+.5)
    if(document.elementFromPoint(u+r.left,v+r.top)!==c)throw Error("Obstructed canvas tile "+x+","+y)
    return [u+r.left,v+r.top]
  },[x,y])
  const hit=async(x,y)=>{await ready();await page.mouse.click(...await point(x,y))}
  const importCopy=async(cx,cy)=>{
    await act("atlas");await loc("#atlas").waitFor()
    for(const [id,n] of [["ax",cx],["ay",cy],["aw",1],["ah",1]])await input("#"+id,n)
    await click("#copy-cells")
    await page.waitForFunction(origin=>{
      const d=mapper.state.world.doc
      return d.vanilla?.roomVersion===1&&d.origin.join()===origin
    },[cx,cy].join())
  }
  const openZones=async()=>{
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/zones")),press("z")])
    const data=await response.json()
    return data.rows||data
  }
  const filter=k=>loc("#zone-filter").selectOption(k)
  const info=()=>loc("#zone-selection").innerText()
  const active=()=>loc('[data-toolbutton="zones"]').getAttribute("aria-pressed")
  const feature=async(kind,value)=>{
    await act("features")
    await loc("#zone-kind").selectOption(kind)
    if(["heat","street"].includes(kind))await input("#zone-value",value)
    else await loc("#zone-value").selectOption(value)
    await click("#zone-add")
    await loc("dialog").waitFor({state:"hidden"})
  }
  try{
    await page.goto(url);await ready()
    const originalTiles=await tiles(),rooms=await field("rooms"),start=await field("spawn")
    await act("iso");await go(121,121)
    await press("z")
    assert.equal(await active(),"true")
    await filter("room");await hit(121,121)
    assert.match(await info(),/livingroom/i)
    await press("Delete");assert.deepEqual(await field("rooms"),[])
    await press("Control+z");assert.deepEqual(await field("rooms"),rooms)
    await press("Control+y");assert.deepEqual(await field("rooms"),[])
    await act("undo")
    await act("plan")
    for(const [kind,key,x,y] of [["road","roads",124,135],["parking","parking",131,129]]){
      const rows=await field(key)
      assert.equal(rows.length,1)
      await go(x,y);await filter(kind);await hit(x,y);await act("zoneDelete")
      assert.deepEqual(await field(key),[])
      assert.deepEqual(await tiles(),originalTiles)
      await act("undo");assert.deepEqual(await field(key),rows)
    }
    console.log("PASS authored room, road and vehicle stall deletion without painting or erasing")

    // The first square includes every gameplay type, a room and a heat chunk.
    await go(120,120);await press("v")
    await page.mouse.move(...await point(119,119));await page.mouse.down()
    await page.mouse.move(...await point(121,121),{steps:4});await page.mouse.up()
    const oldHeat=await field("heat")
    const items={zone:"TownZone",street:"Linden Lane",parking:"E",biome:"96",map:"forest",spawn:"unemployed"}
    for(const [kind,value] of Object.entries(items))await feature(kind,value)
    await feature("heat",4)
    const gameplay=await field("gameplay"),heat=await field("heat")
    assert.deepEqual(gameplay,Object.entries(items).map(([kind,value])=>
      ({kind,value,box:kind==="spawn"?[119,119,1,1]:[119,119,3,3]})))
    assert.deepEqual(heat,{...oldHeat,"14,14":4,"14,15":4,"15,14":4,"15,15":4})
    await click('[data-toolbutton="zones"]')
    await filter("all");await hit(119,119)
    await shot("overlap")
    const hits=[]
    for(let i=0;i<8;i++){hits.push(await info());await act("zoneNext")}
    assert.equal(new Set(hits).size,8)
    assert.equal(await info(),hits[0],"Cycling must wrap back to the first overlapping zone")
    await press("[");assert.equal(await info(),hits.at(-1))
    await press("]");assert.equal(await info(),hits[0])
    assert.match(hits[0],/livingroom/i)
    assert.match(hits.join(" "),/heat/i)
    results.overlapping=hits.length
    const labels={zone:/TownZone/,street:/Linden Lane/,parking:/Vehicle stall/,biome:/DeepForest/,
      map:/Map feature.*forest/,spawn:/Extra spawn/}
    for(const kind of Object.keys(items)){
      assert.match(hits.join(" "),labels[kind])
      await filter(kind);await hit(119,119)
      assert.match(await info(),labels[kind])
      await act("zoneDelete")
      assert.deepEqual(await field("gameplay"),gameplay.filter(f=>f.kind!==kind))
      assert.deepEqual(await field("spawn"),start)
      await act("undo");assert.deepEqual(await field("gameplay"),gameplay)
    }
    results.gameplay=Object.keys(items)
    await filter("heat");await hit(120,120);await act("zoneDelete")
    const single={...heat};delete single["15,15"]
    assert.deepEqual(await field("heat"),single)
    await act("undo");await hit(120,120);await press("Shift+Delete")
    assert.deepEqual(await field("heat"),oldHeat)
    await act("undo");assert.deepEqual(await field("heat"),heat)
    await hit(120,120);await press("Escape");await press("Delete")
    assert.equal(await active(),"true")
    assert.deepEqual(await field("heat"),heat)
    assert.deepEqual(await field("rooms"),rooms)
    assert.deepEqual(await field("spawn"),start)
    assert.deepEqual(await tiles(),originalTiles)
    console.log("PASS overlapping gameplay, heat chunk and connected area, Escape and original tiles")

    const applyZone=async()=>{
      await click("#zone-apply")
      await page.waitForFunction(()=>!document.querySelector("dialog").open||
        document.querySelector("#problem")?.textContent)
      assert.ok(!await loc("dialog").isVisible(),await loc("#problem").textContent().catch(()=>""))
    }
    for(const [kind,next] of Object.entries({zone:"ZombiesType",street:"Maple Way",parking:"fire",
                                              biome:"79",map:"Industrial",spawn:"doctor"})){
      if(kind==="street"){
        await act("features")
        await click('[data-zone-edit="1"]')
        await input("#street-name",next);await input("#street-width",6)
        await loc("#street-axis").selectOption("y")
      }else{
        await filter(kind);await hit(119,119);await act("zoneEdit")
        if(kind==="parking")await loc("#vehicle-distribution").selectOption(next)
        else await loc("#zone-type").selectOption(next)
      }
      await input("#zone-x",43*256+118)
      if(kind!=="spawn")await input("#zone-w",4)
      if(kind==="zone"){
        await loc("#zone-name").selectOption({value:"Factory"})
        await input("#zone-z",1)
      }
      await applyZone()
      const changed=(await field("gameplay")).find(f=>f.kind===kind)
      assert.equal(changed.box[0],118)
      assert.equal(changed.box[2],kind==="spawn"?1:4)
      assert.equal(kind==="parking"?changed.vehicle.distribution:changed.value,next)
      if(kind==="street")assert.deepEqual([changed.axis,changed.width],["y",6])
      if(kind==="zone")assert.deepEqual([changed.name,changed.z],["Factory",1])
      await act("undo");assert.deepEqual(await field("gameplay"),gameplay)
      await go(120,120)
    }
    await filter("heat");await hit(120,120);await press("Enter")
    await loc("#zone-connected").check();await input("#zone-intensity",9)
    await applyZone()
    assert.deepEqual(await field("heat"),{...oldHeat,"14,14":9,"14,15":9,"15,14":9,"15,15":9})
    await act("undo");assert.deepEqual(await field("heat"),heat)
    await go(124,135);await filter("road");await hit(124,135);await act("zoneEdit")
    await loc("#zone-type").selectOption("secondary");await applyZone()
    assert.deepEqual(await field("roads"),[]);assert.equal((await field("gameplay")).at(-1).value,"secondary")
    await act("undo")
    assert.deepEqual(await tiles(),originalTiles)
    console.log("PASS zone properties on the map and in the list, size, location, floors, connected heat and road type")
    await act("features")
    await input("#zone-search","primary spawn")
    await click("#zone-list [data-zone-edit]")
    await input("#zone-x",43*256+116);await input("#zone-y",32*256+117)
    await applyZone();assert.deepEqual(await field("spawn"),[116,117,0])
    await act("undo");assert.deepEqual(await field("spawn"),start)
    await act("features");await loc("#zone-group").selectOption("heat")
    await loc("#zone-list [data-zone-edit]").first().click()
    await loc("#zone-intensity").waitFor()
    await press("Escape")
    await act("features");await loc("#zone-group").selectOption("rooms")
    await input("#zone-search","livingroom")
    await loc("#zone-list [data-zone-edit]").first().click()
    await loc("#room-name").waitFor()
    await press("Escape")
    console.log("PASS searchable room, heat and required spawn controls")

    await importCopy(35,35)
    const id=await field("id"),original=await field("rooms"),nativeTiles=await tiles()
    const nativeHeat=await field("heat")
    assert.equal(original.length,20)
    assert.equal(original[0].source,"v35_35_0")
    assert.equal(original[1].source,original[0].source)
    await act("iso");await go(13,239)
    const references=await openZones()
    // Use the largest selection panel (cycle, edit and both delete buttons).
    await filter("all");await hit(13,239)
    assert.match(await info(),/livingroom/i)
    results.windows=[]
    for(const [width,height] of [[1280,720],[1024,600],[960,540],[800,500]]){
      await page.setViewportSize({width,height})
      await shot("window-"+width)
      const layout=await page.evaluate(()=>{
        const panel=document.querySelector("#zone-selection"),toolbar=document.querySelector("#toolbar")
        const controls=[...panel.querySelectorAll("button"),document.querySelector("#zone-filter"),
          document.querySelector('[data-toolbutton="zones"]')]
        const blocked=controls.filter(el=>{
          const r=el.getBoundingClientRect()
          return !el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
        }).map(el=>el.dataset.action||el.dataset.toolbutton||el.id)
        return {width:innerWidth,height:innerHeight,toolbarOverflow:toolbar.scrollWidth-toolbar.clientWidth,
          blocked,panelHeight:panel.clientHeight}
      })
      console.log("Layout",layout)
      results.windows.push(layout)
      assert.deepEqual(layout.blocked,[])
      await act("zoneNext");await act("zonePrev")
      assert.match(await info(),/livingroom/i)
    }
    await page.setViewportSize({width:1600,height:960})
    await filter("room");await hit(13,239)
    await shot("imported")
    await act("zoneEdit")
    assert.equal(await loc("#room-name").inputValue(),"livingroom")
    assert.equal(await loc("#room-x").inputValue(),"8972")
    await input("#room-name","office");await click('button[form="room-fields"]')
    await loc("dialog").waitFor({state:"hidden"})
    assert.deepEqual(await field("rooms"),original.map((r,i)=>i<2?{...r,name:"office"}:r))
    await act("undo");assert.deepEqual(await field("rooms"),original)
    await hit(13,239)
    await press("Delete");assert.deepEqual(await field("rooms"),original.slice(1))
    await press("Control+z");assert.deepEqual(await field("rooms"),original)
    await press("Control+y");assert.deepEqual(await field("rooms"),original.slice(1))
    await act("undo")
    // The same tile is a bathroom above the living room.
    await act("up");await hit(13,239)
    assert.match(await info(),/bathroom/i)
    await act("zoneDelete")
    assert.deepEqual(await field("rooms"),original.filter((r,i)=>i!==8))
    await act("undo");await act("down")
    await filter("heat");await hit(13,239);await press("Delete")
    const cleared={...nativeHeat};delete cleared["1,29"]
    assert.deepEqual(await field("heat"),cleared)
    await act("undo")
    console.log("PASS linked room rectangle, current floor only and imported heat removal")

    // Choose a supported reference and cycle through any overlapping rows.
    const row=references.find(r=>r.removable&&!r.referenceOnly&&r.z===0)||references.find(r=>r.removable)
    results.reference=null
    if(row){
      const [x,y,w,h]=row.box
      const a=Math.max(0,Math.min(255,x+(w>>1))),b=Math.max(0,Math.min(255,y+(h>>1)))
      await go(a,b,row.z);await filter("reference");await hit(a,b)
      const overlaps=references.filter(({z,box:[x,y,w,h]})=>z===row.z&&x<=a&&a<x+w&&y<=b&&b<y+h)
      for(let i=1;i<overlaps.length&&!(await info()).includes(row.type);i++)await act("zoneNext")
      assert.ok((await info()).includes(row.type),await info())
      if(overlaps.length===2&&overlaps.some(r=>!r.removable)){
        await hit(a,b)
        assert.ok(!(await info()).includes(row.type),"Repeated clicks must cycle overlapping references")
        await press("Delete")
        await shot("locked")
        assert.deepEqual((await field("removedZones"))||[],[])
        await hit(a,b)
        assert.ok((await info()).includes(row.type))
      }
      await shot("reference");await act("zoneDelete")
      assert.deepEqual(await field("removedZones"),[row.id])
      await act("undo");assert.deepEqual((await field("removedZones"))||[],[])
      await act("redo");assert.deepEqual(await field("removedZones"),[row.id])
      results.reference=row.id
      console.log("PASS vanilla reference removal and history",row.type)
    }else console.log("SKIP no removable reference in 35,35")

    await act("plan");await go(13,239);await filter("room");await hit(13,239)
    await act("zoneWhole")
    const edited=original.slice(2)
    assert.deepEqual(await field("rooms"),edited)
    await act("undo");assert.deepEqual(await field("rooms"),original)
    await act("redo");assert.deepEqual(await field("rooms"),edited)
    assert.deepEqual(await field("heat"),nativeHeat)
    assert.deepEqual(await tiles(),nativeTiles)
    await shot("deleted")
    await act("save");await page.waitForFunction(()=>document.querySelector("#saved").textContent==="Saved")
    await page.reload();await ready();await act("projects")
    await loc("button[data-load]").filter({hasText:id.slice(-8)}).first().click()
    await page.waitForFunction(id=>mapper.state.world.doc.id===id,id)
    assert.deepEqual(await field("rooms"),edited)
    assert.deepEqual(await field("heat"),nativeHeat)
    assert.deepEqual(await tiles(),nativeTiles)
    assert.deepEqual((await field("removedZones"))||[],row?[row.id]:[])
    results.remainingRectangles=edited.length
    console.log("PASS whole linked room deletion and save/reopen with all tiles preserved")

    if(!process.argv.includes("--tools-only")){
      await act("export")
      await loc('dialog [data-action="build"],dialog .log .error').first().waitFor()
      assert.equal(await loc("dialog .log .error").count(),0,await loc("dialog").textContent())
      await click('dialog [data-action="build"]')
      await loc("#job .good,#job .error").first().waitFor({timeout:120000})
      assert.equal(await loc("#job .error").count(),0,await loc("#job").textContent())
      assert.match(await loc("#room-changes").textContent(),/0 added · 1 updated · 0 removed/)
      assert.equal(path.dirname(await loc("#job p small").first().textContent()),file("build/editor"))
      await shot("export");await click("dialog h2 button")
    }

    // Both miss coordinates are inside their shape's bounding rectangle.
    // A rectangular hit test would incorrectly pick a zone at either tile.
    for(const sample of [
      {cell:[41,39],geometry:"polygon",type:"ZombiesType",name:"Factory",box:[193,109,41,60],
        hit:[204,136],miss:[195,158],view:"plan",zoomOut:10},
      {cell:[32,46],geometry:"polyline",type:"Nav",name:"",box:[78,194,16,35],
        hit:[84,214],miss:[89,202],view:"iso",zoomOut:7}
    ]){
      await importCopy(...sample.cell);await act(sample.view);await go(...sample.hit)
      const original=await tiles(),rows=await openZones()
      const row=rows.find(r=>r.type===sample.type&&r.name===sample.name&&r.geometry===sample.geometry&&
        r.box.join()===sample.box.join())
      assert.ok(row?.removable,"Missing expected native "+sample.geometry)
      await filter("reference")
      for(let i=0;i<sample.zoomOut;i++)await press("-")
      await hit(...sample.miss)
      assert.ok(await loc("#zone-selection").isHidden(),"Selected an empty corner of "+sample.geometry)
      await hit(...sample.hit)
      assert.ok((await info()).includes(sample.type))
      assert.ok((await info()).includes(sample.name))
      const hide=sample.geometry==="polyline"
      assert.equal(row.referenceOnly,hide)
      assert.equal(await loc('[data-action="zoneDelete"]').innerText(),hide?"Hide":"Delete")
      await shot(sample.geometry)
      await act("zoneEdit")
      if(hide)await input("#line-width",2)
      else await loc("#native-name").selectOption({value:"Bar"})
      await shot(sample.geometry+"-edit")
      await applyZone()
      const changed=(await field("editedZones"))[row.id]
      assert.equal(hide?changed.lineWidth:changed.name,hide?2:"Bar")
      if(!hide){
        await act("features");await loc("#zone-group").selectOption("reference")
        await input("#zone-search","Bar · edited")
        await click("#zone-list [data-zone-edit]")
        assert.equal(await loc("#native-name").inputValue(),"Bar")
        await click("#zone-revert")
        await loc("dialog").waitFor({state:"hidden"})
        assert.deepEqual(await field("editedZones"),{})
        await act("undo")
        assert.equal((await field("editedZones"))[row.id].name,"Bar")
      }
      await act("undo");assert.deepEqual((await field("editedZones"))||{},{})
      await hit(...sample.hit)
      await act("zoneDelete")
      assert.deepEqual(await field("removedZones"),[row.id])
      await hit(...sample.hit)
      assert.ok(await loc("#zone-selection").isHidden())
      await press("Control+z")
      assert.deepEqual((await field("removedZones"))||[],[])
      await hit(...sample.hit)
      assert.ok((await info()).includes(sample.type))
      assert.deepEqual(await tiles(),original)
      results[sample.geometry]=row.id
      console.log("PASS native",sample.geometry,sample.type,"hit, miss, removal and undo")
    }
    assert.deepEqual(errors,[])
    fs.writeFileSync(file("browser.json"),JSON.stringify(results,null,2))
  }catch(err){
    console.error(errors,await loc("#notice").textContent(),(await loc("#dialog").textContent()).slice(0,1600))
    await page.screenshot({path:file("failure.png")});throw err
  }finally{await browser.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1})
