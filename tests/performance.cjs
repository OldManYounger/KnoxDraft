// SPDX-License-Identifier: MPL-2.0
// Real native cell, local test server, separate Edge app profile. No player projects.
const assert=require("node:assert/strict")
const fs=require("node:fs")
const os=require("node:os")
const path=require("node:path")
const {chromium}=require(process.env.PLAYWRIGHT_PATH||"playwright")
const root=path.resolve(__dirname,"../build/rosewood-perf")
const large=process.argv.includes("--large")
const reportPath=path.join(root,large?"large.json":"performance.json")
const url=process.env.MAPPER_TEST_URL
assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/#[-\w]{43}$/)

async function measure([action,frames]){
  const {view:v,state:s}=mapper,canvas=v.canvas,rect=canvas.getBoundingClientRect()
  const raf=()=>new Promise(resolve=>requestAnimationFrame(resolve))
  const summary=values=>{
    const a=values.slice().sort((a,b)=>a-b)
    const q=n=>+a[Math.ceil(a.length*n)-1].toFixed(2)
    return {p50:q(.5),p95:q(.95),max:q(1)}
  }
  const intervals=[],draws=[],costs=[]
  let peakHeap=0,peakPages=0
  const methods=["draw","floor","minimap","overview"]
  const originals={},calls={},times={}
  for(const name of methods){
    calls[name]=times[name]=0
    originals[name]=v[name]
    v[name]=function(...args){
      const start=performance.now()
      try{return originals[name].apply(this,args)}
      finally{calls[name]++;times[name]+=performance.now()-start}
    }
  }
  const [cx,cy]=[v.x,v.y],world=s.world
  const cursor=(u,w)=>canvas.onpointermove({clientX:rect.left+u,clientY:rect.top+w})
  const stroke=action==="stroke"
  if(stroke)world.begin("Benchmark brush")
  try{
    let previous=await raf()
    for(let i=0;i<frames+5;i++){
      const start=performance.now(),count=calls.draw
      if(action==="pan")v.center(cx+(i-4)*7/v.scale,cy-(i-4)*5/v.scale)
      if(action==="hover")cursor(v.w*.5+Math.sin(i*.55)*v.w*.35,v.h*.5+Math.cos(i*.4)*v.h*.25)
      if(action==="steady")cursor(v.w*.5+i%3,v.h*.5+1)
      if(stroke||action==="commit"){
        if(!stroke)world.begin("Benchmark click")
        const x=128+i%5-2,y=128+Math.floor(i/5)-2
        world.set("0_Furniture",x,y,"furniture_tables_low_01_2")
        if(!stroke)world.commit()
        v.dirty()
      }
      const next=await raf()
      peakHeap=Math.max(peakHeap,performance.memory?.usedJSHeapSize||0)
      peakPages=Math.max(peakPages,v.tex.pages?.size||0)
      if(i>=5){
        intervals.push(next-previous)
        draws.push(calls.draw>count?v.lastStats.ms:0)
        costs.push(performance.now()-start)
      }
      previous=next
    }
  }finally{
    if(stroke){world.cancel();v.dirty()}
    Object.assign(v,originals)
  }
  return {action,frames,intervalMs:summary(intervals),drawMs:summary(draws),toFrameMs:summary(costs),
    calls,ms:Object.fromEntries(methods.map(k=>[k,+times[k].toFixed(1)])),sheets:v.tex.cache.size,
    peakSampledHeapBytes:peakHeap,peakPages}
}

// Run readbacks last. Chromium can switch the rasterizer after a canvas read.
async function checkDrawing(page,ready){
  const at=async(x,y,scale,iso=true)=>{
    await page.evaluate(([x,y,scale,iso])=>{
      const {view:v,state:s}=mapper
      v.scale=scale;v.iso=iso;s.cursor=null;v.dirty();v.center(x,y)
    },[x,y,scale,iso])
    await ready()
  }
  const comparisons=[]
  for(const iso of [true,false]){
    await at(160,44,18,iso)
    const result=await page.evaluate(async()=>{
      const v=mapper.view,c=v.canvas,ctx=c.getContext("2d")
      const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve))
      const pixels=()=>ctx.getImageData(0,0,c.width,c.height).data
      const shifts=[]
      for(const [dx,dy] of [[55,23],[-108,-99],[21,-44],[-46,26]]){
        v.center(...v.unproject(v.w/2-dx/v.dpr,v.h/2-dy/v.dpr))
        await tick()
        shifts.push(v.lastStats.shift)
      }
      // Simulate a tilesheet arriving a frame late in a newly exposed strip.
      const sprite=v.tex.sprite
      try{
        v.tex.sprite=()=>null
        v.center(...v.unproject(v.w/2-82/v.dpr,v.h/2))
        await tick()
        if(!v.raster?.interior)throw Error("Lost the completed part of the scene")
      }finally{v.tex.sprite=sprite}
      v.dirty(true);await tick()
      if(v.raster?.interior)throw Error("Late sprite strip was never repaired")
      const shifted=pixels()
      v.dirty();await tick()
      const fresh=pixels()
      let different=0,total=0
      for(let i=0;i<fresh.length;i++){
        const d=Math.abs(shifted[i]-fresh[i])
        total+=d
        if(d>8)different++
      }
      return {iso:v.iso,shifts,meanChannelError:total/fresh.length,largeErrors:different/fresh.length}
    })
    console.log("Pan vs full redraw",result)
    assert.deepEqual(result.shifts,[[55,23],[-108,-99],[21,-44],[-46,26]])
    // Tolerate minor GPU antialiasing differences at the clip boundary.
    assert.ok(result.meanChannelError<.25&&result.largeErrors<.001,"Pan left stale pixels")
    comparisons.push(result)
  }
  await at(238,119,160)
  await page.screenshot({path:path.join(root,large?"large.png":"housing.png")})
  // Exercise actual pointer capture, brush feedback and history on the imported map.
  await page.locator('[data-id="floors_interior_carpet_01_0"]').click()
  const [x,y,original]=await page.evaluate(()=>{
    const v=mapper.view,b=v.canvas.getBoundingClientRect()
    const [x,y]=v.project(238.5,119.5)
    return [x+b.left,y+b.top,v.world.tile("0_Floor",238,119)]
  })
  const tile=()=>page.evaluate(()=>mapper.state.world.tile("0_Floor",238,119))
  await page.mouse.move(x,y);await ready()
  assert.equal(await page.evaluate(()=>{
    const c=document.querySelector("#preview")
    return c.getContext("2d").getImageData(0,0,c.width,c.height).data.some(i=>i!==0)
  }),true)
  assert.notEqual(original,"floors_interior_carpet_01_0")
  await page.mouse.click(x,y);await ready()
  assert.equal(await tile(),"floors_interior_carpet_01_0")
  await page.keyboard.press("Control+z");await ready()
  assert.equal(await tile(),original)
  await page.mouse.move(x,y)
  await page.mouse.down({button:"right"})
  await page.mouse.move(x+130,y-70,{steps:12})
  await page.mouse.up({button:"right"});await ready()
  assert.equal(await page.evaluate(()=>mapper.view.x!==238&&!mapper.view.canvas.classList.contains("panning")),true)
  return comparisons
}

async function run(){
  const profile=fs.mkdtempSync(path.join(root,"edge-"))
  const size=large?"2400,1350":"1480,920"
  const context=await chromium.launchPersistentContext(profile,{channel:"msedge",headless:false,viewport:null,
    args:["--app="+url,"--window-size="+size,"--disable-background-mode","--no-first-run","--no-default-browser-check"]})
  try{
    const origin=new URL(url).origin+"/"
    const page=context.pages().find(p=>p.url().startsWith(origin))||
      await context.waitForEvent("page",{predicate:p=>p.url().startsWith(origin),timeout:10000})
    const errors=[]
    page.on("pageerror",e=>errors.push(e.stack))
    page.on("response",r=>{if(r.status()>=400)errors.push(r.url())})
    await page.bringToFront()
    const ready=()=>page.waitForFunction(()=>window.mapper&&!mapper.view.frame&&
      [...mapper.view.tex.cache.values()].every(i=>i.ok),null,{timeout:60000})
    await ready()
    await page.locator('[data-action="atlas"]:visible').click()
    await page.fill("#ax","32");await page.fill("#ay","46")
    const start=Date.now()
    await page.click("#copy-cells")
    await page.waitForFunction(()=>mapper.state.world.doc.vanilla)
    await ready()
    const report=await page.evaluate(()=>{
      const {view:v,state:s}=mapper
      return {userAgent:navigator.userAgent,origin:s.world.doc.origin,rooms:s.world.doc.rooms.length,
        tiles:Object.values(s.world.counts).reduce((a,b)=>a+b,0),window:[innerWidth,innerHeight],
        canvas:[v.w,v.h],dpr:devicePixelRatio,visibility:document.visibilityState,series:[]}
    })
    report.importMs=Date.now()-start
    report.cpu=os.cpus()[0].model
    report.ramBytes=os.totalmem()
    console.log(report)
    assert.deepEqual(report.origin,[32,46])
    assert.equal(report.visibility,"visible")
    await page.waitForFunction(()=>document.querySelector("#saved").textContent==="Recovery saved")
    for(const [area,x,y,scale,actions] of [
      ["meadow",128,128,160,["idle","steady","hover","pan","stroke","commit"]],
      ["housing",238,119,160,["hover","pan"]],
      ["housing",230,119,64,["hover","pan"]],
      ["streets",160,44,24,["hover","pan"]],
      ["overview",128,128,4,["stroke","pan"]],
      ["wide",128,128,12,["hover","pan"]],
      ["wide",128,128,9,["pan"]],
      ["revisit",238,119,160,["pan"]]
    ]){
      for(const action of actions){
        const seeking=Date.now()
        await page.evaluate(([x,y,scale])=>{
          const {state:s,view:v}=mapper
          s.cursor=null;v.scale=scale;v.center(x,y)
        },[x,y,scale])
        await ready()
        const settleMs=Date.now()-seeking
        const row=await page.evaluate(measure,[action,action==="commit"?12:32])
        report.series.push({area,scale,settleMs,...row})
        console.log(area,scale,action,JSON.stringify(row.intervalMs),JSON.stringify(row.drawMs),row.calls.floor,row.ms.overview)
        fs.writeFileSync(reportPath,JSON.stringify(report,null,2))
      }
    }
    report.comparisons=await checkDrawing(page,ready)
    assert.deepEqual(errors,[])
    for(const row of report.series){
      if(row.action==="hover"||row.action==="steady"){
        assert.equal(row.calls.floor,0,"Pointer feedback redrew the map")
        assert.equal(row.calls.minimap,0,"Pointer feedback redrew the minimap")
      }
      if(row.action==="pan"&&row.scale>=64){
        assert.ok(row.drawMs.p95<50,"Close-up pan stalled in "+row.area)
      }
    }
    fs.writeFileSync(reportPath,JSON.stringify(report,null,2))
    console.log("PASS imported Rosewood, preview, pan, brush, undo and full-redraw comparisons")
  }finally{
    await context.close()
    assert.equal(path.dirname(fs.realpathSync(profile)),fs.realpathSync(root))
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:5})
  }
}
run().catch(error=>{console.error(error);process.exitCode=1})
