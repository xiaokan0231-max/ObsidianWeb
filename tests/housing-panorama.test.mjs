import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { homeLens, roomPhotos, floorTargets, screenTargets } from "../app/housing-panorama-navigation.ts";
import { panoramaPoints, panoramaSteps, nearestPanoramas, makePanoramaLayer } from "../app/housing-panorama.ts";

import { passBy, walkRoute, walkTrack } from "../app/housing-panorama-motion.ts";
import { positions, zBuffer } from "../app/housing-panorama-depth.ts";
import { alignment } from "../app/housing-panorama-match.ts";
import { coverage, occupiedTiles, raster, wallProfile } from "../app/housing-panorama-raster.ts";
import { canStand } from "../lib/housing-space.ts";
import { defaultArrangement } from "../app/housing-furniture-finish.ts";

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
  const layer = makePanoramaLayer({ panoramas: [{...point,focus:{heading:1.1,pitch:-.25,image:point.image}},point] }, () => draws++);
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
  pending[4]();
  update();
  assert.equal(u.panoTilt.value.x,-.25);
  assert.equal(u.panoHeading.value.x,1.1);
  assert.notEqual(u.panoFocus.value[0],u.panoColor.value[0]);
  update(false);
  assert.equal(layer.current,undefined);
  assert.equal(u.panoWeights.value.length(),0);
  layer.dispose();
  pending[2]();
  pending[3]();
  assert.equal(disposed,5);
  assert.equal(draws,2);
  assert.equal(material.onBeforeCompile,compile);
});

test("相邻房间的照片不能充当本站实拍，同一原片的多个投影只出现一次", () => {
  const photo = { file:"inside.jpg", room:"a", camera:{ at:[50,50,1.5], turn:[0,0,0] } };
  const space = {
    scale: 100, rooms: [{id:"a",outline:[[0,0],[100,0],[100,100],[0,100]]},{id:"b",outline:[[110,0],[210,0],[210,100],[110,100]]}],
    photos:[photo,photo,{...photo,room:"b"},{...photo,file:"other.jpg",other:true}],
  };
  assert.deepEqual(roomPhotos(space,{...point,pose:[.5,1.5,.5,0]}),[photo]);
  assert.deepEqual(roomPhotos(space,{...point,pose:[1.4,1.5,.5,0]}),[]);
});

test("落点与镜头方向一致，深度遮挡和无法穿过的透明隔墙都能挡住落点", () => {
  const from = {...point,pose:[1,1.5,3,0]}, to = {...point,pose:[1,1.5,1,0]};
  const space = {scale:100, rooms:[{id:"a",outline:[[0,0],[200,0],[200,400],[0,400]]}], boxes:[], openings:[]};
  const depth = {width:1,height:1,data:[255,255,255,255]};
  const find = () => floorTargets(space,[from,to],from,depth);
  const lens = {...homeLens(from),pitch:-Math.atan2(1.5,2)};
  const [pin] = screenTargets(find(),1.5,lens,800,600);
  assert.equal(pin.index,1);
  assert.equal(pin.left,400);
  assert.ok(Math.abs(pin.top-300)<.001);
  assert.deepEqual(screenTargets(find(),1.5,{...lens,yaw:Math.PI},800,600),[]);
  depth.data[0]=40;
  assert.deepEqual(find(),[]);
  depth.data[0]=255;
  space.boxes.push({rect:[0,197,200,203],from:.2,to:1.9});
  assert.deepEqual(find(),[]);
});

test("只解码相邻机位的高清图，移出缓存后迟到的回调不能触发重绘", t => {
  const jobs = [];
  let draws = 0;
  t.mock.method(THREE.TextureLoader.prototype,"load",(_,loaded) => {
    const texture = new THREE.Texture();
    jobs.push(()=>loaded(texture));
    return texture;
  });
  const points = Array.from({length:8},(_,i)=>({...point,pose:[i,1.5,0,0],focus:{pitch:0,image:point.image}}));
  const layer = makePanoramaLayer({panoramas:points},()=>draws++);
  assert.equal(jobs.length,16);
  jobs.slice().forEach(fn=>fn());
  layer.update(new THREE.Vector3(0,1.5,0),true,0,0);
  assert.equal(jobs.length,19);
  layer.update(new THREE.Vector3(7,1.5,0),true,0,0);
  jobs[16]();
  assert.equal(draws,0);
  jobs[19]();
  assert.equal(draws,1);
  layer.dispose();
});

test("过渡避开家具，取最短转角，终点高度和目标方向没有残余偏移", () => {
  const space={scale:100,rooms:[{id:"a",outline:[[0,0],[500,0],[500,400],[0,400]]}],boxes:[],openings:[]};
  const desk={kind:"desk",size:[1,1,.75],at:[250,200],turn:0};
  const from={x:1,z:2,height:1.46,yaw:3.1,pitch:-.2},to={x:4,z:2,height:1.48,yaw:-3.1,pitch:-.5};
  const direct=walkRoute(space,[],[],from,to);
  assert.equal(direct.length,2);
  const track=walkTrack(walkRoute(space,[],[desk],from,to),from,to);
  assert.ok(track.length>3);
  assert.deepEqual(track.sample(0),from);
  assert.deepEqual(track.sample(track.duration),to);
  for (let i=0;i<100;i++) {
    const p=track.sample(track.duration*i/100);
    assert.ok(Math.abs(p.yaw)>3);
    assert.ok(canStand(space,[],p.x*100,p.z*100,[desk],.13));
  }
  space.boxes.push({rect:[245,0,255,400],from:0,to:2.2});
  assert.equal(walkRoute(space,[],[],from,to),undefined);
});

test("测距图还原三维坐标，向前一步后同一面墙的相机深度变小", () => {
  const depth={width:4,height:2,data:new Uint8Array(32).fill(128)};
  const xyz=positions(depth,point);
  assert.equal(positions(depth,point),xyz);
  const plane=[];
  const range=-xyz[20];
  assert.ok(Math.abs(range-3)<.05);
  for(let i=-50;i<=50;i++) for(let j=-50;j<=50;j++) plane.push(i*.06,1.5+j*.06,-range);
  const at=z=>1/zBuffer(plane,{x:0,height:1.5,z,pitch:0,yaw:0},100,100,75).z[10*22+10];
  assert.ok(Math.abs(at(0)-3)<.05);
  assert.ok(Math.abs(at(0)-at(-.35)-.35)<.001);
});

test("家具附图仅接受本地球面、深度与可选的机位细节", () => {
  const staged={image:point.image,depth:point.depth};
  const list=panoramaPoints({panoramas:[{...point,staged},{...point,staged:{...staged,focus:"https://example.org/scene"}}]});
  assert.equal(list.length,1);
});

test("跨房间走动会依次使用沿途机位，偏离路线的机位不参与混合", () => {
  const a={x:0,z:0,height:1.46,yaw:0,pitch:0},b={...a,x:8};
  const stops=passBy(walkTrack([a,b],a,b),[a,b,{x:5,z:0},{x:4,z:1.2},{x:2,z:.1}],0,1);
  assert.deepEqual(stops.map(s=>s.index),[0,4,2,1]);
});

test("摆放、款式或门扇发生变化时，停用默认家具细节", () => {
  const chair={kind:"chair",turn:2,at:[20,40],size:[.6,.55,1]};
  const space={furniture:[chair],openings:[{open:true}]};
  assert.ok(defaultArrangement(space,[structuredClone(chair)],[true]));
  assert.ok(!defaultArrangement(space,[chair],[false]));
  assert.ok(!defaultArrangement(space,[],[true]));
  assert.ok(!defaultArrangement(space,[{...chair,at:[25,40]}],[true]));
  assert.ok(!defaultArrangement(space,[{...chair,look:"wood"}],[true]));
});

test("过渡图不占菜单机位，禁止外部贴图，靠近时才加载且不冒充菜单选项", t=>{
  const jobs=[];
  t.mock.method(THREE.TextureLoader.prototype,"load",(_,loaded)=>{
    const map=new THREE.Texture();
    jobs.push(()=>loaded(map));
    return map;
  });
  const mid={...point,pose:[1,1.5,0,0]};
  const space={panoramas:[point],panoramaSteps:[mid,{...mid,reverse:{pitch:0,image:"bad"}}]};
  assert.deepEqual(panoramaPoints(space),[point]);
  assert.deepEqual(panoramaSteps(space),[mid]);
  const layer=makePanoramaLayer(space,()=>{});
  assert.equal(jobs.length,2);
  jobs.slice().forEach(run=>run());
  const update=()=>layer.update(new THREE.Vector3(1,1.5,0),true,0,0);
  update();
  assert.equal(jobs.length,4);
  assert.equal(layer.current,0);
  jobs.slice(2).forEach(run=>run());
  update();
  assert.equal(layer.current,undefined);
  layer.dispose();
});

test("窄通道内转身不换图，两道门之间保留相距不足一秒的连续机位",()=>{
  const a={x:0,z:0,height:1.46,yaw:-Math.PI/2,pitch:0},b={...a,x:1.8,yaw:Math.PI/2};
  const track=walkTrack([a,b],a,b);
  const stops=passBy(track,[a,b,{x:.6,z:0},{x:1.2,z:0}],0,1);
  assert.deepEqual(stops.map(p=>p.index),[0,2,3,1]);
  for(const [i,p] of stops.slice(0,-1).entries()) {
    const at=track.sample(p.cross);
    assert.ok(Math.abs(at.x-(.3+.6*i))<.005);
    assert.ok(Math.sin(at.yaw)>.97);
  }
});

test("门框轮廓的横向斜率受限，单列异常测距不会拖弯墙面",()=>{
  const z=new Float32Array(22*22).fill(.3);
  for (let j=0;j<22;j++) z[j*22+10]=1;
  const profile=wallProfile({width:22,z},100,50,100);
  assert.ok(profile[10]>.3 && profile[10]<.341);
});

test("横跨球面接缝沿短边采样，高清覆盖和透明家具保持正确顺序",()=>{
  const image=(w,h)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)});
  const frame=image(31,9),sphere=image(120,60);
  const fill=(im,c)=>{for(let i=0;i<im.data.length;i+=4)im.data.set(c,i);return im;};
  const lens={yaw:Math.PI,pitch:0,zoom:1};
  fill(sphere,[20,44,70,255]);
  for(let y=0;y<60;y++) for(let x=45;x<75;x++) sphere.data[4*(120*y+x)]=240;
  raster(frame,50,lens,point,{sphere});
  assert.ok(frame.data.every((v,i)=>i%4!==0 || v===20));
  const focus=fill(image(4,4),[100,120,140,255]),layer=fill(image(4,4),[200,60,80,128]);
  raster(frame,50,lens,{...point,reverse:{heading:Math.PI,pitch:0}},{sphere,reverse:focus,layer});
  assert.deepEqual([...frame.data.slice(0,4)],[150,90,110,255]);
});

test("相邻机位平移和曝光分别校正，无特征墙面不产生虚假位移",()=>{
  const w=96,h=72,left=new Uint8Array(w*h),right=new Uint8Array(w*h);
  for (let y=2;y<h;y++) for (let x=0;x<w-3;x++) {
    const value=30+(x*67+y*39+x*y)%160;
    left[y*w+x]=value;
    right[(y-2)*w+x+3]=value+9;
  }
  assert.deepEqual(alignment(left,right,w,h,64),{x:3/64,y:-2/64,light:9});
  assert.deepEqual(alignment(left.fill(32),right.fill(164),w,h,64),{x:0,y:0,light:20});
});

test("跨透明图块边缘的细家具不能被跳过，缓存前后逐像素一致",()=>{
  const image=(width,height)=>({width,height,data:new Uint8ClampedArray(4*width*height)});
  const sphere=image(256,128),layer=image(256,128);
  for (let y=0;y<128;y++) layer.data.set([201,140,70,255],4*(y*256+128));
  const mask=occupiedTiles(layer);
  assert.deepEqual([...mask],[0,1,1,0,0,1,1,0]);
  const view={yaw:0,pitch:0,zoom:1},a=image(271,199),b=image(271,199);
  raster(a,158,view,point,{sphere,layer});
  coverage.set(layer,mask);
  raster(b,158,view,point,{sphere,layer});
  assert.equal(b.data[4*(99*271+135)],201);
  assert.deepEqual(b.data,a.data);
});

test("走动校正只改变取景和曝光，高清图的逐像素纹理不会混入旧机位",()=>{
  const width=303,height=202;
  const image=()=>({width,height,data:new Uint8ClampedArray(4*width*height)});
  const frame=image(),focus=image(),sphere=image();
  frame.data.fill(125);
  for (let y=0;y<height;y++) for(let x=0;x<width;x++)
    focus.data.set([x%2 ? 210 : 30,y%2 ? 200 : 60,0,255],4*(y*width+x));
  const lens=height/(2*.753554);
  raster(frame,lens,{yaw:0,pitch:0,zoom:1},point,{sphere,focus},undefined,{x:-.5/lens,y:-.5/lens,light:4});
  for(let y=60;y<140;y++) for(let x=60;x<240;x++) {
    const i=4*(y*width+x);
    assert.ok(Math.abs(frame.data[i]-focus.data[i]-4)<=1);
    assert.ok(Math.abs(frame.data[i+1]-focus.data[i+1]-4)<=1);
    assert.equal(frame.data[i+2],4);
    assert.equal(frame.data[i+3],255);
  }
});
