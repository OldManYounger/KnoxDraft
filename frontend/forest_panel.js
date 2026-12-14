// SPDX-License-Identifier: MPL-2.0
import {forestBiomes,forestPresets,foliageGroups} from "./foliage.js"
import {createForestStroke} from "./forest.js"
import {clamp} from "./model.js"

const $=q=>document.querySelector(q)
const labelMode={add:"Add",replace:"Replace",erase:"Erase"}
const explanations={
  add:"Fills gaps without removing existing plants.",
  replace:"Replaces existing foliage where a new plant lands. Empty spots can grow too.",
  erase:"Density controls how much to remove. Set it to 100% to clear every eligible plant."
}
const generationDefaults={generation:"fixed",biome:230,jumbo:25}
const colors={treeProcedural:"#7fdbb3",treeConifers:"#5ac0a0",treeHardwoods:"#97cf73",treeSmall:"#b8d882",shrubs:"#66b970",
  understory:"#91ae59",wildflowers:"#f9a8ad",grass:"#d1df7a",dryGrass:"#edbf6b"}
const freshSeed=()=>crypto.getRandomValues(new Uint32Array(1))[0]
const keys=["size","density","feather","clustering","spacing","jumbo"]
const copy=object=>JSON.parse(JSON.stringify(object))
const dimensions=(box)=>box[2]+" × "+box[3]

// The panel owns brush recipes only. Placement and history live in the stroke engine.
export function installForest(ctx){
  const {s,view,tex,canvas,catalog,actions,api,zones,modal,btn,ico,option,escape:esc,fail,notice,setTool}=ctx
  const panel=$("#forest-panel"),left=$("aside.left"),dialog=$("#dialog")
  const groups=foliageGroups(catalog)
  const allTiles=new Set(groups.flatMap(g=>g.tiles.map(t=>t.id)))
  let selected="mixed",saved={},changed=false,reference,stroke,ghost,snapshot,footprint,savedRequest=0
  const initialSeeds=new Map(forestPresets.map(p=>[p.id,freshSeed()]))
  let config=defaults(forestPresets[0])
  let fixedScope="all"
  const active=()=>s.tool==="forest"
  const procedural=()=>config.generation==="procedural"
  function defaults(preset){
    return {...generationDefaults,...copy(preset.settings),excluded:[],seed:initialSeeds.get(preset.id),
      naturalOnly:true,protectZones:true,shuffle:false,mode:"add",eraseScope:"all"}
  }
  const activeTiles=g=>g.tiles.filter(t=>!config.excluded.includes(t.id))
  function resetPreview(){
    ghost=null
    footprint=null
    view.dirtyPreview()
  }
  function icons(){
    if(!active())return
    for(const cv of document.querySelectorAll("canvas[data-plant]"))tex.icon(cv,cv.dataset.plant)
  }
  const picture=id=>'<canvas width="112" height="94" aria-hidden="true" data-plant="'+esc(id)+'"></canvas>'
  const preset=()=>forestPresets.find(p=>p.id===selected)
  function selectPreset(id){
    selected=id
    changed=false
    const original=preset()
    config=original?defaults(original):{...generationDefaults,...copy(saved[id].settings)}
    config.eraseScope??=procedural()?"procedural":"all"
    fixedScope="all"
    config.excluded=config.excluded.filter(id=>allTiles.has(id))
    for(const g of groups)config.weights[g.id]??=0
    render()
    resetPreview()
    canvas.focus({preventScroll:true})
  }
  function savedChoices(){
    const choices=$("#forest-preset")
    if(!choices)return
    const personal=Object.entries(saved).sort((a,b)=>a[1].name.localeCompare(b[1].name))
    choices.innerHTML='<optgroup label="Landscapes">'+forestPresets.map(p=>option(p.id,p.label)).join("")+'</optgroup>'+
      (personal.length?'<optgroup label="My brushes">'+personal.map(([id,p])=>option(id,p.name)).join("")+'</optgroup>':"")
    choices.value=selected
  }
  function saveDialog(){
    const current=saved[selected],name=current?.name||(procedural()?forestBiomes[config.biome]+" brush":preset()?.label+" copy")
    modal("Save forest brush",'<p>Keep the '+(procedural()?"biome, jumbo marker share":"mix")+', size, seed, mode and protection settings for other maps on this computer.</p>'+
      '<form id="forest-name-form"><label>Brush name<input id="forest-name" required maxlength="48" value="'+esc(name)+'"></label></form>',
      (current?'<button class="button" id="forest-remove">Delete…</button><div class="grow"></div>'+
        '<button class="button" id="forest-copy">Save as new</button>':btn("close","Cancel",null,"button"))+
      '<button class="primary" form="forest-name-form">'+(current?"Update brush":"Save brush")+'</button>')
    const nameField=$("#forest-name")
    nameField.select()
    let writing=false
    async function write(change){
      if(writing)return
      writing=true
      ++savedRequest
      try{
        const result=await api("forest-brushes",change)
        saved=result.items
        if(dialog.open&&($("#forest-name-form")||$("#confirm-remove-brush")))dialog.close()
        selectPreset(change.remove?"mixed":result.id)
        notice(change.remove?"Saved brush removed":"Brush saved on this computer")
      }catch(error){fail(error)}finally{writing=false}
    }
    $("#forest-name-form").onsubmit=e=>{
      e.preventDefault()
      write({id:current?selected:null,name:nameField.value,settings:config})
    }
    if(current){
      $("#forest-copy").onclick=()=>write({name:nameField.value,settings:config})
      $("#forest-remove").onclick=()=>{
        modal("Delete saved brush",'<p>Delete “'+esc(current.name)+'” from this computer? Painted tiles will stay on the map.</p>',
          btn("close","Cancel",null,"button")+'<button class="button" id="confirm-remove-brush">Delete brush</button>')
        $("#confirm-remove-brush").onclick=()=>write({id:selected,remove:true})
      }
    }
  }

  function variants(group){
    const allowed=new Set(activeTiles(group).map(t=>t.id))
    const hint=config.mode==="erase"?"Only selected variants in enabled groups will be erased.":"Choose variants to place. Each selected variant has the same chance within its group."
    modal(group.label,'<p>'+hint+'</p>'+
      '<div class="row"><button id="plants-all" class="button">All</button><button id="plants-none" class="button">None</button>'+
      '<small id="variant-count"></small></div><div id="forest-variants">'+group.tiles.map(t=>
        '<button title="'+esc(t.id)+'" data-variant="'+esc(t.id)+'">'+picture(t.id)+'<span>'+esc(t.label)+'</span></button>').join("")+'</div>',
      btn("close","Cancel",null,"button")+'<button id="plants-apply" class="primary">Apply variants</button>')
    function mark(){
      for(const el of dialog.querySelectorAll("[data-variant]")){
        const on=allowed.has(el.dataset.variant)
        el.classList.toggle("on",on)
        el.setAttribute("aria-pressed",String(on))
      }
      $("#variant-count").textContent=allowed.size+" of "+group.tiles.length+" selected"
    }
    $("#forest-variants").onclick=e=>{
      const id=e.target.closest("[data-variant]")?.dataset.variant
      if(id){if(allowed.has(id))allowed.delete(id);else allowed.add(id);mark()}
    }
    $("#plants-all").onclick=()=>{group.tiles.forEach(t=>allowed.add(t.id));mark()}
    $("#plants-none").onclick=()=>{allowed.clear();mark()}
    $("#plants-apply").onclick=()=>{
      const exclusions=new Set(config.excluded)
      for(const t of group.tiles){
        if(allowed.has(t.id))exclusions.delete(t.id)
        else exclusions.add(t.id)
      }
      config.excluded=[...exclusions]
      if(!allowed.size)config.weights[group.id]=0
      else if(!config.weights[group.id])config.weights[group.id]=10
      dialog.close()
      modify()
      updateGroups()
      canvas.focus({preventScroll:true})
    }
    icons()
    mark()
  }
  function modify(){
    changed=true
    sync()
  }
  function bindNumber(item,low,high,read,write){
    const nodes=[...document.querySelectorAll('[data-brush-number="'+item+'"]')]
    const inputs=()=>nodes.filter(n=>n.type==="number")
    for(const el of nodes){
      el.min=low;el.max=high;el.step=1;el.value=read()
      el.oninput=()=>{
        if(!el.value||!Number.isFinite(+el.value))return
        const value=clamp(Math.round(+el.value),low,high)
        write(value)
        for(const other of nodes)if(other!==el)other.value=value
        modify()
      }
      el.onchange=()=>{for(const node of inputs())node.value=read()}
    }
  }
  function numeric(id,label,hint){
    return '<div class="forest-slider" title="'+esc(hint)+'"><label for="forest-'+id+'">'+label+'</label>'+
      '<input type="range" aria-label="'+label+' slider" data-brush-number="'+id+'">'+
      '<input id="forest-'+id+'" type="number" data-brush-number="'+id+'"></div>'
  }
  function checks(id,label){
    return '<label><input id="forest-'+id+'" type="checkbox" '+(config[id]?"checked":"")+'>'+label+'</label>'
  }
  function updateGroups(){
    for(const g of groups){
      const el=$("#forest-group-"+g.id),tiles=activeTiles(g)
      const field=el.querySelector('input[type="number"]')
      field.value=config.weights[g.id]
      field.disabled=!tiles.length
      const check=el.querySelector('input[type="checkbox"]')
      check.checked=!!tiles.length&&field.value>0
      el.classList.toggle("off",!check.checked)
      const button=el.querySelector("button")
      button.innerHTML=picture((tiles[0]||g.tiles[0]).id)+'<span>'+esc(g.label)+'</span><small>'+tiles.length+'/'+g.tiles.length+'</small>'+ico("ChevronRight")
    }
    icons()
  }
  function mixture(){
    const chart=$("#forest-mix-bar"),sum=$("#forest-mix-count")
    const weights=groups.map(g=>activeTiles(g).length?config.weights[g.id]:0)
    const total=weights.reduce((a,b)=>a+b,0)
    const count=weights.filter(Boolean).length
    sum.textContent=count+(count===1?" group":" groups")
    chart.innerHTML=groups.map((g,i)=>weights[i]?'<span style="flex:'+weights[i]+';background:'+colors[g.id]+'" title="'+
      esc(g.label)+" · "+Math.round(weights[i]*100/total)+'%"></span>':"").join("")
    return total
  }
  function render(){
    panel.innerHTML='<div class="panel-head">'+ico("TreePine")+'Forest brush<div class="grow"></div>'+
      '<button id="forest-close" title="Return to tile brush (B)">'+ico("X")+'</button></div>'+
      '<div class="forest-scroll"><div class="forest-presets"><select id="forest-preset" aria-label="Forest preset"></select>'+
      '<button id="forest-reset" title="Reset to preset">'+ico("RotateCcw")+'</button>'+
      '<button id="forest-save" title="Save this brush">'+ico("Save")+'</button></div>'+
      '<div class="forest-tabs forest-generation" role="group" aria-label="Forest generation">'+
      '<button data-generation="fixed" title="Place the selected mix of foliage tiles">Fixed tiles</button>'+
      '<button data-generation="procedural" title="Let Zomboid grow trees from biome markers">Procedural</button></div>'+
      '<p id="forest-description">'+esc(preset()?.description||"Saved on this computer.")+'</p>'+
      '<div id="forest-generation-controls">'+
      '<label class="forest-filter">Biome<select id="forest-biome">'+Object.entries(forestBiomes).map(([red,name])=>option(red,name)).join("")+'</select></label>'+
      numeric("jumbo","Jumbo %","Share of large native markers. Zomboid determines final tree sizes.")+
      '<p>Paint on stock grass. Only marked squares get this biome. Preview trees are estimates. Zomboid can grow a trunk nearby or choose shrubs, grass or rocks.</p></div>'+
      '<div class="forest-tabs">'+Object.entries(labelMode).map(([key,name])=>'<button data-plant-mode="'+key+'">'+name+'</button>').join("")+'</div>'+
      '<label class="forest-filter">Remove<select id="forest-erase-scope">'+option("all","All foliage")+
      option("procedural","Your markers only")+option("trees","Trees only")+option("cover","Ground cover & shrubs")+
      option("mix","Selected variants")+'</select></label>'+
      '<p id="forest-mode-note"></p><div class="forest-controls">'+
      '<div class="forest-shape"><span>Shape</span><div class="forest-tabs">'+
      '<button data-shape="circle">'+ico("CircleDot")+'Round</button><button data-shape="square">'+ico("Square")+'Square</button></div></div>'+
      numeric("size","Size","Brush diameter or side length in tiles. Use [ and ] to adjust.")+
      numeric("density","Density %","Planting chance at the center. Terrain, clustering and tree spacing affect actual coverage.")+
      numeric("feather","Soft edge %","Fade density at the outer edge of the brush. Selection fills use a hard edge.")+
      numeric("clustering","Clumps %","Keep similar plants together in natural patches.")+
      numeric("spacing","Tree gap","Minimum clear tiles between tree trunks.")+'</div>'+
      '<div id="forest-mixture"><div class="forest-heading">Foliage mix<small id="forest-mix-count"></small></div>'+
      '<div id="forest-mix-bar"></div><p id="forest-mix-note"></p>'+
      groups.map(g=>'<div class="forest-group" id="forest-group-'+g.id+'">'+
        '<input type="checkbox" aria-label="Include '+esc(g.label)+'">'+
        '<button title="Choose '+esc(g.label)+' variants" data-plants="'+g.id+'"></button>'+
        '<input aria-label="'+esc(g.label)+' weight" type="number" data-brush-number="'+g.id+'"></div>').join("")+'</div>'+
      '<div class="forest-advanced"><div class="forest-heading">Placement</div>'+
      '<div class="forest-seed"><label for="forest-seed">Seed</label><input id="forest-seed" type="number" data-brush-number="seed">'+
      '<button title="Randomize seed" id="forest-random">'+ico("RefreshCw")+'</button></div>'+
      checks("shuffle","New seed after each stroke")+checks("naturalOnly","Natural ground only")+
      checks("protectZones","Protect road and parking zones")+
      '<p>Works on floor 0. Respects hidden and locked layers. The seed repeats the brush pattern.</p></div></div>'+
      '<div class="forest-foot"><div id="forest-feedback" role="status"></div>'+
      '<button id="forest-apply" class="primary"></button></div>'
    savedChoices()
    $("#forest-preset").onchange=e=>selectPreset(e.target.value)
    $("#forest-reset").onclick=()=>selectPreset(selected)
    $("#forest-save").onclick=saveDialog
    $("#forest-biome").value=config.biome
    $("#forest-biome").onchange=e=>{config.biome=+e.target.value;modify()}
    for(const b of panel.querySelectorAll("[data-generation]"))b.onclick=()=>{
      if(config.generation===b.dataset.generation)return
      config.generation=b.dataset.generation
      if(procedural()){
        fixedScope=config.eraseScope
        config.eraseScope="procedural"
      }else config.eraseScope=fixedScope
      modify()
    }
    $("#forest-erase-scope").onchange=e=>{config.eraseScope=e.target.value;modify()}
    $("#forest-close").onclick=()=>{setTool("brush");canvas.focus()}
    for(const key of keys)bindNumber(key,key==="size"?1:0,key==="spacing"?5:key==="size"?101:100,
      ()=>config[key],value=>{config[key]=value})
    bindNumber("seed",0,4294967295,()=>config.seed,n=>{config.seed=n})
    for(const key of ["shuffle","naturalOnly","protectZones"]){
      $("#forest-"+key).onchange=e=>{config[key]=e.target.checked;modify()}
    }
    $("#forest-random").onclick=()=>{randomize();modify()}
    for(const b of panel.querySelectorAll("[data-plant-mode]"))b.onclick=()=>{config.mode=b.dataset.plantMode;modify()}
    for(const b of panel.querySelectorAll("[data-shape]"))b.onclick=()=>{config.shape=b.dataset.shape;modify()}
    for(const g of groups){
      const el=$("#forest-group-"+g.id),check=el.querySelector('input[type="checkbox"]')
      let old=config.weights[g.id]||10
      bindNumber(g.id,0,100,()=>config.weights[g.id],n=>{
        if(n)old=n
        config.weights[g.id]=n
        check.checked=!!n;el.classList.toggle("off",!n)
      })
      el.querySelector("button").onclick=()=>variants(g)
      check.onchange=()=>{
        if(check.checked&&!activeTiles(g).length){
          config.excluded=config.excluded.filter(id=>!g.tiles.some(t=>t.id===id))
        }
        config.weights[g.id]=check.checked?old:0
        updateGroups();modify()
      }
    }
    $("#forest-apply").onclick=()=>fill().catch(fail)
    updateGroups()
    sync()
  }

  function randomize(){
    config.seed=freshSeed()
    $("#forest-seed").value=config.seed
    resetPreview()
  }
  function restriction(){
    if(s.floor!==0)return "Use the forest brush on floor 0."
    if(!config.density)return "Increase density above zero."
    if(config.protectZones&&s.world.doc.vanilla){
      if(reference?.world!==s.world||!reference.rows)
        return reference?.failed?"Reopen the tool to retry loading zone protection.":"Reading protected zones…"
    }
    const markerOnly=config.mode==="erase"?config.eraseScope==="procedural":procedural()
    if(markerOnly){
      if(s.hidden.has("Vegetation")||s.locked.has("Vegetation"))return "Show and unlock the Vegetation layer."
    }else if(config.mode!=="erase"||config.eraseScope==="mix"){
      const mix=groups.filter(g=>config.weights[g.id]&&activeTiles(g).length)
      if(!mix.length)return "Choose at least one foliage group."
      if(config.mode!=="erase"&&!mix.some(g=>!s.hidden.has(g.layer)&&!s.locked.has(g.layer)))return "Show and unlock a foliage layer."
    }
    return ""
  }
  function sync(){
    if(!active()||panel.hidden)return
    resetPreview()
    const off=config.mode==="erase",native=procedural()
    if(native&&!off)ctx.ensureTrees()
    $("#forest-description").hidden=native
    $("#forest-generation-controls").hidden=!native||off
    $("#forest-mixture").hidden=native||off&&config.eraseScope!=="mix"
    const scope=$("#forest-erase-scope")
    scope.closest(".forest-filter").hidden=!off
    scope.querySelector('[value="mix"]').disabled=native
    scope.value=config.eraseScope
    $("#forest-naturalOnly").checked=native&&!off||config.naturalOnly
    $("#forest-naturalOnly").disabled=native&&!off
    $("#forest-mix-note").textContent=off?"Only checked groups will be erased. Click a group to choose variants.":"Click a group to choose plants. Numbers are relative weights."
    $("#forest-mode-note").textContent=off&&config.eraseScope==="procedural"?
      "Only procedural markers you painted will be removed. Imported trees and fixed tiles stay in place.":explanations[config.mode]
    $("#forest-reset").disabled=!changed
    $("#forest-save").classList.toggle("unsaved",changed)
    $("#forest-spacing").closest(".forest-slider").hidden=off
    for(const b of panel.querySelectorAll("[data-generation],[data-plant-mode],[data-shape]")){
      const on=b.dataset.generation===config.generation||b.dataset.plantMode===config.mode||b.dataset.shape===config.shape
      b.setAttribute("aria-pressed",String(on));b.classList.toggle("on",on)
    }
    panel.dataset.mode=config.mode
    const message=restriction()
    const area=s.selection
    const status=$("#forest-feedback")
    status.textContent=message||(!area?"Use V to select an area for filling.":"Selection uses full strength at its edges.")
    status.classList.toggle("warn",!!message)
    const apply=$("#forest-apply")
    apply.textContent=(off?(config.eraseScope==="procedural"?"Erase markers":"Erase foliage"):"Fill selection")+(area?" · "+dimensions(area):"")
    apply.disabled=!!message||!area
    if(!native)mixture()
  }
  function resize(step){
    const size=$("#forest-size")
    size.value=clamp(config.size+step,1,101)
    size.dispatchEvent(new Event("input"))
  }
  function enter(options){
    const world=s.world
    left.hidden=false
    if(matchMedia("(max-width:740px)").matches)left.classList.add("open")
    left.classList.add("forest-open")
    panel.hidden=false
    options.innerHTML='<button id="forest-toggle" title="Toggle forest controls">'+ico("SlidersHorizontal")+'Forest</button>'+
      '<input type="range" aria-label="Forest brush size" data-brush-number="size">'+
      '<input type="number" aria-label="Forest width" data-brush-number="size"> tiles'
    $("#forest-toggle").onclick=actions.left
    if(reference?.world!==world||reference?.failed){
      const request=reference={world}
      if(world.doc.vanilla)zones.listData().then(result=>{
        if(reference!==request)return
        request.rows=result.rows
        sync()
      }).catch(error=>{
        if(reference!==request)return
        request.failed=true
        if(active()){sync();fail(error)}
      })
    }
    render()
    const id=++savedRequest
    api("forest-brushes").then(data=>{
      if(id!==savedRequest||!active())return
      saved=data.items
      if(!preset()&&!saved[selected]){
        selected="mixed";changed=true
        $("#forest-description").textContent="Brush deleted in another window. Save a new copy to keep your settings."
        sync()
      }
      savedChoices()
    }).catch(error=>{if(active())notice(error.message,true)})
    canvas.focus({preventScroll:true})
  }
  function leave(){
    left.classList.remove("forest-open")
    panel.hidden=true
    stroke=ghost=footprint=reference=null
  }

  function engine(){
    const message=restriction()
    if(message)throw Error(message)
    // Imported zone geometry is updated immutably. Undo can swap that object
    // while the tool is active, so always obtain the latest display records.
    return createForestStroke(s.world,catalog,groups,copy(config),{
      selection:s.selection,locked:new Set(s.locked),hidden:new Set(s.hidden),
      reference:reference?.rows?zones.visibleRows():[]
    })
  }
  function start(){
    stroke=engine()
    snapshot=!!config.shuffle
    resetPreview()
  }
  function move(last,p){
    if(last)stroke.line(...last,...p)
    else stroke.stamp(...p)
    view.dirty()
  }
  function cancel(){
    stroke=null
    resetPreview()
  }
  function finish(){
    const {changed:count,counts}=stroke.stats
    const feedback=$("#forest-feedback")
    const verb=config.mode==="erase"?"Cleared ":"Painted "
    cancel()
    if(snapshot){randomize();modify()}
    feedback.textContent=count?verb+count.toLocaleString()+(count===1?" square":" squares"):"No changes here. Check density or try a new seed."
    feedback.title=counts.treeProcedural?counts.treeProcedural+" procedural markers":
      groups.filter(g=>counts[g.id]).map(g=>g.label+" "+counts[g.id]).join(" · ")
    if(!count)notice(procedural()&&config.mode!=="erase"?"Use stock grass. Check existing plants, tree spacing and the selection.":
      "Check terrain, existing plants, density, layers and the selection.")
    if(count&&config.mode!=="erase"&&!procedural())feedback.title+=" · Color and blooms change with the seasons."
  }
  async function fill(){
    const area=s.selection,world=s.world
    if(!area||world.tx)return
    start()
    const [x,y,w,h]=area
    world.begin(config.mode==="erase"?"Clear foliage":"Fill with forest")
    let progress
    try{
      if(w*h<=65536)stroke.fill(area)
      else{
        modal("Applying forest brush",'<p>'+dimensions(area)+' tiles · One undo step</p>'+
          '<progress id="forest-progress" max="'+h+'" value="0"></progress>',btn("close","Cancel",null,"button"))
        progress=$("#forest-progress")
        // Bound the temporary shuffle buffer and keep a cancel point between bands.
        for(let dy=0;dy<h;dy+=32){
          await new Promise(resolve=>setTimeout(resolve,0))
          if(!dialog.open||!progress.isConnected){world.cancel();cancel();view.dirty();notice("Fill cancelled");return}
          stroke.fill([x,y+dy,w,Math.min(32,h-dy)])
          progress.value=dy+32
        }
      }
      world.commit()
      finish()
    }catch(err){world.cancel();cancel();throw err}
    finally{
      if(progress?.isConnected)dialog.close()
      view.dirty()
    }
  }

  function preview(c){
    if(!s.cursor||s.floor||!s.world.inside(...s.cursor)||canvas.classList.contains("panning"))return
    const [x,y]=s.cursor,n=config.size,k=view.scale,o=Math.floor(n/2)
    const erase=config.mode==="erase",disabled=!!restriction()
    const color=disabled?"#c4a876":erase?"#ff8790":"#94f8d2"
    const center=view.project(x-o+n/2,y-o+n/2)
    const r=n*k/2*(view.iso?Math.SQRT1_2:1)
    c.save()
    view.path(c,[0,0,s.world.width,s.world.height]);c.clip()
    if(s.selection){view.path(c,s.selection);c.clip()}
    if(!disabled&&!stroke){
      ghost??=engine()
      if(!footprint||footprint.x!==x||footprint.y!==y){
        const tiles=ghost.preview(x,y,650)
        tiles.sort((a,b)=>(a.x+a.y)-(b.x+b.y))
        footprint={x,y,tiles}
      }
      const [l,t,right,bottom]=view.bounds(0)
      for(const tile of footprint.tiles){
        if(tile.x<l||tile.x>right||tile.y<t||tile.y>bottom)continue
        if(tile.id&&k>=12&&n<=39){
          view.drawSprite(c,tile.id,tile.x,tile.y,0,tile.layer,.52,tile.biome)
        }else{
          const [a,b]=view.project(tile.x+.5,tile.y+.5)
          const radius=clamp(k*.2,1,6)
          c.fillStyle=erase?"#ff878ed0":colors[tile.group]||color
          c.beginPath();c.arc(a,b,radius,0,Math.PI*2);c.fill()
        }
      }
    }
    if(config.shape==="circle"){
      c.beginPath()
      c.ellipse(...center,r,r*(view.iso?.5:1),0,0,2*Math.PI)
    }else view.path(c,[x-o,y-o,n,n])
    c.fillStyle=color+"12";c.fill()
    c.lineWidth=3;c.strokeStyle="#061713aa";c.stroke()
    c.setLineDash([6,3]);c.lineWidth=1.7;c.strokeStyle=color;c.stroke()
    c.restore()
  }
  actions.forestTool=()=>setTool("forest")
  view.forestPreview=preview
  return {enter,leave,icons,sync,start,move,cancel,finish,resize}
}
