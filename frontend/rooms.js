// SPDX-License-Identifier: MPL-2.0
// Room rectangles remain separate from the painted layers. On an imported
// map, source identifies one native room, which can contain several rectangles.
const sameCell=(a,b)=>(a.x>>8)===(b.x>>8)&&(a.y>>8)===(b.y>>8)
const sameBounds=(a,b)=>["x","y","w","h","z"].every(k=>a[k]===b[k])
const collision=(r,b)=>r.z===b.z&&r.x<b.x+b.w&&b.x<r.x+r.w&&r.y<b.y+b.h&&b.y<r.y+r.h
const freshGroup=()=>"building-"+crypto.randomUUID().replaceAll("-","")
const legacyNote="This older copy lacks original room IDs. Import a fresh copy of the cells to edit their original rooms."
const need=(ok,msg)=>{if(!ok)throw Error(msg)}

export function legacyRoom(doc,i){
  const v=doc.vanilla
  return !!v&&v.roomVersion!==1&&!doc.rooms[i]?.group&&i<(v.stats?.originalRectangles??doc.rooms.length)
}

export function portableRoom({name,x,y,z,w,h}){
  return {name,x,y,z,w,h}
}

function validateName(r){
  need(typeof r.name==="string"&&/^[A-Za-z0-9_ -]{1,80}$/.test(r.name)&&r.name.trim()===r.name&&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(r.name),"Enter a room type using letters, numbers, spaces, hyphens or underscores.")
}

function validate(world,r,rooms,index=-1){
  validateName(r)
  need([r.x,r.y,r.z,r.w,r.h].every(Number.isInteger)&&r.w>0&&r.h>0&&world.inside(r.x,r.y)&&world.inside(r.x+r.w-1,r.y+r.h-1),
    "The room must fit inside the project.")
  need(r.z>=world.minZ&&r.z<=world.maxZ,"Choose a floor inside the project range.")
  need(sameCell(r,{x:r.x+r.w-1,y:r.y+r.h-1}),"Split the room at the cell boundary.")
  if(r.source){
    const [,cx,cy]=/^v(\d+)_(\d+)_\d+$/.exec(r.source)??[]
    need(+cx===world.doc.origin[0]+(r.x>>8)&&+cy===world.doc.origin[1]+(r.y>>8),
      "An original room must stay in its source cell.")
  }
  const other=rooms.find((b,i)=>i!==index&&collision(r,b))
  need(!other,"Room overlaps "+other?.name+" on floor "+r.z+". Choose an unoccupied area.")
}

// Keep rooms linked to each other if their final source rectangle is removed.
// Reusing an ID that no longer exists would make the project unexportable.
export function repairGroups(rooms){
  const sources=new Set(rooms.map(r=>r.source).filter(Boolean))
  const replacements=new Map()
  return rooms.map(r=>{
    if(!r.group?.startsWith("v")||sources.has(r.group))return r
    if(!replacements.has(r.group))replacements.set(r.group,freshGroup())
    return {...r,group:replacements.get(r.group)}
  })
}

export function removeRoom(world,index,whole=false){
  const d=world.doc,r=d.rooms[index]
  need(r,"This room is no longer available.")
  need(!legacyRoom(d,index),legacyNote)
  return repairGroups(d.rooms.filter((other,i)=>i!==index&&!(whole&&r.source&&other.source===r.source)))
}

export function appendRooms(world,keep,rects){
  need(keep.length+rects.length<=10000,"This project already has too many room rectangles.")
  const result=repairGroups(keep)
  const group=world.doc.vanilla&&rects.length?freshGroup():null
  for(const input of rects){
    const room=portableRoom(input)
    if(group){
      need(sameCell(room,rects[0]),"Place all rooms of this building in one native cell.")
      room.group=group
    }
    validate(world,room,result)
    result.push(room)
  }
  return result
}

export function editRoom(world,index,fields,attachment="keep"){
  const {doc}=world
  const original=doc.rooms[index]
  need(original,"This room is no longer available.")
  need(!legacyRoom(doc,index),legacyNote)
  const room={...original,...portableRoom(fields)}
  const rooms=doc.rooms.map((r,i)=>{
    if(i===index)return room
    if(room.source&&room.source===r.source)return {...r,name:room.name,z:room.z}
    return r
  })
  if(attachment!=="keep"){
    need(doc.vanilla&&!room.source,"Only new rooms in a vanilla copy can change their building.")
    if(attachment==="separate")room.group=freshGroup()
    else{
      const target=Number(attachment),other=rooms[target]
      need(Number.isInteger(target)&&target!==index&&other&&!legacyRoom(doc,target),"Choose a valid building.")
      need(sameCell(room,other),"The attached room must be in the same cell as its building.")
      room.group=other.source||other.group||freshGroup()
      if(!other.source&&!other.group)rooms[target]={...other,group:room.group}
    }
  }
  if(room.group){
    for(const r of rooms)if(r.source===room.group||r.group===room.group)
      need(sameCell(room,r),"Keep grouped rooms together in one cell or select a separate building.")
  }
  // An imported map may already have overlapping geometry. A simple rename
  // must stay possible even if its inherited shape has not changed.
  validateName(room)
  for(const [i,r] of rooms.entries()){
    if(!sameBounds(doc.rooms[i],r))validate(world,r,rooms,i)
  }
  return rooms
}

// The query is temporary. Only choosing a result changes a room, brush or plan.
// IDs and labels are UI constants. Room names are always rendered as text.
export function roomField(id,label){
  return '<div class="room-field"><label for="'+id+'">'+label+'</label><div class="room-picker">'+
    '<input id="'+id+'" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="'+id+'-list" '+
      'autocomplete="off" spellcheck="false" placeholder="Find a room type…" maxlength="80">'+
    '<button type="button" tabindex="-1" aria-label="Show all types for '+label+'" title="Show all room types"></button>'+
    '<div class="room-results" role="listbox" aria-label="'+label+'" id="'+id+'-list" hidden></div></div></div>'
}

export function wireRoomField(id,choices,current,change){
  const input=document.getElementById(id),list=document.getElementById(id+"-list")
  const toggle=input.nextElementSibling
  let items=[],active=-1,tracking,filtered=false
  input.value=input.title=current

  // A fixed list can extend beyond the horizontally scrolling toolbar or a short dialog.
  function position(){
    const r=input.getBoundingClientRect(),below=innerHeight-r.bottom,above=r.top
    const width=Math.min(Math.max(228,r.width),innerWidth-16)
    const up=below<250&&above>below
    Object.assign(list.style,{
      width:width+"px",left:Math.max(8,Math.min(r.left,innerWidth-width-8))+"px",
      top:up?"auto":(r.bottom+4)+"px",bottom:up?(innerHeight-r.top+4)+"px":"auto",
      maxHeight:Math.max(30,Math.min(248,(up?above:below)-12))+"px"
    })
  }
  function close(){
    tracking?.abort()
    list.hidden=true
    list.replaceChildren()
    input.setAttribute("aria-expanded","false")
    input.removeAttribute("aria-activedescendant")
    input.value=input.title=current
  }
  function highlight(index){
    list.children[active]?.removeAttribute("aria-selected")
    active=index
    if(index<0)return input.removeAttribute("aria-activedescendant")
    const el=list.children[index]
    el.setAttribute("aria-selected","true")
    input.setAttribute("aria-activedescendant",el.id)
    if(el.offsetTop<list.scrollTop)list.scrollTop=el.offsetTop
    else if(el.offsetTop+el.offsetHeight>list.scrollTop+list.clientHeight)
      list.scrollTop=el.offsetTop+el.offsetHeight-list.clientHeight
  }
  function show(query=""){
    const term=query.trim().toLowerCase()
    filtered=!!term
    items=filtered?choices.filter(name=>name.toLowerCase().includes(term)):choices
    const rows=items.map((name,i)=>{
      const el=document.createElement("div")
      el.id=id+"-option-"+i
      el.setAttribute("role","option")
      el.textContent=name
      return el
    })
    list.replaceChildren(...rows)
    if(!items.length)list.textContent="No matching room types"
    if(list.hidden){
      list.hidden=false
      input.setAttribute("aria-expanded","true")
      tracking=new AbortController()
      const {signal}=tracking
      window.addEventListener("resize",position,{signal})
      input.closest("dialog,#toolbar").addEventListener("scroll",position,{signal})
    }
    position()
    list.scrollTop=0
    // Prefer an exact match, preserving case-distinct names such as office and Office.
    let index=items.indexOf(filtered?query.trim():current)
    if(index<0&&filtered)index=items.findIndex(name=>name.toLowerCase().startsWith(term))
    highlight(index<0&&items.length?0:index)
  }
  function choose(i){
    if(i<0)return
    current=items[i]
    close()
    input.select()
    change(current)
  }
  input.onfocus=()=>input.select()
  input.onblur=close
  input.onclick=()=>{if(list.hidden){input.select();show()}}
  input.oninput=e=>{e.stopPropagation();show(input.value)}
  input.onkeydown=e=>{
    const k=e.key
    if(list.hidden&&["Escape","Enter"].includes(k))return
    e.stopPropagation()
    if(e.isComposing)return
    if((e.ctrlKey||e.metaKey)&&k.toLowerCase()==="s")return e.preventDefault()
    if(!["ArrowUp","ArrowDown","Enter","Escape"].includes(k))return
    e.preventDefault()
    if(k==="Escape"){close();input.select()}
    else if(k==="Enter")choose(active)
    else if(list.hidden){input.select();show()}
    else if(items.length)highlight((active+(k==="ArrowDown"?1:-1)+items.length)%items.length)
  }
  // Keep keyboard focus on the input while using the button or scrolling the list.
  toggle.onmousedown=list.onmousedown=e=>e.preventDefault()
  toggle.onclick=()=>{
    input.focus()
    if(!list.hidden&&!filtered)return close()
    input.value=current
    input.select()
    show()
  }
  list.onclick=e=>{
    if(e.target.getAttribute("role")==="option")choose(items.indexOf(e.target.textContent))
  }
}

export function installRooms({s,actions,modal,transaction,go,btn,ico,field,number,option,escape,fail}){
  const $=q=>document.querySelector(q)
  const coord=r=>s.world.absolute(r.x,r.y).join(", ")
  const label=r=>r.name+" · Floor "+r.z+" · "+coord(r)
  function showObjects(filter="",scroll=0,limit=100){
    const world=s.world,d=world.doc,rows=[]
    for(const group of ["rooms","roads","parking"])d[group].forEach((v,i)=>{
      const [x,y,w,h]=Array.isArray(v)?v:[v.x,v.y,v.w,v.h]
      const room=group==="rooms"
      const type=room?(v.source?"Original":"Room"):(group==="roads"?"Road":"Parking")
      const name=room?v.name:type
      const row={group,i,x,y,z:v.z??0,w,h,name,type,room,id:rows.length}
      row.terms=(label(row)+" "+type+" "+w+"x"+h).toLowerCase()
      rows.push(row)
    })
    const note=d.vanilla&&d.vanilla.roomVersion!==1?'<p class="warn">'+legacyNote+'</p>':""
    modal("Map objects",'<section id="objects-panel"><p>Click a name to center the map. Editing a rectangle leaves its tiles in place. Use Undo after closing this window to restore an edit.</p>'+
      note+'<input type="search" id="objects-filter" placeholder="Find a name, floor or world coordinate" aria-label="Filter map objects" value="'+escape(filter)+'">'+
      '<div id="object-count"></div><div class="list" id="object-list"></div><button id="more-objects" class="button" hidden>Show more</button></section>',
      btn("checkRooms","Check rooms",null,"button")+btn("close","Done",null,"primary"))
    const list=$("#object-list"),search=$("#objects-filter"),more=$("#more-objects")

    function render(){
      const q=search.value.trim().toLowerCase()
      const found=q?rows.filter(r=>r.terms.includes(q)):rows
      $("#object-count").textContent=found.length+" of "+rows.length+" rectangles"
      more.hidden=found.length<=limit
      list.innerHTML=found.slice(0,limit).map(r=>{
        const lock=r.room&&legacyRoom(d,r.i)
        const attrs=lock?' disabled title="Re-import this map to edit original rooms"':""
        const location=(r.room?r.type+" · Floor "+r.z+" · ":"")+r.w+" × "+r.h+" at "+coord(r)
        const id=r.id
        return '<div class="object-row"><button data-go="'+id+'"><span>'+escape(r.name)+'<small>'+location+'</small></span></button>'+
          (r.room?'<button class="button" data-edit-room="'+r.i+'"'+attrs+'>Edit</button>':"")+
          '<button aria-label="Remove '+escape(r.name)+' rectangle" data-remove="'+id+'"'+attrs+'>'+ico(lock?"Lock":"Trash2")+'</button></div>'
      }).join("")||"<p>No matching rectangles.</p>"
    }
    search.oninput=()=>{limit=100;render()}
    more.onclick=()=>{limit+=100;render()}
    list.onclick=e=>{
      const b=e.target.closest("button")
      if(!b||b.disabled)return
      const back=()=>showObjects(search.value,list.scrollTop,limit)
      if(b.hasAttribute("data-edit-room"))return showRoom(+b.dataset.editRoom,back)
      if(b.hasAttribute("data-go")){
        const r=rows[b.dataset.go]
        return go(r.x,r.y,r.z)
      }
      if(!b.hasAttribute("data-remove"))return
      const r=rows[b.dataset.remove]
      try{
        const next=r.room?removeRoom(world,r.i):d[r.group].filter((_,i)=>i!==r.i)
        transaction("Remove "+r.name,()=>world.assign(r.group,next))
        back()
      }catch(err){fail(err)}
    }
    render();list.scrollTop=scroll
  }

  function showRoom(index,back){
    const world=s.world,d=world.doc,r=d.rooms[index]
    const [ox,oy]=world.absolute(0,0)
    const parts=r.source?d.rooms.filter(b=>b.source===r.source).length:1
    let note=parts>1?"Name and floor apply to all "+parts+" rectangles in this room. Position and size affect this rectangle only.":
      "The room type controls loot and other game behavior. Check the floor, walls and openings after changing its bounds."
    if(r.source)note+=" Keep the room in its original cell."
    let links=""
    if(d.vanilla&&!r.source){
      const targets=[],seen=new Set()
      for(const [i,b] of d.rooms.entries()){
        if(i===index||!sameCell(r,b)||legacyRoom(d,i))continue
        const id=b.source||b.group||i
        if(seen.has(id)||r.group===id)continue
        seen.add(id)
        targets.push(option(i,"Join "+label(b)))
      }
      const current=d.rooms.find(b=>b!==r&&r.group&&(b.source===r.group||b.group===r.group))
      links='<label>Building<select id="room-attachment">'+option("keep",current?"Stay with "+label(current):"Separate building")+
        (current?option("separate","Move to a separate building"):"")+targets.join("")+'</select></label>'
      note+=" A new room can share the building of another room in this cell."
    }
    const custom="Custom…"
    let type=s.roomTypes.includes(r.name)?r.name:custom
    modal("Edit room",'<p>'+note+'</p><form id="room-fields">'+roomField("room-name","Room type")+
      field("room-custom","Custom room type",type===custom?r.name:"",'maxlength="80"')+
      '<div class="row">'+number("room-x","World X",r.x+ox,ox,ox+world.width-1)+number("room-y","World Y",r.y+oy,oy,oy+world.height-1)+
      number("room-z","Floor",r.z,world.minZ,world.maxZ)+'</div><div class="row">'+number("room-w","Width",r.w,1,256)+
      number("room-h","Depth",r.h,1,256)+'</div>'+links+'</form>'+
      (d.vanilla?'<p>Both playable ZIPs include a room update for new saves. Installed map files stay unchanged.</p>':""),
      (parts>1?'<button id="delete-room" class="button">Remove whole room</button>':"")+
      '<button id="room-back" class="button">Cancel</button><button type="submit" class="primary" form="room-fields">Apply changes</button>')
    const apply=(label,fn)=>{
      try{
        const updated=fn()
        transaction(label,()=>world.assign("rooms",updated));back()
      }catch(err){fail(err)}
    }
    const input=$("#room-custom")
    const syncType=name=>{
      type=name
      input.disabled=type!==custom
      input.closest("label").hidden=input.disabled
    }
    syncType(type)
    wireRoomField("room-name",[custom,...s.roomTypes],type,name=>{
      syncType(name)
      if(name===custom)input.focus()
    })
    $("#room-back").onclick=back
    if(parts>1)$("#delete-room").onclick=()=>apply("Remove room",()=>removeRoom(world,index,true))
    $("#room-fields").onsubmit=e=>{
      e.preventDefault()
      apply("Edit room",()=>editRoom(world,index,{
        name:type===custom?input.value.trim():type,x:+$("#room-x").value-ox,y:+$("#room-y").value-oy,
        w:+$("#room-w").value,h:+$("#room-h").value,z:+$("#room-z").value
      },$("#room-attachment")?.value))
    }
  }
  actions.objects=()=>showObjects()
  actions.editPickedRoom=index=>showRoom(index,()=>$("#dialog").close())
}
