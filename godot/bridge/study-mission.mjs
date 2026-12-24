// In-session retrieval practice. Long-term review scheduling remains in StudyPlanner.
// 组内学习模式（learnMode，只影响「学新词」的拼写流程）：
//  - bbdc   「不背单词式 · 三关」（默认）：每个词连过三关，每关都要拼写——
//              ① 建立印象（看词义、听读音、照词拼写）→ ② 遮住回忆（看中文写英文）→ ③ 无提示拼写（只给中文）。
//              三关过完即学完本词，不再追加复测，最少 3 步/词。
//  - two    「两遍」：建立印象 → 遮住回忆，最少 2 步/词，不再追加复测。
//  - intense「强化 · 多轮间隔复测」：整组波浪式建立印象 → 遮住回忆 → 再认回忆；独立回忆 2 轮通过、
//              答对后隔两个词再考一次，看答案/改对的词追加复测（最多 MAX_RETRIES 次）。
// 到期复习（recall=true）与四选一辨认（choice）保持原逻辑。
export const RECALL_PASSES=2; // 强化模式下，新词组内每个词要独立回忆通过的次数
export const RETRY_GAP=2;     // 复测/再考之前至少隔开的其他单词数
export const MAX_RETRIES=3;   // 每个词因答错/提示而重测的次数上限，防止无限循环
export const recallPassesFor=(recall,choice=false)=>choice||recall?1:RECALL_PASSES;

export const LEARN_MODES={
  bbdc:{label:'不背单词式 · 三关',stages:3},
  two:{label:'两遍 · 建立印象+遮住回忆',stages:2},
  intense:{label:'强化 · 多轮间隔复测',stages:3},
};
export const DEFAULT_LEARN_MODE='bbdc';
export const learnModeOf=value=>Object.hasOwn(LEARN_MODES,value)?value:DEFAULT_LEARN_MODE;
export const stagesForLearnMode=(mode,recall=false,choice=false)=>choice||recall?1:(learnModeOf(mode)==='two'?2:3);

export class StudyMission {
  constructor(words,recall,answerMode='spelling',learnMode=DEFAULT_LEARN_MODE){
    this.answerMode=answerMode;this.choice=answerMode!=='spelling';
    this.learnMode=learnModeOf(learnMode);
    this.flow=this.choice?'choice':recall?'review':this.learnMode;
    this.stagesPerWord=stagesForLearnMode(this.learnMode,recall,this.choice);
    this.recallPasses=this.choice||recall?1:this.learnMode==='two'?1:RECALL_PASSES;
    this.words=[...words];this.completed=0;this.independentAttempts=0;this.updatedWords=new Set();
    if(this.choice)this.items=words.map(word=>({word,mode:'choice'}));
    else if(recall)this.items=words.map(word=>({word,mode:'recall'}));
    else if(this.learnMode==='two')this.items=words.flatMap(word=>[{word,mode:'learn'},{word,mode:'recall'}]);
    else if(this.learnMode==='intense'){
      // 强化模式保留整组波浪式队列：先整组建立印象，再整组遮住回忆，答题时按需追加 repeat / retest。
      this.items=words.map(word=>({word,mode:'learn'}));
      this.items.push(...words.map(word=>({word,mode:'recall'})));
    }else this.items=words.flatMap(word=>[{word,mode:'learn'},{word,mode:'recall'},{word,mode:'repeat'}]);
    // 计划步数：全对时的固定步数；只有强化/复习模式的复测会让实际步数增加。
    this.plannedTotal=this.choice||recall?words.length:words.length*this.stagesPerWord;
    this.progress=Object.fromEntries(words.map(word=>[word.id,{seen:false,copied:false,recalled:false,recognized:false,retries:0,passes:0}]));
  }
  item(index){return this.items[index]??this.items.at(-1);}
  // 当前词在第几关（1 起）：bbdc/two 模式下队列里同一词的关卡是连续的，数到当前下标即可。
  stageNumber(index){
    const id=this.item(index)?.word.id;let n=0;
    for(let i=0;i<=index&&i<this.items.length;i++)if(this.items[i].word.id===id)n++;
    return n;
  }
  // 在队列末尾布置同一词的复测/再认：中间自然隔着本轮还没走完的其他词（通常远多于 RETRY_GAP），
  // 不额外插入别的步。组很小时（如最后只剩 1 个词）间隔会相应变短，但不会无限循环。
  enqueueWithGap(index,word,mode){
    this.items.push({word,mode});
  }
  record(index,answer){
    const item=this.item(index),p=this.progress[item.word.id];p.seen=true;
    if(this.choice){
      this.completed++;p.recognized=!!answer.recognized;
      if(answer.accepted)this.updatedWords.add(item.word.id);
      if(!p.recognized&&p.retries===0&&item.mode!=='choice_fill'){
        p.retries++;
        const following=new Set(this.items.slice(index+1).filter(x=>x.word.id!==item.word.id).map(x=>x.word.id));
        for(const other of this.words){
          if(following.size>=Math.min(2,this.words.length-1))break;
          if(other.id!==item.word.id&&!following.has(other.id)){this.items.push({word:other,mode:'choice_fill'});following.add(other.id);}
        }
        this.items.push({word:item.word,mode:'choice_retry'});
      }
      return;
    }
    if(!answer.correct){p.recalled=false;return;}
    this.completed++;
    if(item.mode==='learn'){p.copied=true;return;}
    p.recalled=!!answer.independent;
    if(answer.independent){
      p.passes++;this.independentAttempts++;
      if(answer.accepted)this.updatedWords.add(item.word.id);
      // 只有强化模式才追加「再认回忆」；bbdc / two 模式下每个词的关卡在队列里已经排好，过关即前进。
      if(this.flow==='intense'&&p.passes<this.recallPasses)this.enqueueWithGap(index,item.word,'repeat');
    }else if((this.flow==='intense'||this.flow==='review')&&p.retries<MAX_RETRIES&&item.mode!=='reinforce'){
      p.retries++;
      // 答错/看提示不算通过：先穿插其他词，再安排本词复测；重测次数有上限，不会无限膨胀。
      this.enqueueWithGap(index,item.word,'retest');
    }
  }
  summary(index){
    const item=this.item(index),mode=item.mode,flow=this.flow;
    const rows=this.words.map(w=>({...w,...this.progress[w.id]}));
    const weak=rows.filter(w=>w.seen&&!(this.choice?w.recognized:w.recalled));
    let phase,objective;
    if(this.choice)phase=mode==='choice_retry'?'错题再练':'四选一辨认';
    else if(flow==='bbdc')phase=mode==='learn'?'第 1 关 · 建立印象':mode==='recall'?'第 2 关 · 遮住回忆':mode==='repeat'?'第 3 关 · 无提示拼写':mode==='retest'?'薄弱词复测':mode==='reinforce'?'穿插回忆':'独立回忆';
    else if(flow==='two')phase=mode==='learn'?'第 1 关 · 建立印象':mode==='recall'?'第 2 关 · 遮住回忆':'独立回忆';
    else phase=mode==='learn'?'建立印象':mode==='repeat'?'再认回忆':mode==='retest'?'薄弱词复测':mode==='reinforce'?'穿插回忆':'独立回忆';
    if(this.choice)objective='点选一个答案，答后听读音、看解析；辨认与独立拼写分开记录。';
    else if(flow==='bbdc')objective=mode==='learn'?'第 1 关：看单词、听读音、记词义，再照着拼写一遍。':mode==='recall'?'第 2 关：遮住英文，看中文释义写出单词。':'第 3 关：无提示拼写，只凭中文释义写出单词，答对即学完本词。';
    else if(flow==='two')objective=mode==='learn'?'第 1 关：看单词、听读音、记词义，再照着拼写一遍。':'第 2 关：遮住英文，看中文释义写出单词，答对即学完本词。';
    else if(mode==='learn')objective='读音、词义一起记；本轮稍后会遮住英文回忆同一组词。';
    else if(mode==='repeat')objective='上一遍答对了，隔两个词再拼一次；答对即通过本组。';
    else if(mode==='retest'||mode==='reinforce')objective='根据中文写英文；仍不熟悉的词留在后续复习中。';
    else objective='根据中文写英文；答对后隔两个词再考一次，要看懂两轮才算过；提示或改对后会再安排复测。';
    return {mode,answerMode:this.answerMode,recallPasses:this.recallPasses,learnMode:this.learnMode,flow,stagesPerWord:this.stagesPerWord,stage:flow==='bbdc'||flow==='two'?this.stageNumber(index):0,recognized:rows.filter(w=>w.recognized).length,
      phase,objective,selectedTotal:rows.length,totalSteps:Math.max(this.items.length,this.plannedTotal),completedSteps:this.completed,
      copied:rows.filter(w=>w.copied).length,recalled:rows.filter(w=>w.recalled).length,
      passed:rows.filter(w=>w.passes>=this.recallPasses).length,
      copyOnly:rows.filter(w=>w.copied&&!w.recalled).length,needsReview:weak.length,unseen:rows.filter(w=>!w.seen).length,
      independentAttempts:this.independentAttempts,scheduleUpdated:this.updatedWords.size,
      weakWords:weak.map(({id,word,meaning})=>({id,word,meaning})),
      rows:rows.map(({id,word,recalled,copied,seen,recognized,passes,retries})=>({id,word,passes,retries,status:recognized?'已辨认':recalled?'已回忆':copied?'待回忆':seen?'需巩固':'待学习'}))};
  }
}
