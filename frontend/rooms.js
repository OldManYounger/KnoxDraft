// SPDX-License-Identifier: MPL-2.0
import {buildingKey,canGroupRoom,editRoom,hasRoomLinks,legacyNote,legacyRoom,removeRoom,roomTargets,setRoomLinks} from "./room_groups.js"
export {appendRooms,editRoom,legacyRoom,portableRoom,removeRoom,repairGroups} from "./room_groups.js"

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

export function installRooms({s,actions,modal,transaction,go,btn,ico,field,number,option,escape,fail,roomLinks}){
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
      btn("groupRooms","Group rooms",null,"button")+btn("checkRooms","Check rooms",null,"button")+btn("close","Done",null,"primary"))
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
    const groupable=canGroupRoom(d,index)
    if(groupable||d.vanilla&&!r.source&&!legacyRoom(d,index)){
      links='<label>Building<select id="room-attachment" disabled>'+option("keep","Loading nearby buildings…")+'</select></label>'
      note+=" Join another building in this cell by choosing its nearest room. The closest options appear first."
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
      (groupable?'<button id="room-group" class="button" type="button">Group rooms…</button>':"")+
      '<button id="room-back" class="button">Cancel</button><button type="submit" class="primary" form="room-fields">Apply changes</button>')
    const attachment=$("#room-attachment")
    function choices(){
      if(!attachment.isConnected||world!==s.world||d.rooms[index]!==r)return
      const key=buildingKey(d,index)
      const nearby=roomTargets(world,[index])
      const current=nearby.find(i=>buildingKey(d,i)===key)
      const automatic=!d.vanilla&&!r.group
      const keep=current!=null?"Stay with "+label(d.rooms[current]):automatic?"Automatic (WorldEd)":"Separate building"
      attachment.innerHTML=option("keep",keep)+(current!=null||automatic?option("separate","Move to a separate building"):"")+
        nearby.filter(i=>i!==current).map(i=>option(i,"Join "+label(d.rooms[i]))).join("")
      attachment.disabled=false
    }
    if(attachment){
      if(roomLinks&&!hasRoomLinks(d)&&d.vanilla&&d.rooms.some(room=>room.source)){
        // The rest of the form can be edited while the header lookup runs.
        // Never replace the choices after a user has closed or changed maps.
        roomLinks().then(data=>{
          if(!attachment.isConnected||s.world!==world)return
          setRoomLinks(d,data)
          choices()
        }).catch(()=>{
          if(attachment.isConnected)attachment.innerHTML=option("keep","Building list unavailable")
        })
      }else choices()
    }
    const apply=(label,fn)=>{
      try{
        const updated=fn()
        transaction(label,()=>world.assign("rooms",updated));back()
      }catch(err){fail(err)}
    }
    const input=$("#room-custom"),groupButton=$("#room-group")
    // A switch to the multi-room tool should never discard an uncommitted
    // room edit. Let the user apply those fields before opening it.
    const dirty=()=>{
      if(!groupButton)return
      groupButton.disabled=true
      groupButton.title="Apply changes or cancel this edit before grouping rooms."
    }
    if(groupButton){
      groupButton.onclick=()=>actions.reviewRooms([index])
      $("#room-fields").addEventListener("input",dirty)
    }
    const syncType=name=>{
      type=name
      input.disabled=type!==custom
      input.closest("label").hidden=input.disabled
    }
    syncType(type)
    wireRoomField("room-name",[custom,...s.roomTypes],type,name=>{
      if(type!==name)dirty()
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
