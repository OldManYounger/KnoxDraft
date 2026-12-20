// SPDX-License-Identifier: MPL-2.0
// Map-only picking. The tile marquee and its erase operation never own a zone.
import {inRect} from "./model.js"
import {setRoomLinks} from "./room_groups.js"
import {displayedReferences} from "./zone_changes.js"
import {zoneHits,zoneParts,deleteZone,zoneLabels,referenceContains,lineOffset,referenceFilter,basementStair} from "./zones.js"

const colors={room:"#76edcb",road:"#efc28a",reference:"#c8d5ef",parking:"#98ceff",basement:"#f8ad7c",
  zone:"#f5cd75",heat:"#ff9680",biome:"#9edc72",street:"#f69ecb",spawn:"#ffec8f",map:"#c9afff"}

export function installZoneTool({s,view,canvas,actions,api,fail,transaction,setTool,notice,btn,option,escape}){
  const panel=document.querySelector("#zone-selection")
  let filter="all",selection,previewAll=false,showReferences=false,cache,biomes
  const active=()=>s.tool==="zones"
  const originKey=()=>s.world.doc.origin.join()
  const details=()=>cache?.world===s.world&&cache.origin===originKey()?cache.data:null
  function references(){
    const data=details()
    if(!data)return []
    if(data.edits!==s.world.doc.editedZones){
      data.edits=s.world.doc.editedZones
      data.displayed=displayedReferences(data.rows,s.world.doc)
    }
    return data.displayed??data.rows
  }
  const primary=()=>selection?.hits[selection.index]
  const valid=()=>selection&&active()&&selection.world===s.world&&selection.floor===s.floor&&
    selection.revision===s.world.revision
  const hits=(x,y)=>zoneHits(s.world,s.floor,x,y,{reference:references(),filter,biomes,
    protectedRooms:details()?.protectedRooms})

  function clear(){
    selection=null
    previewAll=false
    panel.hidden=true
    panel.replaceChildren()
    view.dirtyPreview()
  }
  function reset(){
    clear()
    filter="all"
    showReferences=false
    cache=null
  }
  function sync(){
    if(!valid()&&selection)clear()
    if(cache&&cache.origin!==originKey())reset()
  }

  // Fetch only once per project. A late response must never select anything
  // on a newly opened map or steal a click from a different floor.
  async function load(){
    const world=s.world,{origin,size}=world.doc
    if(cache?.world===world&&cache.origin===originKey())return cache.promise
    const request=cache={world,origin:originKey()}
    request.promise=api("zones",{origin,size,details:true}).then(result=>{
      if(cache!==request)return
      request.data={rows:result.rows,schema:result.zoneSchema,protectedRooms:new Set(result.protectedRooms),roomOwners:result.roomOwners}
      setRoomLinks(world.doc,request.data)
      biomes=result.biomes
      if(valid()){
        const {x,y}=selection,old=primary()
        const options=hits(x,y)
        const index=options.findIndex(h=>h.field===old.field&&h.index===old.index)
        if(index>=0)choose(x,y,options,index)
        else clear()
      }
      view.dirty()
      return result.rows
    }).catch(error=>{
      if(cache!==request)return
      cache=null
      if(valid())showPick()
      fail(error)
    })
    return request.promise
  }

  async function toggleReferences(){
    if(active()){
      const el=document.querySelector("#zone-filter")
      el.value=filter==="reference"?"all":"reference"
      el.onchange()
      return
    }
    showReferences=!showReferences
    view.dirty()
    if(!showReferences)return notice("Reference zones hidden")
    const rows=await load()
    if(!rows||!showReferences||active())return
    const count=rows.filter(r=>!s.world.doc.removedZones?.includes(r.id)).length
    notice(count+" vanilla zones"+(s.world.doc.vanilla?" · Press Z to select":" · Read-only reference"))
  }

  function enter(options){
    options.innerHTML='<label for="zone-filter">Select</label><select id="zone-filter" aria-label="Zone type">'+
      option("all","All zones")+Object.entries(zoneLabels).map(([k,v])=>option(k,k==="basement"?"Basement":v)).join("")+'</select>'
    const el=options.querySelector("select")
    el.value=filter
    el.onchange=()=>{
      filter=el.value
      clear()
      if(filter==="reference"||s.world.doc.vanilla)load()
      view.dirty()
      canvas.focus({preventScroll:true})
    }
    if(filter==="reference"||s.world.doc.vanilla||showReferences)load()
  }
  actions.zoneTool=()=>{
    document.querySelector("#dialog").close()
    setTool("zones")
    canvas.focus({preventScroll:true})
  }

  function choose(x,y,options,index){
    const {world,floor}=s
    selection={x,y,world,floor,revision:world.revision,hits:options,index,parts:zoneParts(world,options[index])}
    showPick()
  }
  function pick(x,y){
    s.cursor=[x,y]
    if(valid()&&selection.x===x&&selection.y===y)return cycle(1)
    const options=hits(x,y)
    if(!options.length){
      clear()
      if(!details()&&cache&&(["all","reference"].includes(filter)||referenceFilter(filter)))return notice("Loading vanilla zones…")
      const [a,b,z]=s.world.doc.spawn
      if(a===x&&b===y&&z===s.floor)return notice("Primary spawn · Press P to move it")
      return notice("No matching zone on floor "+s.floor)
    }
    choose(x,y,options,0)
  }
  function cycle(delta){
    if(!valid())return
    const {x,y,hits,index}=selection
    choose(x,y,hits,(index+delta+hits.length)%hits.length)
  }
  actions.zonePrev=()=>cycle(-1)
  actions.zoneNext=()=>cycle(1)

  function reason(hit){
    if(hit.kind==="room"&&hit.row.source&&!details())
      return cache?"Checking building boundaries…":"Reopen Select zones to retry checking the source."
    return hit.reason
  }
  function showPick(){
    document.querySelector("#notice").hidden=true
    previewAll=false
    const hit=primary(),{index,hits,parts}=selection
    const [x,y,w,h]=hit.box,locked=reason(hit)
    const location=w+" × "+h+"   ·   "+s.world.absolute(x,y).join(", ")+"   ·   Floor "+s.floor
    const multi=parts.length>1,heat=hit.kind==="heat"
    const single=hit.referenceOnly?"Hide":heat?"Clear chunk":multi?"Delete part":"Delete"
    const whole=heat?"Clear "+parts.length+" chunks":"Delete room"
    panel.hidden=false
    panel.style.setProperty("--zone-color",colors[hit.kind])
    panel.innerHTML='<div class="zone-actions"><div class="zone-info" aria-live="polite"><strong title="'+escape(hit.label)+'">'+
      escape(hit.label)+'</strong><small>'+location+'</small></div>'+
      (hits.length>1?'<div class="zone-cycle">'+btn("zonePrev","","ChevronLeft","","Previous zone  [")+
        '<span>'+ (index+1)+' / '+hits.length+'</span>'+btn("zoneNext","","ChevronRight","","Next zone  ]")+'</div>':"")+
      (locked?btn("zoneReason","Locked","Lock","",locked):
        btn("zoneEdit","","SquarePen","","Edit selected "+(hit.kind==="room"?"room":"zone")+" (Enter)")+
        btn("zoneDelete",single,"Trash2","zone-delete",single+" (Delete)")+
        (multi?btn("zoneWhole",whole,null,"zone-delete",(heat?"Clear connected chunks of the same intensity":
          "Delete all "+parts.length+" rectangles in this room")+" (Shift+Delete)"):""))+
      btn("clear","","X","","Deselect (Esc)")+'</div>'+
      (locked||hit.referenceOnly?'<div class="zone-note">'+escape(locked||"Reference only · Hiding it has no effect in game.")+'</div>':"")
    const all=panel.querySelector('[data-action="zoneWhole"]')
    if(all){
      all.onpointerenter=all.onfocus=()=>{previewAll=true;view.dirtyPreview()}
      all.onpointerleave=all.onblur=()=>{previewAll=false;view.dirtyPreview()}
    }
    view.dirtyPreview()
  }
  actions.zoneReason=()=>{if(valid())notice(reason(primary()))}
  actions.zoneEdit=()=>{
    if(!valid()||reason(primary()))return
    const hit=primary()
    if(hit.kind==="room")return actions.editPickedRoom(hit.index)
    return actions.editZone(hit,selection.parts)
  }
  function remove(whole){
    if(!valid())return notice("Click a zone to select it first.")
    const hit=primary(),blocked=reason(hit)
    if(blocked)return notice(blocked,true)
    const world=s.world
    transaction("Remove "+hit.label,()=>{
      const count=deleteZone(world,hit,whole)
      const what=hit.kind==="heat"?count+" heat "+(count===1?"chunk":"chunks"):hit.label
      notice(what+(hit.referenceOnly?" hidden":" removed")+" · Ctrl+Z to undo")
    })
    canvas.focus({preventScroll:true})
  }
  actions.zoneDelete=()=>remove(false)
  actions.zoneWhole=()=>remove(true)

  // Keep the original outline even for a zone that extends beyond this project.
  // Stroke paths in tile space so the line width follows the isometric grid.
  function shape(c,row,stroke,fill,width=1.5,dashed=false){
    const line=row.geometry==="polyline",points=row.points,offset=lineOffset(row)
    c.save()
    view.path(c,[0,0,s.world.width,s.world.height])
    c.clip()
    if(line){
      const k=view.scale
      c.translate(...view.project(0,0))
      if(view.iso)c.transform(k/2,k/4,-k/2,k/4,0,0)
      else c.scale(k,k)
      c.lineJoin=c.lineCap="round"
    }
    c.beginPath()
    for(let i=0;i<points.length;i+=2){
      const pair=line?[points[i]+offset,points[i+1]+offset]:view.project(points[i],points[i+1])
      if(i===0)c.moveTo(...pair)
      else c.lineTo(...pair)
    }
    if(line){
      const w=Math.max(1,row.lineWidth??1)
      // Show the full clickable width as a tint. An opaque stroke across the
      // entire width would obscure the road underneath at normal zoom.
      c.strokeStyle=fill
      c.lineWidth=w
      c.stroke()
      const pixels=(view.iso?1.8:1)/view.scale
      if(dashed)c.setLineDash([6*pixels,4*pixels])
      c.strokeStyle=stroke
      c.lineWidth=width*pixels
      c.stroke()
    }else{
      c.closePath()
      c.fillStyle=fill
      c.fill("evenodd")
      c.strokeStyle=stroke
      c.lineWidth=width
      if(dashed)c.setLineDash([5,4])
      c.stroke()
    }
    c.restore()
  }

  // Paint only overlays that can be selected on this floor. Cull before
  // measuring labels and sample heat only inside the visible chunk range.
  function painter(c){
    const [left,top,right,bottom]=view.bounds(s.floor)
    const visible=([x,y,w,h])=>x<=right&&y<=bottom&&x+w>left&&y+h>top
    function draw(box,kind,text,dash=[],row){
      if(!visible(box))return
      const color=colors[kind],muted=active()&&kind==="reference"&&filter!=="reference"
      const stroke=muted?color+"96":color,fill=color+(muted?"0b":"21")
      if(row?.geometry)shape(c,row,stroke,fill,1.5,true)
      else view.area(c,box,stroke,fill,dash)
      if(kind==="basement"||row?.type==="Basement"&&filter==="basement"){
        const flight=basementStair(row)
        if(flight){
          const clipped=s.world.clipped(flight)
          if(clipped[2]&&clipped[3])view.area(c,clipped,color,color+"88")
        }
      }
      if(!text||view.scale<7)return
      const [x,y,w,h]=box
      let [cx,cy]=view.project(x+w/2,y+h/2)
      if(row?.geometry==="polyline"){
        const pts=row.points,i=2*Math.floor(pts.length/4),offset=lineOffset(row)
        ;[cx,cy]=view.project((pts[i-2]+pts[i])/2+offset,(pts[i-1]+pts[i+1])/2+offset)
      }else if(row?.geometry&&!referenceContains(row,x+(w>>1),y+(h>>1)))return
      if(cx<0||cx>view.w||cy<0||cy>view.h)return
      c.font="600 11px Segoe UI"
      c.textAlign="center"
      const len=c.measureText(text).width
      if(Math.min(w,h)*view.scale<19||w*view.scale<len+10)return
      c.fillStyle="#10191fe8"
      c.fillRect(cx-len/2-5,cy-10,len+10,17)
      c.fillStyle=color
      c.fillText(text,cx,cy+2)
    }
    function refs(){
      const removed=new Set(s.world.doc.removedZones)
      const nativeType=active()&&referenceFilter(filter)
      for(const row of references()){
        if((row.z??0)!==s.floor||removed.has(row.id))continue
        if(nativeType&&row.type!==nativeType)continue
        const text=active()&&filter==="all"?null:row.name||row.type
        draw(s.world.clipped(row.box),"reference",text,[5,4],row)
      }
    }
    function heat(){
      for(let y=top>>3;y<=bottom>>3;y++)for(let x=left>>3;x<=right>>3;x++){
        const n=s.world.doc.heat[x+","+y]
        if(n==null)continue
        const box=[x*8,y*8,8,8]
        view.area(c,box,"#ff917b65","rgba(250,77,45,"+(.05+.21*n/255)+")")
        if(filter==="heat")draw(box,"heat",String(n))
      }
    }
    return {draw,refs,heat}
  }

  function paintReferences(c){
    if(showReferences)painter(c).refs()
  }
  function paint(c,labels){
    if(labels)biomes=labels
    const d=s.world.doc,{draw,refs,heat}=painter(c)
    const show=kind=>filter==="all"||filter===kind
    if(show("reference")||referenceFilter(filter))refs()
    if(!s.floor){
      if(show("heat"))heat()
      if(show("road"))for(const box of d.roads)draw(box,"road","Road")
      if(show("parking"))for(const box of d.parking)draw(box,"parking","Parking N")
    }
    for(const row of d.gameplay||[]){
      const {kind,box,value,vehicle,name,z=0}=row
      if(z!==s.floor||!show(kind))continue
      const label=kind==="biome"?biomes?.[value]||"Biome":kind==="parking"?
        (vehicle?.custom?"Custom":vehicle?.distribution||"Parking")+" "+value:
        kind==="basement"?"Basement · "+value:kind==="spawn"?"Extra spawn":name||value
      draw(box,kind,label,[],row)
    }
    if(show("room"))for(const room of d.rooms){
      if(room.z===s.floor)draw([room.x,room.y,room.w,room.h],"room",room.name)
    }
  }

  // Highlight on the transparent preview canvas. Moving the pointer never
  // invalidates the cached map or re-renders the tile stacks.
  view.zonePreview=c=>{
    const hit=valid()?primary():null
    if(hit){
      const box=s.world.clipped(hit.box)
      if(selection.parts.length>1&&(previewAll||hit.kind==="room")){
        const [l,t,r,b]=view.bounds(s.floor)
        for(const part of selection.parts){
          const [x,y,w,h]=part
          if(x>r||y>b||x+w<=l||y+h<=t)continue
          view.area(c,part,"#ffe29b",previewAll?"#ffc65545":null,[5,4])
        }
      }
      if(hit.row.geometry){
        shape(c,hit.row,"#101918ee","#00000000",4)
        shape(c,hit.row,"#ffdb84","#ffc85835",2)
      }else{
        view.path(c,box)
        c.fillStyle="#ffc85835";c.fill()
        c.strokeStyle="#101918ee";c.lineWidth=5;c.stroke()
        c.strokeStyle="#ffdb84";c.lineWidth=2.5;c.stroke()
      }
    }
    if(!s.cursor||canvas.classList.contains("panning"))return
    if(hit&&(hit.kind==="reference"?referenceContains(hit.row,...s.cursor):inRect(...s.cursor,hit.box)))return
    const hover=hits(...s.cursor)[0]
    if(hover?.row.geometry)shape(c,hover.row,"#fff","#ffffff22",2)
    else if(hover)view.area(c,s.world.clipped(hover.box),"#fff","#ffffff22")
  }

  async function listData(){
    await load()
    if(!details())throw Error("Could not read the installed zone definitions.")
    return {rows:references(),protectedRooms:details().protectedRooms,roomOwners:details().roomOwners}
  }

  return {clear,reset,sync,enter,pick,toggleReferences,paint,paintReferences,listData,visibleRows:references}
}
