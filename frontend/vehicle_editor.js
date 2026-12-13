// SPDX-License-Identifier: MPL-2.0
// Editing works on copies. Applying a stall is a single transaction owned by the zone dialog.
const directions={auto:"Automatic",N:"North",E:"East",S:"South",W:"West"}
const substitutes=["chanceToSpawnBurnt","chanceToSpawnSpecial","chanceToSpawnNormal"]
const settings={
  spawnRate:["Spawn rate %","Base chance of a vehicle in an eligible parking space."],
  baseVehicleQuality:["Quality (0–1.2)","Condition multiplier. 1 is standard quality."],
  chanceToPartDamage:["Part damage %","Extra chance that a part starts damaged."],
  chanceToSpawnKey:["Key chance %","Chance to generate a key for a vehicle."],
  chanceToSpawnBurnt:["Burnt %","Chance of a burnt vehicle in place of the selected mix."],
  chanceToSpawnSpecial:["Special %","Chance to choose a special vehicle after the burnt roll."],
  chanceToSpawnNormal:["Ordinary %","Share of the remaining mix drawn from regular parking."],
  chanceOfOverCar:["Extra car %","Chance of a second vehicle in the same space."]
}

const names={
  parkingstall:"General parking",medium:"Medium condition",good:"Good condition",bad:"Poor condition",
  police:"Police station",prison:"Prison",fire:"Fire station",ambulance:"Emergency medical",
  ranger:"Park ranger",delivery:"Warehouse delivery",trades:"Work vehicles",mccoy:"McCoy logging",
  massgenfac:"Mass-GenFac",postal:"Postal service",trailerpark:"Trailer park",
  airportservice:"Airport service",airportshuttle:"Airport shuttle",sport:"Sports cars",
  luxurydealership:"Luxury dealership",normalburnt:"Burnt vehicles",specialburnt:"Burnt special vehicles"
}
function display(name){
  const raw=name.toLowerCase()
  const jam=/^(r?)trafficjam([nsew])$/.exec(raw)
  const label=jam?(jam[1]?"Random traffic jam":"Traffic jam")+" "+directions[jam[2].toUpperCase()]:
    names[raw]||name.replace(/([a-z])([A-Z0-9])/g,"$1 $2").replace(/^./,c=>c.toUpperCase())
  return label.toLowerCase()===raw?label:label+" · "+name
}

function need(ok,message){
  if(!ok)throw Error(message)
}

const validModel=id=>typeof id==="string"&&id.length<=128&&/^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z0-9_]+$/.test(id)
const validWeight=n=>Number.isInteger(n)&&n>=1&&n<=100000

// Copy just the fields that apply to an independent mix. Preset-only flags
// (e.g. membership in the global pool of special vehicles) stay in the game.
export function vehicleDraft(catalog,distribution,saved){
  const preset=Object.hasOwn(catalog.distributions,distribution)?catalog.distributions[distribution]:{}
  const source=saved??preset
  const draft={vehicles:(source.vehicles||[]).map(({id,weight,skin=-1})=>({id,weight,skin}))}
  for(const key of [...Object.keys(settings),"randomAngle","forceSpawn"])
    draft[key]=source[key]??catalog.defaults[key]
  return draft
}

export function vehicleFields(catalog,value,distribution,faceDirection,custom){
  need(Object.hasOwn(directions,value),"Choose a parking direction.")
  need(Object.hasOwn(catalog.distributions,distribution),"Choose a distribution defined by the installed game.")
  need(!faceDirection||value!=="auto","Choose a direction before forcing vehicles to face it.")
  if(!custom&&!faceDirection&&distribution==="medium")return {value}
  const vehicle={distribution,faceDirection:!!faceDirection}
  if(custom){
    need(custom.vehicles.length>=1&&custom.vehicles.length<=256,"Include 1–256 models in the mix.")
    const seen=new Set()
    const vehicles=custom.vehicles.map(({id,weight,skin=-1},i)=>{
      id=id.trim()
      need(validModel(id),"Enter a vehicle script ID such as Base.Van in row "+(i+1)+".")
      need(!seen.has(id),"Combine duplicate entries for "+id+" into one weight.")
      seen.add(id)
      need(validWeight(weight),"Use a whole weight of 1–100000 for "+id+".")
      need(Number.isInteger(skin)&&skin>=-1&&skin<=255,"Choose a skin from −1 to 255 for "+id+".")
      return {id,weight,skin}
    })
    const output=vehicle.custom={vehicles}
    for(const [key,[label]] of Object.entries(settings)){
      const n=custom[key],quality=key==="baseVehicleQuality"
      need(quality?Number.isFinite(n)&&n>=0&&n<=1.2:Number.isInteger(n)&&n>=0&&n<=100,
        label+" must be "+(quality?"between 0 and 1.2.":"a whole number between 0 and 100."))
      output[key]=n
    }
    output.randomAngle=!!custom.randomAngle
    output.forceSpawn=!!custom.forceSpawn
  }
  return {value,vehicle}
}

export function vehicleShares(rows){
  if(!rows.every(r=>validWeight(r.weight)))return rows.map(()=>"—")
  const total=rows.reduce((sum,r)=>sum+r.weight,0)
  return rows.map(({weight})=>{
    const n=100*weight/total
    return n<.1?"<0.1%":n>99.9&&n<100?">99.9%":Number(n.toFixed(1))+"%"
  })
}

// Explicitly replacing a list is useful for single-model stalls. An existing
// matching row keeps its skin, including a user-entered livery for a mod.
export function withVehicle(rows,model,only=false){
  const id=model.trim()
  need(validModel(id),"Enter a full vehicle ID such as Base.Van.")
  const match=rows.find(row=>row.id.trim()===id)
  if(!only){
    need(!match,"Already in the mix. Change its weight to adjust its share.")
    need(rows.length<256,"A vehicle mix can contain at most 256 models.")
  }
  return [...(only?[]:rows),match?{...match,id}:{id,weight:1,skin:-1}]
}

export function mountVehicleEditor(host,entry,catalog,{escape:esc,option,s}){
  const find=q=>host.querySelector(q)
  const names=Object.keys(catalog.distributions).sort((a,b)=>display(a).localeCompare(display(b)))
  const current=entry.vehicle?.distribution??"medium"
  const initial=names.find(v=>v.toLowerCase()===current.toLowerCase())??current
  const installed=new Set(catalog.models)
  const suggestions=new Set(installed)
  for(const row of s.world.doc.gameplay||[]){
    for(const v of row.vehicle?.custom?.vehicles||[])suggestions.add(v.id)
  }
  const drafts=new Map()
  if(entry.vehicle?.custom)drafts.set(initial,vehicleDraft(catalog,initial,entry.vehicle.custom))
  host.classList.add("vehicle-editor")
  host.innerHTML=
    '<div class="vehicle-basic">'+
      '<label>Distribution<select id="vehicle-distribution">'+
        (names.includes(initial)?"":option(initial,initial+" · Unavailable"))+
        names.map(k=>option(k,display(k))).join("")+'</select></label>'+
      '<label>Direction<select id="vehicle-direction">'+Object.entries(directions).map(([d,label])=>option(d,label)).join("")+'</select></label>'+
      '<label class="vehicle-check"><input type="checkbox" id="vehicle-face">Force facing</label>'+
    '</div>'+
    '<p id="vehicle-summary"></p>'+
    '<label class="vehicle-check vehicle-toggle"><input type="checkbox" id="vehicle-custom">Customize vehicle mix and spawn rules</label>'+
    '<fieldset id="vehicle-advanced" hidden disabled>'+
      '<legend>Custom vehicles</legend>'+
      '<div class="vehicle-picker"><input id="vehicle-model" aria-label="Vehicle script ID" list="vehicle-scripts" maxlength="128" spellcheck="false" placeholder="Search or type a vehicle ID, e.g. MyMod.Van">'+
        '<datalist id="vehicle-scripts">'+[...suggestions].map(v=>option(v,catalog.providers?.[v]?.join(", ")||v)).join("")+'</datalist>'+
        '<button type="button" class="button" id="vehicle-add">Add model</button>'+
        '<button type="button" class="button" id="vehicle-only" title="Replace the list with this model and set Burnt, Special and Ordinary to zero">Use only this</button>'+
      '</div>'+
      '<p id="vehicle-error" class="error" role="alert" hidden></p>'+
      '<div class="vehicle-table"><div class="vehicle-head"><span>Vehicle script ID</span><span>Weight</span><span>Skin</span><span>Share</span></div>'+
        '<div id="vehicle-rows"></div></div>'+
      '<div class="vehicle-meta"><small>Weights set relative shares. Skin −1 picks a random variant.</small>'+
        '<button type="button" id="vehicle-reset" title="Restore the model list and spawn settings from the selected distribution">Restore preset</button></div>'+
      '<p id="vehicle-provider" class="warn" hidden></p>'+
      '<h3>Spawn rules</h3>'+
      '<div class="vehicle-rules">'+Object.entries(settings).map(([key,[title,hint]])=>
        '<label title="'+hint+'">'+title+'<input id="vehicle-'+key+'" type="number" min="0" required '+
        (key==="baseVehicleQuality"?'max="1.2" step="any"':'max="100" step="1"')+'></label>').join("")+'</div>'+
      '<div class="vehicle-flags"><label class="vehicle-check"><input type="checkbox" id="vehicle-randomAngle">Random parking angle</label>'+
        '<label class="vehicle-check" title="Overrides the spawn rate when vehicles are enabled and the space is clear"><input type="checkbox" id="vehicle-forceSpawn">Force spawn in eligible spaces</label></div>'+
      '<p id="vehicle-angle-note" class="warn" hidden>Random parking angles override forced facing.</p>'+
      '<p id="vehicle-mix-note"></p>'+
    '</fieldset>'
  const direction=find("#vehicle-direction"),face=find("#vehicle-face"),distribution=find("#vehicle-distribution")
  const custom=find("#vehicle-custom"),advanced=find("#vehicle-advanced"),rows=find("#vehicle-rows")
  const model=find("#vehicle-model"),error=find("#vehicle-error"),provider=find("#vehicle-provider")
  const summary=find("#vehicle-summary"),random=find("#vehicle-randomAngle")
  const force=find("#vehicle-forceSpawn"),rate=find("#vehicle-spawnRate")
  function flags(){
    find("#vehicle-angle-note").hidden=!(face.checked&&random.checked)
    rate.disabled=force.checked
  }
  face.onchange=random.onchange=force.onchange=flags
  distribution.value=initial
  direction.value=entry.value??"N"
  face.checked=!!entry.vehicle?.faceDirection
  custom.checked=!!entry.vehicle?.custom
  direction.onchange=()=>{
    face.disabled=direction.value==="auto"
    if(face.disabled)face.checked=false
    flags()
    face.parentElement.title=face.disabled?"Select a compass direction to force facing.":"Prevent vehicles facing the opposite direction."
  }
  direction.onchange()

  function readRows(){
    return [...rows.children].map(el=>({
      id:el.querySelector('[data-param="id"]').value.trim(),
      weight:el.querySelector('[data-param="weight"]').valueAsNumber,
      skin:el.querySelector('[data-param="skin"]').valueAsNumber
    }))
  }
  function readDraft(){
    const draft={vehicles:readRows(),randomAngle:random.checked,forceSpawn:force.checked}
    for(const key of Object.keys(settings))draft[key]=find("#vehicle-"+key).valueAsNumber
    return draft
  }

  function shares(){
    const models=readRows(),pcts=vehicleShares(models)
    for(const [i,el] of [...rows.children].entries())el.querySelector("output").textContent=pcts[i]
    const external=models.filter(v=>v.id&&!installed.has(v.id))
    provider.hidden=!external.length
    provider.textContent=external.length?"Check "+external[0].id+(external.length>1?" and "+(external.length-1)+" more":"")+
      ". For modded vehicles, add each provider under Map → Mod details & dependencies.":""
    error.hidden=true
  }
  function describeMix(){
    const note=find("#vehicle-mix-note")
    const off=substitutes.some(k=>find("#vehicle-"+k).valueAsNumber===100)
    note.className=off?"warn":""
    note.textContent=off?"At least one replacement rule is 100%. The chosen mix will never be used.":
      "Burnt and special rolls come first. Set those and Ordinary to zero to use only the listed models. Sandbox settings and available space affect spawns."
  }
  for(const k of substitutes)find("#vehicle-"+k).oninput=describeMix
  rows.oninput=shares
  function renderRows(vehicles){
    rows.innerHTML=vehicles.map(({id,weight,skin},i)=>{
      const n=i+1
      return '<div class="vehicle-row">'+
        '<input data-param="id" aria-label="Vehicle '+n+'" value="'+esc(id)+'" list="vehicle-scripts" spellcheck="false" maxlength="128" required>'+
        '<input data-param="weight" aria-label="Weight '+n+'" type="number" value="'+esc(weight)+'" min="1" max="100000" required>'+
        '<input data-param="skin" aria-label="Skin '+n+'" type="number" value="'+esc(skin)+'" min="-1" max="255" required>'+
        '<output></output><button type="button" title="Remove vehicle '+n+'" aria-label="Remove vehicle '+n+'">×</button></div>'
    }).join("")
    shares()
  }
  rows.onclick=e=>{
    const button=e.target.closest("button")
    if(!button)return
    const i=[...rows.children].indexOf(button.parentElement),data=readRows()
    data.splice(i,1)
    renderRows(data)
    const next=rows.children[Math.min(i,data.length-1)]
    if(next)next.querySelector("button").focus()
    else model.focus()
  }

  function add(only){
    try{
      const vehicles=withVehicle(readRows(),model.value,only)
      if(only){
        for(const k of substitutes)find("#vehicle-"+k).value=0
        describeMix()
      }
      renderRows(vehicles)
      model.value=""
      rows.lastElementChild.querySelector('[data-param="weight"]').focus()
    }catch(e){
      error.textContent=e.message
      error.hidden=false
      model.focus()
    }
  }
  find("#vehicle-add").onclick=()=>add(false)
  find("#vehicle-only").onclick=()=>add(true)
  model.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();add(false)}}
  model.oninput=()=>{error.hidden=true}

  let editing
  function update(reset=false){
    if(editing&&!reset)drafts.set(editing,readDraft())
    const name=distribution.value
    const preset=Object.hasOwn(catalog.distributions,name)&&catalog.distributions[name]
    if(reset)drafts.delete(name)
    custom.disabled=!preset
    advanced.hidden=advanced.disabled=!custom.checked||!preset
    editing=advanced.disabled?null:name
    summary.className=preset?"":"warn"
    if(!preset){
      summary.textContent="No installed distribution for "+name+". Choose a supported preset before applying this stall."
    }else if(editing){
      summary.textContent="This stall uses a private copy of "+name+". The original distribution stays unchanged."
      const draft=drafts.get(name)||vehicleDraft(catalog,name)
      renderRows(draft.vehicles)
      for(const key of Object.keys(settings))find("#vehicle-"+key).value=draft[key]
      random.checked=draft.randomAngle
      force.checked=draft.forceSpawn
      flags()
      describeMix()
      model.value=""
      rows.scrollTop=0
    }else{
      const models=preset.vehicles||[]
      const preview=models.slice(0,3).map(v=>v.id.replace(/^Base\./,"")).join(", ")
      const rules=[[preset.chanceToSpawnNormal,"ordinary"],[preset.chanceToSpawnSpecial,"special"],[preset.chanceToSpawnBurnt,"burnt"]]
        .filter(([n])=>n>0).map(([n,label])=>n+"% "+label).join(" · ")
      summary.textContent=models.length?models.length+(models.length===1?" model":" models")+" · "+preview+
        (models.length>3?" and "+(models.length-3)+" more":"")+(rules?" · "+rules:""):
        "The game chooses vehicles using this distribution."
    }
  }
  distribution.onchange=custom.onchange=()=>update()
  find("#vehicle-reset").onclick=()=>update(true)
  update()
  return ()=>{
    if(editing&&model.value.trim()){
      model.focus()
      throw Error("Add the model to the mix or clear the search field.")
    }
    return vehicleFields(catalog,direction.value,distribution.value,face.checked,editing?readDraft():null)
  }
}
