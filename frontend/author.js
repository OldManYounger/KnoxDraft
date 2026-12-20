// SPDX-License-Identifier: MPL-2.0
// Atlas navigation and copy-on-import. The API accepts coordinates only.
import {installZoneEditor} from "./zone_editor.js"
import {mediaPath} from "./session.js"
import {zoneList} from "./zone_list.js"
import {basementStair} from "./zones.js"
const $=q=>document.querySelector(q)
const $$=q=>[...document.querySelectorAll(q)]
const clamp=(n,a,b)=>Math.min(b,Math.max(n,a))
const descriptions={
  parking:"Select a rectangular vehicle stall and its parked direction.",
  basement:"Mark a possible basement on floor 0. Pick the stair location and access style, then let the game choose a layout in a new world.",
  zone:"Place a gameplay zone on the selected ground rectangle.",
  heat:"Start at 1–5. Set 0 for no base heat. Very high values across many chunks can spawn thousands of zombies.",
  biome:"Paint a biome. Pixels outside this rectangle inherit the installed cell map.",
  street:"Name a straight street along the long axis of the selection.",
  map:"Add a rectangular feature to the in-game map.",
  spawn:"Add another player spawn at the first ground tile in the selection."
}
const palette={zone:"#f3cd79",parking:"#91c9ff",basement:"#f8ad7c",biome:"#87dd72",street:"#eb90bb",spawn:"#ffed91",map:"#b2a5eb",road:"#efc28a"}
const zoneNames={parking:"Vehicle stall",basement:"Procedural basement",zone:"Gameplay zone",heat:"Zombie heat",biome:"Biome",street:"Street",map:"Map feature",spawn:"Extra spawn"}
export function installAuthor(ctx){
  const {s,view,actions,modal,notice,refresh,transaction,btn,escape:esc,prop,api,fail,go,option,field,number,openDoc,replaceFrom,save}=ctx
  const {zones}=ctx
  let index,showHeat=false,showFeatures=true
  const dialog=$("#dialog")
  installZoneEditor(ctx,kind=>{
    if(kind==="heat")showHeat=true
    else showFeatures=true
    view.dirty()
  })
  async function ready(){
    if(!index){
      modal("Reading local maps",'<p>Indexing cells in the selected folders…</p><div class="progress" id="scanning"></div>')
      const target=$("#scanning")
      index=await api("atlas")
      if(!dialog.open||!target.isConnected)return false
    }
    return true
  }
  const btnOk=(label,id)=>'<button id="'+id+'" class="primary">'+esc(label)+'</button>'
  const coords=(x,y)=>s.world.absolute(x,y).join(", ")
  const opts=values=>values.map(v=>option(v)).join("")
  function atlas(){
    const d=s.world.doc
    modal("Kentucky atlas",'<div class="atlas-grid"><div><canvas id="atlas" aria-label="Vanilla cell picker"></canvas>'+
      '<div class="atlas-status"><small id="hover-cell"></small><small>Wheel to zoom · Right drag to pan</small></div></div>'+
      '<div class="atlas-controls"><b>Import a copy</b><p>The installed map stays unchanged.</p>'+
      '<div class="row"><label>Project name (optional)<input id="a-name" maxlength="60" placeholder="Automatic" aria-describedby="a-name-error">'+
      '<span class="error" id="a-name-error" role="alert" hidden></span></label></div>'+
      '<div class="row">'+number("ax","Cell X",d.origin[0],0,77)+number("ay","Cell Y",d.origin[1],0,62)+'</div>'+
      '<div class="row">'+number("aw","Columns",d.size[0],1,4)+number("ah","Rows",d.size[1],1,4)+'</div>'+
      '<div class="row"><button class="button" id="a-fit">Fit map</button><button class="button" id="a-center">Zoom in</button></div>'+
      '<label class="key"><input type="checkbox" id="a-mods" '+(index.workshopEnabled?'checked':'disabled')+'>Workshop footprints</label>'+
      '<div class="key"><span class="chip"></span>Selected cells</div><div class="key"><span class="chip subscription"></span>One installed mod</div>'+
      '<div class="key"><span class="chip overlap"></span>Multiple installed mods</div><div id="conflicts"></div></div></div>',
      '<small>'+index.cells.length.toLocaleString()+' vanilla cells · '+(index.workshopEnabled?Object.keys(index.mods).length+' installed mod IDs':'Workshop checks off')+'</small><div class="grow"></div>'+
      btn("close","Cancel",null,"button")+btnOk("Import as new project","copy-cells"))
    const c=$("#atlas"),context=c.getContext("2d"),img=new Image()
    const set=new Set(index.cells.map(p=>p.join(",")))
    const ids=["ax","ay","aw","ah"].map(i=>$("#"+i))
    const values=()=>ids.map(el=>Number(el.value))
    const name=$("#a-name"),error=$("#a-name-error"),copy=$("#copy-cells")
    let validCells=false
    // Match the saved project name rules in editor_model.check before loading any cells.
    name.oninput=()=>{
      const value=name.value.trim()
      const message=value&&!/^[a-zA-Z0-9][a-zA-Z0-9 '_.,()-]{0,59}$/.test(value)?
        "Start with a letter or number. Use letters, numbers, spaces or basic punctuation.":
        value.endsWith(".")?"Remove the period at the end.":
        /^(con|nul|prn|aux|com[0-9]|lpt[0-9]) *(?:\..*)?$/i.test(value)?"Choose a different name. Windows reserves this one.":""
      name.setCustomValidity(message)
      name.setAttribute("aria-invalid",String(!!message))
      error.textContent=message
      error.hidden=!message
      copy.disabled=!validCells||!!message
    }
    name.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing)copy.click()}
    let center=[39,31.5],zoom=1,k,left,top,pan
    const w=c.clientWidth,h=c.clientHeight,r=window.devicePixelRatio||1
    c.width=w*r;c.height=h*r
    context.scale(r,r)
    function draw(){
      if(!c.isConnected)return
      k=Math.min(w/78,h/63)*zoom
      left=w/2-center[0]*k;top=h/2-center[1]*k
      const [a,b,cols,rows]=values()
      const g=context
      g.clearRect(0,0,w,h)
      g.save();g.translate(left,top);g.scale(k,k)
      if(img.naturalWidth)g.drawImage(img,0,0,78,63)
      g.fillStyle="#11181fe6"
      for(let i=0;i<78;i++)for(let j=0;j<63;j++)if(!set.has(i+","+j))g.fillRect(i,j,1,1)
      if($("#a-mods").checked){
        for(const [key,owners] of Object.entries(index.coverage)){
          const [i,j]=key.split(",").map(Number)
          g.fillStyle=owners.length>1?"#ff4c69b0":"#ffc04e77";g.fillRect(i,j,1,1)
        }
      }
      g.strokeStyle=k<15?"#0f141b44":"#0f141b95";g.lineWidth=.7/k;g.beginPath()
      for(let i=0;i<=78;i++){g.moveTo(i,0);g.lineTo(i,63)}
      for(let j=0;j<=63;j++){g.moveTo(0,j);g.lineTo(78,j)}
      g.stroke()
      if(k>43){
        g.font=11/k+"px Segoe UI";g.fillStyle="#ffffffaa";g.textAlign="center"
        for(const [i,j] of index.cells)if(left+i*k<w&&left+(i+1)*k>0&&top+j*k<h&&top+(j+1)*k>0)
          g.fillText(i+","+j,i+.5,j+.55)
      }
      const mods=new Set()
      let valid=ids.every(el=>el.value&&el.checkValidity())
      if(valid){
        for(let x=a;x<a+cols;x++)for(let y=b;y<b+rows;y++){
          if(!set.has(x+","+y))valid=false
          for(const m of index.coverage[x+","+y]||[])mods.add(m)
        }
      }
      g.fillStyle=valid?"#44ffdf66":"#ff808044";g.fillRect(a,b,cols,rows)
      g.strokeStyle="#082e27";g.lineWidth=4/k;g.strokeRect(a,b,cols,rows)
      g.strokeStyle=valid?"#83ffdf":"#ff9292";g.lineWidth=2/k;g.strokeRect(a,b,cols,rows);g.restore()
      validCells=valid
      copy.disabled=!valid||!name.validity.valid
      $("#conflicts").innerHTML=!valid?'<p class="error">Choose cells inside the vanilla map.</p>':
        !index.workshopEnabled?'<p>Overlap checks are off. To enable them, select the Workshop folder in Setup KnoxDraft.cmd.</p>':
        mods.size?'<h3 class="warn">Potential conflicts</h3>'+[...mods].map(m=>'<span class="name">'+esc(m)+'</span>').join("")+
        '<p>Installed does not mean enabled. Check your load order.</p>':'<p class="good">No installed Workshop overlap found.</p>'
      $("#hover-cell").textContent="Selected "+a+", "+b+" · "+cols+" × "+rows
    }
    const at=e=>[(e.offsetX-left)/k,(e.offsetY-top)/k]
    c.oncontextmenu=e=>e.preventDefault()
    c.onpointerdown=e=>{
      if(e.button){c.setPointerCapture(e.pointerId);pan=at(e);return}
      const [x,y]=at(e).map(Math.floor)
      if(!set.has(x+","+y))return
      ids[0].value=x;ids[1].value=y;draw()
    }
    c.onpointermove=e=>{
      const [x,y]=at(e)
      if(pan){
        center=[clamp(center[0]+pan[0]-x,0,78),clamp(center[1]+pan[1]-y,0,63)]
        draw();return
      }
      const cell=[x,y].map(Math.floor).join(",")
      $("#hover-cell").textContent=set.has(cell)?"Cell "+cell+" · "+(index.coverage[cell]?.length||0)+" installed overlaps":"Outside playable data"
    }
    c.onlostpointercapture=()=>pan=null
    c.onwheel=e=>{
      e.preventDefault()
      const before=at(e)
      zoom=clamp(zoom*Math.exp(-e.deltaY*.002),1,16)
      draw()
      const after=at(e)
      center=zoom===1?[39,31.5]:center.map((v,i)=>v+before[i]-after[i])
      draw()
    }
    $("#a-fit").onclick=()=>{zoom=1;center=[39,31.5];draw()}
    $("#a-center").onclick=()=>{const [x,y,n,m]=values();zoom=8;center=[x+n/2,y+m/2];draw()}
    for(const el of [...ids,$("#a-mods")])el.oninput=draw
    copy.onclick=()=>{
      const [x,y,n,m]=values()
      const title=name.value.trim()
      replaceFrom(()=>api("vanilla",{origin:[x,y],size:[n,m]}),"Reading vanilla map",project=>{
        if(title)project.name=title
        openDoc(project,undefined,"Imported")
        notice("Independent copy created · Source files are read-only")
      })
    }
    img.onload=draw;img.src=mediaPath("/api/atlas.png");draw()
  }
  actions.atlas=async()=>{if(await ready())atlas()}
  actions.source=async()=>{
    const d=s.world.doc,v=d.vanilla
    if(!v)return actions.atlas()
    modal("Checking installed source",'<div id="comparison" class="progress"></div>')
    const target=$("#comparison"),diff=await api("diff",d)
    if(!target.isConnected||!dialog.open)return
    const missing=Array.isArray(v.stats.missing)?v.stats.missing.length:0
    modal("Vanilla copy · "+v.origin.join(", "),'<p class="good">Installed source hashes match. Changes apply to this project only.</p>'+
      prop("Cells",v.size.join(" × "))+prop("Original buildings / rooms",(v.stats.buildings??"—")+" / "+(v.stats.rooms??"—"))+
      prop("Original tiles",v.stats.tiles?.toLocaleString()??"—")+prop("Tile positions changed",diff.squares.toLocaleString())+
      prop("Room geometry",diff.rooms?"Changed":"Original")+prop("Zombie heat",diff.heat?"Changed":"Original")+
      prop("Added zones and map features",(d.gameplay||[]).length+d.roads.length+d.parking.length)+
      prop("Removed vanilla zones",d.removedZones?.length||0)+
      prop("Edited vanilla zones",Object.keys(d.editedZones||{}).length)+
      (missing?'<p class="warn">'+esc(missing)+' IDs use preview substitutes or placeholders. Original IDs survive export.</p>':"")+
      '<div class="list" id="diff">'+diff.changes.map(([[x,y,z],entries],i)=>'<button data-change="'+i+'"><span>'+coords(x,y)+' · Z '+z+
      '<small>'+Object.entries(entries).map(([layer,[a,b]])=>esc(layer+" · "+(a||"empty")+" → "+(b||"empty"))).join("<br>")+'</small></span></button>').join("")+
      '</div><small>Shows the first 100 changed positions. Build for a file-by-file comparison.</small>',btn("close","Done",null,"primary"))
    for(const b of $$("[data-change]"))b.onclick=()=>go(...diff.changes[b.dataset.change][0])
  }
  function paintOverlay(c){
    if(s.tool==="zones")return zones.paint(c,index?.biomes)
    zones.paintReferences(c)
    const d=s.world.doc
    if(showHeat&&!s.floor){
      for(const [pos,n] of Object.entries(d.heat)){
        if(!n)continue
        const [x,y]=pos.split(",").map(Number)
        view.area(c,[x*8,y*8,8,8],"#ffb5a425","rgba(249,60,38,"+(.12+.62*n/255)+")")
      }
    }
    function zone(box,label,color,dash){
      const [x,y,w,h]=box
      view.area(c,box,color,color+"30",dash)
      if(view.scale<7||w*view.scale<38)return
      const [px,py]=view.project(x+w/2,y+h/2)
      c.font="600 11px Segoe UI";c.textAlign="center"
      const len=c.measureText(label).width
      c.fillStyle="#10191fd9";c.fillRect(px-len/2-4,py-10,len+8,16)
      c.fillStyle=color;c.fillText(label,px,py+2)
    }
    if(showFeatures)for(const row of d.gameplay||[]){
      const {box,kind,value,z=0,vehicle,name}=row
      if(z!==s.floor)continue
      if(kind==="basement"){
        const flight=basementStair(row)
        if(flight)view.area(c,flight,palette[kind],palette[kind]+"88")
      }
      zone(box,kind==="basement"?"Basement · "+value:kind==="biome"?index?.biomes[value]||"Biome":kind==="parking"?
        (vehicle?.custom?"Custom":vehicle?.distribution||"Parking")+" "+value:name||value,palette[kind],[])
    }
  }
  view.overlay=paintOverlay
  actions.reference=zones.toggleReferences
  actions.features=async()=>{
    if(!await ready())return
    const world=s.world,d=world.doc
    const area=s.selection||[clamp(Math.floor(view.x),0,world.width-1),clamp(Math.floor(view.y),0,world.height-1),1,1]
    const [x,y,w,h]=area
    const basement=s.selection||[clamp(x-5,0,world.width-10),clamp(y-5,0,world.height-10),10,10]
    const x0=x>>3,y0=y>>3,x1=(x+w-1)>>3,y1=(y+h-1)>>3
    const chunks=(x1-x0+1)*(y1-y0+1)
    const names=Object.entries(zoneNames).map(([k,v])=>option(k,v)).join("")
    const rows=d.gameplay||[]
    modal("Zones and map layers",'<div class="author-section"><h3 id="zone-size"></h3><p id="zone-area"></p>'+
      '<div class="row"><label>Feature<select id="zone-kind">'+names+'</select></label><label id="choice"></label></div>'+
      '<p id="explain"></p><div class="row"><button class="primary" id="zone-configure">Configure…</button>'+
      '<button class="button" id="zone-add">Apply to area</button></div></div>'+
      '<div class="row"><label class="map-switch"><input type="checkbox" id="heat-view">Zombie heat</label>'+
      '<label class="map-switch"><input type="checkbox" id="zones-view">Zone labels</label></div>'+
      '<div id="placed-zones"></div>',
      btn("zoneTool","Select zones on map","SquareMousePointer","button")+btn("close","Done",null,"button"))
    const kind=$("#zone-kind")
    kind.onchange=()=>{
      const k=kind.value
      const [u,v,width,height]=k==="basement"?basement:area
      $("#zone-size").textContent=width+" × "+height+" tiles at "+coords(u,v)
      $("#zone-area").textContent=s.selection?"Using your selection on floor 0.":k==="basement"?
        "Starting with a 10 × 10 area on floor 0. Change its size in Basement settings or drag a selection with V.":
        "Using the center square on floor 0. Drag a selection with V to cover a larger area."
      const select={parking:opts(["N","E","S","W"]),zone:opts(["TownZone","TrailerPark","Nav","Vegitation","Forest","DeepForest","Farm","FarmLand","ForagingNav"]),
        biome:Object.entries(index.biomes).map(([n,label])=>option(n,label+" · "+n)).join(""),
        map:opts(["building","primary","service","forest","water"]),spawn:option("unemployed","All professions")}
      $("#choice").innerHTML=k==="basement"?'Stair direction<select id="zone-value">'+option("N","North")+option("W","West")+'</select>':
        k==="street"?'Street name<input id="zone-value" maxlength="80" value="Elm Street">':
        k==="heat"?'Intensity (0–255)<input type="number" id="zone-value" min="0" max="255" value="'+(d.heat[x0+","+y0]??1)+'" required>':
        'Value<select id="zone-value">'+select[k]+'</select>'
      $("#zone-configure").textContent=k==="parking"?"Vehicle settings…":k==="basement"?"Basement settings…":"Configure…"
      $("#zone-add").hidden=k==="basement"
      $("#zone-add").textContent=k==="parking"?"Quick add · medium":"Apply to area"
      $("#explain").textContent=(k==="heat"?"Applies to "+chunks+" "+(chunks===1?"chunk":"chunks")+" of 8 × 8 tiles. ":"")+descriptions[k]
    }
    kind.onchange()
    $("#heat-view").checked=showHeat;$("#zones-view").checked=showFeatures
    $("#heat-view").onchange=e=>{showHeat=e.target.checked;view.dirty()}
    $("#zones-view").onchange=e=>{showFeatures=e.target.checked;view.dirty()}
    $("#zone-configure").onclick=()=>{
      const k=kind.value
      const box=k==="spawn"?[x,y,1,1]:k==="basement"?[...basement]:[...area]
      actions.newZone({kind:k,box,value:$("#zone-value").value.trim()}).catch(fail)
    }
    $("#zone-add").onclick=()=>{
      const k=kind.value,control=$("#zone-value"),value=control.value.trim()
      if(k==="basement")return $("#zone-configure").click()
      if(!control.reportValidity())return
      if(k==="street"&&!/^[A-Za-z0-9][A-Za-z0-9 .,'()\-]{0,79}$/.test(value))return fail(Error("Use letters, digits and basic punctuation."))
      if(rows.length>=10000)return fail(Error("This project already has 10,000 features."))
      transaction(zoneNames[k],()=>{
        if(k==="heat"){
          const heat={...d.heat}
          for(let i=x0;i<=x1;i++)for(let j=y0;j<=y1;j++){
            const key=i+","+j
            if(+value)heat[key]=+value
            else delete heat[key]
          }
          world.assign("heat",heat);showHeat=true
        }else{
          world.assign("gameplay",[...rows,{kind:k,box:k==="spawn"?[x,y,1,1]:[...area],value}])
          showFeatures=true
        }
      })
      s.floor=0;refresh();dialog.close();notice(zoneNames[k]+" applied")
    }
    zoneList(ctx,index.biomes)
  }
  actions.loot=async()=>{
    const selected=dialog.open&&$("#container-loot")?.dataset.room
    if(!await ready())return
    const rooms=Object.keys(index.loot).sort()
    const active=s.world.doc.rooms.find(r=>r.z===s.floor&&view.x>=r.x&&view.x<r.x+r.w&&view.y>=r.y&&view.y<r.y+r.h)
    modal("Loot preview",'<p>Candidate lists from the local game. Actual contents depend on container type, tile restrictions, rolls and sandbox settings.</p>'+
      '<label>Room definition<select id="loot-room">'+opts(rooms)+'</select></label><div class="list" id="lot-preview"></div>',
      btn("inspectLoot","Inspect on map","PackageOpen","button")+btn("close","Done",null,"button"))
    const input=$("#loot-room")
    if(selected&&rooms.includes(selected))input.value=selected
    else if(active&&rooms.includes(active.name))input.value=active.name
    else if(rooms.includes("livingroom"))input.value="livingroom"
    input.onchange=()=>$("#lot-preview").innerHTML=Object.entries(index.loot[input.value]||{}).map(([name,values])=>
      '<h3>'+esc(name)+'</h3><p>'+values.map(esc).join(" · ")+'</p>').join("")
    input.onchange()
  }
  actions.modsettings=async()=>{
    if(!await ready())return
    const d=s.world.doc
    const req=new Set(d.dependencies||[])
    const duplicateIds=Object.keys(index.duplicates||{})
    modal("Mod details and dependencies",field("credit","Author",d.publication?.author||"",'maxlength="100"')+
      field("desc","Description",d.publication?.description||"",'maxlength="400"')+
      '<h3>Required Build 42 mods</h3><p>Choose installed providers. Dependencies are referenced by ID. Only standalone maps support the isolated game launcher.</p>'+
      (index.skipped?'<p class="warn">Skipped '+esc(index.skipped)+' unsupported or unreadable Workshop entries.</p>':"")+
      (duplicateIds.length?'<p class="warn">Duplicate mod IDs are unavailable. Keep one copy of each and restart the editor. '+esc(duplicateIds.slice(0,10).join(", "))+(duplicateIds.length>10?"…":"")+'</p>':"")+
      '<input id="provider-query" placeholder="Filter mods…"><div id="providers" class="list"></div><small id="requires"></small>',
      btn("close","Cancel",null,"button")+btnOk("Apply","apply-mod"))
    function list(){
      const q=$("#provider-query").value.toLowerCase()
      const mods=[...new Set([...req,...Object.keys(index.mods)])].filter(k=>(k+" "+(index.mods[k]?.title||"")).toLowerCase().includes(q))
      $("#providers").innerHTML=mods.map((k,i)=>'<label class="require"><input type="checkbox" data-mod="'+i+'" '+(req.has(k)?"checked":"")+'>'+
        esc(k)+'<small>'+esc(index.mods[k]?.item||(Object.hasOwn(index.duplicates||{},k)?"duplicate":"missing"))+'</small></label>').join("")
      const summarize=()=>$("#requires").textContent="Selected · "+([...req].join(", ")||"None")
      for(const el of $$("[data-mod]"))el.onchange=()=>{
        const id=mods[el.dataset.mod]
        if(el.checked)req.add(id);else req.delete(id)
        summarize()
      }
      summarize()
    }
    list();$("#provider-query").oninput=list
    $("#apply-mod").onclick=async()=>{
      const pub={author:$("#credit").value.trim(),description:$("#desc").value.trim()},deps=[...req]
      const origin=$("#apply-mod")
      try{
        await api("validate",{...d,publication:pub,dependencies:deps})
        if(!dialog.open||!origin.isConnected)return
        transaction("Mod details",()=>{s.world.assign("publication",pub);s.world.assign("dependencies",deps)})
        dialog.close()
      }catch(err){fail(err)}
    }
  }
  actions.custom=async()=>{
    if(!await ready())return
    const options=Object.entries(index.mods).filter(([,m])=>m.tiledefs.length).map(([id,m])=>option(id,id+" · Workshop "+m.item)).join("")
    modal("Register a custom tileset",'<p>Select the installed mod that supplies the in-game textures. Choose its matching mapping sheet in PNG format, eight tiles wide and 256 pixels per row.</p>'+
      '<label>Installed provider<select id="provider">'+options+'</select></label><p></p><label>Mapping sheet<input type="file" accept=".png" id="sheet-png"></label>'+
      '<p>Choose a trusted provider. Registration stores the PNG and its provider ID in Tiles/2x/Custom.pack under Dependencies, saves this project and reloads the catalog. Keep the original filename and add the provider under Map → Mod details before exporting.</p>',
      btn("close","Cancel",null,"button")+btnOk("Register and reload","register-sheet"))
    $("#register-sheet").onclick=async e=>{
      const file=$("#sheet-png").files[0],id=$("#provider").value
      if(!id||!file)return fail(Error("Select a provider and a mapping sheet first."))
      if(file.size>16*1024*1024)return fail(Error("Choose a PNG of 16 MiB or less."))
      const b=e.currentTarget;b.disabled=true
      try{
        await save()
        await api("custom?owner="+encodeURIComponent(id)+"&name="+encodeURIComponent(file.name.replace(/\.png$/i,"")),file)
        location.reload()
      }catch(err){b.disabled=false;fail(err)}
    }
  }
  return ()=>{showHeat=false;showFeatures=true}
}
