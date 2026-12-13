import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import * as C from 'cesium'
import { installArchitecture, firstWall } from '../src/architecture.ts'

test('a resident façade intercepts a boom at street level, clears roof and unloads', () => {
  Object.assign(globalThis, { Cesium: C })
  const v = C.Cartesian3,
    origin = v.fromDegrees(6.63, 46.51, 420)
  const matrix = C.Transforms.eastNorthUpToFixedFrame(origin)
  const point = (x: number, y: number, z: number) =>
    C.Matrix4.multiplyByPoint(matrix, new v(x, y, z), new v())
  const tileVisible = new C.Event(),
    tileUnload = new C.Event(),
    postRender = new C.Event()
  const scene = {
    requestRender: () => {},
    camera: { positionWC: point(3, 2, 1) },
    postRender,
    globe: { getHeight: () => 420 },
    primitives: { add: (p: unknown) => p, remove: () => true },
  } as unknown as C.Scene
  const done = installArchitecture(
    { tileVisible, tileUnload } as C.Cesium3DTileset,
    { scene } as C.CesiumWidget,
  )
  const data = (value: Uint16Array | Float32Array) => ({
    sizeInBytes: value.byteLength,
    getBufferData: (a: Uint16Array | Float32Array) => a.set(value),
  })
  const primitive = {
    attributes: [
      {
        semantic: 'POSITION',
        count: 4,
        buffer: data(new Float32Array([0, 0, 0, 0, 7, 0, 0, 7, 8, 0, 0, 8])),
      },
      { semantic: '_FEATURE_ID', count: 4, buffer: data(new Float32Array(4)) },
    ],
    indices: { buffer: data(new Uint16Array([0, 1, 2, 0, 2, 3])), count: 6, indexDatatype: 5123 },
  }
  const sceneGraph = {
    computedModelMatrix: matrix,
    _runtimeNodes: [{ computedTransform: C.Matrix4.IDENTITY, runtimePrimitives: [{ primitive }] }],
  }
  const tile = {
    boundingSphere: new C.BoundingSphere(origin, 10),
    content: { featuresLength: 1, getFeature: () => ({ getProperty: () => 0 }), _model: { sceneGraph } },
  }
  tileVisible.raiseEvent(tile)
  postRender.raiseEvent()
  const wall = firstWall(scene, point(-3, 2, 2), point(4, 2, 2))
  assert.ok(wall !== undefined && Math.abs(wall - 2.55) < 0.01)
  assert.equal(firstWall(scene, point(-3, 2, 10), point(4, 2, 10)), undefined)
  assert.equal(firstWall(scene, point(-3, -2, 2), point(4, -2, 2)), undefined)
  tileUnload.raiseEvent(tile)
  assert.equal(firstWall(scene, point(-3, 2, 2), point(4, 2, 2)), undefined)
  done()
  assert.equal(tileVisible.numberOfListeners + tileUnload.numberOfListeners + postRender.numberOfListeners, 0)
})

