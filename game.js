// ─── CONFIG ────────────────────────────────────────────────────────────────
const CONFIG = {
  SCORE_TO_WIN: 7,
  SETS_TO_WIN: 2,
  TOTAL_SETS: 3,
  PADDLE_W: 12, PADDLE_H: 90,
  BALL_RADIUS: 9,
  PADDLE_SPEED: 580,
  BALL_BASE_SPEED: 480,
  BALL_MAX_SPEED: 980,
  BALL_SPEED_INC: 28,
  WALL_BOUNCE_ANGLE_CLAMP: 65,
  AI_REACTION: { easy: 0.45, medium: 0.70, hard: 0.96 },
  AI_ERROR: { easy: 55, medium: 28, hard: 8 },
  AI_PREDICT_DEPTH: { easy: 0, medium: 1, hard: 4 },
  PADDLE_MARGIN: 40,
};

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
let W, H;
function resize() { W = canvas.width = window.innerWidth; H = canvas.height = window.innerHeight; }
resize();
window.addEventListener('resize', () => { resize(); });

let gameMode = 'pvai';
let difficulty = 'medium';
let gamePhase = 'menu';
let paused = false;

const state = {
  p1: { y:0, vy:0, score:0, sets:0 },
  p2: { y:0, vy:0, score:0, sets:0 },
  ball: { x:0, y:0, vx:0, vy:0, speed:CONFIG.BALL_BASE_SPEED },
  countdown: 3,
  countdownTimer: 0,
  setHistory: [],
};

let audioCtx;
function ensureAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
}
function beep(freq, dur, type='square', vol=0.18) {
  if (!audioCtx) return;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
  o.connect(g).connect(audioCtx.destination);
  o.start(); o.stop(audioCtx.currentTime + dur);
}
function playPaddleHit() { beep(320, 0.07, 'square', 0.2); }
function playWallHit() { beep(200, 0.05, 'sine', 0.12); }
function playScore() { beep(880, 0.05, 'square', 0.25); setTimeout(()=>beep(1100,0.12,'square',0.2),60); }
function playCountdown() { beep(550, 0.15, 'sine', 0.2); }
function playGo() { beep(880,0.08,'square',0.3); setTimeout(()=>beep(1100,0.18,'square',0.25),80); }
function playWin() { [440,550,660,880].forEach((f,i)=>setTimeout(()=>beep(f,0.18,'square',0.22),i*90)); }

const particles = [];
class Particle {
  constructor(x,y,vx,vy,color,size,life){
    this.x=x;this.y=y;this.vx=vx;this.vy=vy;
    this.color=color;this.size=size;this.life=life;this.maxLife=life;this.active=true;
  }
  update(dt){ this.x+=this.vx*dt;this.y+=this.vy*dt;this.vy+=300*dt;this.life-=dt;if(this.life<=0)this.active=false; }
  draw(ctx){
    const a=Math.max(0,this.life/this.maxLife);
    ctx.globalAlpha=a; ctx.fillStyle=this.color;
    const s=this.size*a;
    ctx.fillRect(this.x-s/2,this.y-s/2,s,s);
    ctx.globalAlpha=1;
  }
}
function emitParticles(x,y,count,color){
  for(let i=0;i<count;i++){
    const angle=Math.random()*Math.PI*2;
    const spd=80+Math.random()*260;
    particles.push(new Particle(x,y,Math.cos(angle)*spd,Math.sin(angle)*spd-60,color,4+Math.random()*6,0.4+Math.random()*0.5));
  }
}
function emitScoreParticles(side){
  const color=side==='p1'?'#00f0ff':'#ff3e6c';
  const x=side==='p1'?W*0.75:W*0.25;
  emitParticles(x,H/2,30,color);
  emitParticles(x,H*0.3,15,color);
  emitParticles(x,H*0.7,15,color);
}

const trail=[];
const TRAIL_LEN=14;

const keys={};
document.addEventListener('keydown',e=>{
  keys[e.code]=true;
  if(e.code==='KeyP'||e.code==='Escape') togglePause();
  if(e.code==='KeyR'&&gamePhase!=='menu') restartSet();
});
document.addEventListener('keyup',e=>{keys[e.code]=false;});
document.addEventListener('click',ensureAudio,{once:true});

function initMatch(){
  state.p1.score=0;state.p2.score=0;
  state.p1.sets=0;state.p2.sets=0;
  state.setHistory=[];
  startCountdown();
}
function startCountdown(scorer=null){
  resetPositions(scorer);
  state.countdown=3;state.countdownTimer=1.0;
  gamePhase='countdown';paused=false;
  document.getElementById('hud').classList.add('visible');
  document.getElementById('pause-banner').style.opacity='0';
}
function resetPositions(scorer=null){
  state.p1.y=H/2-CONFIG.PADDLE_H/2;state.p1.vy=0;
  state.p2.y=H/2-CONFIG.PADDLE_H/2;state.p2.vy=0;
  const dir=scorer==='p1'?1:(scorer==='p2'?-1:(Math.random()<0.5?1:-1));
  const angle=(Math.random()-0.5)*(Math.PI/3.5);
  state.ball.x=W/2;state.ball.y=H/2;
  state.ball.speed=CONFIG.BALL_BASE_SPEED;
  state.ball.vx=dir*Math.cos(angle)*state.ball.speed;
  state.ball.vy=Math.sin(angle)*state.ball.speed;
  trail.length=0;
}
function togglePause(){
  if(gamePhase==='menu'||gamePhase==='matchOver') return;
  paused=!paused;
  document.getElementById('pause-banner').style.opacity=paused?'1':'0';
}
function restartSet(){
  state.p1.score=0;state.p2.score=0;
  startCountdown();updateHUD();
}

let aiError=0;
function aiTarget(paddle){
  const depth=CONFIG.AI_PREDICT_DEPTH[difficulty];
  let bx=state.ball.x,by=state.ball.y,bvx=state.ball.vx,bvy=state.ball.vy;
  for(let i=0;i<depth+1;i++){
    if(bvx===0) break;
    const dt=(paddle.px-bx)/bvx;
    if(dt<0){bx=paddle.px;break;}
    let ny=by+bvy*dt;
    let steps=0;
    while((ny<0||ny>H)&&steps<20){if(ny<0)ny=-ny;if(ny>H)ny=2*H-ny;steps++;}
    bx=paddle.px;by=ny;bvx=-bvx;
  }
  return by+aiError;
}
function updateAI(dt){
  if(gameMode==='pvp') return;
  const reaction=CONFIG.AI_REACTION[difficulty];
  const p2=state.p2;
  const paddleCenter=p2.y+CONFIG.PADDLE_H/2;
  const target=aiTarget({px:W-CONFIG.PADDLE_MARGIN-CONFIG.PADDLE_W});
  const diff=target-paddleCenter;
  p2.vy=Math.abs(diff)>4?((diff>0?1:-1)*CONFIG.PADDLE_SPEED*reaction):0;
}
function resetAIError(){aiError=(Math.random()-0.5)*2*CONFIG.AI_ERROR[difficulty];}

function update(dt){
  if(paused||gamePhase==='menu'||gamePhase==='matchOver'||gamePhase==='setOver') return;
  if(gamePhase==='countdown'){
    state.countdownTimer-=dt;
    if(state.countdownTimer<=0){
      state.countdown--;
      if(state.countdown<=0){gamePhase='playing';playGo();}
      else{state.countdownTimer=1.0;playCountdown();}
    }
    return;
  }
  const p1=state.p1;
  if(keys['KeyW']||keys['ArrowUp']&&gameMode==='pvp') p1.vy=-CONFIG.PADDLE_SPEED;
  else if(keys['KeyS']||keys['ArrowDown']&&gameMode==='pvp') p1.vy=CONFIG.PADDLE_SPEED;
  else p1.vy*=0.75;
  const p2=state.p2;
  if(gameMode==='pvp'){
    if(keys['ArrowUp']) p2.vy=-CONFIG.PADDLE_SPEED;
    else if(keys['ArrowDown']) p2.vy=CONFIG.PADDLE_SPEED;
    else p2.vy*=0.75;
  } else { updateAI(dt); }
  p1.y=Math.max(0,Math.min(H-CONFIG.PADDLE_H,p1.y+p1.vy*dt));
  p2.y=Math.max(0,Math.min(H-CONFIG.PADDLE_H,p2.y+p2.vy*dt));
  const ball=state.ball;
  trail.unshift({x:ball.x,y:ball.y});
  if(trail.length>TRAIL_LEN) trail.pop();
  ball.x+=ball.vx*dt;ball.y+=ball.vy*dt;
  if(ball.y-CONFIG.BALL_RADIUS<0){ball.y=CONFIG.BALL_RADIUS;ball.vy=Math.abs(ball.vy);emitParticles(ball.x,0,8,'#ffffff33');playWallHit();}
  if(ball.y+CONFIG.BALL_RADIUS>H){ball.y=H-CONFIG.BALL_RADIUS;ball.vy=-Math.abs(ball.vy);emitParticles(ball.x,H,8,'#ffffff33');playWallHit();}
  const p1x=CONFIG.PADDLE_MARGIN;
  if(ball.vx<0&&ball.x-CONFIG.BALL_RADIUS<=p1x+CONFIG.PADDLE_W&&ball.x+CONFIG.BALL_RADIUS>=p1x&&ball.y>=p1.y-2&&ball.y<=p1.y+CONFIG.PADDLE_H+2){
    ball.x=p1x+CONFIG.PADDLE_W+CONFIG.BALL_RADIUS;
    const relHit=(ball.y-(p1.y+CONFIG.PADDLE_H/2))/(CONFIG.PADDLE_H/2);
    const maxAngle=CONFIG.WALL_BOUNCE_ANGLE_CLAMP*Math.PI/180;
    const angle=relHit*maxAngle;
    ball.speed=Math.min(ball.speed+CONFIG.BALL_SPEED_INC,CONFIG.BALL_MAX_SPEED);
    ball.vx=Math.cos(angle)*ball.speed;ball.vy=Math.sin(angle)*ball.speed;
    emitParticles(ball.x,ball.y,12,'#00f0ff');playPaddleHit();resetAIError();
  }
  const p2x=W-CONFIG.PADDLE_MARGIN-CONFIG.PADDLE_W;
  if(ball.vx>0&&ball.x+CONFIG.BALL_RADIUS>=p2x&&ball.x-CONFIG.BALL_RADIUS<=p2x+CONFIG.PADDLE_W&&ball.y>=p2.y-2&&ball.y<=p2.y+CONFIG.PADDLE_H+2){
    ball.x=p2x-CONFIG.BALL_RADIUS;
    const relHit=(ball.y-(p2.y+CONFIG.PADDLE_H/2))/(CONFIG.PADDLE_H/2);
    const maxAngle=CONFIG.WALL_BOUNCE_ANGLE_CLAMP*Math.PI/180;
    const angle=relHit*maxAngle;
    ball.speed=Math.min(ball.speed+CONFIG.BALL_SPEED_INC,CONFIG.BALL_MAX_SPEED);
    ball.vx=-Math.cos(angle)*ball.speed;ball.vy=Math.sin(angle)*ball.speed;
    emitParticles(ball.x,ball.y,12,'#ff3e6c');playPaddleHit();
  }
  if(ball.x<-CONFIG.BALL_RADIUS*2){state.p2.score++;playScore();emitScoreParticles('p2');updateHUD();checkSet();return;}
  if(ball.x>W+CONFIG.BALL_RADIUS*2){state.p1.score++;playScore();emitScoreParticles('p1');updateHUD();checkSet();return;}
  for(let i=particles.length-1;i>=0;i--){particles[i].update(dt);if(!particles[i].active)particles.splice(i,1);}
}

function checkSet(){
  const p1s=state.p1.score,p2s=state.p2.score,win=CONFIG.SCORE_TO_WIN;
  if(p1s>=win&&(p1s-p2s>=2||p1s>=win)) endSet('p1');
  else if(p2s>=win&&(p2s-p1s>=2||p2s>=win)) endSet('p2');
  else startCountdown(p1s>p2s?'p1':'p2');
}
function endSet(winner){
  state.setHistory.push({p1:state.p1.score,p2:state.p2.score});
  if(winner==='p1') state.p1.sets++;else state.p2.sets++;
  updateHUD();
  if(state.p1.sets>=CONFIG.SETS_TO_WIN||state.p2.sets>=CONFIG.SETS_TO_WIN||(state.p1.sets+state.p2.sets)>=CONFIG.TOTAL_SETS){
    endMatch(state.p1.sets>=CONFIG.SETS_TO_WIN?'p1':'p2');
  } else {
    state.p1.score=0;state.p2.score=0;updateHUD();startCountdown(winner);
  }
}
function endMatch(winner){
  gamePhase='matchOver';playWin();
  const p2name=gameMode==='pvai'?'Computer':'Player 2';
  const winName=winner==='p1'?'Player 1':p2name;
  document.getElementById('resultText').textContent=winName+' Wins!';
  document.getElementById('resultText').style.color=winner==='p1'?'var(--primary)':'var(--secondary)';
  document.getElementById('matchScore').textContent=`${state.p1.sets} – ${state.p2.sets}`;
  const subs=['Incredible match!','Well played!','Champion!','Outstanding!'];
  document.getElementById('resultSub').textContent=subs[Math.floor(Math.random()*subs.length)];
  document.getElementById('gameOverScreen').classList.remove('hidden');
  document.getElementById('hud').classList.remove('visible');
  emitParticles(W/2,H/2,60,winner==='p1'?'#00f0ff':'#ff3e6c');
  emitParticles(W*0.25,H*0.3,30,'#ffd700');
  emitParticles(W*0.75,H*0.3,30,'#ffd700');
}

function updateHUD(){
  document.getElementById('score1').textContent=state.p1.score;
  document.getElementById('score2').textContent=state.p2.score;
  const dots1=document.getElementById('winDots1');
  const dots2=document.getElementById('winDots2');
  dots1.innerHTML='';dots2.innerHTML='';
  for(let i=0;i<CONFIG.TOTAL_SETS;i++){
    const d1=document.createElement('div');d1.className='dot';
    if(i<state.p1.sets)d1.classList.add('filled-p1');
    dots1.appendChild(d1);
    const d2=document.createElement('div');d2.className='dot';
    if(i<state.p2.sets)d2.classList.add('filled-p2');
    dots2.appendChild(d2);
  }
  const p2name=gameMode==='pvai'?'Computer':'Player 2';
  document.getElementById('p2Label').textContent=p2name;
  const modeStr=gameMode==='pvai'?'PvAI':'PvP';
  const diffStr=gameMode==='pvai'?' · '+difficulty.charAt(0).toUpperCase()+difficulty.slice(1):'';
  document.getElementById('modeBadge').textContent=modeStr+diffStr;
}

function draw(){
  ctx.clearRect(0,0,W,H);
  const bgGrad=ctx.createLinearGradient(0,0,0,H);
  bgGrad.addColorStop(0,'#0a0c14');bgGrad.addColorStop(1,'#070810');
  ctx.fillStyle=bgGrad;ctx.fillRect(0,0,W,H);
  ctx.setLineDash([10,14]);ctx.strokeStyle='rgba(255,255,255,0.07)';ctx.lineWidth=2;
  ctx.beginPath();ctx.moveTo(W/2,0);ctx.lineTo(W/2,H);ctx.stroke();ctx.setLineDash([]);
  ctx.beginPath();ctx.arc(W/2,H/2,60,0,Math.PI*2);ctx.strokeStyle='rgba(255,255,255,0.05)';ctx.lineWidth=1.5;ctx.stroke();
  if(gamePhase==='menu'){
    for(let i=particles.length-1;i>=0;i--){particles[i].update(0.016);if(!particles[i].active)particles.splice(i,1);}
    for(const p of particles) p.draw(ctx);
    return;
  }
  for(const p of particles) p.draw(ctx);
  for(let i=trail.length-1;i>=0;i--){
    const t=trail[i];const a=(1-i/TRAIL_LEN)*0.45;const r=CONFIG.BALL_RADIUS*(1-i/TRAIL_LEN)*0.9;
    ctx.beginPath();ctx.arc(t.x,t.y,r,0,Math.PI*2);ctx.fillStyle=`rgba(0,240,255,${a})`;ctx.fill();
  }
  if(gamePhase==='playing'||gamePhase==='countdown'){
    const ball=state.ball;
    const grd=ctx.createRadialGradient(ball.x,ball.y,0,ball.x,ball.y,CONFIG.BALL_RADIUS*2.5);
    grd.addColorStop(0,'rgba(0,240,255,0.35)');grd.addColorStop(1,'rgba(0,240,255,0)');
    ctx.beginPath();ctx.arc(ball.x,ball.y,CONFIG.BALL_RADIUS*2.5,0,Math.PI*2);ctx.fillStyle=grd;ctx.fill();
    ctx.beginPath();ctx.arc(ball.x,ball.y,CONFIG.BALL_RADIUS,0,Math.PI*2);ctx.fillStyle='#ffffff';ctx.fill();
    ctx.beginPath();ctx.arc(ball.x,ball.y,CONFIG.BALL_RADIUS,0,Math.PI*2);ctx.strokeStyle='rgba(0,240,255,0.8)';ctx.lineWidth=1.5;ctx.stroke();
  }
  drawPaddle(CONFIG.PADDLE_MARGIN,state.p1.y,'#00f0ff','#003d4a');
  drawPaddle(W-CONFIG.PADDLE_MARGIN-CONFIG.PADDLE_W,state.p2.y,'#ff3e6c','#4a001e');
  if(gamePhase==='countdown'){
    const num=state.countdown;
    ctx.save();
    ctx.font=`900 ${Math.round(H*0.22)}px 'Orbitron',monospace`;
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillStyle=`rgba(255,255,255,${0.08+state.countdownTimer*0.12})`;
    ctx.fillText(num===0?'GO!':num,W/2,H/2);
    ctx.restore();
  }
}
function drawPaddle(x,y,color,bgColor){
  const pw=CONFIG.PADDLE_W,ph=CONFIG.PADDLE_H,r=6;
  ctx.fillStyle='rgba(0,0,0,0.3)';
  ctx.beginPath();ctx.roundRect(x+3,y+3,pw,ph,r);ctx.fill();
  const grd=ctx.createLinearGradient(x,y,x+pw,y);
  grd.addColorStop(0,bgColor);grd.addColorStop(1,color+'22');
  ctx.fillStyle=grd;ctx.beginPath();ctx.roundRect(x,y,pw,ph,r);ctx.fill();
  ctx.beginPath();ctx.roundRect(x,y,pw,ph,r);ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.stroke();
  ctx.beginPath();ctx.roundRect(x+2,y+2,3,ph-4,4);ctx.fillStyle=color+'44';ctx.fill();
}

let _fps=0,_frames=0,_last=performance.now();
function updateDebug(){
  _frames++;const n=performance.now();
  if(n-_last>=1000){_fps=(_frames*1000)/(n-_last);_frames=0;_last=n;}
  document.getElementById('debug').textContent=`FPS:${_fps.toFixed(0)}  Ball:${Math.round(state.ball.speed)}px/s`;
}

let lastT=performance.now();
function loop(now){
  requestAnimationFrame(loop);
  const dt=Math.min(now-lastT,100)/1000;lastT=now;
  if(!paused) update(dt);
  draw();updateDebug();
}
requestAnimationFrame(loop);

document.getElementById('pvpBtn').addEventListener('click',()=>{ensureAudio();gameMode='pvp';document.getElementById('menuScreen').classList.add('hidden');updateHUD();initMatch();});
document.getElementById('pvaiBtn').addEventListener('click',()=>{ensureAudio();gameMode='pvai';document.getElementById('menuScreen').classList.add('hidden');updateHUD();initMatch();});
document.getElementById('rematchBtn').addEventListener('click',()=>{document.getElementById('gameOverScreen').classList.add('hidden');updateHUD();initMatch();});
document.getElementById('menuBtn').addEventListener('click',()=>{document.getElementById('gameOverScreen').classList.add('hidden');document.getElementById('hud').classList.remove('visible');document.getElementById('menuScreen').classList.remove('hidden');gamePhase='menu';paused=false;});
document.querySelectorAll('.diff-btn').forEach(btn=>{
  btn.addEventListener('click',()=>{
    document.querySelectorAll('.diff-btn').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');difficulty=btn.dataset.diff;
  });
});