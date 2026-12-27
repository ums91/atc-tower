import Phaser from 'phaser';

type Kind = 'ARRIVAL' | 'DEPARTURE';
type Plane = { id:string; callsign:string; kind:Kind; x:number; y:number; heading:number; speed:number; status:string; selected:boolean; target?:{x:number;y:number}; color:number; landed?:boolean };

const W=1000, H=620;
const runway={x:390,y:205,w:500,h:72};
const planes:Plane[]=[];
let score=0, streak=0, safe=0, paused=false, selectedId:string|null=null, nextId=1;
let sceneRef:TowerScene;

function el(id:string){return document.getElementById(id)!}
function updateHud(){
  el('score').textContent=String(score).padStart(4,'0');
  el('streak').textContent=String(streak);
  el('safe').textContent=String(safe);
  el('traffic-count').textContent=String(planes.length).padStart(2,'0')+' ACTIVE';
  const list=el('traffic-list');
  list.innerHTML=planes.length?planes.map(p=>`<button class="traffic-row ${p.id===selectedId?'active':''}" data-id="${p.id}"><span class="plane-mini">${p.kind==='ARRIVAL'?'↘':'↗'}</span><span><b>${p.callsign}</b><small>${p.kind} · ${p.status}</small></span><i class="traffic-arrow">›</i></button>`).join(''):'<div class="empty-selection">No active traffic. Inject a new aircraft.</div>';
  list.querySelectorAll<HTMLButtonElement>('[data-id]').forEach(b=>b.addEventListener('click',()=>sceneRef.selectPlane(b.dataset.id!)));
  const p=planes.find(p=>p.id===selectedId);
  el('selection').innerHTML=p?`<div class="flight-id"><strong>${p.callsign}</strong><span class="type-chip">${p.kind}</span></div><div class="detail-grid"><div><small>FLIGHT STATUS</small><b>${p.status}</b></div><div><small>GROUND SPEED</small><b>${Math.round(p.speed*18)} KT</b></div><div><small>HEADING</small><b>${Math.round(p.heading).toString().padStart(3,'0')}°</b></div><div><small>CALLSIGN</small><b>${p.id}</b></div></div><p class="selection-help">${p.kind==='ARRIVAL'?'Assign a route to the runway by tapping the runway threshold on the map.':'Assign the aircraft to the runway by tapping the runway threshold on the map.'}</p><button class="action-btn" id="route-btn">ASSIGN RUNWAY ROUTE</button>`:'<div class="empty-selection">Select an aircraft on the map to issue instructions.</div>';
  const routeBtn=document.getElementById('route-btn');
  routeBtn?.addEventListener('click',()=>el('message').textContent='Route instruction: tap the runway threshold (left end) on the airport map.');
}
function addPlane(kind:Kind){
 const id='AT'+String(nextId++).padStart(3,'0');
 const p:Plane=kind==='ARRIVAL'
 ?{id,callsign:['AI','6E','UK','IX'][Math.floor(Math.random()*4)]+String(100+Math.floor(Math.random()*899)),kind,x:Math.random()<.5?100:890,y:Math.random()<.5?90:525,heading:0,speed:1.0,status:'INBOUND',selected:false,color:0x57d8ff}
 :{id,callsign:['AI','6E','UK','IX'][Math.floor(Math.random()*4)]+String(100+Math.floor(Math.random()*899)),kind,x:220,y:365,heading:0,speed:0,status:'AT STAND',selected:false,color:0xffbd69};
 planes.push(p);updateHud();el('message').textContent=`${p.callsign} checking in. Select aircraft and issue runway instructions.`;
}
class TowerScene extends Phaser.Scene{
 graphics!:Phaser.GameObjects.Graphics; labels!:Phaser.GameObjects.Text[]; lastSpawn=0;
 constructor(){super('tower')}
 create(){
  sceneRef=this;this.graphics=this.add.graphics();this.input.on('pointerdown',(pointer:Phaser.Input.Pointer)=>this.handleTap(pointer.worldX,pointer.worldY));
  addPlane('ARRIVAL');addPlane('ARRIVAL');addPlane('DEPARTURE');addPlane('ARRIVAL');
  this.scale.on('resize',()=>this.draw());
  this.draw();
 }
 selectPlane(id:string){selectedId=id;planes.forEach(p=>p.selected=p.id===id);updateHud();this.draw()}
 handleTap(x:number,y:number){
  const hit=[...planes].reverse().find(p=>Math.hypot(p.x-x,p.y-y)<32);
  if(hit){this.selectPlane(hit.id);return}
  if(!selectedId)return;
  const p=planes.find(p=>p.id===selectedId);if(!p)return;
  if(p.kind==='ARRIVAL'){
   if(x<runway.x+90||x>runway.x+runway.w+25||y<runway.y-35||y>runway.y+runway.h+35){el('message').textContent='For landing, assign the aircraft to the runway. Tap the runway surface.';return}
   p.target={x:runway.x+55,y:runway.y+runway.h/2};p.status='CLEARED TO LAND';
  }else{
   if(x<runway.x||x>runway.x+120||y<runway.y-40||y>runway.y+runway.h+40){el('message').textContent='Select the runway threshold to clear this aircraft for departure.';return}
   p.target={x:runway.x+45,y:runway.y+runway.h/2};p.status='TAXI / LINE UP';
  }
  p.speed=p.kind==='ARRIVAL'?1.35:1.1;el('message').textContent=`${p.callsign} acknowledged. Route assigned. Maintain separation from other traffic.`;updateHud();this.draw();
 }
 update(_time:number,delta:number){
  if(paused)return;
  const dt=Math.min(delta/16.67,2);
  for(const p of [...planes]){
   if(p.target){
    const dx=p.target.x-p.x,dy=p.target.y-p.y,d=Math.hypot(dx,dy);
    p.heading=(Math.atan2(dy,dx)*180/Math.PI+360)%360;
    const step=p.speed*dt;
    if(d<step+4){
     p.x=p.target.x;p.y=p.target.y;p.target=undefined;
     if(p.kind==='ARRIVAL'){p.status='LANDED · TAXIING';p.speed=.65;p.target={x:245,y:365};p.landed=true;score+=150;safe++;streak++;el('message').textContent=`${p.callsign} landed safely. Good work, controller.`;}
     else if(p.status==='TAXI / LINE UP'){p.status='TAKEOFF ROLL';p.speed=3.2;p.target={x:runway.x+runway.w-20,y:runway.y+runway.h/2};}
     else {score+=100;safe++;streak++;el('message').textContent=`${p.callsign} departed safely. Airspace clear.`;planes.splice(planes.indexOf(p),1);if(selectedId===p.id)selectedId=null;}
    }else{p.x+=dx/d*step;p.y+=dy/d*step}
   }else if(p.landed){p.status='AT GATE';p.speed=0;p.landed=false;el('message').textContent=`${p.callsign} parked at terminal. Arrival complete.`;planes.splice(planes.indexOf(p),1);if(selectedId===p.id)selectedId=null;}
  }
  // Aircraft separation warning and collision detection.
  let collision=false;
  for(let i=0;i<planes.length;i++)for(let j=i+1;j<planes.length;j++){
   if(Math.hypot(planes[i].x-planes[j].x,planes[i].y-planes[j].y)<24){collision=true}
  }
  if(collision){streak=0;el('message').textContent='⚠ LOSS OF SEPARATION — aircraft are too close. Redirect traffic immediately.'}
  updateHud();this.draw();
 }
 draw(){
  const g=this.graphics;g.clear();
  // Terrain and apron
  g.fillStyle(0x102b32,1);g.fillRect(0,0,W,H);
  g.fillStyle(0x173a3c,.85);g.fillRoundedRect(28,25,944,570,24);
  // Runway shoulders, asphalt and markings
  g.fillStyle(0x6c7a7b,1);g.fillRoundedRect(runway.x-9,runway.y-9,runway.w+18,runway.h+18,9);
  g.fillStyle(0x303a42,1);g.fillRoundedRect(runway.x,runway.y,runway.w,runway.h,5);
  g.lineStyle(2,0xdde6dd,.85);g.lineBetween(runway.x+24,runway.y+runway.h/2,runway.x+runway.w-24,runway.y+runway.h/2);
  for(let i=0;i<10;i++){g.fillStyle(0xf4f1dc,.9);g.fillRect(runway.x+70+i*38,runway.y+9,20,4);g.fillRect(runway.x+70+i*38,runway.y+runway.h-13,20,4)}
  g.fillStyle(0xf4f1dc,1);g.fillRect(runway.x+10,runway.y+12,5,runway.h-24);g.fillRect(runway.x+runway.w-15,runway.y+12,5,runway.h-24);
  // Taxiways and terminal
  g.lineStyle(24,0x87918a,1);g.lineBetween(430,286,430,360);g.lineBetween(430,360,260,360);g.lineBetween(260,360,260,420);
  g.lineStyle(15,0x46535a,1);g.lineBetween(430,286,430,360);g.lineBetween(430,360,260,360);g.lineBetween(260,360,260,420);
  g.lineStyle(2,0xe0d9b4,.65);g.lineBetween(430,286,430,360);g.lineBetween(430,360,260,360);g.lineBetween(260,360,260,420);
  g.fillStyle(0x9caa9f,1);g.fillRoundedRect(70,405,250,105,8);g.fillStyle(0x31464b,1);g.fillRoundedRect(78,413,234,89,5);
  for(let i=0;i<4;i++){g.fillStyle(0x8db3b0,.6);g.fillRect(90+i*52,424,34,24)}
  g.lineStyle(2,0xc1b88d,.75);for(let i=0;i<3;i++){g.lineBetween(160+i*42,365,160+i*42,400)}
  // Apron parking bays
  for(let i=0;i<4;i++){g.lineStyle(1,0xb9c9b8,.55);g.lineBetween(110+i*55,360,110+i*55,390)}
  // labels
  const label=(t:string,x:number,y:number,size=12,color='#d4dfd1')=>this.add.text(x,y,t,{fontFamily:'Arial',fontSize:size,color,letterSpacing:1}).setDepth(5);
  // Clear previous labels
  this.children.list.filter(o=>o instanceof Phaser.GameObjects.Text).forEach(o=>o.destroy());
  label('RWY 13 / 31',600,290,12,'#e8e4cf');label('TERMINAL',145,470,13);label('APRON / STANDS',95,535,10,'#9db7ac');
  label('APPROACH SECTOR',55,55,11,'#7ea99c');label('N',940,42,13,'#d4dfd1');label('SXR · CONTROL ZONE',730,555,11,'#83a99c');
  // Approach guide rings
  g.lineStyle(1,0x75b8a5,.25);g.strokeCircle(505,240,125);g.strokeCircle(505,240,210);
  for(const p of planes){
   if(p.target){g.lineStyle(2,p.color,.5);g.lineBetween(p.x,p.y,p.target.x,p.target.y)}
   if(p.selected){g.lineStyle(2,0xffe28a,.95);g.strokeCircle(p.x,p.y,24);g.lineStyle(1,0xffe28a,.5);g.strokeCircle(p.x,p.y,32)}
   // aircraft symbol
   g.fillStyle(p.color,1);g.fillTriangle(p.x+Math.cos((p.heading-90)*Math.PI/180)*15,p.y+Math.sin((p.heading-90)*Math.PI/180)*15,p.x+Math.cos((p.heading+35)*Math.PI/180)*11,p.y+Math.sin((p.heading+35)*Math.PI/180)*11,p.x+Math.cos((p.heading+145)*Math.PI/180)*11,p.y+Math.sin((p.heading+145)*Math.PI/180)*11);
   g.lineStyle(1,0x07151d,.9);g.strokeCircle(p.x,p.y,5);
   label(p.callsign,p.x+17,p.y-18,11,p.selected?'#ffe28a':'#edf5e9');
  }
 }
}
const config:Phaser.Types.Core.GameConfig={type:Phaser.AUTO,parent:'game-container',width:W,height:H,backgroundColor:'#102b32',scale:{mode:Phaser.Scale.FIT,autoCenter:Phaser.Scale.CENTER_BOTH},render:{antialias:true},scene:[TowerScene]};
new Phaser.Game(config);
el('spawn-btn').addEventListener('click',()=>{if(planes.length>9){el('message').textContent='Traffic limit reached. Clear aircraft before adding more.';return}addPlane(Math.random()<.65?'ARRIVAL':'DEPARTURE')});
el('pause-btn').addEventListener('click',()=>{paused=!paused;el('pause-btn').textContent=paused?'▶ RESUME':'Ⅱ PAUSE';el('message').textContent=paused?'Simulation paused.':'Simulation resumed.'});
setInterval(()=>{const now=new Date();el('clock').textContent='DAY 01 · '+now.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})},1000);
