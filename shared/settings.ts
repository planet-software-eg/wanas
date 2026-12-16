export const defaults = {
 theme:'light', fontSize:'medium', showDate:true, showTime:true, hourCycle:'12',
 dateStyle:'long', calendar:'gregory', numbers:'arab', timeZone:'Africa/Cairo',
 enterToSend:true, dialect:'egyptian', responseLength:'balanced', instructions:''
};
export type Settings = typeof defaults;
const choices:Record<string,string[]> = {
 theme:['light','dark','system'],fontSize:['small','medium','large'],hourCycle:['12','24'],
 dateStyle:['long','short'],calendar:['gregory','islamic'],numbers:['arab','latn'],
 dialect:['egyptian','standard'],responseLength:['brief','balanced','detailed']
};
export function validSettings(value:unknown):value is Settings {
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const s=value as Record<string,unknown>;
 if(Object.keys(s).length!==Object.keys(defaults).length)return false;
 for(const [key,allowed] of Object.entries(choices))if(!allowed.includes(s[key] as string))return false;
 if(!['showDate','showTime','enterToSend'].every(k=>typeof s[k]==='boolean'))return false;
 if(typeof s.instructions!=='string'||s.instructions.length>1500||typeof s.timeZone!=='string'||s.timeZone.length>100)return false;
 try{new Intl.DateTimeFormat('ar',{timeZone:s.timeZone});}catch{return false;}
 return true;
}
export function formatDate(value:string,s:Settings,time=false){
 return new Intl.DateTimeFormat('ar-EG',{
 timeZone:s.timeZone,numberingSystem:s.numbers,calendar:s.calendar,
 ...(time?{hour:'2-digit',minute:'2-digit',hour12:s.hourCycle==='12'}:{day:'numeric',month:s.dateStyle==='long'?'long':'numeric',year:'numeric'})
 }).format(new Date(value));
}
