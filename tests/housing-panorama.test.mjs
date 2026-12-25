import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { panoramaPoints, nearestPanoramas, makePanoramaLayer } from "../app/housing-panorama.ts";

const point = {
  label: ["房间","部屋"], pose: [0,1.5,0,0], pitch: -.2,
  image: "UklGRg==", depth: "iVBORw0KGgo=",
};

test("没有全景数据时沿用原舞台，拒绝外部地址和不完整的机位", () => {
  assert.equal(makePanoramaLayer({}, () => {}), undefined);
  const invalid = [{ pose: [1,2,3,NaN] }, { depth: "" }, { image: "https://example.org/pano" },
    { focus: { pitch: 0, image: "https://example.org/detail" } }, { label: ["房间"] }];
  assert.deepEqual(panoramaPoints({ panoramas: [null,point,...invalid.map(d => ({...point,...d}))] }), [point]);
  assert.deepEqual(panoramaPoints({ panoramas: Array(17).fill(point) }), []);
});

test("走过两机位中点时权重连续，第三与第四机位交换前淡出", () => {
  const points = [0,1,-1,2].map(x => ({ ...point, pose: [x,1.5,0,0] }));
  const near = x => nearestPanoramas(points,new THREE.Vector3(x,1.5,0));
  const left = near(.49999), right = near(.50001);
  assert.equal(left[0].index,0);
  assert.equal(right[0].index,1);
  assert.ok(Math.abs(left[0].weight-right[1].weight)<.001);
  assert.equal(left[2].index,2);
  assert.equal(right[2].index,3);
  assert.ok(left[2].weight+right[2].weight<.0001);
  assert.equal(near(.5)[1].weight,1);
  assert.equal(nearestPanoramas([point],new THREE.Vector3())[0].weight,1);
});

test("球面和深度就绪后再投影，高清图可稍后加入，还原模型时停用并释放资源", t => {
  const pending = [];
  let disposed = 0, draws = 0;
  t.mock.method(THREE.TextureLoader.prototype,"load",(url,loaded) => {
    assert.match(url,/^data:image\/(png|webp);base64,/);
    const texture = new THREE.Texture();
    texture.addEventListener("dispose", () => disposed++);
    pending.push(() => loaded(texture));
    return texture;
  });
  const layer = makePanoramaLayer({ panoramas: [{...point,focus:{pitch:-.25,image:point.image}},point] }, () => draws++);
  const material = new THREE.MeshStandardMaterial(), compile = material.onBeforeCompile;
  const shader = { vertexShader: "void main() {}", fragmentShader: "void main() {}", uniforms: {} };
  layer.attach(material);
  layer.attach(material);
  material.onBeforeCompile(shader);
  const u = shader.uniforms, camera = new THREE.Vector3(0,1.5,0);
  const update = (enabled = true) => layer.update(camera,enabled,0,0);
  pending[0]();
  update();
  assert.equal(layer.current,undefined);
  pending[1]();
  update();
  assert.equal(layer.current,0);
  assert.equal(u.panoWeights.value.x,1);
  assert.equal(u.panoDepth.value[0].minFilter,THREE.NearestFilter);
  assert.equal(u.panoFocus.value[0],u.panoColor.value[0]);
  pending[2]();
  update();
  assert.equal(u.panoTilt.value.x,-.25);
  assert.notEqual(u.panoFocus.value[0],u.panoColor.value[0]);
  update(false);
  assert.equal(layer.current,undefined);
  assert.equal(u.panoWeights.value.length(),0);
  layer.dispose();
  pending[3]();
  pending[4]();
  assert.equal(disposed,5);
  assert.equal(draws,2);
  assert.equal(material.onBeforeCompile,compile);
});
