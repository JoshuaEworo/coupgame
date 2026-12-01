/* Coup bots. Shared by the browser (practice) and the server (online rooms).
   Bots only use public information: revealed cards plus their own hand.
   Sharp bots count revealed cards, bluff (less at big tables) and call bluffs; relaxed bots rarely do. */
function createBotBrain({getEngine,getLevel,randomInt}){
 return function botCommand(p){
  const E=getEngine(),f=E.phase,sharp=getLevel()==='sharp',has=r=>p.cards.some(c=>c.alive&&c.role===r),lives=x=>x.cards.filter(c=>c.alive).length,mine=lives(p);
  const rivals=E.living().filter(x=>x.id!==p.id),roll=pct=>randomInt(100)<pct;
  const threat=x=>lives(x)*3+x.coins/2+(x.coins>=7?3:0);
  const target=[...rivals].sort((a,b)=>threat(b)-threat(a))[0]?.id;
  const seen=r=>E.players.reduce((n,x)=>n+x.cards.filter(c=>c.role===r&&(!c.alive||x.id===p.id)).length,0);
  const canBluff=r=>seen(r)<3;
  // More rivals means more people who might call a bluff, so bluff less at big tables.
  const nerve=pct=>roll(Math.round(pct*Math.min(1,2/Math.max(1,rivals.length))));
  if(f.kind==='turn'){
   if(p.coins>=7)return {type:'action',action:'coup',target};
   if(p.coins>=3&&(has('Assassin')||(sharp?canBluff('Assassin')&&nerve(15):randomInt(12)===0))){
    const weak=rivals.filter(x=>lives(x)===1).sort((a,b)=>threat(b)-threat(a))[0];
    return {type:'action',action:'assassinate',target:sharp&&weak?weak.id:target};
   }
   if(has('Duke')||(sharp?canBluff('Duke')&&nerve(30):randomInt(5)===0))return {type:'action',action:'tax'};
   const rich=[...rivals].sort((a,b)=>b.coins-a.coins)[0];
   if(rich&&rich.coins>1&&(has('Captain')||(sharp&&canBluff('Captain')&&nerve(20))))return {type:'action',action:'steal',target:rich.id};
   if(has('Ambassador')&&(randomInt(4)===0||(sharp&&!has('Duke')&&!has('Assassin')&&!has('Captain')&&roll(50))))return {type:'action',action:'exchange'};
   return {type:'action',action:randomInt(3)?'income':'aid'};
  }
  if(f.kind==='prove'){let card=p.cards.find(c=>c.alive&&c.role===f.role);return card?{type:'prove',card:card.id}:{type:'concede'};}
  if(f.kind==='lose'){const val={Duke:5,Assassin:p.coins>=3?4:2,Captain:4,Ambassador:2,Contessa:3};let card=[...p.cards].filter(c=>c.alive).sort((a,b)=>val[a.role]-val[b.role])[0];return {type:'lose',card:card.id};}
  if(f.kind==='exchange'){const val={Duke:5,Assassin:4,Captain:4,Ambassador:2,Contessa:3};let opts=[...f.pool].sort((a,b)=>val[b.role]-val[a.role]);if(opts.length>2&&opts[0].role===opts[1].role){[opts[1],opts[2]]=[opts[2],opts[1]];}return {type:'exchange',cards:opts.slice(0,f.keep).map(c=>c.id)};}
  if(f.kind==='block'){
   const a=E.pending,role=a.action==='aid'?'Duke':a.action==='assassinate'?'Contessa':has('Captain')?'Captain':has('Ambassador')?'Ambassador':'Captain';
   if(has(role))return {type:'block',role};
   if(a.action==='assassinate'){if(canBluff('Contessa')&&roll(sharp?(mine===1?75:35):25))return {type:'block',role:'Contessa'};}
   else if(sharp&&a.action==='steal'&&p.coins>=2){const r=canBluff('Captain')?'Captain':'Ambassador';if(canBluff(r)&&nerve(25))return {type:'block',role:r};}
   else if(sharp&&a.action==='aid'&&canBluff('Duke')&&nerve(12))return {type:'block',role:'Duke'};
   return {type:'pass'};
  }
  if(f.kind==='claim'||f.kind==='blockClaim'){
   if(seen(f.role)>=3)return {type:'challenge'};
   if(!sharp)return {type:randomInt(16)===0?'challenge':'pass'};
   const a=E.pending,claimant=E.player(f.actor),targeted=f.kind==='claim'&&a.target===p.id;
   // Blocking is free when the bot holds the counter, so it waits for the block step.
   if(targeted&&((a.action==='assassinate'&&has('Contessa'))||(a.action==='steal'&&(has('Captain')||has('Ambassador')))))return {type:'pass'};
   let pct=[4,9,30][seen(f.role)];
   if(targeted)pct+=6;
   if(f.kind==='blockClaim'&&a.actor===p.id)pct+=10;
   if(lives(claimant)===1)pct+=6;
   if(mine===1)pct=Math.round(pct*.6);
   pct=Math.round(pct/(1+(E.eligible().length-1)*.35));
   // Facing an assassination on its last card with no Contessa, calling the bluff is its best chance.
   if(targeted&&a.action==='assassinate'&&mine===1)pct=Math.max(pct,55);
   return {type:roll(pct)?'challenge':'pass'};
  }
  return null;
 }
}
if(typeof module!=='undefined')module.exports={createBotBrain};
