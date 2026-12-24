// In-session retrieval practice. Long-term review scheduling remains in StudyPlanner.
// 组内重复节奏参照「不背单词」：新词先建立印象，再遮住回忆；第一次答对不马上放过，
// 隔两个词再考一次，直到在组内独立回忆通过 recallPasses 次；答错/看提示的词也会隔两个词重测。
export const RECALL_PASSES=2; // 新词组内每个词要独立回忆通过的次数
export const RETRY_GAP=2;     // 复测/再考之前至少隔开的其他单词数
export const MAX_RETRIES=3;   // 每个词因答错/提示而重测的次数上限，防止无限循环
export const recallPassesFor=(recall,choice=false)=>choice||recall?1:RECALL_PASSES;

export class StudyMission {
  constructor(words,recall,answerMode='spelling'){
    this.answerMode=answerMode;this.choice=answerMode!=='spelling';
    this.recallPasses=recallPassesFor(recall,this.choice);
    this.words=[...words];this.completed=0;this.independentAttempts=0;this.updatedWords=new Set();
    this.items=words.map(word=>({word,mode:this.choice?'choice':recall?'recall':'learn'}));
    if(!recall&&!this.choice)this.items.push(...words.map(word=>({word,mode:'recall'})));
    // 计划步数：新词组每词 = 建立印象 1 步 + 组内独立回忆 recallPasses 步（全对时）；答错/看提示的复测会让总数增长。
    this.plannedTotal=this.choice||recall?words.length:words.length*(1+this.recallPasses);
    this.progress=Object.fromEntries(words.map(word=>[word.id,{seen:false,copied:false,recalled:false,recognized:false,retries:0,passes:0}]));
  }
  item(index){return this.items[index]??this.items.at(-1);}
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
      // 参照「不背单词」的组内重复：还有没通过的回忆轮次，就隔两个词再考一次。
      if(p.passes<this.recallPasses)this.enqueueWithGap(index,item.word,'repeat');
    }else if(p.retries<MAX_RETRIES&&item.mode!=='reinforce'){
      p.retries++;
      // 答错/看提示不算通过：先穿插其他词，再安排本词复测；重测次数有上限，不会无限膨胀。
      this.enqueueWithGap(index,item.word,'retest');
    }
  }
  summary(index){
    const item=this.item(index),mode=item.mode;
    const rows=this.words.map(w=>({...w,...this.progress[w.id]}));
    const weak=rows.filter(w=>w.seen&&!(this.choice?w.recognized:w.recalled));
    return {mode,answerMode:this.answerMode,recallPasses:this.recallPasses,recognized:rows.filter(w=>w.recognized).length,
      phase:this.choice?(mode==='choice_retry'?'错题再练':'四选一辨认'):mode==='learn'?'建立印象':mode==='repeat'?'再认回忆':mode==='retest'?'薄弱词复测':mode==='reinforce'?'穿插回忆':'独立回忆',
      objective:this.choice?'点选一个答案，答后听读音、看解析；辨认与独立拼写分开记录。':mode==='learn'?'读音、词义一起记；本轮稍后会遮住英文回忆同一组词。':mode==='repeat'?'上一遍答对了，隔两个词再拼一次；答对即通过本组。':mode==='retest'||mode==='reinforce'?'根据中文写英文；仍不熟悉的词留在后续复习中。':'根据中文写英文；答对后隔两个词再考一次，要看懂两轮才算过；提示或改对后会再安排复测。',
      selectedTotal:rows.length,totalSteps:Math.max(this.items.length,this.plannedTotal),completedSteps:this.completed,
      copied:rows.filter(w=>w.copied).length,recalled:rows.filter(w=>w.recalled).length,
      passed:rows.filter(w=>w.passes>=this.recallPasses).length,
      copyOnly:rows.filter(w=>w.copied&&!w.recalled).length,needsReview:weak.length,unseen:rows.filter(w=>!w.seen).length,
      independentAttempts:this.independentAttempts,scheduleUpdated:this.updatedWords.size,
      weakWords:weak.map(({id,word,meaning})=>({id,word,meaning})),
      rows:rows.map(({id,word,recalled,copied,seen,recognized,passes,retries})=>({id,word,passes,retries,status:recognized?'已辨认':recalled?'已回忆':copied?'待回忆':seen?'需巩固':'待学习'}))};
  }
}
