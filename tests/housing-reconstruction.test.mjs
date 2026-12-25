import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { makeReconstruction } from "../app/housing-reconstruction.ts";

const room = { id: "a", outline: [[0,0],[100,0],[100,100],[0,100]] };
const home = { rooms: [room], boxes: [], ceiling: 2.4, scale: 100 };

test("没有补全数据或素材地址不合规时保留原舞台", () => {
  const scene = new THREE.Scene();
  assert.equal(makeReconstruction(home, scene, [], () => {}), undefined);
  const reconstruction = { rooms: {}, styles: {}, parts: [], images: { test: "https://example.org/texture" } };
  assert.equal(makeReconstruction({ ...home, reconstruction }, scene, [], () => {}), undefined);
  assert.equal(scene.children.length, 0);
});

test("素材齐备才切换，标来源还原原片，开关门和俯视不改碰撞网格", t => {
  const scene = new THREE.Scene(), mesh = new THREE.Mesh(), door = new THREE.Mesh();
  const { material, geometry } = mesh, originalDoor = door.material;
  const panel = { room: "a", kind: "wall", origin: [0,0,0], across: [1,0,0] };
  const solids = [{ mesh, panels: [panel] }, { mesh: door, panels: [{ ...panel, when: "closed" }] }];
  const pending = [];
  t.mock.method(THREE.TextureLoader.prototype, "load", (url, loaded) => {
    assert.match(url, /^data:image\/webp;base64,/);
    const texture = new THREE.Texture();
    pending.push(() => loaded(texture));
    return texture;
  });
  const reconstruction = {
    rooms: { a: { surfaces: { wall: "paint" } } },
    styles: { paint: { image: "paper", kind: "wall" } },
    parts: [{ at: [0,2,0], size: [1,.1,1], style: "paint", high: true }],
    images: { paper: "UklGRg==", floor: "UklGRg==" },
  };
  let draws = 0;
  const layer = makeReconstruction({ ...home, reconstruction }, scene, solids, () => draws++);
  pending[0]();
  layer.update(false, false);
  assert.equal(mesh.material, material);
  assert.equal(draws, 0);
  pending[1]();
  layer.update(false, false);
  assert.equal(draws, 1);
  assert.equal(layer.active, true);
  assert.notEqual(mesh.material, material);
  assert.equal(mesh.geometry, geometry);
  assert.equal(door.material, originalDoor);
  layer.update(true, false);
  const visible = [];
  scene.traverseVisible(node => { if (node.isMesh) visible.push(node); });
  assert.equal(visible.length, 0);
  layer.update(false, true);
  assert.equal(mesh.material, material);
  assert.equal(layer.active, false);
  layer.update(false, false);
  layer.dispose();
  assert.equal(mesh.material, material);
  assert.equal(scene.children.length, 0);
});
