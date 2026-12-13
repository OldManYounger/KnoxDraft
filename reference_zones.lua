-- Begin KnoxDraft runtime helper
-- SPDX-License-Identifier: MPL-2.0
-- This Source Code Form is subject to the terms of the Mozilla Public
-- License, v. 2.0. If a copy of the MPL was not distributed with this
-- file, You can obtain one at https://mozilla.org/MPL/2.0/.

-- Each generated map contributes a plan to the same one-shot loader.
-- B42.22.2 metazoneHandler.lua registers several types through separate native
-- APIs. Replace or remove exact matches before any of those APIs see them.
-- Older deletion-only loaders must never treat an edit as a deletion.
if not ZMReferenceZonesV2 then
    ZMReferenceZonesV2 = {plans={}}
    local plans = ZMReferenceZonesV2.plans
    local base = "Muldraugh, KY"
    local source = "media/maps/"..base.."/objects.lua"
    local pending

    local function same(a, b)
        if type(a) ~= "table" or type(b) ~= "table" then return a == b end
        for k,v in pairs(a) do
            if not same(v, b[k]) then return false end
        end
        for k in pairs(b) do
            if a[k] == nil then return false end
        end
        return true
    end

    -- B42 wipes each source record after registering it. Keep plan data alive
    -- for another game loaded in the same Lua session.
    local function copy(row)
        if type(row) ~= "table" then return row end
        local result = {}
        for k,v in pairs(row) do result[k] = copy(v) end
        return result
    end

    local function filter(active, rows)
        local candidates, matches = {}, {}
        for _,plan in pairs(active) do
            for _,target in ipairs(plan.rows) do
                local x = target.x or target.points[1]
                local bucket = candidates[x] or {}
                candidates[x] = bucket
                bucket[#bucket+1] = target
            end
        end
        for i,row in ipairs(rows) do
            local x = row.x or (type(row.points) == "table" and row.points[1])
            local bucket = x and candidates[x]
            if bucket then
                for _,target in ipairs(bucket) do
                    if row.y == target.y and same(target, row) then
                        matches[target] = matches[target] and -1 or i
                    end
                end
            end
        end
        -- Validate each project's entire plan before changing the source table.
        local claims, rejected = {}, {}
        for id,plan in pairs(active) do
            for j,target in ipairs(plan.rows) do
                if not matches[target] or matches[target] < 1 then
                    rejected[id] = "missing or ambiguous native record"
                else
                    local pos = matches[target]
                    local owners = claims[pos] or {}
                    claims[pos] = owners
                    local edit = plan.replacements[j] ~= nil
                    for other,changed in pairs(owners) do
                        if edit or changed then
                            rejected[id] = "conflicting native edit"
                            rejected[other] = rejected[id]
                        end
                    end
                    owners[id] = edit
                end
            end
        end
        local omit, replace, counts, edits = {}, {}, {}, {}
        for id,plan in pairs(active) do
            if rejected[id] then
                print("ZMZONE|skipped|"..id.."|"..rejected[id])
            else
                counts[id] = #plan.rows
                for j,target in ipairs(plan.rows) do
                    local pos = matches[target]
                    if plan.replacements[j] then
                        replace[pos] = copy(plan.replacements[j])
                        edits[id] = (edits[id] or 0) + 1
                    else
                        omit[pos] = true
                    end
                end
            end
        end
        -- Keep every surviving table, including unknown types,
        -- in the same order for the game's ordinary ipairs registration pass.
        local dest, n = 1, #rows
        for i=1,n do
            if not omit[i] then
                if dest ~= i or replace[i] then rows[dest] = replace[i] or rows[i] end
                dest = dest + 1
            end
        end
        for i=n,dest,-1 do rows[i] = nil end
        for id,count in pairs(counts) do print("ZMZONE|applied|"..id.."|"..count) end
        for id,count in pairs(edits) do print("ZMZONE|edited|"..id.."|"..count) end
    end

    local function restore()
        if pending and reloadLuaFile == pending.hook then
            reloadLuaFile = pending.original
        end
        pending = nil
    end

    Events.OnLoadedTileDefinitions.Add(function()
        restore()
        local dirs = getLotDirectories()
        if not dirs:contains(base) then return end
        local active, found = {}, false
        for id,plan in pairs(plans) do
            if dirs:contains(plan.map) then
                active[id] = plan
                found = true
            end
        end
        if not found then return end
        local ticket = {original=reloadLuaFile}
        ticket.hook = function(file, ...)
            if pending ~= ticket or file ~= source then
                return ticket.original(file, ...)
            end
            restore()
            local result = ticket.original(file, ...)
            local ok, errorText = pcall(filter, active, objects)
            if not ok then print("ZMZONE|failed|"..tostring(errorText)) end
            return result
        end
        pending = ticket
        reloadLuaFile = ticket.hook
    end)
    Events.OnLoadedMapZones.Add(function()
        if pending then
            restore()
            print("ZMZONE|skipped|stock objects.lua was not loaded")
        end
    end)
end
-- End KnoxDraft runtime helper
