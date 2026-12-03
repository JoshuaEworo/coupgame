/* Sound design for Coup. Every sound is synthesised with the Web Audio API, so there are no
   audio files to download. All voices run through one small "room" (a soft reverb) and a
   limiter, so the game sounds like one table in one place and never clips.
   Each sound varies slightly in pitch and timing every time it plays, so repeats don't feel
   mechanical. Call sound(kind, ...args); it does nothing while sound is muted. */
const SFX=(()=>{
 let ctx=null,master,verb,noiseBuffer;
 const lastPlayed=new Map(),R=(a,b)=>a+Math.random()*(b-a);
 // Mix levels, set by measuring each sound: frequent sounds sit low, big moments land.
 const LEVEL={card:2,deal:1.1,coin:1.7,steal:3.2,assassinate:1.6,declare:1.2,challenge:1.7,proven:1.6,block:1.3,bluff:1.4,turn:1.1,shuffle:1.4};
 let level=1;

 function init(){
  if(ctx)return;
  ctx=new (window.AudioContext||window.webkitAudioContext)();
  const limiter=ctx.createDynamicsCompressor();
  limiter.threshold.value=-12;limiter.knee.value=8;limiter.ratio.value=6;limiter.attack.value=.002;limiter.release.value=.18;
  master=ctx.createGain();master.gain.value=.85;master.connect(limiter);limiter.connect(ctx.destination);
  // A short, dark room: decaying stereo noise, low-passed by smoothing.
  verb=ctx.createConvolver();
  const len=ctx.sampleRate*1.6,ir=ctx.createBuffer(2,len,ctx.sampleRate);
  for(let ch=0;ch<2;ch++){const d=ir.getChannelData(ch);let prev=0;for(let i=0;i<len;i++){prev=prev*.55+(Math.random()*2-1)*.45;d[i]=prev*Math.pow(1-i/len,3.2);}}
  verb.buffer=ir;
  const wet=ctx.createGain();wet.gain.value=.55;verb.connect(wet);wet.connect(master);
  noiseBuffer=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate);
  const n=noiseBuffer.getChannelData(0);for(let i=0;i<n.length;i++)n[i]=Math.random()*2-1;
 }

 // A voice's output: dry to the master, plus a send into the room.
 function bus(t,{gain=.2,send=.2,pan=0}={}){
  const g=ctx.createGain();let node=g;
  if(pan&&ctx.createStereoPanner){const p=ctx.createStereoPanner();p.pan.value=Math.max(-1,Math.min(1,pan));g.connect(p);node=p;}
  node.connect(master);
  if(send){const s=ctx.createGain();s.gain.value=send;node.connect(s);s.connect(verb);}
  g.gain.value=gain*level;return g;
 }
 function envelope(param,t,attack,peak,decay){
  param.setValueAtTime(.0001,t);param.linearRampToValueAtTime(peak,t+attack);param.exponentialRampToValueAtTime(.0001,t+attack+decay);
 }
 // Filtered noise: paper, felt, air, impacts.
 function noise(t,decay,{type='bandpass',freq=2000,freqEnd=null,q=1,gain=.3,attack=.002,send=.15,pan=0}={}){
  const src=ctx.createBufferSource(),f=ctx.createBiquadFilter(),env=ctx.createGain();
  src.buffer=noiseBuffer;f.type=type;f.Q.value=q;f.frequency.setValueAtTime(freq,t);
  if(freqEnd)f.frequency.exponentialRampToValueAtTime(freqEnd,t+attack+decay);
  envelope(env.gain,t,attack,1,decay);
  src.connect(f);f.connect(env);env.connect(bus(t,{gain,send,pan}));
  src.start(t,Math.random()*1.5,attack+decay+.05);
 }
 // A pitched voice, optionally gliding.
 function tone(t,freq,decay,{type='sine',freqEnd=null,gain=.2,attack=.004,send=.25,pan=0,filter=null}={}){
  const o=ctx.createOscillator(),env=ctx.createGain();
  o.type=type;o.frequency.setValueAtTime(freq,t);
  if(freqEnd)o.frequency.exponentialRampToValueAtTime(freqEnd,t+attack+decay);
  envelope(env.gain,t,attack,1,decay);
  let head=o;
  if(filter){const f=ctx.createBiquadFilter();f.type='lowpass';f.frequency.setValueAtTime(filter[0],t);if(filter[1])f.frequency.exponentialRampToValueAtTime(filter[1],t+attack+decay);f.Q.value=filter[2]||.7;o.connect(f);head=f;}
  head.connect(env);env.connect(bus(t,{gain,send,pan}));
  o.start(t);o.stop(t+attack+decay+.05);
 }
 // Struck metal: a few inharmonic partials that die away at different speeds.
 function metal(t,freq,{ratios=[1,2.32,4.25,6.63],gains=[1,.5,.28,.16],decay=.4,gain=.12,send=.25,pan=0}={}){
  ratios.forEach((r,i)=>tone(t,freq*r*R(.997,1.003),decay*Math.pow(.62,i),{gain:gain*gains[i],attack:.001,send,pan}));
 }
 // One coin-on-coin contact.
 function clink(t,f,strength,pan){
  noise(t,.007,{type:'bandpass',freq:R(4800,7000),q:.7,gain:.27*strength,attack:.0004,send:.02,pan}); // click
  noise(t,.025,{type:'bandpass',freq:R(950,1350),q:1.6,gain:.1*strength,attack:.0006,send:.02,pan});  // knock of the pile
  const modes=[1,1.47,2.09,2.56,3.07,3.81,4.49,5.27];
  modes.forEach((r,i)=>tone(t,f*r*R(.985,1.015),.11*Math.pow(.8,i)*strength+.02,{gain:.05*strength*Math.pow(.78,i),attack:.0006,send:.05,pan}));
  fm(t,f*1.93,{ratio:1.414,index:2.6,decay:.07*strength+.015,gain:.045*strength,pan});
 }
 // Frequency modulation: a quick, metallic, inharmonic clang.
 function fm(t,freq,{ratio=1.4,index=2,decay=.1,gain=.05,send=.05,pan=0}={}){
  const car=ctx.createOscillator(),mod=ctx.createOscillator(),depth=ctx.createGain(),env=ctx.createGain();
  car.frequency.value=freq;mod.frequency.value=freq*ratio;
  depth.gain.setValueAtTime(freq*ratio*index,t);depth.gain.exponentialRampToValueAtTime(1,t+decay);
  mod.connect(depth);depth.connect(car.frequency);
  envelope(env.gain,t,.0006,1,decay);
  car.connect(env);env.connect(bus(t,{gain,send,pan}));
  car.start(t);mod.start(t);car.stop(t+decay+.05);mod.stop(t+decay+.05);
 }
 // A soft bell for musical cues.
 function bell(t,freq,{gain=.1,decay=1.1,send=.45,pan=0}={}){
  tone(t,freq,decay,{gain,attack:.003,send,pan});
  tone(t,freq*2.005,decay*.5,{gain:gain*.32,attack:.002,send,pan});
  tone(t,freq*3.01,decay*.25,{gain:gain*.14,attack:.002,send,pan});
  tone(t,freq,decay*.35,{type:'triangle',gain:gain*.18,attack:.002,send:0,pan});
 }

 const S={
  // A card flicked off the deck and landing on felt.
  card(t,{pan=R(-.15,.15),soft=1}={}){
   noise(t,R(.06,.085),{freq:R(2600,3400),freqEnd:R(1100,1500),q:.8,gain:.3*soft,attack:.003,send:.1,pan});
   noise(t+.04,.05,{type:'lowpass',freq:R(700,1000),gain:.22*soft,attack:.001,send:.08,pan});
   tone(t+.04,R(150,180),.07,{freqEnd:85,gain:.07*soft,send:.03,pan});
  },
  deal(t,count=6){for(let i=0;i<Math.min(count,10);i++)S.card(t+i*R(.075,.1),{pan:(i%2?.35:-.35)*R(.5,1),soft:.85});},
  shuffle(t){for(let i=0;i<14;i++)noise(t+i*R(.018,.03),.025,{freq:R(3500,5200),q:1.2,gain:.12,attack:.001,send:.06,pan:R(-.3,.3)});S.card(t+.42,{soft:.7});},
  // Coins: metal landing on metal. A hard click, a dense and quickly damped ring (many
  // clashing modes plus FM grit, not clean sines, which is what made it sound like glass),
  // then a small rattle as the coin settles. Very little room echo.
  coin(t,count=1){
   for(let i=0;i<Math.max(1,Math.min(count,3));i++){
    const at=t+i*.065,f=R(1750,2150),pan=R(-.2,.2);
    clink(at,f,1,pan);
    clink(at+R(.016,.026),f*R(1.03,1.08),.38,pan);   // settles: chk-
    if(Math.random()<.7)clink(at+R(.042,.06),f*R(.96,1.02),.16,pan); // -ink
   }
  },
  // Your move: a warm two-note chime.  // Your move: a warm two-note chime.
  turn(t){bell(t,659.25,{gain:.09,decay:1});bell(t+.11,987.77,{gain:.075,decay:1.2});},
  // Someone declares an action: a card slapped onto the felt.
  declare(t,{pan=0}={}){
   noise(t,.05,{type:'lowpass',freq:2200,freqEnd:450,gain:.28,attack:.001,send:.12,pan});
   tone(t,R(105,120),.13,{freqEnd:68,gain:.16,send:.05,pan});
  },
  // Steal: a quick swipe across the table.
  steal(t){noise(t,.16,{freq:900,freqEnd:3600,q:2.5,gain:.16,attack:.04,send:.15,pan:-.2});},
  // Assassinate: a blade drawn.
  assassinate(t){
   noise(t,.2,{freq:1400,freqEnd:7000,q:5,gain:.16,attack:.05,send:.2});
   metal(t+.17,1950,{ratios:[1,2.76,5.4],gains:[1,.45,.2],decay:.55,gain:.05,send:.35});
  },
  // Coup: the heaviest hit in the game.
  coup(t){
   tone(t,92,.85,{freqEnd:30,gain:.5,attack:.003,send:.35});
   noise(t,.55,{type:'lowpass',freq:2400,freqEnd:180,gain:.38,attack:.002,send:.45});
   noise(t,.06,{type:'highpass',freq:2500,gain:.2,attack:.001,send:.2});
   tone(t+.02,46,1.1,{gain:.18,attack:.02,send:.2});
  },
  // Challenge: a sharp hit, then a short rise of tension.
  challenge(t){
   noise(t,.1,{freq:1300,q:.7,gain:.32,attack:.001,send:.25});
   tone(t,110,.18,{freqEnd:70,gain:.22,send:.1});
   [98,103.8,146.8].forEach((f,i)=>tone(t+.03,f,.75,{type:'sawtooth',gain:.045,attack:.22,send:.35,filter:[260,1500,3],pan:i===1?.3:-.3}));
  },
  // Block: a shield taking the blow.
  block(t){
   tone(t,88,.28,{freqEnd:52,gain:.32,send:.15});
   noise(t,.13,{type:'lowpass',freq:700,gain:.24,attack:.001,send:.15});
   metal(t+.005,520,{ratios:[1,2.71,5.13],gains:[1,.45,.2],decay:.5,gain:.06,send:.35});
  },
  // Proven: the card really was there.
  proven(t){[783.99,1046.5,1318.51,1567.98].forEach((f,i)=>bell(t+i*.07,f,{gain:.07-i*.008,decay:.9,pan:-.3+i*.2}));},
  // Bluff caught: a deflating two-note fall.
  bluff(t){
   noise(t,.08,{freq:1100,q:.6,gain:.2,attack:.001,send:.2});
   tone(t+.02,415.3,.22,{type:'triangle',freqEnd:392,gain:.13,send:.3,filter:[2400]});
   tone(t+.22,311.13,.5,{type:'triangle',freqEnd:277.18,gain:.13,send:.35,filter:[2000,900]});
  },
  // A card is lost: it flips face up with a low thud.
  lose(t,{mine=false}={}){
   S.card(t,{soft:.8});
   tone(t+.05,mine?118:132,mine?.55:.4,{freqEnd:mine?40:52,gain:mine?.42:.3,send:.25});
   noise(t+.05,.28,{type:'lowpass',freq:420,gain:.18,attack:.003,send:.2});
  },
  // Exiled: out of the game.
  exiled(t,{mine=false}={}){
   S.lose(t,{mine});
   tone(t+.1,55,1.5,{gain:.16,attack:.04,send:.4});
   [220,233.08].forEach((f,i)=>bell(t+.12+i*.04,f,{gain:.05,decay:1.6,pan:i?.25:-.25}));
  },
  // Victory: a rising fanfare of bells with a little shimmer.
  win(t){
   [[523.25,659.25,783.99],[587.33,739.99,880],[659.25,830.61,987.77,1318.51]].forEach((chord,i)=>chord.forEach((f,j)=>bell(t+i*.16+j*.012,f,{gain:.065,decay:i===2?1.8:.7,pan:(j-1)*.3})));
   noise(t+.3,1.2,{type:'highpass',freq:7500,gain:.05,attack:.4,send:.5});
  },
  // Defeat: a quiet falling phrase.
  defeat(t){[392,349.23,311.13].forEach((f,i)=>bell(t+i*.22,f,{gain:.07,decay:i===2?1.8:.8}));},
  // Small interface tick.
  tick(t){noise(t,.012,{type:'highpass',freq:3800,gain:.09,attack:.0005,send:0});}
 };

 return {play(kind,...args){
  if(!soundOn)return;
  try{
   init();if(ctx.state==='suspended')ctx.resume().catch(()=>{});
   const now=performance.now();
   // Several events can arrive in one update; don't let the same sound pile up.
   if(kind!=='coin'&&now-(lastPlayed.get(kind)||0)<45)return;
   lastPlayed.set(kind,now);
   // Any argument may carry {delay} in seconds, e.g. to land a clink as a coin arrives.
   const delay=args.find(x=>x&&typeof x==='object'&&'delay' in x)?.delay||0;
   level=LEVEL[kind]||1;
   (S[kind]||S.card)(ctx.currentTime+.01+delay,...args);
   level=1;
  }catch{}
 }};
})();
function sound(kind='card',...args){SFX.play(kind,...args);}
