import {existsSync,readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {fsrs,createEmptyCard,Rating} from '../vendor/ts-fsrs/index.mjs';
import {requireBook,wordsAtDifficulty,WORD_DIFFICULTIES,allBookWords,IELTS_BOOK_ID,IELTS_UNITS,IELTS_UNIT_COUNT} from './wordbooks.mjs';
import {ANSWER_MODES,isChoice} from './choice-questions.mjs';
import {LEARN_MODES,learnModeOf,stagesForLearnMode,RECALL_PASSES,MAX_RETRIES} from './study-mission.mjs';

const scheduler=fsrs({enable_fuzz:false,enable_short_term:true,request_retention:0.9,maximum_interval:365});
const DAY=86400000;
export const MAX_BATCH=200,MAX_GOAL=2000;
export const reviewDelay=(due,now)=>{
  const minutes=Math.ceil((new Date(due)-now)/60000);
  return minutes<=0?'现在复习':minutes<60?`${minutes} 分钟后`:minutes<1440?`${Math.ceil(minutes/60)} 小时后`:`${Math.ceil(minutes/1440)} 天后`;
};
const retention=(card,now)=>card?.stability>0&&card.last_review?scheduler.forgetting_curve(Math.max(0,(now-new Date(card.last_review))/DAY),card.stability):null;
export const SOURCES={new:'未学新词',due:'到期复习',wrong:'错词巩固',saved:'我的收藏',all:'全部词汇'};
export const localDay=date=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
const validPos=new Set(['all','noun','verb','adjective']);
const matchesPos=(w,pos)=>pos==='all'||({noun:/(^|[\s;；])n\./i,verb:/(^|[\s;；])v[ti]?\./i,adjective:/(^|[\s;；])(?:a|adj)\./i}[pos]?.test(w.meaning));
const cleanCard=card=>({...card,due:new Date(card.due),...(card.last_review?{last_review:new Date(card.last_review)}:{})});
// 原书按逻辑词群排（order）；其他词书没有 order，沿用词频排序。
const wordRank=w=>Number.isFinite(w.order)?w.order:w.frequency;

export class StudyPlanner {
  constructor(path=null,now=()=>new Date()){
    this.path=path;this.now=now;this.cache=null;this.memoryCache=null;this.dailyCache=null;
    this.revision=0;this.selectionCache=new Map();this.selectionEpoch='';this.selectionProfile=null;
    this.data={version:1,settings:{source:'new',pos:'all',chapter:0,batch:10,goal:20,recall:false,planMode:'daily',answerMode:'spelling',difficulty:'all',learnMode:'bbdc'},cards:{},days:{},evidence:{}};
    if(path&&existsSync(path)){
      const stored=JSON.parse(readFileSync(path,'utf8'));
      if(stored.version!==1||!stored.cards||!stored.days)throw Error('学习计划文件无法识别，请保留备份后检查。');
      this.data={...this.data,...stored,settings:{...this.data.settings,...stored.settings}};
    }
  }
  save(){
    this.revision++;this.selectionCache.clear();
    this.cache=null;this.memoryCache=null;this.dailyCache=null;
    if(!this.path)return;
    mkdirSync(dirname(this.path),{recursive:true});
    writeFileSync(this.path+'.tmp',JSON.stringify(this.data));renameSync(this.path+'.tmp',this.path);
  }
  configure(p,profile){
    const s={...this.data.settings};
    if(p.answerMode!==undefined){if(!Object.hasOwn(ANSWER_MODES,p.answerMode))throw Error('请选择拼写、选词义或选单词。');s.answerMode=p.answerMode;}
    if(p.mobileAnswerMode!==undefined){
      if(!['choose_meaning','choose_word'].includes(p.mobileAnswerMode))throw Error('请选择看词选意或看意选词。');
      s.mobileAnswerMode=p.mobileAnswerMode;
    }
    if(p.planMode!==undefined){if(!['daily','custom'].includes(p.planMode))throw Error('请选择今日计划或自主练习。');s.planMode=p.planMode;}
    if(p.learnMode!==undefined){if(!Object.hasOwn(LEARN_MODES,p.learnMode))throw Error('请选择有效的学习模式。');s.learnMode=p.learnMode;}
    if(p.selectedBook!==undefined){requireBook(p.selectedBook,profile);s.selectedBook=p.selectedBook;}
    if(p.difficulty!==undefined){
      if(!Object.hasOwn(WORD_DIFFICULTIES,p.difficulty))throw Error('请选择有效的词汇难度。');
      s.difficulty=p.difficulty;s.chapter=0;
    }
    if(p.source!==undefined){if(!Object.hasOwn(SOURCES,p.source))throw Error('未知学习范围。');s.source=p.source;s.chapter=0;}
    if(p.pos!==undefined){if(!validPos.has(p.pos))throw Error('未知词性。');s.pos=p.pos;s.chapter=0;}
    if(p.chapter!==undefined)s.chapter=Math.max(0,Math.floor(Number(p.chapter)||0));
    for(const [key,max] of [['batch',MAX_BATCH],['goal',MAX_GOAL]])if(p[key]!==undefined){
      const n=Number(p[key]);
      if(!Number.isInteger(n)||n<1||n>max)throw Error(`请填写 1 至 ${max} 之间的整数。`);
      s[key]=n;
    }
    if(p.recall!==undefined)s.recall=!!p.recall;
    this.data.settings=s;this.save();
  }
  // Merge records when an old custom-book word id is unified with a built-in word id.
  remapWordIds(aliases){
    if(!aliases?.size)return false;
    let changed=false;
    for(const [from,to] of aliases){
      if(from===to)continue;
      const cards=this.data.cards,evidence=this.data.evidence;
      if(Object.hasOwn(cards,from)){
        const a=cards[from],b=cards[to];
        if(!b||(a.stability??0)>(b.stability??0))cards[to]=a;
        delete cards[from];changed=true;
      }
      if(Object.hasOwn(evidence,from)){
        const a=evidence[from],b=evidence[to];
        if(!b)evidence[to]=a;
        else{
          const history=[...(a.history??[]),...(b.history??[])].sort((x,y)=>new Date(x.at)-new Date(y.at)).slice(-64);
          const lastRecognition=[a.lastRecognition,b.lastRecognition].filter(Boolean).sort().pop();
          evidence[to]={...b,independent:(a.independent??0)+(b.independent??0),spaced:(a.spaced??0)+(b.spaced??0),
            recognized:(a.recognized??0)+(b.recognized??0),...(lastRecognition?{lastRecognition}:{}),
            recallDays:[...new Set([...(a.recallDays??[]),...(b.recallDays??[])])],history,unresolved:!!(a.unresolved||b.unresolved)};
        }
        delete evidence[from];changed=true;
      }
    }
    for(const day of Object.values(this.data.days)){
      for(const field of ['words','recalled','reviewed','practiceRecalled'])if(Array.isArray(day[field])){
        const mapped=[...new Set(day[field].map(id=>aliases.get(id)??id))];
        if(mapped.length!==day[field].length||mapped.some((id,i)=>id!==day[field][i])){day[field]=mapped;changed=true;}
      }
    }
    if(changed)this.save();
    return changed;
  }
  day(date=this.now()){
    const key=localDay(date);
    return this.data.days[key]??{words:[],attempts:0,correct:0,checked:false,goal:this.data.settings.goal};
  }
  dayStatus(){
    const now=this.now(),today=localDay(now),d=this.day(now),goal=d.checked?d.goal:this.data.settings.goal;
    let streak=0,cursor=new Date(now);
    if(!d.checked)cursor.setDate(cursor.getDate()-1);
    for(let i=0;i<5000;i++){
      if(!this.data.days[localDay(cursor)]?.checked)break;
      streak++;cursor.setDate(cursor.getDate()-1);
    }
    const week=[];
    for(let i=6;i>=0;i--){const date=new Date(now);date.setDate(date.getDate()-i);const key=localDay(date);week.push({date:key,count:this.data.days[key]?.words.length??0,checked:!!this.data.days[key]?.checked});}
    return {date:today,count:d.words.length,practiceRecallCount:d.practiceRecalled?.length??0,recallCount:d.recalled?.length??0,reviewCount:d.reviewed?.length??0,goal,checked:d.checked,ready:d.words.length>=goal,streak,totalDays:Object.values(this.data.days).filter(x=>x.checked).length,accuracy:d.attempts?Math.round(d.correct/d.attempts*100):0,week};
  }
  checkIn(){
    const status=this.dayStatus();if(status.checked)return status;
    if(!status.ready)throw Error(`今天还需完成 ${status.goal-status.count} 个不同单词。`);
    const key=localDay(this.now());this.data.days[key]={...this.day(),checked:true,goal:status.goal};this.save();return this.dayStatus();
  }
  record(word,correct,assisted,context={}){
    const now=this.now(),key=localDay(now),d=this.day(now);
    d.attempts++;if(correct){d.correct++;if(!d.words.includes(word.id))d.words.push(word.id);}
    this.data.days[key]=d;
    const previous=this.data.cards[word.id];
    const evidence=this.data.evidence[word.id]??{independent:0,spaced:0,recallDays:[],history:[],unresolved:false};
    const sameAttempt=!!context.attempt&&evidence.attempt===context.attempt;
    const elapsed=previous?now-new Date(previous.last_review):Infinity;
    const due=!previous||new Date(previous.due)<=now;
    const choice=isChoice(context.answerMode),recognized=choice&&correct&&!assisted;
    const independent=correct&&!assisted&&!choice;
    if(independent){d.practiceRecalled??=[];if(!d.practiceRecalled.includes(word.id))d.practiceRecalled.push(word.id);}
    const rating=!correct||(assisted&&context.recall)?Rating.Again:choice||assisted?Rating.Hard:Rating.Good;
    // Copying cannot postpone a mature card; rapid corrections/retries are one review.
    const accepted=!sameAttempt&&(!previous||(rating===Rating.Again&&(previous.lastRating!==Rating.Again||elapsed>=60000))||((independent||recognized)&&due&&elapsed>=60000));
    if(accepted){
      const card=previous?cleanCard(previous):createEmptyCard(now);
      const next=scheduler.repeat(card,now)[rating].card;
      this.data.cards[word.id]={...next,lastRating:rating,word:word.word};
      evidence.history.push({at:now.toISOString(),rating,independent,before:retention(previous,now),due:next.due});
      evidence.history=evidence.history.slice(-64);
      if(recognized){evidence.recognized=(evidence.recognized??0)+1;evidence.lastRecognition=now.toISOString();}
      if(independent){
        evidence.independent++;
        if(previous){evidence.spaced++;d.reviewed??=[];if(!d.reviewed.includes(word.id))d.reviewed.push(word.id);}
        if(!evidence.recallDays.includes(key))evidence.recallDays.push(key);
        evidence.unresolved=false;
        d.recalled??=[];if(!d.recalled.includes(word.id))d.recalled.push(word.id);
      }
    }
    if(!correct||(assisted&&context.recall))evidence.unresolved=true;
    if(context.attempt)evidence.attempt=context.attempt;
    this.data.evidence[word.id]=evidence;
    this.save();
    const card=this.data.cards[word.id];
    return {wordId:word.id,word:word.word,meaning:word.meaning,phonetic:word.phonetic??'',correct,independent,recognized,accepted,
      kind:!correct?'wrong':recognized?'recognition':context.corrected?'corrected':independent?'recall':context.recall?'hinted':'copy',due:card.due,reviewIn:reviewDelay(card.due,now),
      message:choice?(correct?'辨认正确；还可用拼写检验记忆。':'看清正确答案，稍后再练这个词。'):!correct?'校对拼写后再试；稍后还会安排回忆。':!independent?'拼写正确；还需遮住答案独立回忆。':accepted?'独立回忆成功，复习时间已更新。':'本次拼写正确；原复习时间保留。'};
  }
  selection(book,profile,overrides={}){
    const now=this.now(),s={...this.data.settings,...overrides};
    const epoch=Math.floor(now.getTime()/1000);
    if(this.selectionEpoch!==epoch||this.selectionProfile!==profile){this.selectionCache.clear();this.selectionEpoch=epoch;this.selectionProfile=profile;}
    const key=JSON.stringify([book,s]);
    if(this.selectionCache.has(key))return this.selectionCache.get(key);
    const saved=new Set(profile.notebook?.saved??[]),cards=this.data.cards;
    const base=wordsAtDifficulty(book,profile,s.difficulty).filter(w=>matchesPos(w,s.pos));
    const seen=w=>!!cards[w.id]||!!profile.words[w.id];
    const due=w=>seen(w)&&new Date(cards[w.id]?.due??profile.words[w.id]?.due??0).getTime()<=now.getTime();
    const wrong=w=>this.data.evidence[w.id]?.unresolved||cards[w.id]?.lastRating===Rating.Again||(!cards[w.id]&&(profile.words[w.id]?.attempts??0)>(profile.words[w.id]?.correct??0)&&(profile.words[w.id]?.streak??0)<3);
    const rules={new:w=>!seen(w),due,wrong,saved:w=>saved.has(w.id),all:()=>true};
    const counts=Object.fromEntries(Object.entries(rules).map(([k,fn])=>[k,base.filter(fn).length]));
    const rows=base.filter(rules[s.source]).sort((a,b)=>s.source==='due'?(new Date(cards[a.id]?.due??profile.words[a.id]?.due??0)-new Date(cards[b.id]?.due??profile.words[b.id]?.due??0))||wordRank(a)-wordRank(b):wordRank(a)-wordRank(b)||a.word.localeCompare(b.word));
    let chapters,chapter,range,unit=null;
    if(book===IELTS_BOOK_ID&&!s.wholeBook){
      // 雅思真经 22 个单元即原书 22 个主题章节：边界取章节的 from/to，章内保持逻辑词群顺序（order），难度/词性/来源只在章内筛选。
      const full=allBookWords(book,profile);
      chapters=IELTS_UNIT_COUNT;chapter=Math.min(Math.max(0,Math.floor(Number(s.chapter)||0)),chapters-1);
      const {from,to,name}=IELTS_UNITS[chapter],ids=new Set(full.slice(from,to).map(w=>w.id));
      range=rows.filter(w=>ids.has(w.id));
      unit={index:chapter,name,count:chapters,from,to,size:to-from};
    }else{
      const chunk=Math.max(100,s.batch);chapters=Math.max(1,Math.ceil(rows.length/chunk));chapter=Math.min(Math.max(0,Math.floor(Number(s.chapter)||0)),chapters-1);
      range=rows.slice(chapter*chunk,(chapter+1)*chunk);
    }
    const pool=range.slice(0,s.batch);
    const recallRequired=['due','wrong'].includes(s.source);
    const value={settings:{...s,chapter,recall:recallRequired||s.recall},recallRequired,counts,chapters,unit,available:unit?range.length:rows.length,rangeCount:range.length,pool,preview:pool.map(w=>({id:w.id,word:w.word,meaning:w.meaning,phonetic:w.phonetic??''})),sourceLabel:SOURCES[s.source]};
    if(this.selectionCache.size>=24)this.selectionCache.clear();
    this.selectionCache.set(key,value);return value;
  }
  dailySelection(book,profile){
    const ielts=book===IELTS_BOOK_ID;
    if(ielts){
      // 当前单元的新词学完后自动进入下一个单元，避免停在一个没有新词的单元里。
      let unit=Math.min(Math.max(0,Math.floor(Number(this.data.settings.chapter)||0)),IELTS_UNIT_COUNT-1);
      let probe=this.selection(book,profile,{source:'new',pos:'all',chapter:unit,recall:false});
      while(!probe.available&&unit<IELTS_UNIT_COUNT-1){unit++;probe=this.selection(book,profile,{source:'new',pos:'all',chapter:unit,recall:false});}
      if(unit!==this.data.settings.chapter)this.configure({chapter:unit},profile);
    }
    const key=JSON.stringify([book,this.data.settings,Math.floor(this.now().getTime()/1000)]);
    if(this.dailyCache?.key===key&&this.dailyCache.profile===profile)return this.dailyCache.value;
    const today=this.dayStatus(),remaining=Math.max(0,today.goal-today.count);
    // 分组：dailySelection 每次只安排一组，大小取 settings.batch（轻量页默认 20，可调），且不超过当天剩余目标。
    // 学完一组（先建立印象，再遮住回忆同一组词）回首页，再开下一组，直到当天目标达成可打卡。
    const batch=Math.max(1,Number(this.data.settings.batch)||1);
    const group=Math.max(1,Math.min(remaining||batch,batch));
    const due=this.selection(book,profile,ielts?{source:'due',pos:'all',chapter:0,recall:true,wholeBook:true}:{source:'due',pos:'all',chapter:0,recall:true});
    const fresh=this.selection(book,profile,{source:'new',pos:'all',chapter:ielts?this.data.settings.chapter:0,recall:false});
    let action='done',pool=[],recall=false,title='今日计划已完成',detail='当前没有到期词。下次到期再来复习，也可以进入自主练习。';
    // 雅思真经按单元排期：当天还没学满新词时先用当前单元（必要时接下一单元）新词凑满这一组，到期复习放在打卡后或新词不足时进行。
    const preferFresh=ielts&&remaining>0&&fresh.available>0;
    if(today.ready&&!today.checked){action='checkin';title='完成今日打卡';detail='今日总目标已达到。打卡后，仍可继续复习到期词。';}
    else if(!preferFresh&&due.available){action='review';pool=due.pool.slice(0,batch);recall=true;title='先复习到期词';detail=`本组 ${pool.length} 词：按到期时间从早到晚安排；根据中文独立拼写，提示后会穿插复测；学完一组回首页再开下一组。`;}
    else if(remaining&&fresh.available){
      action='learn';pool=fresh.pool.slice(0,group);title='学习一组新词';
      const lm=learnModeOf(this.data.settings.learnMode);
      detail=lm==='two'
        ?`本组 ${pool.length} 词：两遍过，每个词连过两关——先建立印象（看词义、听读音并拼写），再遮住英文看中文拼写（遮住回忆）。两关都过就学完这个词，不再额外加轮。学完一组回首页再开下一组。`
        :lm==='intense'
          ?`本组 ${pool.length} 词：强化多轮——先整组建立印象，再遮住回忆、再认回忆；遮住回忆和再认回忆都要独立拼对，答对后隔两个词再考一次，组内独立回忆通过 ${RECALL_PASSES} 轮才算过关（看答案/改对的词会再安排复测，最多 ${MAX_RETRIES} 次）。学完一组回首页再开下一组。`
          :`本组 ${pool.length} 词：不背单词式三关，每个词连过三关、每关都要拼写——① 建立印象（看词义、听读音并拼写）→ ② 遮住回忆（看中文写英文）→ ③ 无提示拼写（只给中文释义）。三关过完即学完本词，进入复习队列，不再加轮。学完一组回首页再开下一组。`;
      // 当前单元剩余新词不够一组时，用下一个单元的新词补齐这一组，避免停在小半组。
      if(ielts&&pool.length<group&&fresh.pool.length>=fresh.available){
        let next=this.data.settings.chapter+1;
        while(pool.length<group&&next<IELTS_UNIT_COUNT){
          const more=this.selection(book,profile,{source:'new',pos:'all',chapter:next,recall:false});
          if(more.available)pool=pool.concat(more.pool.slice(0,group-pool.length));
          next++;
        }
      }
    }
    else if(due.available){action='review';pool=due.pool.slice(0,batch);recall=true;title='先复习到期词';detail=`本组 ${pool.length} 词：按到期时间从早到晚安排；根据中文独立拼写，提示后会穿插复测；学完一组回首页再开下一组。`;}
    else if(remaining){action='empty';title='当前范围暂无新词';detail='当前范围没有新词或到期词。可以切换难度、换一本词书，或自主练习已学内容。';}
    if(isChoice(this.data.settings.answerMode)&&pool.length)detail='四选一辨认词义，答后查看解析；错题会穿插重练，辨认不计入独立拼写掌握。';
    const learnMode=learnModeOf(this.data.settings.learnMode);
    const value={action,title,detail,book,remaining,due:due.available,newAvailable:fresh.available,recall,pool,
      preview:pool.map(({id,word,meaning,phonetic=''})=>({id,word,meaning,phonetic})),
      count:pool.length,steps:pool.length*stagesForLearnMode(learnMode,recall,isChoice(this.data.settings.answerMode)),settings:{source:recall?'due':'new',recall,answerMode:this.data.settings.answerMode,difficulty:this.data.settings.difficulty,learnMode},sourceLabel:recall?'今日到期复习':'今日新词'};
    this.dailyCache={key,profile,value};return value;
  }
  summary(book,profile){const {pool:dailyPool,...daily}=this.dailySelection(book,profile);const {pool,...value}=this.selection(book,profile);return {...value,daily,today:this.dayStatus(),scheduler:'FSRS 6 / ts-fsrs 5.2.3'};}
  wordStatus(w,profile,now=this.now()){
    const card=this.data.cards[w.id],e=this.data.evidence[w.id],due=card?.due??profile.words[w.id]?.due??0;
    const stable=(e?.recallDays.length??0)>=3&&(card?.scheduled_days??0)>=7&&card?.lastRating===Rating.Good&&!e?.unresolved&&new Date(due)>now;
    const date=new Date(due),dueAt=card?`${String(date.getMonth()+1).padStart(2,'0')}/${String(date.getDate()).padStart(2,'0')} ${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`:'待安排';
    return {id:w.id,word:w.word,meaning:w.meaning,phonetic:w.phonetic??'',due,dueAt,reviewIn:reviewDelay(due,now),overdue:new Date(due)<=now,stable,
      status:e?.unresolved?'需重学':stable?'较稳定':(e?.independent??0)>0?'巩固中':'待独立回忆'};
  }
  memorySummary(book,profile,selectedId='',page=0){
    const now=this.now(),key=JSON.stringify([book,selectedId,page,Math.floor(now.getTime()/1000)]);
    if(this.memoryCache?.key===key&&this.memoryCache.profile===profile)return this.memoryCache.value;
    const rows=wordsAtDifficulty(book,profile,this.data.settings.difficulty).filter(w=>this.data.cards[w.id]||profile.words[w.id]).map(w=>this.wordStatus(w,profile,now)).sort((a,b)=>new Date(a.due)-new Date(b.due)||a.word.localeCompare(b.word));
    const selected=rows.find(w=>w.id===selectedId)??rows[0]??null;
    const pages=Math.max(1,Math.ceil(rows.length/6));page=Math.max(0,Math.min(page,pages-1));
    const forecast=[];
    for(let i=0;i<7;i++){
      const day=new Date(now);day.setDate(day.getDate()+i);const date=localDay(day);
      forecast.push({date,count:rows.filter(w=>i===0?new Date(w.due)<=new Date(day.getFullYear(),day.getMonth(),day.getDate(),23,59,59,999):localDay(new Date(w.due))===date).length});
    }
    let detail=null;
    if(selected){
      const card=this.data.cards[selected.id],e=this.data.evidence[selected.id];
      const elapsed=card?.last_review?Math.max(0,(now-new Date(card.last_review))/DAY):0;
      const horizon=Math.min(3650,Math.max(7,Math.ceil(elapsed+1),Math.ceil((card?.scheduled_days??0)*1.3)));
      detail={...selected,independent:e?.independent??0,spaced:e?.spaced??0,recallDays:e?.recallDays.length??0,
        lastReview:card?.last_review??null,retention:(e?.independent??0)>0?retention(card,now):null,elapsed,horizon,
        curve:card?.stability>0&&(e?.independent??0)>0?Array.from({length:41},(_,i)=>({day:horizon*i/40,r:scheduler.forgetting_curve(horizon*i/40,card.stability)})):[],history:e?.history.slice(-4)??[]};
    }
    const value={book:requireBook(book,profile).name,seen:rows.length,due:rows.filter(w=>w.overdue).length,stable:rows.filter(w=>w.stable).length,
      needsRecall:rows.filter(w=>w.status==='待独立回忆').length,rows:rows.slice(page*6,page*6+6),page,pages,forecast,detail,targetRetention:0.9};
    this.memoryCache={key,profile,value};return value;
  }
}
