export const ENTITY_TYPES=new Set(['createHabit','updateHabit','createIdea','updateIdea']);
const oldLabel=v=>typeof v==='string'&&v.trim()&&v.length<=64000;
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v),uuid=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/u.test(v),line=(v,max=150)=>typeof v==='string'&&v.trim()&&v.length<=max&&!/[\r\n]/u.test(v),object=v=>v&&typeof v==='object'&&!Array.isArray(v),keys=(v,names)=>object(v)&&Object.keys(v).every(k=>names.includes(k)),positive=v=>Number.isSafeInteger(v)&&v>0;
export function validEntityDate(v){try{return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(v)&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;}catch{return false;}}
export function validateHabitFields(value,{partial=false}={}){
 const allowed=['name','frequencyUnit','frequencyInterval','targetCount','target','startDate','color'];if(!keys(value,allowed)||!Object.keys(value).length||!partial&&allowed.some(k=>!Object.hasOwn(value,k)))throw Error('习惯表单字段不完整');
 for(const[k,v]of Object.entries(value)){
  if(k==='name'&&!line(v,150)||k==='frequencyUnit'&&!['day','week'].includes(v)||['frequencyInterval','targetCount'].includes(k)&&!positive(v)||k==='startDate'&&!validEntityDate(v)||k==='color'&&(typeof v!=='string'||!/^#[a-fA-F0-9]{6}$/u.test(v)))throw Error('请核对习惯名称、日期、频率和目标次数');
  if(k==='target'&&v!==null&&(!keys(v,['kind','unit','perDay','perWeek'])||!['boolean','number'].includes(v.kind)||v.kind==='boolean'&&Object.keys(v).length!==1||v.kind==='number'&&(typeof v.unit!=='string'||v.unit.length>20||['perDay','perWeek'].some(key=>v[key]!==undefined&&!Number.isFinite(v[key])))))throw Error('习惯数值目标格式无效');
 }return value;
}
export function validateEntityCommand(c){
 const fields={createHabit:['creationId','input'],updateHabit:['habitId','habitName','expectedHabitRevision','expectedCheckinsRevision','patch'],createIdea:['creationId','title','body','nextAction','created'],updateIdea:['ideaId','ideaTitle','expectedRevision','patch']}[c?.type];
 if(!fields||!keys(c,['id','client','type',...fields])||fields.some(k=>!Object.hasOwn(c,k)))throw Error('新建或编辑请求字段不完整');
 if(c.type.startsWith('create')&&(!uuid(c.creationId)||c.id!==c.creationId))throw Error('新建请求须保留本机原编号');
 if(c.type==='createHabit')validateHabitFields(c.input);
 if(c.type==='updateHabit'){if(!line(c.habitId,1000)||!oldLabel(c.habitName)||!hash(c.expectedHabitRevision)||!hash(c.expectedCheckinsRevision))throw Error('请重新核对原习惯');validateHabitFields(c.patch,{partial:true});}
 if(c.type==='createIdea'&&(!line(c.title)||typeof c.body!=='string'||!c.body.trim()||c.body.length>64000||typeof c.nextAction!=='string'||c.nextAction.length>500||!validEntityDate(c.created)))throw Error('请填写想法标题、内容和记录日期');
 if(c.type==='updateIdea'){
  if(!line(c.ideaId,1000)||!oldLabel(c.ideaTitle)||!hash(c.expectedRevision)||!keys(c.patch,['title','body','nextAction','nextReview'])||!Object.keys(c.patch).length)throw Error('请重新核对原想法和修改内容');
  for(const[k,v]of Object.entries(c.patch))if(typeof v!=='string'||k==='title'&&!line(v)||k==='body'&&(!v.trim()||v.length>64000)||k==='nextAction'&&v.length>500||k==='nextReview'&&!validEntityDate(v))throw Error('想法编辑内容或日期无效');
 }return c;
}
export function entityOriginalText(c){validateEntityCommand(c);const titles={name:'名称',frequencyUnit:'频率单位',frequencyInterval:'间隔',targetCount:'次数目标',target:'数值目标',startDate:'开始日期',color:'颜色',title:'标题',body:'正文',nextAction:'下一步',nextReview:'复查日期'},show=v=>v&&typeof v==='object'?v.kind==='boolean'?'按次数打卡':Object.entries(v).filter(([k])=>k!=='kind').map(([k,n])=>({unit:'单位',perDay:'每日',perWeek:'每周'}[k])+': '+n).join('，'):v===null?'清除':v==='day'?'天':v==='week'?'周':v===''?'清空':String(v);
 if(c.type==='createIdea')return'新建想法「'+c.title+'」\n'+c.body+'\n下一步：'+c.nextAction+'\n记录日期：'+c.created;
 const values=c.input??c.patch;return(c.type==='createHabit'?'新建习惯':c.type==='updateHabit'?'编辑习惯「'+c.habitName+'」':'编辑想法「'+c.ideaTitle+'」')+'\n'+Object.entries(values).map(([k,v])=>(titles[k]??k)+'：'+show(v)).join('\n');
}
