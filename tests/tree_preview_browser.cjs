// SPDX-License-Identifier: MPL-2.0
// Invoked by tree_preview_ui.py with a private project store.
const assert=require("node:assert/strict")
const path=require("node:path")
const {chromium}=require(process.env.PLAYWRIGHT_PATH||"playwright")
const [url,root]=process.argv.slice(2)
assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/#[-\w]{43}$/)
assert.equal(path.dirname(root),path.resolve(__dirname,"../build/tree-tests"))

async function run(){
  const browser=await chromium.launch({headless:true,channel:process.env.CHROME_CHANNEL||"msedge",
    args:["--disable-accelerated-2d-canvas"]})
  const page=await browser.newPage({viewport:{width:1536,height:920}})
  const errors=[]
  page.on("pageerror",e=>{errors.push(String(e));console.error(e)})
  page.on("response",r=>{if(r.status()>=400){errors.push(r.url());console.error(r.url())}})
  page.setDefaultTimeout(30000)
  const act=a=>page.locator('[data-action="'+a+'"]:visible').first().click()
  const ready=()=>page.waitForFunction(()=>window.mapper&&!mapper.view.frame&&
    [...mapper.view.tex.cache.values()].every(i=>i.ok||i.failed))
  const scene=async(name,x,y,scale)=>{
    await page.evaluate(([x,y,scale])=>{
      const v=mapper.view
      v.scale=scale;v.center(x,y);v.dirty()
    },[x,y,scale])
    await ready()
    await page.locator("#scene").screenshot({path:path.join(root,name+".png")})
  }
  const pan=async()=>{
    // The tallest trees can reach into a newly exposed strip from outside
    // the usual tile bounds. Compare the cached pan to a full redraw.
    await ready()
    const result=await page.evaluate(async()=>{
      const v=mapper.view,c=v.canvas,ctx=c.getContext("2d")
      const pixels=()=>ctx.getImageData(0,0,c.width,c.height).data
      const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve))
      const shifts=[]
      for(const [x,y] of [[40,-76],[90,28],[-84,98],[-46,-34]]){
        v.center(...v.unproject(v.w/2-x,v.h/2-y))
        await tick()
        if(!v.lastStats.shift)throw Error("Expected a cached pan")
        shifts.push(v.lastStats.ms)
      }
      const shifted=pixels()
      v.dirty();await tick()
      const full=pixels()
      let changes=0
      for(let i=0;i<full.length;i++)if(Math.abs(full[i]-shifted[i])>8)changes++
      return {iso:v.iso,ratio:changes/full.length,panMs:shifts.map(x=>Math.round(x*10)/10)}
    })
    console.log("Pan vs full redraw",result)
    assert.ok(result.ratio<.001)
  }
  const summary=()=>page.evaluate(()=>{
    const {state:s,view:v}=mapper
    const trees={},jumbo={},ordinary={},examples=[]
    for(const [key,id] of Object.entries(s.world.doc.layers["0_Vegetation"])){
      if(!/^(jumbo_tree|vegetation_trees)_/.test(id))continue
      const [x,y]=key.split(",").map(Number)
      const f=v.trees.resolve(id,x,y)
      const sheet=f.base.slice(0,-2)
      trees[sheet]=(trees[sheet]||0)+1
      const types=id.startsWith("jumbo")?jumbo:ordinary
      types[sheet]=(types[sheet]||0)+1
      if((Math.abs(x-232)<5&&Math.abs(y-120)<5)||(Math.abs(x-216)<5&&Math.abs(y-216)<5))
        examples.push([x,y,id,f.base,f.large])
    }
    examples.sort((a,b)=>a[0]-b[0]||a[1]-b[1])
    return {trees,jumbo,ordinary,examples,art:v.trees.art.size}
  })
  const imported=()=>page.waitForFunction(()=>mapper.state.world.doc.vanilla&&mapper.view.trees?.cells[0])
  try{
    await page.goto(url);await ready()
    await act("atlas")
    await page.fill("#ax","39");await page.fill("#ay","37")
    await page.click("#copy-cells")
    await imported()
    await page.locator("#notice").waitFor({state:"hidden"})
    const first=await summary()
    console.log("39,37",first.trees,"Oversized sheets",first.art)
    assert.ok(Object.keys(first.jumbo).length>3&&Object.keys(first.ordinary).length>3)
    assert.ok(first.trees.e_riverbirch_1>first.trees.e_virginiapine_1)
    await scene("birch",232,120,55)
    await scene("organic",216,216,53)
    await scene("overview",128,128,4.5)
    await act("plan")
    await page.click('[data-layer="Vegetation"] .choose')
    for(const [name,cx,cy,prefix] of [["plan",232,120,"vegetation_trees"],["jumbo",216,216,"jumbo_tree"]]){
      await scene(name,cx,cy,49)
      const [x,y,id]=first.examples.find(([a,b,t])=>Math.abs(a-cx)<5&&Math.abs(b-cy)<5&&t.startsWith(prefix))
      await page.keyboard.press("i")
      const target=await page.evaluate(([x,y])=>{
        const v=mapper.view,r=v.canvas.getBoundingClientRect(),[u,w]=v.project(x+.5,y+.5)
        return [u+r.left,w+r.top]
      },[x,y])
      await page.mouse.click(...target)
      assert.equal(await page.evaluate(()=>mapper.state.tile),id)
      assert.match(await page.locator("#activeTile").innerText(),/Native tree marker/)
      await page.keyboard.press("e")
      await page.mouse.click(...target)
      assert.equal(await page.evaluate(([x,y])=>mapper.state.world.tile("0_Vegetation",x,y),[x,y]),null)
      await page.keyboard.press("Control+z")
      assert.deepEqual(await summary(),first)
    }
    await act("save")
    await page.waitForFunction(()=>document.querySelector("#saved").textContent==="Saved")
    await page.reload();await ready()
    assert.equal(await page.textContent("#saved"),"Saved")
    await imported()
    assert.deepEqual(await summary(),first)
    await scene("reopen",232,120,55)
    await scene("wide",216,192,16)
    await pan()
    await act("plan")
    await ready()
    await pan()
    console.log("PASS native marker pick, erase, undo and reopen")
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
