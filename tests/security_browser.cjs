// SPDX-License-Identifier: MPL-2.0
// Run via security_ui.py using a fresh profile, temporary working folder and ephemeral ports.
const assert=require("node:assert/strict")
const {chromium}=require(process.env.PLAYWRIGHT_PATH||"playwright")
const {TEST_FIRST_URL:first,TEST_SECOND_URL:second,TEST_LEGACY_ORIGIN:legacy}=process.env
const tile="walls_exterior_house_01_17"
const plan={version:1,name:"Legacy kiosk",width:1,height:1,layers:{"0_Walls":{"0,0":tile}},rooms:[],voids:{}}
const original={favorites:[tile],recent:[tile],"knoxdraft.tileTags.v1":{[tile]:["Shop front"]},
  "ZomboidMapper.prefabs.v1":[plan]}

async function run(){
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(legacy))
  for(const url of [first,second])assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/#[-\w]{43}$/.test(url))
  const origins=[first,second,legacy].map(s=>new URL(s).origin)
  assert.equal(new Set(origins).size,3)
  const browser=await chromium.launch({headless:true,channel:process.env.CHROME_CHANNEL||"msedge"})
  try{
    const page=await browser.newPage({viewport:{width:1480,height:920}})
    page.setDefaultTimeout(15000)
    // Stub only the old blank page. The migration iframe and script must be
    // served by the short-lived bridge with its actual content security policy.
    const oldPage=async()=>{
      await page.route(legacy+"/",r=>r.fulfill({contentType:"text/html",body:"<!doctype html><title>Legacy</title>"}))
      await page.goto(legacy+"/")
      await page.unroute(legacy+"/")
    }
    await oldPage()
    await page.evaluate(data=>{
      for(const [key,value] of Object.entries(data))localStorage.setItem(key,JSON.stringify(value))
    },original)
    let bridges=0,exchanges=0
    const errors=[]
    page.on("pageerror",()=>errors.push("Page error"))
    page.on("request",request=>{
      const url=new URL(request.url())
      if(!origins.includes(url.origin))errors.push("Unexpected request origin")
      if(url.pathname==="/session")exchanges++
      if(url.origin===legacy&&url.pathname!=="/"&&request.resourceType()==="document"){
        bridges++
        const headers=request.headers()
        if(headers["x-mapper"]||headers["x-knox-launch"]||headers.referer)errors.push("Unexpected bridge header")
      }
    })
    async function verify(url){
      await page.waitForFunction(()=>window.mapper&&!mapper.view.frame)
      assert.ok(page.url()===new URL(url).origin+"/","Launch ticket was not removed")
      assert.equal(await page.evaluate(()=>localStorage.length),0)
      for(const category of ["Favorites","Recent","Tagged"]){
        await page.selectOption("#category",category)
        assert.deepEqual(await page.locator("#tiles .tile").evaluateAll(elements=>elements.map(t=>t.dataset.id)),[tile])
      }
      await page.fill("#search","#shop")
      assert.equal(await page.locator("#tiles .tile").count(),1)
      await page.click('[data-menu="Map"]')
      await page.click('#menu [data-action="prefabs"]')
      await page.waitForSelector("#b-library")
      const labels=await page.locator("#b-library option").allTextContents()
      assert.equal(labels.filter(s=>s==="Saved · Legacy kiosk").length,1)
      await page.click("dialog h2 button")
      assert.equal(bridges,1)
    }
    await page.goto(first)
    await verify(first)
    await page.reload()
    await verify(first)
    assert.equal(exchanges,1)
    await page.goto(second)
    await verify(second)
    assert.equal(exchanges,2)
    await oldPage()
    const retained=await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage).map(([k,v])=>[k,JSON.parse(v)])))
    assert.deepEqual(retained,original)
    assert.deepEqual(errors,[])
    console.log("PASS one-time legacy transfer, ticket removal, clean reload, new port, retained originals")
  }finally{await browser.close()}
}

run().catch(error=>{
  console.error(String(error.stack||error).replace(/[-\w]{32,}/g,"[private]"))
  process.exitCode=1
})
