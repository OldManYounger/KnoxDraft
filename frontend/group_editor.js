// SPDX-License-Identifier: MPL-2.0
import {buildingKey,canGroupRoom,connectedRooms,groupRooms,roomTargets} from "./room_groups.js"

const sameCell=(r,b)=>(r.x>>8)===(b.x>>8)&&(r.y>>8)===(b.y>>8)
const touches=(r,[x,y,w,h])=>r.x<x+w&&r.x+r.w>x&&r.y<y+h&&r.y+r.h>y
const button=(id,text)=>'<button class="button" id="g-'+id+'">'+text+'</button>'
const $=id=>document.getElementById("g-"+id)

export function installRoomGroups({s,view,actions,roomLinks,btn,option,escape,modal,notice,transaction,fail}){
  const dialog=document.getElementById("dialog")
  actions.groupRooms=()=>actions.reviewRooms([])
  actions.reviewRooms=async indices=>{
    const world=s.world,doc=world.doc,rooms=doc.rooms
    if(doc.vanilla){
      modal("Group rooms",'<p id="g-loading">Reading building connections…</p>')
      const token=$("loading")
      try{await roomLinks()}catch(err){
        if(token.isConnected&&dialog.open)fail(err)
        return
      }
      if(!token.isConnected||!dialog.open||s.world!==world||doc.rooms!==rooms)return
    }
    const editable=rooms.map((r,i)=>i).filter(i=>canGroupRoom(doc,i))
    const buttons=btn("buildings","Buildings",null,"button")+'<span class="grow"></span>'+btn("close","Cancel",null,"button")
    if(!editable.length){
      modal("Group rooms","<p>Draw an indoor room with <b>M</b> first. Only rooms you add can change buildings. You can join them to an existing building in the same cell.</p>",buttons)
      return
    }
    const center=s.selection||[Math.floor(view.x),Math.floor(view.y),1,1]
    const distance=i=>{
      const r=rooms[i]
      return Math.hypot(Math.max(0,r.x-center[0]-center[2]+1,center[0]-r.x-r.w+1),
        Math.max(0,r.y-center[1]-center[3]+1,center[1]-r.y-r.h+1),r.z-s.floor)
    }
    editable.sort((a,b)=>distance(a)-distance(b)||a-b)
    const seed=indices.length?indices:editable.filter(i=>rooms[i].z===s.floor&&touches(rooms[i],center))
    const focus=rooms[seed[0]??editable[0]]
    const selected=new Set(seed.filter(i=>canGroupRoom(doc,i)&&sameCell(focus,rooms[i])))
    const owner=i=>buildingKey(doc,i)
    const numbers=new Map(),counts=new Map()
    for(const [i,r] of rooms.entries()){
      const k=owner(i)
      if(!numbers.has(k))numbers.set(k,numbers.size+1)
      counts.set(k,(counts.get(k)||0)+1)
    }
    const coord=r=>world.absolute(r.x,r.y).join(", ")
    const groupLabel=i=>!doc.vanilla&&!rooms[i].group?"Automatic":"Building "+numbers.get(owner(i))
    modal("Group rooms",'<section id="g-panel"><p>Choose the rooms that belong under one roof. Their names, boundaries and tiles will stay in place.</p>'+
      '<div class="g-actions">'+button("touching","Select connected")+button("members","Select building")+button("clear","Clear")+
      '<span class="grow"></span><span id="g-total"></span></div>'+
      '<div class="g-grid"><section><input id="g-search" type="search" placeholder="Filter by room or world coordinate" aria-label="Filter rooms">'+
      '<div id="g-list"></div>'+button("more","Show more")+'</section>'+
      '<section class="g-right"><div class="g-actions"><strong>Floor plan</strong><span class="grow"></span>'+
      '<label>Floor<select id="g-level"></select></label></div>'+
      '<canvas width="660" height="396" id="g-plan" aria-label="Select rooms in plan view"></canvas>'+
      '<small>Selected rooms are green. Click a room to toggle it.</small>'+
      '<label>Building after grouping<select id="g-target"></select></label>'+
      '<div id="g-description" role="status"></div></section></div></section>',
      buttons+'<button id="g-apply" class="primary">Group rooms</button>')
    let floor=focus.z,limit=100,chosen=focus,hitboxes=[]
    const canvas=$("plan"),ctx=canvas.getContext("2d")
    const label=i=>{
      const r=rooms[i]
      return r.name+" · Floor "+r.z+" · "+coord(r)
    }
    function paint(){
      const onFloor=[...selected].filter(i=>rooms[i].z===floor)
      const anchor=onFloor.length?onFloor.map(i=>rooms[i]):[chosen]
      let x=Infinity,y=Infinity,u=-Infinity,v=-Infinity
      for(const r of anchor){
        x=Math.min(x,r.x);y=Math.min(y,r.y);u=Math.max(u,r.x+r.w);v=Math.max(v,r.y+r.h)
      }
      const step=Math.min(48,canvas.width/(u-x+4),canvas.height/(v-y+4))
      const left=(canvas.width-(u+x)*step)/2,top=(canvas.height-(v+y)*step)/2
      const region=[-left/step,-top/step,canvas.width/step,canvas.height/step]
      ctx.fillStyle="#10171d";ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.font="600 21px Segoe UI";ctx.textAlign="center";ctx.textBaseline="middle"
      hitboxes=[]
      for(const i of editable){
        const r=rooms[i]
        if(r.z!==floor||!sameCell(r,chosen)||!touches(r,region))continue
        const a=left+r.x*step,b=top+r.y*step,w=r.w*step,h=r.h*step
        const active=selected.has(i)
        ctx.fillStyle=active?"#246858":"#2a3947"
        ctx.fillRect(a,b,w,h)
        ctx.lineWidth=2;ctx.strokeStyle=active?"#75f0cb":"#658198";ctx.strokeRect(a+1,b+1,w-2,h-2)
        ctx.fillStyle=active?"#e8fff7":"#bdd2e2"
        if(w>35&&h>26)ctx.fillText(w>ctx.measureText(r.name).width+8?r.name:String(numbers.get(owner(i))),a+w/2,b+h/2)
        hitboxes.push({i,a,b,w,h})
      }
    }
    function renderList(){
      const q=$("search").value.toLowerCase().trim()
      const rows=editable.filter(i=>!q||(label(i)+" "+groupLabel(i)).toLowerCase().includes(q))
      $("list").innerHTML=rows.slice(0,limit).map(i=>{
        const r=rooms[i],off=selected.size&&!sameCell(r,chosen)
        return '<label class="g-room"'+(off?' title="Clear the selection before switching cells."':'')+'>'+
          '<input type="checkbox" data-g-room="'+i+'" '+(selected.has(i)?"checked ":"")+(off?"disabled":"")+'>'+
          '<span>'+escape(r.name)+'<small>Floor '+r.z+' · '+coord(r)+' · '+r.w+' × '+r.h+'</small></span>'+
          '<small>'+groupLabel(i)+'</small></label>'
      }).join("")||"<p>No matching rooms.</p>"
      $("more").hidden=rows.length<=limit
    }
    function describe(){
      const current=new Set([...selected].map(owner))
      const n=selected.size,target=$("target").value
      const join=target!=="separate"
      const sole=current.size===1&&counts.get([...current][0])===n
      const automatic=!doc.vanilla&&[...selected].some(i=>!rooms[i].group)
      const same=join?current.size===1&&current.has(owner(+target)):sole&&!automatic
      $("apply").textContent=join?"Join building":n===1?"Separate room":"Group rooms"
      $("apply").disabled=!n||same
      $("description").textContent=!n?"Choose rooms from the list or the floor plan.":
        same&&join?"These rooms already belong to the selected building.":
        same&&n===1?"This room is already separate. Choose Join to attach it to a nearby building.":
        same?"These rooms are already grouped. Choose Join to add them to another building.":
        join?"Move the selected rooms into the building containing "+rooms[+target].name+" at "+coord(rooms[+target])+".":
        (n===1?"Make this room a separate building.":"Place all "+n+" selected rectangles in one building. Other rooms stay in their current buildings.")
      $("total").textContent=n+" selected"+(!n||automatic?"":" · "+current.size+(current.size===1?" building":" buildings"))
    }
    function update(){
      document.getElementById("problem").textContent=""
      const ids=[...selected]
      if(ids.length&&!sameCell(rooms[ids[0]],chosen))chosen=rooms[ids[0]]
      $("clear").disabled=$("touching").disabled=$("members").disabled=!ids.length
      const floors=[...new Set(editable.filter(i=>sameCell(rooms[i],chosen)).map(i=>rooms[i].z))].sort((a,b)=>a-b)
      $("level").innerHTML=floors.map(z=>option(z)).join("")
      $("level").value=floor
      const targets=roomTargets(world,ids)
      $("target").innerHTML=option("separate","One new building")+targets.map(i=>option(i,"Join "+label(i)+(rooms[i].source?" · Original":""))).join("")
      $("target").disabled=!ids.length
      renderList();paint();describe()
    }
    function toggle(i){
      if(selected.has(i))selected.delete(i)
      else selected.add(i)
      chosen=rooms[i];floor=chosen.z
      update()
    }
    $("search").oninput=()=>{limit=100;renderList()}
    $("more").onclick=()=>{limit+=100;renderList()}
    $("list").onchange=e=>{if(e.target.hasAttribute("data-g-room"))toggle(+e.target.dataset.gRoom)}
    $("level").onchange=()=>{floor=+$("level").value;paint()}
    $("target").onchange=describe
    $("clear").onclick=()=>{selected.clear();update()}
    $("touching").onclick=()=>{
      for(const i of connectedRooms(world,[...selected]))selected.add(i)
      update()
    }
    $("members").onclick=()=>{
      const ids=new Set([...selected].map(owner))
      for(const i of editable)if(sameCell(rooms[i],chosen)&&ids.has(owner(i)))selected.add(i)
      update()
    }
    canvas.onclick=e=>{
      const rect=canvas.getBoundingClientRect(),x=(e.clientX-rect.left)*canvas.width/rect.width,y=(e.clientY-rect.top)*canvas.height/rect.height
      const hit=hitboxes.find(t=>x>=t.a&&x<t.a+t.w&&y>=t.b&&y<t.b+t.h)
      if(hit)toggle(hit.i)
    }
    $("apply").onclick=()=>{
      if($("apply").disabled||world!==s.world||rooms!==doc.rooms)return
      let done=false
      transaction("Group rooms",()=>{
        world.assign("rooms",groupRooms(world,[...selected],$("target").value))
        done=true
      })
      if(!done)return
      dialog.close()
      notice("Building membership updated · Ctrl+Z to undo")
    }
    update()
  }
}
