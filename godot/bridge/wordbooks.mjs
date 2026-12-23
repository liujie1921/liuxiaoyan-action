import {readFileSync} from 'node:fs';
import {WORDS,ARCHIVED_WORD_IDS} from '../legacy/packages/client/src/academy/words.ts';
import {activeCustomWords,CUSTOM_BOOK_ID,getCustomBook,hasCustomBook} from './custom-book.mjs';

const read=name=>JSON.parse(readFileSync(new URL('../data/books/'+name,import.meta.url),'utf8'));
for(const id of read('archived-words.json'))ARCHIVED_WORD_IDS.add(id);
export const BOOKS=read('catalog.json');
const pools=new Map(BOOKS.map(book=>[book.id,read(book.id+'.json')]));
export const IELTS_BOOK_ID='ielts';
// 雅思词汇真经 22 个单元 = 原书 22 个主题章节（自然地理 … 时间日期）。章节、章名、章内逻辑词群与全书顺序
// 由词表条目的 chapter / chapterName / group / order 字段给出；这里从数据推导边界，不再按词数均分。
export const IELTS_UNITS=(()=>{
  const rows=pools.get(IELTS_BOOK_ID)??[],byChapter=new Map();
  rows.forEach((w,i)=>{
    if(!Number.isInteger(w.chapter))return;
    if(!byChapter.has(w.chapter))byChapter.set(w.chapter,{index:w.chapter,name:w.chapterName||`第${w.chapter+1}单元`,from:i,to:i+1,count:0});
    const u=byChapter.get(w.chapter);u.to=i+1;u.count++;
  });
  return [...byChapter.values()].sort((a,b)=>a.index-b.index);
})();
export const IELTS_UNIT_COUNT=IELTS_UNITS.length||22;
// 全书顺序：原书按逻辑词群编排，用 order 排；其他词书（含旧雅思扩展词表）没有 order，仍按词频排。
const orderRank=w=>Number.isFinite(w.order)?w.order:w.frequency;
// The original engine intentionally reads its extensible StudyWord array at runtime.
// Extend its contents without changing any source file, function or record schema.
const known=new Set(WORDS.map(word=>word.id));
for(const pool of pools.values())for(const word of pool){
  if(known.has(word.id))continue;
  const {id,meaning,example,translation,pack}=word;
  WORDS.push({id,word:word.word,meaning,example,translation,pack});known.add(id);
}
const basicWords=new Set([...pools.values()].flatMap(rows=>rows.filter(w=>w.frequency>0&&w.frequency<=2000).map(w=>w.word.toLowerCase())));
let builtInMeanings;
let builtInIds;
export function builtInWordId(term) {
  if (!builtInIds) {
    builtInIds = new Map();
    for (const word of WORDS) {
      const key=word.word.toLowerCase();
      if (!builtInIds.has(key)) builtInIds.set(key,word.id);
    }
  }
  return builtInIds.get(term);
}
export function lookupBuiltInMeaning(term) {
  if (!builtInMeanings) {
    builtInMeanings = new Map();
    for (const word of WORDS) {
      const key=word.word.toLowerCase();
      if (word.meaning && !builtInMeanings.has(key)) builtInMeanings.set(key,word.meaning);
    }
  }
  return builtInMeanings.get(term);
}
export const WORD_DIFFICULTIES=Object.freeze({all:'全部词汇',basic:'只练基础',skip_basic:'跳过基础'});
export const matchesDifficulty=(word,difficulty)=>{
  if(difficulty==='all')return true;
  const basic=basicWords.has(word.word.toLowerCase());
  return difficulty==='basic'?basic:!basic;
};
export function requireBook(id,profile){
  if(id===CUSTOM_BOOK_ID){
    const book=getCustomBook(profile);
    if(book)return {id,name:book.name,count:book.words.length};
  }
  const book=BOOKS.find(x=>x.id===id);
  if(!book)throw Error('请选择可用的词书，或先保存自定义词书。');
  return book;
}
export function allBookWords(id,profile){
  requireBook(id,profile);
  return id===CUSTOM_BOOK_ID?activeCustomWords(profile):pools.get(id);
}
export function wordsAtDifficulty(id,profile,difficulty='all'){
  const rows=allBookWords(id,profile);
  return difficulty==='all'?rows:rows.filter(w=>matchesDifficulty(w,difficulty));
}
export function bookPool(id,profile,count=60,difficulty='all'){
  return [...wordsAtDifficulty(id,profile,difficulty)].sort((a,b)=>(profile.words[a.id]?.due??0)-(profile.words[b.id]?.due??0)||orderRank(a)-orderRank(b)||a.word.localeCompare(b.word)).slice(0,count);
}
export function bookCatalog(profile,study=null){
  const books=hasCustomBook(profile)?[...BOOKS,requireBook(CUSTOM_BOOK_ID,profile)]:BOOKS;
  return books.map(book=>{
    const rows=allBookWords(book.id,profile),cards=study?.data.cards??{},now=study?.now()??new Date();
    const seen=w=>!!cards[w.id]||!!profile.words[w.id];
    const value={...book,basicCount:rows.filter(w=>matchesDifficulty(w,'basic')).length,seen:rows.filter(seen).length,
      mastered:rows.filter(w=>(cards[w.id]?.stability??0)>=21||(profile.words[w.id]?.streak??0)>=3).length,
      due:rows.filter(w=>seen(w)&&new Date(cards[w.id]?.due??profile.words[w.id]?.due??0)<=now).length,
      preview:bookPool(book.id,profile,6).map(w=>({word:w.word,meaning:w.meaning,phonetic:w.phonetic}))};
    if(book.id===IELTS_BOOK_ID){
      value.unitCount=IELTS_UNITS.length;
      value.units=IELTS_UNITS.map(({index,name,from,to})=>{
        const slice=rows.slice(from,to);
        return {index,name,from,to,count:slice.length,seen:slice.filter(seen).length,
          mastered:slice.filter(w=>(cards[w.id]?.stability??0)>=21||(profile.words[w.id]?.streak??0)>=3).length,
          due:slice.filter(w=>seen(w)&&new Date(cards[w.id]?.due??profile.words[w.id]?.due??0)<=now).length};
      });
    }
    return value;
  });
}
