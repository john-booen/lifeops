export const validSourceDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
export function validReviewRange(range){return !!range&&typeof range==='object'&&!Array.isArray(range)&&Object.keys(range).length===2&&Object.keys(range).every(key=>['from','to'].includes(key))&&validSourceDate(range.from)&&validSourceDate(range.to)&&range.from<=range.to&&(Date.parse(range.to)-Date.parse(range.from))/86400000<=365;}
/** A grant is for the exact viewed version; later edits, deletion or restoration need a new grant. */
export function sourceReferenceUsable(note,reference,source){
  return !!note&&!note.deletedAt&&reference?.allowed===true&&note.version===reference.noteVersion&&note.sha256===reference.noteSha256&&(!source||source.noteVersion===note.version&&source.sha256===note.sha256&&source.referenceVersion===reference.version&&source.referenceOperationId===reference.operationId&&source.sourceDate===reference.sourceDate);
}
