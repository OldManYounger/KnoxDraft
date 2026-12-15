-- Begin KnoxDraft runtime helper
-- SPDX-License-Identifier: MPL-2.0
-- This Source Code Form is subject to the terms of the Mozilla Public
-- License, v. 2.0. If a copy of the MPL was not distributed with this
-- file, You can obtain one at https://mozilla.org/MPL/2.0/.

-- B42.22.2 reads population through 300-square coverage during native startup.
-- Keep coverage behind the stock map while the game registers buildings.
local base = "Muldraugh, KY"
local active

local function log(message)
    print("ZMHEAT | "..mapName.." | "..message)
end

local function prepare()
    if isServer() or isClient() then return end
    local dirs = getLotDirectories()
    if not dirs:contains(mapName) or not dirs:contains(base) then return end
    -- A lookup starts at the first map owning the native cell. Placing the
    -- slot directly after our terrain lets later maps skip it altogether.
    local last = math.max(dirs:indexOf(mapName), dirs:indexOf(lastMap))
    local order = {}
    for i=0,dirs:size()-1 do
        local name = dirs:get(i)
        if name ~= slot and name ~= aux then table.insert(order, name) end
        if i == last then table.insert(order, slot) end
    end
    table.insert(order, aux)
    getWorld():setMap(table.concat(order, ";"))
end

local function restore()
    if not active then return end
    active.files:set(active.index, active.original)
    active = nil
    log("restored")
end

local function activate()
    if active or isServer() or isClient() then return end
    local dirs = getLotDirectories()
    if not dirs:contains(mapName) then return end
    local files = IsoLot.MapFiles
    local i, j = dirs:indexOf(slot), dirs:indexOf(aux)
    local stock = dirs:indexOf(base)
    local last = dirs:indexOf(lastMap)
    if files:size() ~= dirs:size() or last < 0 or last >= i or dirs:indexOf(mapName) >= i
            or i >= stock or stock >= j then
        log("failed to locate population maps in the expected order")
        return
    end

    -- OnLoadedMapZones follows room registration and precedes MapCollisionData.init.
    -- Only occupy our own empty slot. The primary lotpacks and all priorities stay put.
    active = {files=files, index=i, original=files:get(i)}
    files:set(i, files:get(j))
    local grid = getWorld():getMetaGrid()
    for _,row in ipairs(changes) do
        local cell = grid:getCellData(row[1], row[2])
        for _,edit in ipairs(row[3]) do
            local value = edit[3]
            -- Chunks cached before this event need the signed Java byte as well.
            cell:getChunk(edit[1], edit[2]):setZombieIntensity(value > 127 and value-256 or value)
        end
    end
    log("activated")
end

Events.OnPreMapLoad.Add(prepare)
Events.OnLoadedMapZones.Add(function()
    local ok, message = pcall(activate)
    if not ok then
        restore()
        log("failed | "..tostring(message))
    end
end)
-- Single-player finishes native population setup before loading spawn regions.
Events.OnSpawnRegionsLoaded.Add(restore)
Events.OnPostMapLoad.Add(restore)
Events.OnGameStart.Add(restore)
-- End KnoxDraft runtime helper
