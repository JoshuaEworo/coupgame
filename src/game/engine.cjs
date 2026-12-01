/* Coup engine: commands are authenticated by the transport before entering here. */
const ROLES=['Duke','Assassin','Captain','Ambassador','Contessa'];
const ACTIONS={income:{label:'Income',cost:0,gain:1},aid:{label:'Foreign aid',cost:0,gain:2},coup:{label:'Coup',cost:7,target:true},tax:{label:'Tax',role:'Duke',cost:0,gain:3},assassinate:{label:'Assassinate',role:'Assassin',cost:3,target:true},steal:{label:'Steal',role:'Captain',cost:0,target:true},exchange:{label:'Exchange',role:'Ambassador',cost:0}};
function uid(){const a=new Uint8Array(12);globalThis.crypto.getRandomValues(a);return Array.from(a,x=>x.toString(16).padStart(2,'0')).join('');}
function randomInt(n){let a=new Uint32Array(1),limit=4294967296-(4294967296%n);do{globalThis.crypto.getRandomValues(a);}while(a[0]>=limit);return a[0]%n;}
function shuffle(a){for(let i=a.length-1;i>0;i--){let j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;}
function cleanName(s){return String(s||'Player').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,22)||'Player';}
class CoupEngine{
 constructor(host){this.players=[host];this.phase={kind:'lobby',id:uid()};this.deck=[];this.log=[];this.pending=null;this.turn=host.id;this.round=0;this.winner=null;this.gameNo=0;this.events=[];}
 player(id){return this.players.find(p=>p.id===id);}
 alive(id){return !!this.player(id)?.cards?.some(c=>c.alive);}
 living(){return this.players.filter(p=>this.alive(p.id));}
 name(id){return this.player(id)?.name||'Player';}
 note(text,tone='normal'){this.log.push({id:uid(),text,tone});this.log=this.log.slice(-90);}
 emit(type,data={}){this.events??=[];this.events.push({id:uid(),type,...data});this.events=this.events.slice(-24);}
 moveCoins(from,to,amount){if(amount>0)this.emit('coins',{from,to,amount});}
 phaseTo(kind,data={}){this.phase={kind,id:uid(),...data};}
 add(p){if(this.phase.kind!=='lobby')throw Error('This game has already started.');if(this.players.length>=6)throw Error('This table is full.');this.players.push(p);this.note(p.name+' joined the table.');}
 start(){if(this.players.length<2)throw Error('You need at least two players.');if(this.players.some(p=>!p.bot&&!p.online))throw Error('Wait for everyone to reconnect, or remove disconnected players.');this.deck=shuffle(ROLES.flatMap(r=>[r,r,r]));this.players.forEach(p=>{p.coins=2;p.cards=[0,1].map(()=>({id:uid(),role:this.deck.pop(),alive:true}));});this.gameNo++;this.events=[];this.emit('deal',{players:this.players.map(p=>p.id)});this.pending=null;this.round=1;this.log=[];this.turn=this.players.some(p=>p.id===this.winner)?this.winner:this.players[0].id;this.winner=null;if(this.players.length===2)this.player(this.turn).coins=1;this.note('Cards dealt.','normal');this.phaseTo('turn',{actor:this.turn});}
 checkWinner(){if(this.phase.kind==='lobby')return false;let a=this.living();if(a.length<=1){this.restoreExchange();this.winner=a[0]?.id||null;this.phaseTo('over');this.pending=null;this.note(a.length?this.name(this.winner)+' controls the court.':'The court has fallen.','gold');return true;}return false;}
 finish(){if(this.checkWinner())return;let i=this.players.findIndex(p=>p.id===this.turn);do{i=(i+1)%this.players.length;}while(!this.alive(this.players[i].id));this.turn=this.players[i].id;this.round++;this.pending=null;this.phaseTo('turn',{actor:this.turn});}
 require(ok,msg){if(!ok)throw Error(msg);}
 command(id,c,phaseId){this.require(this.player(id),'Unknown player.');this.require(phaseId===this.phase.id,'The table moved on. Choose again.');const f=this.phase;const p=this.player(id);
 if(c.type==='start'){this.require(id===this.players[0].id&&f.kind==='lobby','Only the host can deal.');this.start();return;}
 this.require(this.alive(id),'You have been exiled.');
 if(c.type==='action'){
 this.require(f.kind==='turn'&&id===this.turn,'It is not your turn.');let a=ACTIONS[c.action];this.require(a,'Unknown action.');this.require(p.coins<10||c.action==='coup','At 10 coins, you must launch a coup.');this.require(p.coins>=a.cost,'You do not have enough coins.');if(a.target)this.require(c.target!==id&&this.alive(c.target),'Choose a living rival.');
 this.pending={actor:id,action:c.action,target:a.target?c.target:null,role:a.role||null};p.coins-=a.cost;this.moveCoins(id,'treasury',a.cost);this.emit('action',{actor:id,target:this.pending.target,action:c.action,role:a.role||null});if(c.action!=='income')this.note(p.name+' declared '+a.label+(a.target?' against '+this.name(c.target):'')+(a.role?' as '+a.role:'')+'.',a.role?'claim':'normal');
 if(c.action==='income'){p.coins++;this.moveCoins('treasury',id,1);this.note(p.name+' took 1 coin from the Treasury.','gold');this.finish();}else if(c.action==='coup'){this.lose(c.target,'A coup cannot be stopped.',{kind:'finish'});}else if(a.role){this.phaseTo('claim',{actor:id,role:a.role,passed:[]});}else this.offerBlock();return;
 }
 if(c.type==='pass'){
 this.require(['claim','block','blockClaim'].includes(f.kind),'There is nothing to pass.');let eligible=this.eligible();this.require(eligible.includes(id),'You cannot respond here.');if(!f.passed.includes(id))f.passed.push(id);if(eligible.every(x=>f.passed.includes(x))){if(f.kind==='claim')this.offerBlock();else if(f.kind==='block')this.resolve();else{this.note(this.name(f.actor)+' blocked '+ACTIONS[this.pending.action].label+'.');this.finish();}}return;
 }
 if(c.type==='challenge'){
 this.require(['claim','blockClaim'].includes(f.kind)&&this.eligible().includes(id)&&!f.passed.includes(id),'You cannot challenge now.');this.emit('challenge',{actor:id,target:f.actor});this.note(p.name+' challenged '+this.name(f.actor)+'.','danger');this.phaseTo('prove',{actor:f.actor,challenger:id,role:f.role,context:f.kind==='claim'?'action':'block'});return;
 }
 if(c.type==='block'){
 this.require(f.kind==='block'&&this.eligible().includes(id)&&!f.passed.includes(id),'You cannot block now.');let legal=this.pending.action==='aid'?['Duke']:this.pending.action==='steal'?['Captain','Ambassador']:['Contessa'];this.require(legal.includes(c.role),'That character cannot block this action.');this.emit('block',{actor:id,target:this.pending.actor,role:c.role});this.note(p.name+' claimed '+c.role+' to block '+ACTIONS[this.pending.action].label+'.','claim');this.phaseTo('blockClaim',{actor:id,role:c.role,passed:[]});return;
 }
 if(c.type==='prove'||c.type==='concede'){
 this.require(f.kind==='prove'&&f.actor===id,'You are not being challenged.');if(c.type==='prove'){
 let card=p.cards.find(x=>x.id===c.card&&x.alive&&x.role===f.role);this.require(card,'Select the claimed character to prove it.');if(f.context==='action')this.pending.proven=true;else this.pending.provenBlock={actor:id,role:f.role};this.emit('proof',{actor:id,role:f.role,card:card.id});this.deck.push(card.role);shuffle(this.deck);card.role=this.deck.pop();this.note(p.name+' proved '+f.role+' and draws a replacement.','gold');this.lose(f.challenger,'The challenge failed.',{kind:'challenge',context:f.context,truth:true});
 }else{this.note(p.name+' conceded the '+f.role+' claim.','danger');if(f.context==='action'&&this.pending.action==='assassinate'){p.coins+=3;this.moveCoins('treasury',id,3);this.note(p.name+' received the 3-coin assassination refund.','gold');}this.lose(id,'The claim was not proven.',{kind:'challenge',context:f.context,truth:false});}return;
 }
 if(c.type==='lose'){
 this.require(f.kind==='lose'&&f.actor===id,'You do not need to reveal a card.');let card=p.cards.find(x=>x.id===c.card&&x.alive);this.require(card,'Choose an unrevealed influence.');card.alive=false;this.emit('reveal',{actor:id,card:card.id,role:card.role});this.note(p.name+' lost '+card.role+'.','danger');if(!this.alive(id)){this.moveCoins(id,'treasury',p.coins);p.coins=0;this.note(p.name+' was exiled.','muted');}let after=f.after;if(!this.checkWinner())this.continue(after);return;
 }
 if(c.type==='exchange'){
 this.require(f.kind==='exchange'&&f.actor===id,'You are not exchanging cards.');this.require(Array.isArray(c.cards)&&c.cards.length===f.keep&&new Set(c.cards).size===f.keep&&c.cards.every(cid=>f.pool.some(x=>x.id===cid)),'Select exactly '+f.keep+' cards to keep.');let kept=f.pool.filter(x=>c.cards.includes(x.id));for(let card of p.cards.filter(x=>x.alive)){let next=kept.shift();card.role=next.role;}this.deck.push(...f.pool.filter(x=>!c.cards.includes(x.id)).map(x=>x.role));shuffle(this.deck);f.poolReturned=true;this.emit('exchange-return',{actor:id});this.note(p.name+' completed a private exchange.');this.finish();return;
 }
 throw Error('Unknown command.');
 }
 eligible(){let f=this.phase;if(f.kind==='claim'||f.kind==='blockClaim')return this.living().filter(p=>p.id!==f.actor).map(p=>p.id);if(f.kind==='block'){let a=this.pending;return this.living().filter(p=>p.id!==a.actor&&(a.action==='aid'||p.id===a.target)).map(p=>p.id);}return [];}
 offerBlock(){let a=this.pending;if(!a)return this.finish();if(['aid','steal','assassinate'].includes(a.action)&&(!a.target||this.alive(a.target))){this.phaseTo('block',{actor:a.actor,passed:[]});if(!this.eligible().length)this.resolve();}else this.resolve();}
 resolve(){let a=this.pending;if(!a)return this.finish();let p=this.player(a.actor),t=this.player(a.target);if(!this.alive(a.actor))return this.finish();if(a.action==='aid'){p.coins+=2;this.moveCoins('treasury',a.actor,2);this.note(p.name+' took 2 coins from the Treasury.','gold');}else if(a.action==='tax'){p.coins+=3;this.moveCoins('treasury',a.actor,3);this.note(p.name+' took 3 coins from the Treasury.','gold');}else if(a.action==='steal'&&this.alive(a.target)){let n=Math.min(2,t.coins);p.coins+=n;t.coins-=n;this.moveCoins(a.target,a.actor,n);this.note(p.name+' took '+n+' coin'+(n===1?'':'s')+' from '+t.name+'.','gold');}else if(a.action==='assassinate'&&this.alive(a.target)){this.lose(a.target,'The assassination succeeds.',{kind:'finish'});return;}else if(a.action==='exchange'){let mine=p.cards.filter(c=>c.alive).map(c=>({id:uid(),role:c.role}));let draws=[0,1].map(()=>({id:uid(),role:this.deck.pop()}));this.emit('exchange-draw',{actor:a.actor});this.phaseTo('exchange',{actor:a.actor,keep:mine.length,pool:shuffle([...mine,...draws])});return;}this.finish();}
 lose(id,reason,after){if(!this.alive(id))return this.continue(after);this.phaseTo('lose',{actor:id,reason,after});}
 continue(after){if(after.kind==='finish')this.finish();else if(after.kind==='challenge'){if(after.context==='action'){if(after.truth)this.offerBlock();else this.finish();}else{if(after.truth){this.note(this.name(this.pending.provenBlock?.actor)+' proved the block; '+ACTIONS[this.pending.action].label+' fails.');this.finish();}else this.resolve();}}}
 restoreExchange(){let f=this.phase;if(f.kind!=='exchange'||f.poolReturned)return;let extra=f.pool.map(c=>c.role);for(let c of this.player(f.actor).cards.filter(c=>c.alive)){let i=extra.indexOf(c.role);if(i>=0)extra.splice(i,1);}this.deck.push(...extra);shuffle(this.deck);f.poolReturned=true;}
 forfeit(id){const p=this.player(id);if(!p)return;if(this.phase.kind==='lobby'||this.phase.kind==='over'){this.players=this.players.filter(x=>x.id!==id);return;}if(!this.alive(id))return;const f=this.phase;if(f.kind==='exchange'&&f.actor===id)this.restoreExchange();p.cards.forEach(c=>c.alive=false);p.coins=0;this.note(p.name+' forfeits and is exiled.','danger');if(this.checkWinner())return;
 if(this.pending?.actor===id||this.turn===id){this.finish();return;}
 if(f.kind==='lose'&&f.actor===id){this.continue(f.after);return;}
 if(f.kind==='prove'){
 if(f.actor===id){if(f.context==='action')this.finish();else this.resolve();}
 else if(f.challenger===id){if(f.context==='action')this.offerBlock();else this.finish();}return;
 }
 if(['claim','block','blockClaim'].includes(f.kind)){
 if(f.kind==='blockClaim'&&f.actor===id){this.resolve();return;}
 if(this.eligible().every(x=>f.passed.includes(x))){if(f.kind==='claim')this.offerBlock();else if(f.kind==='block')this.resolve();else this.finish();}
 }
 }
 view(id){let f=this.phase;let phase={kind:f.kind,id:f.id,actor:f.actor,role:f.role,challenger:f.challenger,context:f.context,reason:f.reason,passed:f.passed||[],eligible:this.eligible()};if(f.kind==='exchange'&&f.actor===id){phase.pool=f.pool;phase.keep=f.keep;}return {players:this.players.map(p=>({id:p.id,name:p.name,bot:!!p.bot,online:!!p.online,coins:p.coins||0,cards:(p.cards||[]).map(c=>({id:c.id,alive:c.alive,role:p.id===id||!c.alive||f.kind==='over'?c.role:null}))})),phase,pending:this.pending,turn:this.turn,round:this.round,winner:this.winner,gameNo:this.gameNo,events:(this.events||[]).slice(),deckCount:this.deck.length,log:this.log};}
}
if(typeof module!=='undefined')module.exports={CoupEngine,ROLES,ACTIONS,uid,randomInt,shuffle,cleanName};
