export const contactUploadForm = `<!doctype html>
<html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Anexar ao WhatsApp</title>
<style>body{font:16px system-ui;color:#213343;padding:24px;margin:0}form{display:grid;gap:16px}button{justify-self:start;padding:8px 18px}p{margin:0}</style>
<form>
<label for="file">Escolha uma foto, áudio ou PDF</label>
<input id="file" type="file" accept=".jpg,.jpeg,.png,.mp3,.ogg,.opus,.pdf" required>
<button>Adicionar ao rascunho</button>
<p role="status" aria-live="polite"></p>
</form>
<script>
const form=document.querySelector("form"), file=document.querySelector("input");
const button=document.querySelector("button"), status=document.querySelector("p");
form.addEventListener("submit",async(event)=>{
  event.preventDefault();
  if(!file.files.length || button.disabled) return;
  const item=file.files[0];
  if(!item.size || item.size > 16000000){status.textContent="O limite deste seletor é 16 MB.";return;}
  button.disabled=true;
  status.textContent="Carregando anexo…";
  try{
    const url=new URL(location.href);
    url.searchParams.set("filename",item.name.slice(0,160));
    const partSize=524288;
    url.searchParams.set("totalBytes",String(item.size));
    for(let offset=0;offset<item.size;offset+=partSize){
      url.searchParams.set("part",String(offset/partSize));
      const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:item.slice(offset,offset+partSize)});
      if(!response.ok) {
        status.textContent=response.status===415?"Formato ou tamanho de arquivo incompatível.":"Não foi possível anexar o arquivo. Reabra o seletor e tente novamente.";
        button.disabled=false;
        return;
      }
      if((await response.json()).status==="complete") break;
    }
    file.disabled=true;
    status.textContent="Anexo pronto. Feche esta janela para voltar ao rascunho no card.";
  }catch{
    status.textContent="Falha de conexão. Tente novamente.";
    button.disabled=false;
  }
});
</script></html>`;

export const contactRecordForm = (direct: boolean) => `<!doctype html>
<html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Gravar áudio</title>
<style>
body{font:15px system-ui;color:#213343;padding:14px 18px;margin:0}
p{margin:0 0 12px;min-height:1.4em;font-variant-numeric:tabular-nums}
audio{width:100%;margin:0 0 10px}button{font:inherit;padding:7px 12px;border:1px solid #9badbc;border-radius:6px;background:white;color:inherit}
button:focus-visible{outline:2px solid #006d73;outline-offset:2px}button:disabled{opacity:.54}
#controls{display:flex;gap:8px;flex-wrap:wrap}#save,#stop{background:#135b3f;color:white;border-color:#135b3f}
</style>
<p id="status" role="status" aria-live="polite">Preparando o microfone…</p>
<audio id="preview" controls hidden></audio>
<div id="controls">
<button id="cancel">Cancelar</button><button id="record">Gravar</button><button id="stop" hidden>Parar</button>
<button id="save" hidden>${direct ? "Enviar áudio" : "Adicionar ao rascunho"}</button>
</div>
<script>
const direct=${direct};
const record=document.querySelector("#record"), stop=document.querySelector("#stop");
const preview=document.querySelector("#preview"), save=document.querySelector("#save");
const status=document.querySelector("#status"), cancel=document.querySelector("#cancel");
let stream, recorder, timer, clock, recording, objectUrl, startedAt, filename, closed=false;
function release(){
  clearTimeout(timer);
  clearInterval(clock);
  stream?.getTracks().forEach(track=>track.stop());
  stream=undefined;
}
function closeRecorder(){
  closed=true;
  release();
  if(objectUrl) URL.revokeObjectURL(objectUrl);
  window.parent.postMessage(JSON.stringify({action:"DONE"}),"*");
}
function resetPreview(){
  if(objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl=undefined; recording=undefined; preview.removeAttribute("src"); preview.hidden=true; save.hidden=true;
}
function presentIdle(label){
  record.hidden=false;record.disabled=false;record.textContent=label;stop.hidden=true;
}
function showTimer(){
  const remaining=Math.min(120,Math.floor((Date.now()-startedAt)/1000));
  status.textContent="● Gravando "+Math.floor(remaining/60)+":"+String(remaining%60).padStart(2,"0");
}
record.onclick=async()=>{
  record.disabled=true;
  resetPreview();
  status.textContent="Preparando o microfone…";
  const mime=["audio/ogg;codecs=opus","audio/webm;codecs=opus"].find(value=>window.MediaRecorder?.isTypeSupported(value));
  if(!navigator.mediaDevices?.getUserMedia || !mime){
    status.textContent="Este navegador não permite gravar em um formato compatível.";
    record.disabled=false;return;
  }
  try{
    stream=await navigator.mediaDevices.getUserMedia({audio:true});
    if(closed){release();return;}
    const parts=[];
    recorder=new MediaRecorder(stream,{mimeType:mime});
    recorder.ondataavailable=event=>{if(event.data.size)parts.push(event.data);};
    recorder.onerror=()=>{parts.length=0;release();presentIdle("Gravar");status.textContent="Não foi possível gravar o áudio.";};
    recorder.onstop=()=>{
      release();
      if(closed) return;
      presentIdle(parts.length ? "Regravar" : "Gravar");
      if(!parts.length) {status.textContent="Nenhum áudio foi capturado.";return;}
      recording=new Blob(parts,{type:mime});
      objectUrl=URL.createObjectURL(recording);preview.src=objectUrl;preview.hidden=false;
      filename="gravacao-"+Date.now()+(mime.startsWith("audio/ogg")?".ogg":".webm");
      save.hidden=false;save.disabled=false;status.textContent="Áudio pronto para ouvir.";
    };
    recorder.start();
    startedAt=Date.now();
    record.hidden=true;stop.hidden=false;stop.disabled=false;
    showTimer();
    clock=setInterval(showTimer,1000);
    timer=setTimeout(()=>{if(recorder.state==="recording")recorder.stop();},120000);
  }catch{
    release();presentIdle("Gravar");
    status.textContent="O microfone não pôde ser acessado. Verifique a permissão do Chrome.";
  }
};
stop.onclick=()=>{if(recorder?.state==="recording"){stop.disabled=true;recorder.stop();}};
cancel.onclick=closeRecorder;
async function waitForSend(){
  const url=new URL(location.href);
  url.searchParams.set("sendStatus","1");
  const deadline=Date.now()+30000;
  while(!closed && Date.now()<deadline){
    const response=await fetch(url,{signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw new Error();
    const result=await response.json();
    if(result.status==="sent" || result.status==="failed")return result.status;
    await new Promise(resolve=>setTimeout(resolve,1500));
  }
  return "pending";
}
save.onclick=async()=>{
  if(!recording || save.disabled)return;
  if(recording.size>4000000){status.textContent="A gravação ultrapassou 4 MB. Grave um áudio mais curto.";return;}
  record.disabled=save.disabled=cancel.disabled=true;
  status.textContent=direct?"Enviando áudio…":"Preparando o áudio…";
  try{
    const url=new URL(location.href);
    url.searchParams.set("filename",filename);
    const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:recording});
    if (!response.ok) {
      const result=await response.json().catch(()=>({}));
      if(result.status==="window_closed"){
        status.textContent="A janela de atendimento fechou. Tente novamente quando o contato responder.";
      }else if(result.status==="failed"){
        status.textContent="A entrega ficou sem confirmação. Confira o histórico antes de gravar outra mensagem.";
        save.hidden=true;
      }else if(response.status===401 || response.status===403){
        status.textContent="A sessão expirou ou o acesso mudou. Feche a janela e abra o gravador novamente.";
        save.hidden=true;
      }else{
        status.textContent="O envio não foi confirmado. Tente novamente com este áudio.";
      }
      save.disabled=cancel.disabled=false;
      return;
    }
    if(direct){
      status.textContent="Áudio na fila de envio.";
      const result=response.status===202 ? await waitForSend() : "sent";
      if(result==="sent"){
        status.textContent="Áudio enviado.";
        closeRecorder();
      }else{
        status.textContent=result==="failed"
          ?"A entrega ficou sem confirmação. Confira o histórico antes de gravar outra mensagem."
          :"O áudio ainda está na fila. Você pode fechar e acompanhar no histórico.";
        cancel.textContent="Fechar";cancel.disabled=false;save.hidden=true;
      }
    }else{
      status.textContent="Áudio no rascunho.";
      closeRecorder();
    }
  }catch{
    save.disabled=cancel.disabled=false;
    status.textContent="A conexão caiu. Você pode tentar novamente com este áudio.";
  }
};
window.addEventListener("pagehide",()=>{closed=true;release();if(objectUrl)URL.revokeObjectURL(objectUrl);});
if(direct) void record.onclick();
</script></html>`;
