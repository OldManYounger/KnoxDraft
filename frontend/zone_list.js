// SPDX-License-Identifier: MPL-2.0
import {zoneHits,zoneParts,zoneLabels,basementLabel} from "./zones.js"
import {legacyRoom} from "./rooms.js"

// Create rows for just one category. A 4 × 4 map can contain 16,384 heat
// chunks, so mount only the current page and compute linked parts on demand.
export function zoneList(ctx,biomes){
  const {s,actions,go,escape:esc,transaction,fail,zones}=ctx
  const world=s.world,d=world.doc,host=document.getElementById("placed-zones")
  const size=40
  let page=0,rows=[],request=0
  host.innerHTML='<h3>Placed zones <small id="zone-count"></small></h3>'+
    '<div class="row"><select id="zone-group" aria-label="Placed zone group">'+
    '<option value="project">Project features</option><option value="rooms">Room definitions</option>'+
    (d.vanilla?'<option value="reference">Vanilla zones</option>':"")+
    '<option value="heat">Zombie heat</option></select>'+
    '<input id="zone-search" type="search" placeholder="Search name or coordinates" aria-label="Search zones"></div>'+
    '<div class="list" id="zone-list"></div><div id="zone-pages"></div>'
  const find=q=>host.querySelector(q),group=find("#zone-group"),input=find("#zone-search"),list=find("#zone-list")
  const pages=find("#zone-pages")
  function add(label,box,z,hit){
    const [x,y,w,h]=box
    const details=world.absolute(x,y).join(", ")+" · "+w+" × "+h+" · Floor "+z
    rows.push({label,details,query:(label+" "+details).toLowerCase(),hit:{...hit,z,box}})
  }
  function render(){
    const query=input.value.trim().toLowerCase()
    const matches=query?rows.filter(r=>r.query.includes(query)):rows
    const count=matches.length,last=Math.max(0,Math.ceil(count/size)-1)
    page=Math.min(last,Math.max(0,page))
    find("#zone-count").textContent="· "+count
    const slice=matches.slice(page*size,(page+1)*size)
    list.innerHTML=slice.map(({label,details,hit},i)=>{
      const key=hit.field==="gameplay"?hit.index:hit.field+"-"+i
      const lock=hit.reason
      return '<div class="featureRow" data-row="'+i+'"><button data-visit="'+key+'" title="Go to '+esc(label)+'">'+
        '<span>'+esc(label)+'</span><small>'+details+'</small></button>'+
        (lock?'<button class="zone-lock" title="'+esc(lock)+'">Locked</button>':
          '<button data-zone-edit="'+key+'">Edit</button>')+
        (hit.field==="gameplay"?'<button data-delete="'+hit.index+'" title="Remove">×</button>':"")+'</div>'
    }).join("")||'<p>No matching zones.</p>'
    list.scrollTop=0
    pages.innerHTML=last?'<button id="zone-before" '+(page?"":"disabled")+'>Previous</button><small>'+
      (page+1)+" / "+(last+1)+'</small><button id="zone-after" '+(page===last?"disabled":"")+'>Next</button>':""
    pages.onclick=e=>{if(e.target.id==="zone-before"||e.target.id==="zone-after"){page+=e.target.id==="zone-before"?-1:1;render()}}
    list.onclick=async e=>{
      const b=e.target.closest("button")
      if(!b)return
      try{
        const {hit}=slice[+b.closest("[data-row]").dataset.row]
        const {field,index,box,z}=hit
        if(b.hasAttribute("data-visit")){
          const [x,y]=world.clipped(box)
          s.selection=world.clipped(box);go(x,y,z);return
        }
        if(b.hasAttribute("data-delete")){
          transaction("Remove feature",()=>world.assign("gameplay",d.gameplay.filter((_,i)=>i!==index)))
          return await populate()
        }
        if(hit.reason)throw Error(hit.reason)
        if(field==="rooms")return actions.editPickedRoom(index)
        if(field==="heat"){
          const [selected]=zoneHits(world,0,box[0],box[1],{filter:"heat"})
          return await actions.editZone(selected,zoneParts(world,selected))
        }
        await actions.editZone(hit)
      }catch(err){fail(err)}
    }
  }
  async function populate(){
    const current=++request
    const choice=group.value
    rows=[]
    if(choice==="project"){
      for(const [index,row] of (d.gameplay||[]).entries()){
        const {kind,box,z=0,value,vehicle}=row
        const desc=kind==="basement"?basementLabel(row):kind==="biome"?biomes[value]:kind==="parking"?
          (vehicle?.custom?"Custom":vehicle?.distribution||"medium")+" "+value:row.name||value
        add(zoneLabels[kind]+" · "+desc,box,z,{field:"gameplay",row,index,kind,value})
      }
      for(const [field,kind,value] of [["roads","road","primary"],["parking","parking","N"]]){
        for(const [index,row] of d[field].entries())
          add(zoneLabels[kind]+" · "+value,row,0,{field,row,index,kind,value})
      }
      const [x,y,z]=d.spawn
      add("Primary spawn",[x,y,1,1],z,{kind:"primary",field:"spawn",index:0,row:x})
    }else if(choice==="heat"){
      for(const [index,value] of Object.entries(d.heat)){
        const [x,y]=index.split(",").map(Number)
        add("Zombie heat · "+value,[x*8,y*8,8,8],0,{field:"heat",index,value})
      }
    }else{
      list.innerHTML="<p>Reading original definitions…</p>"
      pages.innerHTML=""
      const details=d.vanilla?await zones.listData():{}
      if(!host.isConnected||current!==request)return
      if(choice==="rooms"){
        for(const [index,row] of d.rooms.entries()){
          const {name,x,y,w,h,z}=row
          const reason=legacyRoom(d,index)?"Reimport to edit original rooms in this older copy.":
            row.source&&details.protectedRooms?.has(row.source)?"This building crosses the cell boundary.":""
          add(name,[x,y,w,h],z,{field:"rooms",row,index,reason})
        }
      }else{
        const removed=new Set(d.removedZones)
        for(const [index,row] of details.rows.entries()){
          if(removed.has(row.id))continue
          add(row.type+(row.name?" · "+row.name:"")+(row.edited?" · edited":""),row.box,row.z,
            {field:"reference",row,index,kind:"reference",id:row.id,reason:row.reason})
        }
      }
    }
    render()
  }
  input.oninput=()=>{page=0;render()}
  group.onchange=()=>{input.value="";page=0;populate().catch(fail)}
  populate().catch(fail)
}
