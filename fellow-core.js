/* Fellow Day core: the saved choices and ticks, their gist sync, the day plan, the chimes and the reminders.
   One copy for the Home page (home.html), the Fellowship page (fellow.html) and the leave-by alerts on the EEG page.
   A page sets F.onChange (redraw) and F.onStatus(text, class) for the sync line. */
window.FellowCore=(()=>{
"use strict";
const F={onChange(){},onStatus(){}};
/* ---------- storage + sync ---------- */
const LS="fellowday.v1",FILE="fellowship-day.json",SYNCKEY="step3pacer.sync.v1";
const rd=(k,d)=>{try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}};
const wr=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}};
const DEF={att:"auto",site:{},place:{},same:"1",ready:"90",pre:"45",ticks:{},at:0};
const S=Object.assign({},DEF,rd(LS,{}));if(!S.v2){S.att="auto";S.v2=1}
const save=()=>{S.at=Date.now();wr(LS,S);schedulePush()};
const cfg=()=>rd(SYNCKEY,{})||{};
async function gh(path,opts){const c=cfg();const r=await fetch("https://api.github.com"+path,Object.assign({},opts,{headers:{"Authorization":"Bearer "+c.token,"Accept":"application/vnd.github+json"}}));if(!r.ok)throw new Error(r.status);return r.status===204?null:r.json()}
function merge(a,b){const n=(a.at||0)>=(b.at||0)?Object.assign({},b,a):Object.assign({},a,b);const t={};[a.ticks||{},b.ticks||{}].forEach(x=>Object.keys(x).forEach(k=>{t[k]=Array.from(new Set([...(t[k]||[]),...x[k]]))}));n.ticks=t;
 ["place","site"].forEach(f=>{n[f]=(a.at||0)>=(b.at||0)?Object.assign({},b[f]||{},a[f]||{}):Object.assign({},a[f]||{},b[f]||{})});n.at=Math.max(a.at||0,b.at||0);return n}
async function gistId(){const c=cfg();if(c.gistId)return c.gistId;const l=await gh("/gists?per_page=100");const f=(l||[]).find(g=>g.files&&(g.files[FILE]||g.files["step3-pacer-sessions.json"]));return f?f.id:null}
let busy=false;
async function pull(){const c=cfg();if(!c.token){F.onStatus("This device only","sync");return}
 if(busy)return;busy=true;try{const id=await gistId();if(!id){busy=false;return push()}const g=await gh("/gists/"+id);const f=g.files&&g.files[FILE];
  if(f){let t=f.content;if(f.truncated)t=await (await fetch(f.raw_url)).text();const r=JSON.parse(t);Object.assign(S,merge(S,r));wr(LS,S);F.onChange();if((S.at||0)>(r.at||0))schedulePush()}
  F.onStatus("Synced "+hm(new Date()),"sync ok")}catch(e){F.onStatus("Sync paused","sync bad")}busy=false}
let pt=null;function schedulePush(){clearTimeout(pt);pt=setTimeout(push,2000)}
async function push(){const c=cfg();if(!c.token)return;try{let id=await gistId();const body={files:{[FILE]:{content:JSON.stringify(S)}}};
 if(id)await gh("/gists/"+id,{method:"PATCH",body:JSON.stringify(body)});else{const g=await gh("/gists",{method:"POST",body:JSON.stringify(Object.assign({description:"Fellow Day (private)",public:false},body))});id=g.id}
 if(!c.gistId)wr(SYNCKEY,Object.assign({},cfg(),{gistId:id}));F.onStatus("Synced "+hm(new Date()),"sync ok")}catch(e){F.onStatus("Sync paused","sync bad")}}

/* ---------- time helpers ---------- */
const DN=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"],FULL=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const fmt=m=>{m=((m%1440)+1440)%1440;let h=Math.floor(m/60),mm=m%60,ap=h>=12?"PM":"AM";h=h%12||12;return h+":"+String(mm).padStart(2,"0")+" "+ap};
const hm=d=>fmt(d.getHours()*60+d.getMinutes());
const ymd=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const day0=()=>{const d=new Date();d.setHours(0,0,0,0);return d};
const ON0=new Date(2026,11,5);
const onWeekend=d=>{const s=new Date(d);s.setDate(d.getDate()-(d.getDay()===0?1:0));const w=Math.round((s-ON0)/864e5/7);return((w%2)+2)%2===0};
const pill=d=>Math.round(new Date(d.getFullYear(),d.getMonth(),d.getDate())/864e5)%2===0?"Fiber":"MiraLAX";
const firstWed=d=>d.getDay()===3&&d.getDate()<=7;

/* ---------- the plan ---------- */
const ATTS={lab:{n:"Dr. Labiner",r:480,e:600,tip:"Fastest rounds. Use the late morning for reports in 25-minute sprints."},
kaf:{n:"Dr. Kafka",r:480,e:720,tip:"Hardest week. Pre-round fully, read every overnight EEG before 8:00, keep each patient to 3 lines. Pack a 10-minute lunch."},
tor9:{n:"Dr. Torres",r:540,e:660,tip:"Starts later and teaches the most. Bring one question a day."},
tor8:{n:"Dr. Torres",r:510,e:660,tip:"Starts later and teaches the most. Bring one question a day."},
dem:{n:"Dr. Dempster",r:480,e:660,tip:"Best teacher. Ask Dr. Dempster to walk you through one tracing a day."}};
const CLINIC={2:"Dr. Torres",3:"Dr. Labiner",4:"Dr. Labiner",5:"Dr. Torres"};
const KIDS={1:["Amir: therapy 10:30–11:30 · your wife takes him"],2:["Daycare 8:00–3:00 · your wife"],3:["Daycare 8:00–3:00 · your wife"],4:["Amir: therapy 10:30–11:30 · your wife takes him"],5:["Daycare 8:00–3:00 · your wife"]};
/* EEG attending by week (Monday), from the 2026-2027 Resident Schedule, On Call tab, EEG Attending column */
const EEGW={"2026-11-30":"kaf","2026-12-07":"tor9","2026-12-14":"lab","2026-12-21":"tor9","2026-12-28":"tor9","2027-01-04":"lab","2027-01-11":"kaf","2027-01-18":"dem","2027-01-25":"lab","2027-02-01":"dem","2027-02-08":"tor9","2027-02-15":"kaf","2027-02-22":"tor9","2027-03-01":"kaf","2027-03-08":"dem","2027-03-15":"lab","2027-03-22":"kaf","2027-03-29":"dem","2027-04-05":"tor9","2027-04-12":"lab","2027-04-19":"dem","2027-04-26":"kaf","2027-05-03":"tor9","2027-05-10":"lab","2027-05-17":"dem","2027-05-24":"tor9","2027-05-31":"dem","2027-06-07":"kaf","2027-06-14":"tor9","2027-06-21":"kaf","2027-06-28":"tor9"};
/* residents on their EEG elective, by week (Monday), from the Schedule tab */
const RES={"2027-01-04":"Dr. Bains","2027-03-08":"Dr. Deatherage","2027-03-29":"Dr. Alsakka","2027-05-24":"Dr. Sidhu"};
const monday=d=>{const m=new Date(d);m.setDate(d.getDate()-((d.getDay()+6)%7));return ymd(m)};
const attOf=d=>S.att!=="auto"?S.att:(EEGW[monday(d)]||"lab");
const resOf=d=>RES[monday(d)]||"";
const it=(t,k,title,note,guess)=>({t,k,title,note:note||"",guess:!!guess});
const placeOf=d=>S.place[ymd(d)]||([2,3,4].includes(d.getDay())?"H":"R");
const siteOf=d=>S.site[ymd(d)]||"N";
const g=()=>+S.ready,pre=()=>+S.pre;
const workWake=()=>480-pre()-30-g();
function wakeFor(d){const w=d.getDay();if(w===0||w===6)return w===6&&!onWeekend(d)?540-g():480-g();
 if(S.same==="1")return workWake();
 return placeOf(d)==="H"?ATTS[attOf(d)].r-pre()-30-g():480-g()}
function morning(st,d,until){const a=[it(st,"home","Wake up + warm drink","Alarm across the room. Lights on. Warm water or tea."),
 it(st+5,"food","Small breakfast + vitamins","Sit down. Eating gets your bowels moving."),
 it(st+15,"home","Bathroom: 30 minutes, no rush","Protected time. Nobody rushes you."),
 it(st+45,"home","Shower and dress",Math.max(15,g()-65)+"-minute timer. Dress even on home days.")];
 const free=st+45+Math.max(15,g()-65)+5;if(until-free>=20)a.push(it(free,"family","Family morning","Breakfast time with the kids. Phone face down."));return a}
function night(d){const n=new Date(d);n.setDate(d.getDate()+1);const lo=Math.min(1380,wakeFor(n)+1440-450);
 return[it(lo-60,"home","Launch pad, 10 minutes","Clothes out, lunch packed, vitamins by your keys, bag at the door, phone charging across the room."),
 it(lo-15,"home",pill(d)+" + a full glass of water","Tonight is "+pill(d)+" night. Then teeth, then bed."),it(lo,"rest","Lights out","7.5 hours before the next wake-up.")]}
function build(d){
 const w=d.getDay(),a=ATTS[attOf(d)],W=wakeFor(d),L=[];let tip="";const rs=resOf(d);
 if(w===0||w===6){const on=onWeekend(d);
  if(on){L.push(...morning(W,d,480),it(480,"eeg","EEG reading from home","Open until 10 PM. Start now, finish early."),it(720,"food","Lunch with the family"),it(780,"family","Family time","No book this weekend. That's the plan, not skipping."));tip="On weekend: reading from home."}
  else if(w===6){L.push(...morning(W,d,540),it(540,"study","Libenson: start a new chapter","5 sprints of 25 minutes, 5-minute breaks. Long break after the third."),it(690,"family","Family day","The rest of the day is yours and theirs."));tip="Off weekend."}
  else{L.push(...morning(W,d,W+g()),it(W+g(),"family","Family day","Rest. No EEG, no book."));tip="Off weekend."}
  if(w===0)L.push(it(1215,"home","Sunday setup, 10 minutes","The app already knows this week's EEG attending from the residency schedule. Check clinic sites and hospital vs home mornings. Pack for Monday."));
  return{L:L.concat(night(d)),tip}}
 const H=placeOf(d)==="H",south=siteOf(d)==="S",clinic=w!==1;
 if(H){const Lv=a.r-pre()-30,leaveC=south?735:745,eat=Math.min(Math.max(south?700:710,a.e),clinic?leaveC-10:720),short=clinic&&a.e>=leaveC-35;tip=a.tip+(rs?" Resident with you this week: "+rs+". Have them pre-read 2 overnight EEGs and present to you before rounds. You check first, then the attending. Give them one short topic a day to teach back.":"");
  L.push(...morning(W,d,Lv-15),it(Lv-15,"eeg","Glance at the EMU list","5 minutes. Who came in overnight?"),it(Lv-5,"home","Door check","Badge, keys, phone, lunch."),
  it(Lv,"move","Leave home. Hard stop.","30 minutes: 15 drive, 10 parking, 5 walk."),
  it(Lv+30,"eeg","Arrive. Pre-round.","See your EMU patients, put orders in, read overnight EEGs, all before "+a.n+" comes in."+(rs?" "+rs+" pre-reads 2 EEGs with you.":"")),
  it(a.r,"eeg","EEG rounds with "+a.n,"Usually done by about "+fmt(a.e)+".",true));
  if(a.e<eat-20)L.push(it(a.e,"eeg","Reports: 25-minute sprints","Write each one right after you read it."));
  L.push(it(eat,"food",short?"Quick lunch, 10 minutes":"Eat lunch",short?"Late rounds. Eat what you packed. Don't skip it.":"Eat now, not in the car."));
  if(clinic)L.push(it(leaveC,"move","Leave for "+(south?"South":"North")+" Campus clinic",south?"20-minute drive.":"25 minutes: 10 drive, 10 parking, 5 walk."),
   it(780,"clinic","Clinic with "+(south&&w===2?"Dr. Kafka":CLINIC[w]),"Until 4:30 PM."),it(990,"clinic","Finish notes, then close the laptop","30 minutes.",true),it(1020,"move","Drive home","",true),it(1050,"family","Family time","Phone in the drawer. Dinner, play, baths, bedtime.",true));
  else L.push(it(840,"study","Libenson: finish the chapter","2:00–3:30. Three 25-minute sprints."),it(930,"move","Drive home","",true),it(960,"family","Family time","Phone in the drawer.",true));
 }else{
  L.push(...morning(W,d,480),it(480,"eeg","Remote EEG reading","Open until 10 PM, but start now. Report right after each read, 25/5 sprints."));
  if(w===5||clinic&&w!==1){L.push(it(700,"food","Eat lunch","Eat now, not in the car."),it(720,"home","Door check","Badge, keys, phone."),it(730,"move","Leave home for clinic","20-minute drive. Hard stop."),it(780,"clinic","Clinic with "+CLINIC[w],"Until 4:30 PM."),it(990,"clinic","Finish notes","30 minutes.",true),it(1020,"move","Drive home","",true),it(1050,"family","Family time","Phone in the drawer. Finish leftover EEGs after the kids sleep, by 10 PM.",true))}
  else L.push(it(720,"food","Lunch"),it(840,"study","Libenson: finish the chapter","2:00–3:30. Three 25-minute sprints."),it(930,"family","Family time","The whole afternoon and evening. Phone in the drawer."));
 }
 if([2,3,4].includes(w))L.push(it(1200,"study","Libenson: one section","25 minutes + 5 for one colour mnemonic and one Arabic line."));
 if(firstWed(d))tip=(tip?tip+" ":"")+"First Wednesday: children's clinic (CRRS) with Dr. Labiner, 8:30 to noon.";
 return{L:L.concat(night(d)),tip};
}

function plan(d){const p=build(d);p.L.sort((a,b)=>a.t-b.t);p.L.forEach((x,i)=>{x.id=x.t+":"+x.title.slice(0,12);x.end=i<p.L.length-1?p.L[i+1].t:x.t+30});return p}
function nowMin(){const n=new Date();return n.getHours()*60+n.getMinutes()+n.getSeconds()/60}
function pie(frac,k){const r=66,c=75,a=Math.max(0,Math.min(1,frac))*2*Math.PI,x=c+r*Math.sin(a),y=c-r*Math.cos(a),big=a>Math.PI?1:0;
 const path=frac>=.999?`<circle cx="${c}" cy="${c}" r="${r}" fill="var(--${k})"/>`:frac<=0?"":`<path d="M${c} ${c} L${c} ${c-r} A${r} ${r} 0 ${big} 1 ${x} ${y} Z" fill="var(--${k})"/>`;
 return `<svg class="pie" viewBox="0 0 150 150" role="img" aria-label="Time left in this block"><circle cx="${c}" cy="${c}" r="${r+6}" fill="none" stroke="var(--line)" stroke-width="6"/>${path}</svg>`}

/* ---------- sound, speech, reminders ---------- */
let ac=null;function chime(kind){try{ac=ac||new (window.AudioContext||window.webkitAudioContext)();const notes=kind==="done"?[660,880]:kind==="leave"?[523,659,784,1047,784,1047]:[523,659,784];
 notes.forEach((f,i)=>{const o=ac.createOscillator(),v=ac.createGain(),t=ac.currentTime+i*.18;o.type="triangle";o.frequency.value=f;v.gain.setValueAtTime(.0001,t);v.gain.exponentialRampToValueAtTime(.35,t+.02);v.gain.exponentialRampToValueAtTime(.0001,t+.5);o.connect(v).connect(ac.destination);o.start(t);o.stop(t+.55)});
 if(navigator.vibrate)navigator.vibrate(kind==="leave"?[400,150,400,150,800]:[200,100,200])}catch(e){}}
function maleVoice(){const v=speechSynthesis.getVoices().filter(x=>/^en/i.test(x.lang));return v.find(x=>/\bmale\b|daniel|david|alex|fred|aaron|guy|james|tom|arthur|george|rishi|oliver/i.test(x.name)&&!/female/i.test(x.name))||v[0]}
function say(text){try{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(text),v=maleVoice();if(v)u.voice=v;u.rate=.9;u.pitch=.85;speechSynthesis.speak(u)}catch(e){}}
function events(){const out=[],base=day0();for(let o=0;o<2;o++){const d=new Date(base);d.setDate(base.getDate()+o);plan(d).L.forEach(x=>{const at=d.getTime()+x.t*6e4;
 if(x.k==="move")out.push({at:at-10*6e4,title:"Leave in 10 minutes",body:x.title,tag:"pre10-"+o+x.id,important:true},{at:at-5*6e4,title:"Leave in 5 minutes",body:"Door check: badge, keys, phone, lunch.",tag:"pre5-"+o+x.id,important:true});
 out.push({at,title:x.title,body:x.note||"Fellow Day",tag:o+x.id,important:x.k==="move"||/Wake|Lights out/.test(x.title)})})}return out.filter(e=>e.at>Date.now())}
async function resched(){try{if(!("serviceWorker" in navigator)||Notification.permission!=="granted")return;const r=await navigator.serviceWorker.ready;const sw=r.active;if(!sw)return;
 if(document.hidden)sw.postMessage({type:"schedule",events:events(),url:location.href});else sw.postMessage({type:"cancel"})}catch(e){}}

/* in-page alerts while open: fire once per block start and pre-leave */
let fired=new Set(rd("fellowday.fired",[]));
function check(only){const now=Date.now();const base=day0();plan(base).L.forEach(x=>{const at=base.getTime()+x.t*6e4;
 [[at,x.k==="move"?"leave":"start",x.title],...(x.k==="move"?[[at-5*6e4,"leave","Leave in 5 minutes"]]:[])].forEach(([t,kind,label])=>{if(only&&kind!==only)return;const key=ymd(base)+label+t;
  if(now>=t&&now-t<90e3&&!fired.has(key)){fired.add(key);wr("fellowday.fired",[...fired].slice(-60));chime(kind);if(!document.hidden)say(label)}})})}

/* tick a block of a day (force = only ever on) and save */
function tick(d,id,force){const k=ymd(d),t=new Set(S.ticks[k]||[]);if(force)t.add(id);else t.has(id)?t.delete(id):t.add(id);S.ticks[k]=[...t];
 const keep=Object.keys(S.ticks).sort().slice(-21);S.ticks=Object.fromEntries(keep.map(x=>[x,S.ticks[x]]));save()}
/* the saved copy is the newest on this device: read it again after another page of the app (or another window) wrote it */
const reload=()=>{const r=rd(LS,null);if(r)Object.assign(S,r)};
window.addEventListener("storage",e=>{if(e.key===LS){reload();F.onChange()}});
window.addEventListener("pageshow",e=>{if(e.persisted){reload();F.onChange()}});
return Object.assign(F,{S,save,pull,rd,wr,DN,FULL,fmt,hm,ymd,day0,onWeekend,ATTS,KIDS,attOf,resOf,placeOf,siteOf,plan,nowMin,pie,chime,say,events,resched,check,tick,reload});
})();
