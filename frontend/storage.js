// SPDX-License-Identifier: MPL-2.0
// The authorized editor session stores data in its working folder. No data
// or session credentials need to survive at the browser's loopback origin.
let api, preferences
const updates=new Map()

export function savedPreference(key){
  return preferences[key]
}

// Sequence only operations on the same collection. An older prefab read
// must never replace a newer version after the dialog closes and reopens.
function serial(key,request){
  const task=(updates.get(key)||Promise.resolve()).then(request)
  updates.set(key,task.then(()=>{},()=>{}))
  return task
}

export function savePreference(key,value){
  return serial(key,async()=>{
    const version=preferences.versions[key]
    if(version===undefined)throw Error("The saved "+key+" collection is unreadable. The original was kept.")
    const response=await api("preferences",{key,value,version},false,key==="recent")
    preferences.versions[key]=response.version
    if(key!=="prefabs")preferences[key]=value
  })
}

export function loadPrefabs(){
  return serial("prefabs",async()=>{
    const result=await api("prefabs")
    preferences.versions.prefabs=result.version
    return result.prefabs
  })
}

const labels={
  projects:["Projects and recoveries","Map files and your last view"],
  library:["Personal library","Prefabs, tile tags, favorites, recent tiles and forest brushes"],
  desktop:["Desktop browser profile","To reset, first check older prefabs and tags were imported. Close KnoxDraft and remove build/desktop/Edge in this working folder."],
  cache:["Tile thumbnails and index","Clear previews older than one day. The editor recreates them as needed."],
  exports:["Export builds","Clear old, unchanged builds including generated map snapshots, logs and both ZIP files."],
  profiles:["Game test profiles","Clear generated mod copies and launch logs in old profiles without saves or screenshots."],
  logs:["Test and compiler logs","Included in the totals above. Clear only old launch and compilation logs from eligible builds and profiles."]
}

function size(n){
  const units=["B","KiB","MiB","GiB","TiB"]
  let i=0
  while(n>=1024&&i<units.length-1){n/=1024;i++}
  return n.toLocaleString(undefined,{maximumFractionDigits:1})+" "+units[i]
}

export function installStorage({api:request,actions,download,modal,notice,fail,btn},prefs){
  api=request
  preferences=prefs
  if(prefs.unavailable?.length||prefs.migrationNotice){
    setTimeout(()=>notice("Some library data is unavailable. See File → Privacy and storage.",true),50)
  }
  actions.storage=async()=>{
    modal("Privacy and storage",'<section id="storage-review" aria-live="polite">Checking local storage…</section>',
      '<button id="storage-folder" class="button">Open projects folder</button>'+
      '<button id="storage-report" class="button" disabled>Save diagnostics</button>'+
      btn("close","Done",null,"primary"))
    const view=document.getElementById("storage-review")
    const folder=document.getElementById("storage-folder")
    const report=document.getElementById("storage-report")
    const active=()=>view.isConnected&&view.closest("dialog").open
    folder.onclick=()=>api("storage",{action:"open"}).catch(fail)
    const info=await api("storage")
    if(!active())return
    view.replaceChildren()
    function node(parent,tag,label,cls){
      const el=document.createElement(tag)
      el.textContent=label
      if(cls)el.className=cls
      parent.append(el)
      return el
    }
    if(prefs.migrationNotice)node(view,"p",prefs.migrationNotice,"distribution-warning")
    if(prefs.unavailable?.length)node(view,"p","Could not read "+prefs.unavailable.join(", ")+
      ". The files in projects/preferences are unchanged. Restore a backup before saving changes.","distribution-warning")
    node(view,"p","These files stay on this PC. Cleanup protects projects and the personal library. "+
      "Save diagnostics downloads only version information and storage totals.")
    const {application,platform,python}=info.diagnostics
    const summary={application,platform,python,storage:{}}
    let partial=false
    for(const [key,[title,details]] of Object.entries(labels)){
      const {bytes,available,items,partial:limited,ticket}=info.categories[key]
      partial||=limited
      summary.storage[key]={bytes,partial:limited}
      const row=node(view,"div","","storage-row")
      const heading=node(row,"div","","storage-heading")
      node(heading,"strong",title)
      node(heading,"span",(limited?"≥ ":"")+size(bytes))
      node(row,"small",details)
      if(!ticket)continue
      const button=node(row,"button","Clear "+size(available),"button")
      button.type="button"
      button.onclick=async()=>{
        const message="Permanently clear "+size(available)+" from "+title.toLowerCase()+
          " ("+items+" "+(items===1?"item":"items")+")?\n\n"+details+"\n\nThis cannot be undone."
        if(!window.confirm(message))return
        for(const el of view.querySelectorAll("button"))el.disabled=true
        try{
          await api("storage",{action:"clean",ticket})
          if(active())await actions.storage()
          notice("Cleared "+title.toLowerCase()+".")
        }catch(err){
          if(active())fail(err)
          else notice(err.message,true)
        }
      }
    }
    if(partial)node(view,"p","Some items could not be measured safely. Sizes marked ≥ are partial.","distribution-warning")
    node(view,"p","Only eligible builds, profiles and logs from KnoxDraft 0.5 or later, over "+info.days+
      " days old, can be cleared. Active sessions and earlier versions are protected. "+
      "Desktop startup errors may also be recorded in build/desktop/desktop.log in the application folder.","storage-note")
    report.disabled=false
    report.onclick=()=>download(new Blob([JSON.stringify(summary,null,2)],{type:"application/json"}),"KnoxDraft-diagnostics.json")
  }
}
