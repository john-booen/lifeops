const CACHE='lifeops-fictional-client-v30',ASSETS=['/task-drafts.mjs','/idea-task-command.mjs','/task-move-ui.mjs','/task-confirmation-ui.mjs','/entity-editor-ui.mjs','/entity-drafts.mjs','/entity-commands.mjs','/activity-commands.mjs','/activity-drafts.mjs','/activities-client.mjs','/task-schedule-web.mjs','/task-editor.mjs','/task-editor-ui.mjs','/chat-drafts.mjs','/chat-draft-ui.mjs','/capture-drafts.mjs','/capture-draft-ui.mjs','/task-display.mjs','/','/client.mjs','/source-reference-client.mjs','/source-reference-view.mjs','/note-client.mjs','/access-client.mjs','/access-activity.mjs','/transport.mjs','/client-backup.mjs','/client-backup-ui.mjs','/client-recovery.mjs','/client-history.mjs','/recovery-proof.mjs','/styles.css'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('lifeops-fictional-client-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
async function networkOrSaved(request,key){
  try{const response=await fetch(request);if(response.ok){const cache=await caches.open(CACHE);await cache.put(key,response.clone());}return response;}
  catch(error){const saved=await caches.match(key);if(saved)return saved;throw error;}
}
self.addEventListener('fetch',event=>{const url=new URL(event.request.url);if(event.request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/')||url.pathname.startsWith('/exports/'))return;
  if(event.request.mode==='navigate')event.respondWith(networkOrSaved(event.request,'/'));
  else if(ASSETS.includes(url.pathname))event.respondWith(networkOrSaved(event.request,url.pathname));
});
