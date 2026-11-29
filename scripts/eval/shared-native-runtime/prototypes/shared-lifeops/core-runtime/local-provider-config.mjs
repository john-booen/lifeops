export function localProviderConfiguration(input){
 if(!input||input.fixtureOnly!==true||Object.keys(input).some(key=>!['fixtureOnly','endpoint'].includes(key)))throw Error('本机HTTP提供方只接受显式虚构范围和地址');
 let url;try{url=new URL(input.endpoint);}catch{throw Error('本机虚构提供方地址无效');}
 if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.username||url.password||url.search||url.hash||url.pathname!=='/v1/chat/completions')throw Error('虚构HTTP提供方必须使用明确端口的127.0.0.1聊天地址');
 return{fixtureOnly:true,endpoint:url.href};
}
