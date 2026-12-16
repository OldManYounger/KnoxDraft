// SPDX-License-Identifier: MPL-2.0
// This document is served only on the pre-0.5 loopback origin during migration.
if(parent!==window){
  const target=__EDITOR_ORIGIN__
  try{
    const values={}
    for(const [name,key] of Object.entries({favorites:"favorites",recent:"recent",tags:"knoxdraft.tileTags.v1",
      prefabs:"KnoxDraft.prefabs.v1"})){
      const raw=localStorage.getItem(key)??(name==="prefabs"?localStorage.getItem("ZomboidMapper.prefabs.v1"):null)
      if(raw!==null)values[name]=JSON.parse(raw)
    }
    parent.postMessage({kind:"legacy",values},target)
  }catch{parent.postMessage({kind:"legacy",error:true},target)}
}
