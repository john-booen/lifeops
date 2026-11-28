import type {ChatMessage} from '../ai';
import {normalizeJournalDate} from '../date';
import {noteCalendar} from '../features/summaries/noteCalendar';

interface Source {date:string;path:string;text:string}
export interface HistoricalDateConflict {sourcePath:string;noteDate:string;quote:string;reportedDate:string;calendarDate:string;basis:string}

/** A bare clock in the next comma clause keeps the preceding literal time
 * anchor. A sentence, quotation, absolute date or new relative anchor ends it.
 * These are repair candidates; they never create facts or authorize writes. */
function sourceTimeQuotes(text:string):Array<{quote:string;relative:string}>{
 const rows=[...text.matchAll(/(昨晚|昨天|今早|今天凌晨|今天|明天)(?:\s*\d{1,2}:\d{2})?[^，。；！？\n“”‘’"']{0,80}/gu)].map(m=>({quote:m[0].trim(),relative:m[1]}));
 for(const sentence of text.split(/[。；！？\r\n]/u)){
  let relative:string|undefined;
  for(const part of sentence.split(/[，,]/u)){
   const clause=part.trim();
   if(/[“”‘’"']|\d{4}[-年/]\d{1,2}[-月/]/u.test(clause)){relative=undefined;continue;}
   const anchor=/(?:^|[:：])\s*(昨晚|昨天|今早|今天凌晨|今天|明天)\s*\d{1,2}:\d{2}/u.exec(clause);
   if(anchor){relative=anchor[1];continue;}
   if(relative&&/^\d{1,2}:\d{2}[^。；！？\r\n]{1,80}$/u.test(clause))rows.push({quote:clause,relative});
   else relative=undefined;
  }
 }
 return rows;
}

/** Check literal source quotations in event-date tables. This is an output
 * consistency check, not an intent route or an assertion about an ambiguous
 * narrator's time. A repair must reread the same evidence before deciding. */
export function historicalDateConflicts(messages:ChatMessage[],answer:string,question=''):HistoricalDateConflict[]{
 if(question){for(let index=messages.length-1;index>=0;index--)if(messages[index].role==='user'&&messages[index].content===question){messages=messages.slice(index);break;}}
 const calls=new Map(messages.flatMap(message=>message.tool_calls??[]).map(call=>[call.id,call.function]));
 const sources:Source[]=[];
 const add=(date:unknown,path:unknown,text:unknown)=>{
  if(typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&normalizeJournalDate(date)===date
   &&typeof path==='string'&&path&&typeof text==='string'&&text)sources.push({date,path,text});
 };
 for(const message of messages){
  if(message.role!=='tool')continue;const call=calls.get(message.tool_call_id??'');if(!call)continue;
  if(call.name==='get_summaries'){
   try{for(const row of JSON.parse(message.content).originalEvidence?.notes??[])add(row.date,row.path,row.text);}catch{/* Invalid output supplies no source. */}
  }else if(call.name==='query_vault'&&message.content.startsWith('### Journal Source\n')){
   try{const args=JSON.parse(call.arguments);if(args.domain!=='journal'||args.operation!=='get')continue;
    const end=message.content.indexOf('\n\n');if(end<0)continue;const header=message.content.slice(0,end);
    add(header.match(/^- date: (\d{4}-\d{2}-\d{2})$/mu)?.[1],header.match(/^- path: (.+)$/mu)?.[1],message.content.slice(end+2).split('### Journal Source\n',1)[0]);
   }catch{/* A failed call cannot define source identity. */}
  }
 }
 const conflicts=new Map<string,HistoricalDateConflict>();let dateColumn=-1,sectionDate:string|undefined,tableSource:string|undefined;
 for(const line of answer.split('\n')){
  let dateCell='',narrative=false;const trimmed=line.trim();
  if(!trimmed.startsWith('|')){
   dateColumn=-1;tableSource=undefined;
   if(/^(?:#{1,6}\s+|(?:[-*+]\s+)?\*\*)/u.test(trimmed)){
    const label=trimmed.replace(/^#{1,6}\s+/u,'').replace(/^[-*+]\s+(?=\*\*)/u,'').replace(/^\*\*|\*\*$/gu,'');
    const date=/^(\d{4}-\d{2}-\d{2})(?:\s*[（(][^()（）\n]{1,12}[）)])?$/u.exec(label)?.[1];
    sectionDate=date&&normalizeJournalDate(date)===date?date:undefined;continue;
   }
   if(!sectionDate||!/^\s*(?:[-*+]\s+|\d+[.)、]\s*)/u.test(line))continue;
   dateCell=sectionDate;narrative=true;
  }else{
   const cells=trimmed.split('|').slice(1,-1).map(cell=>cell.trim());
   const heading=cells.findIndex(cell=>/(?:事件.*日期|发生.*日期)/u.test(cell));if(heading>=0){dateColumn=heading;tableSource=undefined;continue;}
   if(dateColumn<0)continue;dateCell=cells[dateColumn]??'';
   const named=sources.filter(source=>line.includes(source.path)||line.includes(source.path.split('/').at(-1)!));
   if(new Set(named.map(row=>row.path)).size===1)tableSource=named[0].path;
   else if(named.length)tableSource=undefined;
  }
  const dates=dateCell.match(/\b(?:\d{4}-)?\d{2}-\d{2}\b|\d{1,2}月\d{1,2}[日号]/gu)??[];
  if(dates.length>1||/[至到→—~～]/u.test(dateCell.replace(dates[0]??'', '')))continue;
  for(const source of sources){
   const name=source.path.split('/').at(-1)!.replace(/\.md$/iu,''),named=line.includes(source.path)||line.includes(name)
    ||!narrative&&line.includes('同上')&&tableSource===source.path;
   if(!narrative&&!named)continue;
   const calendar=noteCalendar(source.date);
   for(const {quote,relative} of sourceTimeQuotes(source.text)){
    const calendarDate=calendar.relativeWords[relative as keyof typeof calendar.relativeWords];
    if(!line.includes(quote))continue;
    if(narrative){
     // Exact quotation bytes may identify one checked source even when a
     // bullet abbreviates its filename. Ambiguous quotations supply no identity.
     if(!named&&new Set(sources.filter(row=>row.text.includes(quote)).map(row=>row.path)).size!==1)continue;
     const inlineDates=line.match(/\b(?:\d{4}-)?\d{2}-\d{2}\b|\d{1,2}月\d{1,2}[日号]/gu)??[];
     if(inlineDates.some(token=>normalizeJournalDate(token.length===5&&token[2]==='-'?calendarDate.slice(0,5)+token:token,calendarDate)===calendarDate))continue;
    }
    // A shorthand month/day still refers to a calendar date. A plan with no
    // completion date must keep its reference date separately from completion.
    const token=dates[0],reportedDate=token
      ?normalizeJournalDate(token.length===5&&token[2]==='-'?calendarDate.slice(0,5)+token:token,calendarDate):'未列出引用的日历参照';
    if(reportedDate===calendarDate)continue;
    const value={sourcePath:source.path,noteDate:source.date,quote,reportedDate,calendarDate,
      basis:calendar.basis+' 仅校对原句相对词的日历日期；计划仍是计划，没有完成记录时不得改写为已完成。'};
    conflicts.set(JSON.stringify(value),value);
   }
  }
 }
 return [...conflicts.values()].slice(0,28);
}
