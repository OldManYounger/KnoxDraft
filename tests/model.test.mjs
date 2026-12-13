// SPDX-License-Identifier: MPL-2.0
// Run from the repository root with node --test tests/model.test.mjs.
import { test } from "node:test"
import assert from "node:assert/strict"

import { World, newWorld, line, rect, points, inRect } from "../frontend/model.js"
import { Viewport } from "../frontend/render.js"
import { suggestLayer } from "../frontend/assets.js"

test("flower beds retain the ground tile even when the game flags them as floors", () => {
  const catalog = {
    f_flowerbed_1: {category:"Vegetation", props:{0:{solidfloor:""}}},
    blends_grassoverlays_01: {category:"Vegetation", props:{}}
  }
  assert.equal(suggestLayer("f_flowerbed_1_0", catalog), "Vegetation")
  assert.equal(suggestLayer("blends_grassoverlays_01_0", catalog), "FloorOverlay")
  assert.equal(suggestLayer("floors_interior_carpet_01_0", catalog), "Floor")
})

const grass = "blends_natural_01_32"
const floor = "floors_interior_tilesandwood_01_45"
const fence = "fencing_01_5"

function world(size = [2, 2], changed) {
  return new World(newWorld("Test", "ZM_Test", [43, 32], size, grass), changed)
}

function edit(w, label, fn) {
  w.begin(label)
  fn()
  w.commit()
}

// Exercise the renderer's actual math without attaching a canvas or resize observer.
function viewport(iso, w = world()) {
  return Object.assign(Object.create(Viewport.prototype), {
    iso, w: 960, h: 600, x: 256, y: 256, scale: 64,
    canvas: { clientWidth: 960, clientHeight: 600 },
    s: { world: w, floor: 3, hidden: new Set() },
    dirty() {}
  })
}

function close(actual, expected) {
  assert.equal(actual.length, expected.length)
  for (let i = 0; i < actual.length; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) < 1e-8, actual + " differs from " + expected)
  }
}

test("local rectangular worlds use 256 squares per cell and the origin only for absolute coordinates", () => {
  const w = world([3, 2])
  assert.deepEqual([w.width, w.height], [768, 512])
  assert.deepEqual(w.doc.spawn, [384, 256, 0])
  assert.deepEqual(w.absolute(0, 0), [11008, 8192])
  assert.deepEqual(w.absolute(256, 255), [11264, 8447])
  assert.ok(w.inside(767, 511))
  for (const p of [[768, 0], [0, 512], [-1, 0], [0, -1]]) assert.ok(!w.inside(...p))
  assert.equal(w.tile("0_Floor", 256, 255), grass)
  assert.equal(w.tile("1_Floor", 256, 255), null)
  assert.equal(w.tile("0_Walls", 256, 255), null)
})

test("reverse selections include both drag endpoints and diagonal strokes stay connected", () => {
  const box = rect([257, 256], [255, 255])
  assert.deepEqual(box, [255, 255, 3, 2])
  assert.deepEqual([...points(box)], [
    [255, 255], [256, 255], [257, 255], [255, 256], [256, 256], [257, 256]
  ])
  assert.ok(inRect(257, 256, box))
  assert.ok(!inRect(258, 256, box))
  const stroke = [...line([258, 255], [253, 257])]
  assert.deepEqual(stroke[0], [258, 255])
  assert.deepEqual(stroke.at(-1), [253, 257])
  for (let i = 1; i < stroke.length; i++) {
    assert.equal(stroke[i][0], stroke[i - 1][0] - 1)
    assert.ok(Math.abs(stroke[i][1] - stroke[i - 1][1]) <= 1)
  }
})

test("a stroke spanning four cells survives save, reload, erasure and undo with correct indexing", () => {
  const src = world()
  edit(src, "Seam", () => {
    src.paint("0_Floor", [254, 254, 4, 4], floor)
    src.set("0_Walls", 256, 256, fence)
    src.set("7_Floor", 256, 256, floor)
  })
  const w = new World(JSON.parse(JSON.stringify(src.doc)))
  assert.equal(w.counts["0_Floor"], 16)
  assert.equal(w.visible(255, 255, 256, 256).length, 4)
  assert.deepEqual(w.visible(256, 256, 256, 256), [{
    x: 256, y: 256, stack: { "0_Floor": floor, "0_Walls": fence, "7_Floor": floor }
  }])
  edit(w, "Grass", () => w.paint("0_Floor", [254, 254, 4, 4], grass))
  assert.equal(w.counts["0_Floor"], 0)
  assert.equal(w.tile("0_Floor", 256, 256), grass)
  assert.equal(w.visible(0, 0, 511, 511).length, 1)
  assert.equal(w.tile("7_Floor", 256, 256), floor)
  w.history()
  assert.deepEqual(w.doc, src.doc)
  assert.equal(w.visible(0, 0, 511, 511).length, 16)
})

test("painting a clipped area at a world edge changes only in-bounds squares", () => {
  const w = world([4, 4])
  edit(w, "Corners", () => {
    w.paint("0_Walls", [-2, -1, 3, 3], fence)
    w.paint("0_Walls", [1023, 1022, 4, 4], fence)
    w.set("0_Walls", 1024, 1022, fence)
  })
  assert.deepEqual(Object.keys(w.doc.layers["0_Walls"]).sort(), ["0,0", "0,1", "1023,1022", "1023,1023"])
  assert.equal(w.visible(1023, 1023, 1023, 1023)[0].stack["0_Walls"], fence)
  w.history()
  assert.equal(w.visible(-1, -1, 1024, 1024).length, 0)
})

test("repeated writes, field edits and sparse tile changes share one undo and redo step", () => {
  const changes = []
  const w = world([2, 2], label => changes.push(label))
  edit(w, "House", () => {
    w.set("0_Floor", 255, 256, "first")
    w.set("0_Floor", 255, 256, floor)
    w.assign("spawn", [100, 100, 0])
    w.assign("spawn", [255, 256, 0])
    w.assign("rooms", [{ name: "livingroom", x: 253, y: 256, w: 3, h: 4, z: 0 }])
  })
  assert.equal(w.counts["0_Floor"], 1)
  const snapshot = structuredClone(w.doc)
  w.history()
  assert.deepEqual(w.doc.spawn, [256, 256, 0])
  assert.deepEqual(w.doc.rooms, [])
  assert.equal(w.tile("0_Floor", 255, 256), grass)
  w.history(true)
  assert.deepEqual(w.doc, snapshot)
  assert.equal(w.revision, 3)
  assert.deepEqual(changes, ["House", "Undo House", "Redo House"])
})

test("cancellation preserves redo, a new edit replaces it, and a no-op creates no history", () => {
  const w = world()
  edit(w, "Fence", () => w.set("0_Walls", 256, 127, fence))
  w.history()
  w.begin("Aborted")
  w.paint("0_Floor", [255, 125, 5, 3], floor)
  w.assign("heat", { "32,15": 55 })
  w.cancel()
  assert.deepEqual(w.doc.heat, {})
  assert.equal(w.visible(0, 0, 511, 511).length, 0)
  edit(w, "No change", () => w.set("0_Floor", 255, 125, grass))
  assert.equal(w.revision, 2)
  w.history(true)
  assert.equal(w.tile("0_Walls", 256, 127), fence)
  w.history()
  edit(w, "Replacement", () => w.assign("parking", [[256, 127, 3, 5]]))
  w.history(true)
  assert.equal(w.tile("0_Walls", 256, 127), null)
  assert.deepEqual(w.doc.parking, [[256, 127, 3, 5]])
})

test("bounded flood fill crosses cell seams, respects barriers and leaves other layers alone", () => {
  const w = world()
  const box = [253, 254, 8, 5]
  edit(w, "Barrier", () => {
    w.paint("0_Floor", [258, 254, 1, 5], "path")
    w.set("0_Walls", 256, 255, fence)
  })
  edit(w, "Fill", () => w.fill("0_Floor", 253, 254, floor, box))
  for (const [x, y] of points(box)) {
    assert.equal(w.tile("0_Floor", x, y), x < 258 ? floor : x === 258 ? "path" : grass)
  }
  assert.equal(w.tile("0_Floor", 253, 253), grass)
  assert.equal(w.tile("0_Walls", 256, 255), fence)
  assert.equal(w.counts["0_Floor"], 30)
  w.history()
  assert.equal(w.counts["0_Floor"], 5)
  w.history(true)
  assert.equal(w.counts["0_Floor"], 30)
})

test("fill does not connect diagonal neighbors or wrap the last column onto the next row", () => {
  const w = world([4, 1])
  edit(w, "Dots", () => {
    for (const [x, y] of [[1023, 7], [1022, 8], [0, 8]]) w.set("0_Floor", x, y, floor)
  })
  edit(w, "Replace", () => w.fill("0_Floor", 1023, 7, grass))
  assert.equal(w.tile("0_Floor", 1023, 7), grass)
  assert.equal(w.tile("0_Floor", 1022, 8), floor)
  assert.equal(w.tile("0_Floor", 0, 8), floor)
})

test("fill rejects an out-of-world seed before packing coordinates into a row index", () => {
  const w = world([4, 1])
  edit(w, "Outside", () => {
    w.fill("0_Walls", -1, 1, fence, [1022, 0, 2, 1])
    w.fill("0_Walls", 1024, 0, fence, [0, 1, 2, 1])
  })
  assert.equal(w.revision, 0)
  assert.equal(w.visible(0, 0, 1023, 255).length, 0)
})

test("completely clipped rectangles stay inside the world with empty extents", () => {
  const w = world([4, 1])
  assert.deepEqual(w.clipped([1026, 0, 3, 2]), [1024, 0, 0, 2])
  assert.deepEqual(w.clipped([-10, 90, 4, 3]), [0, 90, 0, 3])
  assert.deepEqual(w.clipped([20, 300, 2, 8]), [20, 256, 2, 0])
  assert.deepEqual(w.clipped([-9, -9, 2, 2]), [0, 0, 0, 0])
})

test("oversized paint fails before mutation and an interrupted flood fill rolls back", () => {
  const w = world()
  w.begin("Too large")
  assert.throws(() => w.paint("0_Floor", [0, 0, 512, 257], floor), /smaller/)
  assert.equal(w.visible(0, 0, 511, 511).length, 0)
  assert.throws(() => w.fill("0_Floor", 0, 0, floor, [0, 0, 512, 257]), /too large/)
  w.cancel()
  assert.equal(w.revision, 0)
  assert.equal(w.visible(0, 0, 511, 511).length, 0)
  assert.equal(w.counts["0_Floor"], 0)
})

test("isometric rendering orders objects by depth and layer and filters hidden and offscreen sprites", () => {
  const v = viewport(true)
  v.lastStats = { visible: 0 }
  v.s.hidden.add("Vegetation")
  edit(v.world, "Scene", () => {
    v.world.set("3_Furniture", 257, 257, "table")
    v.world.set("3_Walls", 257, 257, "near wall")
    v.world.set("3_Walls", 255, 255, "far wall")
    v.world.set("3_FloorOverlay", 257, 257, "rug")
    v.world.set("3_Floor", 257, 257, floor)
    v.world.set("3_Vegetation", 257, 257, "hidden")
    v.world.set("2_Furniture", 257, 257, "lower floor")
    v.world.set("3_Furniture", 0, 0, "offscreen")
  })
  const drawn = []
  v.drawSprite = (_, id) => drawn.push(id)
  v.floor({}, 3)
  assert.deepEqual(drawn, [floor, "rug", "far wall", "near wall", "table"])
})

test("isometric unit steps use a 2:1 diamond and each floor lifts the tile by 1.5 widths", () => {
  const v = viewport(true)
  close(v.project(256, 256), [480, 300])
  close(v.project(257, 256), [512, 316])
  close(v.project(256, 257), [448, 316])
  close(v.project(256, 256, 4), [480, 204])
  v.iso = false
  close(v.project(257, 256, 4), [544, 300])
  close(v.project(256, 257, 0), [480, 364])
})

for (const iso of [true, false]) {
  const mode = iso ? "isometric" : "top-down"
  test(mode + " projection and picking agree at fractional zoom and on every floor", () => {
    const v = viewport(iso)
    v.center(256.375, 255.875)
    for (const scale of [0.4, 8.75, 9, 71.25, 192]) {
      v.scale = scale
      for (let z = 0; z < 8; z++) {
        for (const p of [[0, 0], [255.5, 256.5], [256, 255], [511.99, 511.99]]) {
          close(v.unproject(...v.project(...p, z), z), p)
        }
        close(v.unproject(...v.project(v.x, v.y, z), z), [v.x, v.y])
      }
    }
  })

  test(mode + " cursor-anchored zoom preserves the world point and clamps scale and center", () => {
    const v = viewport(iso)
    const pointer = [515, 311]
    const tile = v.unproject(...pointer)
    for (const factor of [1.3, 0.6, 1000, 0.0001]) {
      v.zoom(factor, ...pointer)
      close(v.unproject(...pointer), tile)
      assert.ok(v.scale >= 0.4 && v.scale <= 192)
    }
    v.center(-20, 900)
    close([v.x, v.y], [0, 512])
  })

  test(mode + " fit includes the entire rectangular project and home returns to the spawn floor", () => {
    const w = world([4, 1])
    const v = viewport(iso, w)
    v.fit()
    for (const p of [[0, 0], [0, 256], [1024, 0], [1024, 256]]) {
      const [x, y] = v.project(...p)
      assert.ok(x > 0 && x < v.w && y > 0 && y < v.h)
    }
    assert.deepEqual(v.bounds(v.s.floor), [0, 0, 1023, 255])
    w.doc.spawn = [255, 200, 6]
    v.home()
    assert.equal(v.s.floor, 6)
    const [x, y] = v.project(255.5, 200.5)
    assert.ok(Math.abs(x - v.w / 2) <= v.scale && Math.abs(y - v.h / 2) <= v.scale)
  })
}
