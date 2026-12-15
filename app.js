(() => {
      "use strict";
      const $ = (selector) => document.querySelector(selector);
      const video = $("#video"), overlay = $("#overlay"), ctx = overlay.getContext("2d");
      const layout = $(".layout");
      const state = {url:null,file:null,downloadUrl:null,loaded:false,clips:[],activeClipId:null,mediaClipId:null,sourceLoadToken:0,switchingClip:false,audioContext:null,audioSource:null,audioSourceGain:null,audioDestination:null,musicUrl:null,musicFile:null,musicAudio:null,musicSource:null,musicGain:null,segments:[],markers:[],notes:[],tracks:[],measurements:[],texts:[],tool:"select",measureStart:null,selectedAnnotation:null,textHits:[],textDrag:null,shorts:[],moments:[],aiMode:"shorts",momentPlay:null,clipPreview:null,exportPreview:null,cropOffsetX:0,cropPointer:null,suppressOverlayClick:false,busy:false,exporting:false,cancelRequested:false,ffmpeg:null,frameRate:30,timelineZoom:1,snapEnabled:true,rippleEnabled:true,sourceVolume:1,sourceMuted:false,musicVolume:.5,musicEnd:null,musicFadeIn:0,musicFadeOut:0,musicStopTimer:null,musicSelected:false,undoStack:[],redoStack:[]};
      const formatTime = (seconds, millis) => {
        if (!Number.isFinite(seconds)) return millis ? "00:00:00.000" : "00:00";
        const totalMs = Math.max(0,Math.round(seconds*1000)), hours=Math.floor(totalMs/3600000), minutes=Math.floor((totalMs%3600000)/60000), secs=Math.floor((totalMs%60000)/1000), ms=totalMs%1000;
        const base=`${String(hours).padStart(2,"0")}:${String(minutes).padStart(2,"0")}:${String(secs).padStart(2,"0")}`;
        return millis ? `${base}.${String(ms).padStart(3,"0")}` : hours ? base : `${String(minutes).padStart(2,"0")}:${String(secs).padStart(2,"0")}`;
      };
      const formatTimelineSeconds = (seconds) => `${Number(seconds.toFixed(1))}s`;
      const safeText = (value) => String(value).replace(/[&<>"']/g,(char)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
      const exportAspectRatios = {"16:9":16/9,"9:16":9/16,"1:1":1,"4:3":4/3,"21:9":21/9};
      const overlaySizeFactors = {small:.75,medium:1,large:1.35};
      function getExportDimensions(){
        const ratio=exportAspectRatios[$("#exportAspect").value]||video.videoWidth/video.videoHeight,quality=$("#exportQuality").value;
        if(quality==="source"&&$("#exportAspect").value==="source")return{width:video.videoWidth,height:video.videoHeight};
        const shortEdge=quality==="source"?Math.min(video.videoWidth,video.videoHeight):Number(quality);
        if($("#exportAspect").value==="9:16"){const width=Math.max(18,Math.round(shortEdge/18)*18);return{width,height:width*16/9};}// multiples of 18x32 keep the ratio exactly 9:16 (720x1280, 1080x1920, 2160x3840)
        const width=ratio>=1?shortEdge*ratio:shortEdge,height=ratio>=1?shortEdge:shortEdge/ratio;
        return{width:Math.max(2,Math.round(width/2)*2),height:Math.max(2,Math.round(height/2)*2)};
      }
      function getSelectedAspectRatio(sourceWidth=video.videoWidth,sourceHeight=video.videoHeight){return exportAspectRatios[$("#exportAspect").value]||(sourceWidth&&sourceHeight?sourceWidth/sourceHeight:16/9);}
      function formatFileSize(bytes){return bytes>=1e9?`${(bytes/1e9).toFixed(2)} GB`:`${(bytes/1e6).toFixed(1)} MB`;}
      function updateExportSummary(){
        const hasVideo=Boolean(state.loaded&&video.videoWidth&&video.videoHeight),duration=getSelectedRenderDuration(),start=Number($("#inPoint").value),end=Number($("#outPoint").value),validRange=Number.isFinite(start)&&Number.isFinite(end)&&start>=0&&end>start;
        $("#exportDuration").textContent=hasVideo&&duration>0?formatTimelineSeconds(duration):"—";
        $("#exportSummaryRange").textContent=hasVideo&&validRange?`${formatTime(start,true)} – ${formatTime(end,true)}`:"—";
        $("#exportSummaryFormat").textContent=$("#exportFormat").value.toUpperCase();
        if(!hasVideo||duration<=0){$("#exportEstimate").textContent="—";$("#exportResolution").textContent="—";return;}
        const size=getExportDimensions(),quality=$("#exportQuality").value==="source"?"Source":`${$("#exportQuality").value}p`,bitrate=getVideoBitrate(size)+160000;
        $("#exportEstimate").textContent=formatFileSize(duration*bitrate/8);
        $("#exportResolution").textContent=`${size.width} × ${size.height} · ${quality}`;
      }
      function updateExportDimensions(){
        const aspect=$("#exportAspect").value,quality=$("#exportQuality").selectedOptions[0].textContent,framing=$("#exportFit").value==="fill"?"center crop":$("#exportFit").value==="blur"?"full frame on blurred background":"full frame fit";
        if(!video.videoWidth||!video.videoHeight){
          const frame=aspect==="source"?"original aspect":aspect,resolution=$("#exportQuality").value==="source"?"source resolution":quality;
          $("#exportDimensions").textContent=`Selected ${frame} · ${resolution} · ${framing}; load a video to calculate output size`;
          $("#projectResolution").textContent=`${frame==="original aspect"?"Source":frame} · ${$("#exportQuality").value==="source"?"Source":`${$("#exportQuality").value}p`}`;
          updateFramingControls();updateExportSummary();
          return;
        }
        const size=getExportDimensions();
        $("#exportDimensions").textContent=`${size.width} × ${size.height} px · ${quality} · ${framing}`;
        const ratio=size.width/size.height,ratios=Object.keys(exportAspectRatios),nearest=ratios.find((item)=>Math.abs(exportAspectRatios[item]-ratio)<.015);
        $("#projectResolution").textContent=`${nearest||`${ratio.toFixed(2)}:1`} · ${$("#exportQuality").value==="source"?"Source":`${$("#exportQuality").value}p`}`;
        updateFramingControls();updateExportSummary();
      }
      function updateExportFormatLabels(){
        const format=$("#exportFormat").value,extension=format==="mp4"?"MP4":"WebM";
        $("#renderClip").textContent=`Download selected clip · ${extension}`;
        $("#topExport").textContent="Export";
        $("#saveRenderedClip").textContent=`Save rendered clip · ${extension}`;
      }
      function updateRenderProgress(fraction,message){
        const clamped=Math.max(0,Math.min(1,fraction));if(state.batch)updateBatchClipProgress(clamped);
        $("#renderProgressBar").value=clamped;
        $("#renderProgressLabel").textContent=/\d%/.test(message)?message:`${message} · ${Math.round(clamped*100)}%`;
        $("#renderProgress").hidden=false;
      }
      function getExportFps(){const choice=$("#exportFps")?$("#exportFps").value:"source",value=choice==="source"?state.frameRate:Number(choice);return Math.min(60,Math.max(1,Number.isFinite(value)?value:30));}
      function getVideoBitrate(size){const px=size.width*size.height,fps=getExportFps(),base=px<=520000?3500000:px<=1050000?7000000:px<=2300000?11000000:px<=4200000?17000000:26000000,factor=fps>=50?1.5:fps>30?1.25:fps<=24?.9:1;return Math.min(60000000,Math.round(base*factor));}
      function sequenceDuration(){return TimelineMath.sequenceDuration(state.segments);}
      function getClipById(clipId){return state.clips.find((clip)=>clip.id===clipId);}
      function getActiveClip(){return getClipById(state.activeClipId);}
      function getSelectedRenderDuration(){
        const start=Number($("#inPoint").value),end=Number($("#outPoint").value);
        if(!state.segments.length||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start)return 0;
        return getClipRanges(start,end).reduce((total,range)=>total+range.end-range.start,0);
      }
      function updateShortFormatStatus(){
        const hasVideo=Boolean(state.loaded&&state.clips.length&&video.videoWidth&&video.videoHeight),shortForm=$("#exportAspect").value==="9:16",duration=getSelectedRenderDuration(),tooLong=false;
        $("#longFormMode").classList.toggle("active",$("#exportAspect").value==="16:9");
        $("#shortFormMode").classList.toggle("active",shortForm);
        $("#longFormMode").setAttribute("aria-pressed",String($("#exportAspect").value==="16:9"));
        $("#shortFormMode").setAttribute("aria-pressed",String(shortForm));
        const notice=$("#formatNotice");
        notice.classList.toggle("warning",tooLong);
        notice.textContent=shortForm
            ?`Short-form vertical video selected${hasVideo?` · selected edit ${formatTimelineSeconds(duration)}`:""}.`
            :$("#exportAspect").value==="16:9"
              ?`Long-form widescreen selected${hasVideo?` · selected edit ${formatTimelineSeconds(duration)}`:""}.`
              :"Choose a format or keep a custom export frame.";
        $("#renderClip").disabled=!hasVideo||state.busy||tooLong;
        $("#topExport").disabled=!hasVideo||state.busy;
        $("#previewClip").disabled=!hasVideo||state.busy;
        $("#previewWorkspace").disabled=!hasVideo||state.busy;
        updateExportSummary();
        return tooLong;
      }
      function sourceToSequenceTime(sourceTime,clipId=state.activeClipId){return TimelineMath.sourceToSequenceTime(state.segments,sourceTime,clipId);}
      function editSnapshot(){return{clipOrder:state.clips.map((clip)=>clip.id),segments:state.segments.map((item)=>({...item})),markers:state.markers.map((item)=>({...item})),notes:state.notes.map((item)=>({...item})),tracks:state.tracks.map((item)=>({...item})),measurements:state.measurements.map((item)=>({...item})),texts:state.texts.map((item)=>({...item})),inPoint:$("#inPoint").value,outPoint:$("#outPoint").value};}
      function updateHistoryButtons(){$("#undoAction").disabled=!state.undoStack.length||state.busy;$("#redoAction").disabled=!state.redoStack.length||state.busy;}
      function saveEditHistory(){state.undoStack.push(editSnapshot());if(state.undoStack.length>50)state.undoStack.shift();state.redoStack=[];updateHistoryButtons();}
      function restoreClipStructure(snapshot){
        const ids=new Set(state.clips.map((clip)=>clip.id));
        if(Array.isArray(snapshot.clipOrder)){const rank=new Map(snapshot.clipOrder.map((id,i)=>[id,i]));state.clips.sort((a,b)=>(rank.has(a.id)?rank.get(a.id):Infinity)-(rank.has(b.id)?rank.get(b.id):Infinity));}
        state.segments=state.segments.filter((segment)=>ids.has(segment.clipId));
        const known=new Set(Array.isArray(snapshot.clipOrder)?snapshot.clipOrder:state.clips.map((clip)=>clip.id));
        state.clips.filter((clip)=>!known.has(clip.id)).forEach((clip)=>state.segments.push({clipId:clip.id,start:0,end:clip.duration}));
        const order=new Map(state.clips.map((clip,i)=>[clip.id,i]));
        state.segments=state.segments.map((segment,i)=>({segment,i})).sort((a,b)=>(order.get(a.segment.clipId)-order.get(b.segment.clipId))||(a.i-b.i)).map((entry)=>entry.segment);
      }
      function restoreEditSnapshot(snapshot){Object.assign(state,{segments:snapshot.segments.map((item)=>({...item})),markers:snapshot.markers.map((item)=>({...item})),notes:snapshot.notes.map((item)=>({...item})),tracks:snapshot.tracks.map((item)=>({...item})),measurements:snapshot.measurements.map((item)=>({...item})),texts:snapshot.texts.map((item)=>({...item}))});restoreClipStructure(snapshot);$("#inPoint").value=snapshot.inPoint;$("#outPoint").value=snapshot.outPoint;adjustTimelineRange();renderClipList();renderTimeline();renderNotes();renderTracks();renderTexts();drawOverlay();renderMoments();updateHistoryButtons();}
      function getSelectedAnnotation(){if(!state.selectedAnnotation)return null;return state.selectedAnnotation.type==="text"?state.texts.find((item)=>item.id===state.selectedAnnotation.id):state.tracks.find((item)=>item.id===state.selectedAnnotation.id);}
      function positionCanvasToolbar(type,item){const placement=type==="text"?(typeof item.y==="number"?(item.y<.3?"top":"other"):item.position&&item.position!=="auto"?item.position:item.kind==="caption"?"bottom":"top"):null;$("#canvasMiniToolbar").classList.toggle("toolbar-bottom",type==="text"?placement==="top":item.y<.3);}
      function selectCanvasItem(type,id){
        const item=type==="text"?state.texts.find((entry)=>entry.id===id):state.tracks.find((entry)=>entry.id===id);
        if(!item){state.selectedAnnotation=null;$("#canvasMiniToolbar").hidden=true;$("#canvasMiniToolbar").classList.remove("toolbar-bottom");renderTimeline();drawOverlay();return;}
        state.selectedAnnotation={type,id};$("#canvasMiniToolbar").hidden=false;
        const isText=type==="text";$("#miniToolbarLabel").textContent=isText?`Text · ${item.text.slice(0,24)}`:`Track point · ${formatTime(item.time,true)}`;
        positionCanvasToolbar(type,item);
        $("#miniTextControls").hidden=!isText;$("#miniTrackControls").hidden=isText;
        if(isText){$("#miniTextSize").value=item.size;$("#miniTextPosition").value=typeof item.x==="number"?"custom":item.position;}
        else{$("#miniTrackX").value=String(Number(item.x.toFixed(2)));$("#miniTrackY").value=String(Number(item.y.toFixed(2)));}
        renderTimeline();drawOverlay();
      }
      function selectCanvasItemAt(x,y){
        const matches=state.tracks.filter((item)=>item.clipId===state.activeClipId&&Math.abs(item.time-video.currentTime)<=.5/state.frameRate).map((item)=>({item,distance:Math.hypot(item.x-x,item.y-y)})).filter((entry)=>entry.distance<.045).sort((a,b)=>a.distance-b.distance);
        if(matches.length){selectCanvasItem("track",matches[0].item.id);return;}
        const text=[...state.texts].reverse().find((item)=>{
          if(item.clipId!==state.activeClipId||video.currentTime<item.start||video.currentTime>=item.end)return false;
          const position=item.position&&item.position!=="auto"?item.position:item.kind==="caption"?"bottom":"top";
          return x>=.08&&x<=.92&&(position==="top"?y<=.38:position==="center"?y>=.28&&y<=.72:y>=.62);
        });
        if(text){selectCanvasItem("text",text.id);return;}
        selectCanvasItem(null,null);
      }
      function getColorFilter(){return`brightness(${$("#colorBrightness").value}%) contrast(${$("#colorContrast").value}%) saturate(${$("#colorSaturation").value}%)`;}
      function applyColorAdjustments(){video.style.filter=getColorFilter();$("#colorBrightnessValue").value=`${$("#colorBrightness").value}%`;$("#colorContrastValue").value=`${$("#colorContrast").value}%`;$("#colorSaturationValue").value=`${$("#colorSaturation").value}%`;drawOverlay();}
      function sourceToSequenceBoundary(sourceTime,clipId=state.activeClipId){
        const exact=sourceToSequenceTime(sourceTime,clipId);if(exact!==null)return exact;
        let elapsed=0;
        for(const segment of state.segments){if(segment.clipId===clipId&&sourceTime<segment.start)return elapsed;elapsed+=segment.end-segment.start;}
        return elapsed;
      }
      function sequenceToSourceTime(sequenceTime){return TimelineMath.sequenceToSourceTime(state.segments,sequenceTime);}
      function getCurrentSequenceTime(){return sourceToSequenceBoundary(video.currentTime,state.activeClipId);}
      function seekSequenceTime(sequenceTime){
        const location=sequenceToSourceTime(sequenceTime);if(!location||typeof location!=="object")return;
        activateClip(location.clipId,location.time).catch((error)=>toast(error.message));
      }
      function seekActiveVideo(time,token){
        if(Math.abs(video.currentTime-time)<.02&&!video.seeking)return Promise.resolve();
        return new Promise((resolve,reject)=>{
          let timeout;const cleanup=()=>{clearTimeout(timeout);video.removeEventListener("seeked",onSeek);video.removeEventListener("error",onError);};
          const finish=(error)=>{cleanup();error?reject(error):resolve();},onSeek=()=>finish(),onError=()=>finish(token!==undefined&&token!==state.sourceLoadToken?null:new Error("The browser could not seek to the selected clip."));
          video.addEventListener("seeked",onSeek);video.addEventListener("error",onError);timeout=setTimeout(()=>{if(!video.seeking||Math.abs(video.currentTime-time)<.05){finish();return;}timeout=setTimeout(()=>finish(token!==undefined&&token!==state.sourceLoadToken?null:new Error("Timed out seeking within the selected clip.")),9400);},600);
          try{video.currentTime=time;}catch(error){finish(error);}
        });
      }
      async function activateClip(clipId,time,shouldPlay){
        const clip=getClipById(clipId);if(!clip)throw new Error("The selected timeline clip is no longer available.");
        const token=++state.sourceLoadToken,sourceChanged=state.mediaClipId!==clip.id||video.readyState<1;state.activeClipId=clip.id;state.file=clip.file;state.url=clip.url;
        state.switchingClip=true;
        try{
          if(sourceChanged){
            video.pause();state.mediaClipId=clip.id;
            await new Promise((resolve,reject)=>{
              let timeout;const cleanup=()=>{clearTimeout(timeout);video.removeEventListener("loadedmetadata",onReady);video.removeEventListener("error",onError);};
              const finish=(error)=>{cleanup();error?reject(error):resolve();},onReady=()=>finish(),onError=()=>finish(token!==state.sourceLoadToken?null:new Error(`The browser could not load ${clip.file.name}.`));
              video.addEventListener("loadedmetadata",onReady);video.addEventListener("error",onError);timeout=setTimeout(()=>finish(token!==state.sourceLoadToken?null:new Error(`Timed out loading ${clip.file.name}.`)),15000);
              video.src=clip.url;video.load();if(video.readyState>=1)finish();
            });
          }
          if(token!==state.sourceLoadToken)return false;
          await seekActiveVideo(time,token);if(token!==state.sourceLoadToken)return false;
          state.file=clip.file;state.url=clip.url;if(sourceChanged)updateExportDimensions();
          if(shouldPlay)await video.play();
          return true;
        }finally{if(token===state.sourceLoadToken){state.switchingClip=false;updateTime();}}
      }
      let toastTimer;
      function toast(message){const element=$("#toast");element.textContent=message;element.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{element.hidden=true;},3200);}
      function setStatus(element,message,kind){element.textContent=message;element.className=`status${kind?` ${kind}`:""}`;}
      function setLoaded(loaded){
        state.loaded=loaded;
        ["stepBack","playPause","stepForward","playbackRate","frameRate","seek","addMarker","saveNote","setIn","setOut","compareButton","splitClip","deleteSegment"].forEach((id)=>{$(`#${id}`).disabled=!loaded;});
        $("#deleteSegment").disabled=!loaded||state.busy||!state.rippleEnabled;
        $("#attachClips").disabled=!loaded||state.busy;$("#chooseVideo").disabled=state.busy;$("#clearSession").disabled=state.busy;
        $("#exportFormat").disabled=state.busy;
        $("#addOverlayText").disabled=!loaded||!$("#overlayText").value.trim();
        $("#sourceVolume").disabled=!loaded;$("#renderClip").disabled=!loaded||state.busy;$("#topExport").disabled=!loaded||state.busy;$("#emptyState").hidden=loaded;$("#fileName").textContent=state.file?state.file.name:"No video loaded";$("#projectFilename").textContent=state.file?state.file.name:"No video loaded";$("#stageTitle").textContent=state.file?state.file.name:"Review workspace";$("#chooseVideo").textContent=loaded?"Replace project":"Choose video";updateAIAvailability();updateHistoryButtons();
        $("#previewWorkspace").disabled=!loaded||state.busy;updateShortFormatStatus();updateFramingControls();
      }
      function updateTime(){
        if(state.clipPreview){
          const currentRange=state.clipPreview.ranges[state.clipPreview.index];
          if(!state.switchingClip&&currentRange&&(currentRange.clipId!==state.activeClipId||video.currentTime>=currentRange.end-.025||video.ended)){
            const nextRange=state.clipPreview.ranges[state.clipPreview.index+1];
            if(nextRange){state.clipPreview.index++;activateClip(nextRange.clipId,nextRange.start,true).catch((error)=>{stopClipPreview();setStatus($("#renderStatus"),error.message,"error");});return;}
            stopClipPreview("Clip preview finished. Adjust the range or preview again.",true);return;
          }
        }
        const segmentIndex=state.segments.findIndex((item)=>item.clipId===state.activeClipId&&video.currentTime>=item.start&&video.currentTime<item.end);
        if(!state.exporting&&!state.switchingClip&&state.segments.length&&segmentIndex<0){
          const nextInClip=state.segments.find((item)=>item.clipId===state.activeClipId&&item.start>video.currentTime);
          if(nextInClip){video.currentTime=nextInClip.start;return;}
          const activeSegments=state.segments.filter((item)=>item.clipId===state.activeClipId),last=activeSegments[activeSegments.length-1],lastIndex=state.segments.lastIndexOf(last);
          if(last&&(video.currentTime>=last.end-.025||video.ended)){
            const next=state.segments[lastIndex+1],wasPlaying=!video.paused||video.ended;video.pause();
            if(next){activateClip(next.clipId,next.start,wasPlaying).catch((error)=>toast(error.message));return;}
            if(video.currentTime>last.end)video.currentTime=last.end;
          }
        }else if(!state.exporting&&!state.switchingClip&&segmentIndex>=0&&(video.currentTime>=state.segments[segmentIndex].end-.025||video.ended)){
          const next=state.segments[segmentIndex+1],wasPlaying=!video.paused||video.ended;video.pause();
          if(next){activateClip(next.clipId,next.start,wasPlaying).catch((error)=>toast(error.message));return;}
        }
        $("#timeReadout").textContent=formatTime(getCurrentSequenceTime(),true);$("#projectFilename").textContent=state.file?state.file.name:"No video loaded";const sequenceTime=getCurrentSequenceTime();
        if(sequenceTime!==null)$("#seek").value=String(sequenceTime);
        updateTimelineCursor();drawOverlay();drawCurrentCompareFrame();
      }
      function drawOverlay(){
        const rect=overlay.getBoundingClientRect(),videoRect=video.getBoundingClientRect(),content=getVideoContentRect(),dpr=window.devicePixelRatio||1,w=Math.max(1,Math.round(rect.width*dpr)),h=Math.max(1,Math.round(rect.height*dpr));
        if(overlay.width!==w||overlay.height!==h){overlay.width=w;overlay.height=h;}ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,rect.width,rect.height);
        state.textHits=[];if(!videoRect.width||!content.width)return;
        const cropFrame=getTextCropFrame(rect);
        drawOverlayItems(ctx,{left:content.left-rect.left,top:content.top-rect.top,width:content.width,height:content.height},1,cropFrame||{left:0,top:0,width:rect.width,height:rect.height},cropFrame?"fill":"fit",true);
        drawFramingGuides(ctx,rect);
        if(state.textDrag&&state.textDrag.moved&&state.textDrag.snapX!==null){ctx.save();ctx.setLineDash([6,5]);ctx.strokeStyle="rgba(232,169,58,.9)";ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(state.textDrag.snapX,0);ctx.lineTo(state.textDrag.snapX,rect.height);ctx.stroke();ctx.restore();}
      }
      function drawOverlayItems(target,content,scale,frame,fitMode,showSelection=false,clipId=state.activeClipId,currentTime=video.currentTime,sourceWidth=video.videoWidth,sourceHeight=video.videoHeight){
        const {left,top,width,height}=content;
        const point=(x,y,label,color,selected)=>{const px=left+x*width,py=top+y*height;target.beginPath();target.arc(px,py,(selected?10:7)*scale,0,Math.PI*2);target.fillStyle=color;target.fill();target.strokeStyle=selected?"#e8a93a":"#0d0e0d";target.lineWidth=(selected?3:2)*scale;target.stroke();if(label){target.fillStyle="#fff";target.font=`${11*scale}px system-ui`;target.textAlign="left";target.textBaseline="alphabetic";target.fillText(label,px+10*scale,py-8*scale);}};
        state.tracks.filter((p)=>p.clipId===clipId&&Math.abs(p.time-currentTime)<=.5/state.frameRate).forEach((p,i)=>point(p.x,p.y,`T${i+1}`,"#f2c065",Boolean(showSelection&&state.selectedAnnotation&&state.selectedAnnotation.type==="track"&&state.selectedAnnotation.id===p.id)));
        state.measurements.filter((m)=>m.clipId===clipId&&Math.abs(m.time-currentTime)<=.5/state.frameRate).forEach((m)=>{target.beginPath();target.moveTo(left+m.x1*width,top+m.y1*height);target.lineTo(left+m.x2*width,top+m.y2*height);target.strokeStyle="#e8a93a";target.lineWidth=2*scale;target.stroke();point(m.x1,m.y1,"","#e8a93a");point(m.x2,m.y2,`${Math.round(Math.hypot((m.x2-m.x1)*sourceWidth,(m.y2-m.y1)*sourceHeight))} px`,"#e8a93a");});
        state.texts.filter((item)=>item.clipId===clipId&&currentTime>=item.start&&currentTime<item.end).forEach((item)=>{
          const textHeight=fitMode==="fill"?frame.height:height,sizeFactor=overlaySizeFactors[item.size]||1,baseSize=Math.max(18*scale,Math.min(64*scale,textHeight*(item.kind==="caption" ? .045 : .065))),fontSize=baseSize*sizeFactor,maxWidth=Math.min(width*.86,frame.width*.86),centerX=frame.left+frame.width/2;
          target.font=`700 ${fontSize}px system-ui`;target.textAlign="center";target.textBaseline="middle";
          const lines=[];let line="";
          item.text.split(/\s+/).forEach((word)=>{const candidate=line?`${line} ${word}`:word;if(line&&target.measureText(candidate).width>maxWidth){lines.push(line);line=word;}else line=candidate;});
          if(line)lines.push(line);
          const lineHeight=fontSize*1.24,boxWidth=Math.max(0,Math.min(frame.width-16*scale,Math.max(...lines.map((text)=>target.measureText(text).width))+fontSize)),boxHeight=lines.length*lineHeight+fontSize*.55;
          const textTop=fitMode==="fill"?frame.top:top,textBottom=fitMode==="fill"?frame.top+frame.height:top+height,referenceHeight=fitMode==="fill"?frame.height:height;
          const placement=item.position&&item.position!=="auto"?item.position:item.kind==="caption"?"bottom":"top",margin=referenceHeight*.055;
          let boxX=centerX-boxWidth/2,boxY=placement==="top"?textTop+margin:placement==="center"?textTop+(textBottom-textTop-boxHeight)/2:textBottom-boxHeight-margin;
          if(typeof item.x==="number"&&typeof item.y==="number"){const area=fitMode==="fill"?frame:{left,top,width,height};boxX=Math.max(frame.left,Math.min(frame.left+frame.width-boxWidth,area.left+item.x*area.width-boxWidth/2));boxY=Math.max(frame.top,Math.min(frame.top+frame.height-boxHeight,area.top+item.y*area.height-boxHeight/2));}
          const textCenterX=boxX+boxWidth/2;
          if(showSelection)state.textHits.push({id:item.id,x:boxX,y:boxY,w:boxWidth,h:boxHeight});
          target.fillStyle="rgba(0,0,0,.72)";target.fillRect(boxX,boxY,boxWidth,boxHeight);
          if(showSelection&&state.selectedAnnotation&&state.selectedAnnotation.type==="text"&&state.selectedAnnotation.id===item.id){target.strokeStyle="#e8a93a";target.lineWidth=2*scale;target.strokeRect(boxX,boxY,boxWidth,boxHeight);}
          target.fillStyle="#fff";
          lines.forEach((text,index)=>target.fillText(text,textCenterX,boxY+fontSize*.3+lineHeight*(index+.5),maxWidth));
        });
      }
      function getTextCropFrame(canvasRect){
        if(!state.loaded||$("#exportAspect").value==="source"||$("#exportFit").value!=="fill")return null;
        const guide=getFramingGuideGeometry();if(!guide||guide.width<=0)return null;
        return{left:guide.left-canvasRect.left,top:guide.top-canvasRect.top,width:guide.width,height:guide.height};
      }
      function getVideoContentRect(){
        const rect=video.getBoundingClientRect();if(!video.videoWidth||!video.videoHeight)return{left:rect.left,top:rect.top,width:0,height:0};
        const scale=Math.min(rect.width/video.videoWidth,rect.height/video.videoHeight),width=video.videoWidth*scale,height=video.videoHeight*scale;
        return{left:rect.left+(rect.width-width)/2,top:rect.top+(rect.height-height)/2,width,height};
      }
      function getHorizontalCropTravel(content=getVideoContentRect()){
        if($("#exportFit").value!=="fill"||!video.videoWidth||!video.videoHeight)return 0;
        const ratio=getSelectedAspectRatio(),sourceRatio=video.videoWidth/video.videoHeight;
        return ratio<sourceRatio?Math.max(0,(content.width-content.height*ratio)/2):0;
      }
      function updatePreviewPanTransform(){
        video.style.transform="";
        const travel=getHorizontalCropTravel();
        if(travel>0&&state.cropOffsetX)video.style.transform=`translateX(${state.cropOffsetX*travel}px)`;
      }
      function getFramingGuideGeometry(){
        const content=getVideoContentRect();if(!content.width||!content.height)return null;
        const ratio=getSelectedAspectRatio(),travel=getHorizontalCropTravel(content),baseLeft=content.left-state.cropOffsetX*travel;
        let width,height;
        if(content.width/content.height>ratio){height=content.height;width=height*ratio;}
        else{width=content.width;height=width/ratio;}
        return{left:baseLeft+(content.width-width)/2,top:content.top+(content.height-height)/2,width,height,sourceLeft:baseLeft,sourceTop:content.top,sourceWidth:content.width,sourceHeight:content.height,travel};
      }
      function drawFramingGuides(target,canvasRect){
        if(!state.loaded||$("#exportAspect").value==="source")return;
        const guide=getFramingGuideGeometry();if(!guide)return;
        const left=guide.left-canvasRect.left,top=guide.top-canvasRect.top,sourceLeft=guide.sourceLeft-canvasRect.left,sourceTop=guide.sourceTop-canvasRect.top;
        target.save();
        if($("#exportFit").value==="fill"){
          target.fillStyle="rgba(3,6,12,.58)";
          target.fillRect(sourceLeft,sourceTop,guide.sourceWidth,Math.max(0,top-sourceTop));
          target.fillRect(sourceLeft,top+guide.height,guide.sourceWidth,Math.max(0,sourceTop+guide.sourceHeight-top-guide.height));
          target.fillRect(sourceLeft,top,Math.max(0,left-sourceLeft),guide.height);
          target.fillRect(left+guide.width,top,Math.max(0,sourceLeft+guide.sourceWidth-left-guide.width),guide.height);
        }
        target.strokeStyle="#dbeafe";target.lineWidth=1.5;target.setLineDash([6,4]);target.strokeRect(left,top,guide.width,guide.height);target.setLineDash([]);
        if($("#exportFit").value==="fill"){
          const handleSize=8,handles=[[left,top],[left+guide.width,top],[left,top+guide.height],[left+guide.width,top+guide.height]];
          target.fillStyle="#0d0e0d";target.strokeStyle="#f2c065";target.lineWidth=2;
          handles.forEach(([x,y])=>{target.fillRect(x-handleSize/2,y-handleSize/2,handleSize,handleSize);target.strokeRect(x-handleSize/2,y-handleSize/2,handleSize,handleSize);});
        }
        if($("#exportAspect").value==="9:16"&&$("#safeZoneToggle").checked){
          const rightStart=left+guide.width*.8,bottomStart=top+guide.height*.78;
          target.fillStyle="rgba(251,113,133,.18)";target.fillRect(rightStart,top+guide.height*.06,guide.width*.2,guide.height*.68);
          target.fillStyle="rgba(251,191,36,.18)";target.fillRect(left,bottomStart,guide.width,guide.height*.22);
          target.strokeStyle="#fb7185";target.lineWidth=1;target.setLineDash([4,3]);target.strokeRect(rightStart,top+guide.height*.06,guide.width*.2,guide.height*.68);
          target.strokeStyle="#fbbf24";target.strokeRect(left,bottomStart,guide.width,guide.height*.22);target.setLineDash([]);
          target.strokeStyle="#34d399";target.strokeRect(left+guide.width*.06,top+guide.height*.05,guide.width*.7,guide.height*.7);
          target.fillStyle="#fff";target.font="700 9px system-ui";target.textAlign="center";target.textBaseline="middle";
          target.fillText("APP UI",rightStart+guide.width*.1,top+guide.height*.12);
          target.fillStyle="#fef3c7";target.fillText("CAPTION UI",left+guide.width/2,bottomStart+guide.height*.11);
        }
        target.restore();
      }
      function updateFramingControls(){
        const requested=$("#exportAspect").value,sourceRatio=video.videoWidth&&video.videoHeight?video.videoWidth/video.videoHeight:16/9;
        const quickAspects=["16:9","9:16","1:1","4:3"],active=requested==="source"?quickAspects.reduce((best,item)=>Math.abs(Math.log(exportAspectRatios[item]/sourceRatio))<Math.abs(Math.log(exportAspectRatios[best]/sourceRatio))?item:best,quickAspects[0]):requested;
        document.querySelectorAll(".aspect-button").forEach((button)=>{const selected=button.dataset.aspect===active;button.classList.toggle("active",selected);button.setAttribute("aria-pressed",String(selected));});
        $("#safeZoneControl").hidden=requested!=="9:16";$("#safeZoneToggle").disabled=!state.loaded||state.busy;
        updatePreviewPanTransform();
        const canPan=getHorizontalCropTravel()>1&&state.loaded;
        $("#stageWrap").classList.toggle("crop-draggable",canPan&&!state.busy);
        $("#framingHelp").textContent=!state.loaded?"Choose an aspect ratio to preview the export frame.":canPan?"Fill crop: drag inside the frame to re-center the subject.":$("#exportFit").value==="fit"?"Fit keeps the full image on black; guides show the target frame.":$("#exportFit").value==="blur"?"Fit keeps the full image over a blurred copy of itself; guides show the target frame.":"Crop handles show the output frame.";
        const previewAspect=getSelectedAspectRatio();
        $("#exportPreviewViewport").style.aspectRatio=String(previewAspect);
        $("#exportPreviewVideo").style.objectFit=$("#exportFit").value==="fill"?"cover":"contain";
        $("#exportPreviewVideo").style.objectPosition=`${50-state.cropOffsetX*50}% center`;
        document.querySelectorAll(".aspect-button").forEach((button)=>button.disabled=state.busy);
        drawOverlay();drawExportPreviewOverlay();
      }
      function drawExportPreviewOverlay(){
        drawExportPreviewBackdrop();
        const media=$("#exportPreviewVideo"),canvas=$("#exportPreviewOverlay"),rect=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
        if(!media.videoWidth||!media.videoHeight||!rect.width||!rect.height){canvas.width=1;canvas.height=1;return;}
        const width=Math.max(1,Math.round(rect.width*dpr)),height=Math.max(1,Math.round(rect.height*dpr));
        if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
        const target=canvas.getContext("2d");target.setTransform(dpr,0,0,dpr,0,0);target.clearRect(0,0,rect.width,rect.height);
        const fitMode=$("#exportFit").value,content=getOutputContentRect(rect.width,rect.height,media.videoWidth,media.videoHeight);
        drawOverlayItems(target,content,1,{left:0,top:0,width:rect.width,height:rect.height},fitMode,false,state.exportPreview&&state.exportPreview.range.clipId||state.activeClipId,media.currentTime,media.videoWidth,media.videoHeight);
      }
      function getOutputContentRect(width,height,sourceWidth=video.videoWidth,sourceHeight=video.videoHeight){
        const scale=$("#exportFit").value==="fill"?Math.max(width/sourceWidth,height/sourceHeight):Math.min(width/sourceWidth,height/sourceHeight);
        const contentWidth=sourceWidth*scale,contentHeight=sourceHeight*scale;
        const pan=$("#exportFit").value==="fill"?state.cropOffsetX*Math.max(0,(contentWidth-width)/2):0;
        return{left:(width-contentWidth)/2+pan,top:(height-contentHeight)/2,width:contentWidth,height:contentHeight,scale};
      }
      function renderTimeline(){
        const lane=$("#markerLane"),total=sequenceDuration();lane.replaceChildren();
        const zoom=Math.max(1,state.timelineZoom);$("#timelineContent").style.width=`${zoom*100}%`;$("#timelineZoomValue").value=`${zoom}×`;
        [...state.markers.map((x)=>({...x,type:"marker"})),...state.tracks.map((x)=>({...x,type:"track"}))].forEach((item)=>{const position=sourceToSequenceTime(item.time,item.clipId);if(position===null)return;const marker=document.createElement("button");marker.type="button";marker.className=`timeline-marker${item.type==="track"?" track-marker":""}`;if(item.type==="track"&&state.selectedAnnotation&&state.selectedAnnotation.type==="track"&&state.selectedAnnotation.id===item.id)marker.classList.add("selected");marker.style.left=`${total?Math.min(100,position/total*100):0}%`;marker.title=`${item.type==="track"?"Track point":item.label||"Marker"} · ${getClipById(item.clipId).file.name} · ${formatTime(item.time,true)}`;marker.setAttribute("aria-label",marker.title);marker.addEventListener("click",(event)=>{event.stopPropagation();if(item.type==="track")selectCanvasItem("track",item.id);activateClip(item.clipId,item.time).catch((error)=>toast(error.message));});lane.append(marker);});
        const ruler=$("#timeRuler");ruler.replaceChildren();
        if(total){for(let i=0;i<=4;i++){const tick=document.createElement("span");tick.textContent=formatTimelineSeconds(total*i/4);tick.style.left=`${i*25}%`;ruler.append(tick);}}
        const pieces=$("#timelineSegments");pieces.replaceChildren();
        state.segments.forEach((segment,index)=>{const piece=document.createElement("div");piece.className="timeline-segment";piece.style.width=`${total?(segment.end-segment.start)/total*100:0}%`;const clip=getClipById(segment.clipId),part=state.segments.slice(0,index).filter((item)=>item.clipId===segment.clipId).length+1;piece.title=`${clip?clip.file.name:"Clip"} · Piece ${part} · ${formatTime(segment.start,true)}–${formatTime(segment.end,true)}`;const label=document.createElement("span");label.textContent=`${clip?clip.file.name:"Clip"}${state.segments.filter((item)=>item.clipId===segment.clipId).length>1?` · ${part}`:""}`;piece.append(label);pieces.append(piece);});
        const textLane=$("#textLane");textLane.replaceChildren();
        state.texts.forEach((item)=>state.segments.filter((segment)=>segment.clipId===item.clipId).forEach((segment)=>{const start=Math.max(item.start,segment.start),end=Math.min(item.end,segment.end);if(end<=start||!total)return;const position=sourceToSequenceTime(start,item.clipId);if(position===null)return;const block=document.createElement("button");block.type="button";block.className=`timeline-text-overlay${item.kind==="title"?" title-overlay":""}`;if(state.selectedAnnotation&&state.selectedAnnotation.type==="text"&&state.selectedAnnotation.id===item.id)block.classList.add("selected");block.style.left=`${position/total*100}%`;block.style.width=`${(end-start)/total*100}%`;block.title=`${item.kind==="caption"?"Caption":"On-screen text"} · ${formatTime(start,true)}`;const label=document.createElement("span");label.textContent=item.text;block.append(label);block.addEventListener("click",(event)=>{event.stopPropagation();selectCanvasItem("text",item.id);activateClip(item.clipId,start).catch((error)=>toast(error.message));});textLane.append(block);}));
        const audioLane=$("#audioLane");audioLane.replaceChildren();audioLane.classList.toggle("has-music",Boolean(state.musicFile));
        if(state.musicFile&&total)audioLane.append(buildMusicBlock(total));
        $("#durationLabel").textContent=formatTimelineSeconds(total);$("#seek").max=String(total);updateTimelineSelection();updateTimelineCursor();
        $("#markerList").innerHTML=state.markers.length?state.markers.map((x,i)=>`<div class="list-row"><span class="list-main">${safeText(x.label||`Marker ${i+1}`)}</span><span class="list-meta">${formatTime(x.time,true)}</span><button class="text-button" data-jump="${x.time}" data-clip-id="${x.clipId}">Go</button></div>`).join(""):'<div class="empty-list">Markers you add will appear here.</div>';
        $("#markerList").querySelectorAll("[data-jump]").forEach((b)=>b.addEventListener("click",()=>activateClip(b.dataset.clipId,Number(b.dataset.jump)).catch((error)=>toast(error.message))));
      }
      function buildMusicBlock(total){
        const length=state.musicAudio&&Number.isFinite(state.musicAudio.duration)?getMusicLength():total;
        const block=document.createElement("div");block.className=`music-clip${state.musicSelected?" selected":""}`;block.tabIndex=0;block.setAttribute("role","slider");
        block.setAttribute("aria-label",`Background audio ${state.musicFile.name}. Arrow keys move it, Delete removes it.`);block.setAttribute("aria-valuemin","0");block.setAttribute("aria-valuemax",String(Math.round(total*100)/100));block.setAttribute("aria-valuenow",String(Math.round((state.musicStart||0)*100)/100));
        const startPct=Math.min(98,Math.max(0,(state.musicStart||0)/total*100));block.style.left=`${startPct}%`;block.style.width=`${Math.max(1,Math.min(100-startPct,length/total*100))}%`;
        block.title=`${state.musicFile.name} · starts ${formatTimelineSeconds(state.musicStart||0)} · ${formatTimelineSeconds(length)} long`;
        const label=document.createElement("span");label.className="music-clip-name";label.textContent=state.musicFile.name;
        const left=document.createElement("span");left.className="music-handle music-handle-left";left.setAttribute("aria-hidden","true");
        const right=document.createElement("span");right.className="music-handle music-handle-right";right.setAttribute("aria-hidden","true");
        const del=document.createElement("button");del.type="button";del.className="music-delete";del.textContent="✕";del.setAttribute("aria-label","Delete background audio");del.title="Delete audio";
        del.addEventListener("pointerdown",(e)=>e.stopPropagation());del.addEventListener("click",(e)=>{e.stopPropagation();$("#removeMusic").click();});
        block.append(left,label,del,right);
        const lane=$("#audioLane"),secondsPerPixel=()=>total/Math.max(1,lane.getBoundingClientRect().width);
        const round=(v)=>Math.round(v*1000)/1000;
        function begin(mode,event){
          event.preventDefault();event.stopPropagation();block.setPointerCapture(event.pointerId);state.musicSelected=true;block.classList.add("selected","dragging");
          const origin={x:event.clientX,start:state.musicStart||0,begin:getMusicBegin(),end:getMusicEnd()},duration=state.musicAudio.duration;
          const move=(e)=>{
            const dt=(e.clientX-origin.x)*secondsPerPixel();
            if(mode==="move"){state.musicStart=round(Math.min(Math.max(0,origin.start+dt),Math.max(0,total-.1)));}
            else if(mode==="left"){let d=Math.min(Math.max(dt,-origin.begin),origin.end-.1-origin.begin);d=Math.max(d,-origin.start);state.musicBegin=round(origin.begin+d);state.musicStart=round(origin.start+d);}
            else{const maxEnd=Math.min(duration,origin.begin+Math.max(.1,total-origin.start));state.musicEnd=round(Math.min(Math.max(origin.end+dt,origin.begin+.1),maxEnd));}
            clampFades();syncMusicInputs();
            const len=getMusicLength(),pct=Math.min(98,Math.max(0,state.musicStart/total*100));block.style.left=`${pct}%`;block.style.width=`${Math.max(1,Math.min(100-pct,len/total*100))}%`;
          };
          const up=()=>{block.removeEventListener("pointermove",move);block.removeEventListener("pointerup",up);block.removeEventListener("pointercancel",up);renderTimeline();const el=$("#audioLane .music-clip");if(el)el.focus({preventScroll:true});};
          block.addEventListener("pointermove",move);block.addEventListener("pointerup",up);block.addEventListener("pointercancel",up);
        }
        left.addEventListener("pointerdown",(e)=>begin("left",e));right.addEventListener("pointerdown",(e)=>begin("right",e));
        block.addEventListener("pointerdown",(e)=>{if(e.target===block||e.target===label)begin("move",e);});
        block.addEventListener("keydown",(e)=>{
          const step=e.shiftKey?1:.1;
          if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();state.musicStart=round(Math.min(Math.max(0,(state.musicStart||0)+(e.key==="ArrowLeft"?-step:step)),Math.max(0,total-.1)));syncMusicInputs();renderTimeline();const el=$("#audioLane .music-clip");if(el)el.focus({preventScroll:true});}
          else if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();e.stopPropagation();$("#removeMusic").click();}
        });
        return block;
      }
      function syncMusicInputs(){
        $("#musicStart").value=String(Math.round((state.musicStart||0)*1000)/1000);$("#musicBegin").value=String(Math.round(getMusicBegin()*1000)/1000);
        $("#musicFadeIn").value=String(Math.round(state.musicFadeIn*100)/100);$("#musicFadeOut").value=String(Math.round(state.musicFadeOut*100)/100);
      }
      function updateTimelineCursor(){const total=sequenceDuration(),position=sourceToSequenceTime(video.currentTime,state.activeClipId);$("#timelinePlayhead").style.left=`${total?Math.min(100,(position===null?total:position)/total*100):0}%`;}
      function updateTimelineSelection(){
        const total=sequenceDuration(),start=Number($("#inPoint").value),end=Number($("#outPoint").value),selection=$("#timelineSelection");
        if(!total||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>total){selection.hidden=true;updateShortFormatStatus();return;}
        selection.hidden=false;selection.style.left=`${start/total*100}%`;selection.style.width=`${(end-start)/total*100}%`;updateShortFormatStatus();
      }
      function renderTexts(){
        $("#textList").innerHTML=state.texts.length?state.texts.map((item)=>`<div class="list-row"><span class="list-main">${safeText(item.text)}</span><span class="list-meta">${safeText(getClipById(item.clipId).file.name)} · ${formatTime(item.start,true)}–${formatTime(item.end,true)}</span><button class="text-button" data-text-jump="${item.id}">Go</button><button class="text-button" data-text-delete="${item.id}" aria-label="Delete text overlay">Delete</button></div>`).join(""):'<div class="empty-list">No captions or text yet.</div>';
        $("#textList").querySelectorAll("[data-text-jump]").forEach((button)=>button.addEventListener("click",()=>{const item=state.texts.find((entry)=>entry.id===button.dataset.textJump);if(item)activateClip(item.clipId,item.start).catch((error)=>toast(error.message));}));
        $("#textList").querySelectorAll("[data-text-delete]").forEach((button)=>button.addEventListener("click",()=>{saveEditHistory();state.texts=state.texts.filter((item)=>item.id!==button.dataset.textDelete);if(state.selectedAnnotation&&state.selectedAnnotation.type==="text"&&state.selectedAnnotation.id===button.dataset.textDelete)selectCanvasItem(null,null);renderTexts();renderTimeline();drawOverlay();}));
      }
      function renderNotes(){ $("#noteList").innerHTML=state.notes.length?state.notes.map((x)=>`<div class="list-row"><span class="list-main">${safeText(x.text)}</span><span class="list-meta">${safeText(getClipById(x.clipId).file.name)} · ${formatTime(x.time,true)}</span><button class="text-button" data-jump="${x.time}" data-clip-id="${x.clipId}">Go</button></div>`).join(""):'<div class="empty-list">No notes yet.</div>';$("#noteList").querySelectorAll("[data-jump]").forEach((b)=>b.addEventListener("click",()=>activateClip(b.dataset.clipId,Number(b.dataset.jump)).catch((error)=>toast(error.message))));}
      function renderTracks(){ $("#trackList").innerHTML=state.tracks.length?state.tracks.map((x,i)=>`<div class="list-row"><span class="list-main">Point ${i+1}</span><span class="list-meta">${safeText(getClipById(x.clipId).file.name)} · ${formatTime(x.time,true)}</span><button class="text-button" data-jump="${x.time}" data-clip-id="${x.clipId}">Go</button></div>`).join(""):'<div class="empty-list">Select Track point, then click a subject in the frame.</div>';$("#trackList").querySelectorAll("[data-jump]").forEach((b)=>b.addEventListener("click",()=>activateClip(b.dataset.clipId,Number(b.dataset.jump)).catch((error)=>toast(error.message))));}
      function withTimeout(promise,ms,message){let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),ms);})]).finally(()=>clearTimeout(timer));}
      function clearRenderedClipDownload(){
        if(state.downloadUrl)URL.revokeObjectURL(state.downloadUrl);
        state.downloadUrl=null;$("#saveRenderedClip").hidden=true;$("#saveRenderedClip").removeAttribute("href");$("#saveRenderedClip").removeAttribute("download");
      }
      function createId(){return window.crypto&&crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random()}`;}
      // In the desktop app a restored video is a lightweight stand-in streamed from disk (media://), not a copy held in the browser.
      function makeNativeFile(info){return{name:info.name,size:info.size,type:info.type||"video/mp4",lastModified:info.mtime||0,__nativePath:info.path,__nativeUrl:info.url,slice(){throw new Error("This video is streamed from disk and cannot be uploaded in one piece by the browser.");}};}
      function fileUrl(file){return file&&file.__nativeUrl?file.__nativeUrl:URL.createObjectURL(file);}
      function readVideoMetadata(file){
        const url=fileUrl(file),probe=document.createElement("video");probe.crossOrigin="anonymous";probe.preload="metadata";
        return new Promise((resolve,reject)=>{
          let settled=false,timer;
          const cleanup=()=>{clearTimeout(timer);probe.removeEventListener("loadedmetadata",onReady);probe.removeEventListener("error",onError);probe.removeAttribute("src");probe.load();};
          const finish=(error,result)=>{if(settled)return;settled=true;cleanup();if(error){URL.revokeObjectURL(url);reject(error);}else resolve({...result,url});};
          const onReady=()=>{if(!Number.isFinite(probe.duration)||probe.duration<=0){finish(new Error(`${file.name} has no readable video duration.`));return;}finish(null,{duration:probe.duration,width:probe.videoWidth,height:probe.videoHeight});};
          const onError=()=>finish(new Error(`The browser could not read ${file.name}.`));
          probe.addEventListener("loadedmetadata",onReady);probe.addEventListener("error",onError);timer=setTimeout(()=>finish(new Error(`Timed out reading ${file.name}.`)),15000);
          probe.src=url;probe.load();
        });
      }
      function renderClipList(){
        const list=$("#clipList");list.replaceChildren();list.hidden=!state.clips.length;
        state.clips.forEach((clip,index)=>{
          const row=document.createElement("div");row.className="clip-list-item";
          const name=document.createElement("span");name.className="clip-list-name";name.textContent=`${index+1}. ${clip.file.name} · ${formatTimelineSeconds(clip.duration||0)}`;name.title=clip.file.name;row.append(name);
          const up=document.createElement("button");up.type="button";up.className="button";up.textContent="↑";up.title="Move clip earlier";up.setAttribute("aria-label",`Move ${clip.file.name} earlier`);up.disabled=index===0||state.busy;up.addEventListener("click",()=>moveClip(clip.id,-1));row.append(up);
          const down=document.createElement("button");down.type="button";down.className="button";down.textContent="↓";down.title="Move clip later";down.setAttribute("aria-label",`Move ${clip.file.name} later`);down.disabled=index===state.clips.length-1||state.busy;down.addEventListener("click",()=>moveClip(clip.id,1));row.append(down);
          const remove=document.createElement("button");remove.type="button";remove.className="button danger";remove.textContent="×";remove.title="Remove clip";remove.setAttribute("aria-label",`Remove ${clip.file.name}`);remove.disabled=state.clips.length===1||state.busy;remove.addEventListener("click",()=>removeClip(clip.id));row.append(remove);
          list.append(row);
        });
      }
      function adjustTimelineRange(){
        const total=sequenceDuration();let start=Number($("#inPoint").value),end=Number($("#outPoint").value);
        if(!Number.isFinite(start)||start<0)start=0;if(!Number.isFinite(end)||end<=start||end>total){start=0;end=total;}
        $("#inPoint").value=String(Number(start.toFixed(3)));$("#outPoint").value=String(Number(end.toFixed(3)));
      }
      function moveClip(clipId,offset){
        if(state.busy)return;
        stopClipPreview();clearRenderedClipDownload();
        const from=state.clips.findIndex((clip)=>clip.id===clipId),to=from+offset;if(from<0||to<0||to>=state.clips.length)return;
        saveEditHistory();const [clip]=state.clips.splice(from,1);state.clips.splice(to,0,clip);
        state.segments=state.clips.flatMap((item)=>state.segments.filter((segment)=>segment.clipId===item.id));
        adjustTimelineRange();renderClipList();renderTimeline();updateTime();
      }
      function removeClip(clipId){
        if(state.busy)return;
        stopClipPreview();clearRenderedClipDownload();
        const index=state.clips.findIndex((clip)=>clip.id===clipId);if(index<0||state.clips.length===1)return;
        const annotationCount=[state.markers,state.notes,state.tracks,state.measurements,state.texts].reduce((sum,list)=>sum+list.filter((item)=>item.clipId===clipId).length,0);
        if(annotationCount&&!window.confirm(`Removing this clip also deletes its ${annotationCount} marker/note/annotation item${annotationCount===1?"":"s"}, and this cannot be undone. Remove it?`))return;
        state.undoStack=[];state.redoStack=[];updateHistoryButtons();
        const [removed]=state.clips.splice(index,1),wasActive=state.activeClipId===clipId;
        URL.revokeObjectURL(removed.url);state.segments=state.segments.filter((segment)=>segment.clipId!==clipId);
        state.markers=state.markers.filter((item)=>item.clipId!==clipId);state.notes=state.notes.filter((item)=>item.clipId!==clipId);state.tracks=state.tracks.filter((item)=>item.clipId!==clipId);state.measurements=state.measurements.filter((item)=>item.clipId!==clipId);state.texts=state.texts.filter((item)=>item.clipId!==clipId);if(state.selectedAnnotation){state.selectedAnnotation=null;$("#canvasMiniToolbar").hidden=true;}state.shorts=[];state.moments=[];renderMoments();
        adjustTimelineRange();renderClipList();renderNotes();renderTracks();renderTexts();renderTimeline();setStatus($("#clipStatus"),`${removed.file.name} removed from the sequence.`,"success");
        if(wasActive){const next=state.clips[Math.min(index,state.clips.length-1)],firstSegment=state.segments.find((segment)=>segment.clipId===next.id);activateClip(next.id,firstSegment?firstSegment.start:0).then(updateAIAvailability).catch((error)=>toast(error.message));}
        else{updateShortFormatStatus();updateAIAvailability();}
      }
      async function attachFiles(files){
        if(state.busy||!state.loaded||!files.length)return;
        stopClipPreview();clearRenderedClipDownload();state.busy=true;setLoaded(true);updateShortFormatStatus();setStatus($("#clipStatus"),"Reading attached clip metadata locally…","");
        const pending=[];
        try{
          for(const file of files){
            if(!file.type.startsWith("video/"))throw new Error(`${file.name} is not a supported video file.`);
            const metadata=await readVideoMetadata(file);pending.push({id:createId(),file,url:metadata.url,duration:metadata.duration,width:metadata.width,height:metadata.height});
          }
          pending.forEach((clip)=>{state.clips.push(clip);state.segments.push({clipId:clip.id,start:0,end:clip.duration});});
          $("#outPoint").value=String(Number(sequenceDuration().toFixed(3)));renderClipList();renderTimeline();updateShortFormatStatus();
          setStatus($("#clipStatus"),`${pending.length} clip${pending.length===1?"":"s"} attached to the end of the sequence.`,"success");
        }catch(error){
          pending.forEach((clip)=>URL.revokeObjectURL(clip.url));setStatus($("#clipStatus"),error.message,"error");
        }finally{
          state.busy=false;setLoaded(true);renderClipList();updateShortFormatStatus();
        }
      }
      function loadFile(file){
        if(state.busy){toast("Wait for the current operation to finish before replacing the project.");return;}
        if(!file||!file.type.startsWith("video/")){toast("Choose a supported video file.");return;}
        stopClipPreview();stopExportPreview(true);clearRenderedClipDownload();$("#renderStatus").textContent="";state.cropOffsetX=0;video.style.transform="";$("#restoreBanner").hidden=true;
        state.clips.forEach((clip)=>URL.revokeObjectURL(clip.url));video.crossOrigin="anonymous";const clip={id:createId(),file,url:fileUrl(file),duration:null,width:0,height:0};
        Object.assign(state,{file,url:clip.url,clips:[clip],activeClipId:clip.id,mediaClipId:clip.id,sourceLoadToken:state.sourceLoadToken+1,segments:[],markers:[],notes:[],tracks:[],measurements:[],texts:[],measureStart:null,selectedAnnotation:null,shorts:[],moments:[],undoStack:[],redoStack:[]});$("#canvasMiniToolbar").hidden=true;$("#inPoint").value="0";$("#outPoint").value="0";$("#exportDimensions").textContent="Output size follows source video";$("#clipStatus").textContent="";updateHistoryButtons();
        $("#shortList").innerHTML='<div class="empty-list">Prompt-generated clip suggestions appear here. Rendering each suggestion is a separate local action.</div>';$("#comparePanel").classList.remove("visible");video.src=state.url;video.load();setLoaded(false);renderTimeline();renderNotes();renderTracks();renderTexts();setStatus($("#aiStatus"),"No video has been sent to AI.","");renderMoments();
      }
      $("#chooseVideo").addEventListener("click",()=>$("#videoFile").click());$("#videoFile").addEventListener("change",(e)=>{loadFile(e.target.files[0]);e.target.value="";});
      $("#attachClips").addEventListener("click",()=>$("#attachVideoFiles").click());$("#attachVideoFiles").addEventListener("change",(event)=>{stopExportPreview(true);attachFiles(Array.from(event.target.files||[]));event.target.value="";});
      const dropZone=$("#dropZone");["dragenter","dragover"].forEach((name)=>dropZone.addEventListener(name,(e)=>{e.preventDefault();dropZone.classList.add("dragging");}));["dragleave","drop"].forEach((name)=>dropZone.addEventListener(name,(e)=>{e.preventDefault();dropZone.classList.remove("dragging");}));dropZone.addEventListener("drop",(e)=>loadFile(e.dataTransfer.files[0]));
      video.addEventListener("loadedmetadata",()=>{
        const clip=getActiveClip();if(!clip)return;
        if(!Number.isFinite(clip.duration)||clip.duration<=0){
          clip.duration=video.duration;clip.width=video.videoWidth;clip.height=video.videoHeight;
          if(Number.isFinite(clip.duration)&&clip.duration>0)state.segments.push({clipId:clip.id,start:0,end:clip.duration});
          $("#outPoint").value=String(Number(sequenceDuration().toFixed(3)));
        }
        setLoaded(true);$("#seek").max=String(sequenceDuration());$("#durationLabel").textContent=formatTimelineSeconds(sequenceDuration());$("#videoDimensions").textContent=`${video.videoWidth} × ${video.videoHeight}`;updateExportDimensions();resizeOverlay();renderClipList();renderTimeline();
      });
      let frameLoopActive=false;
      function startFrameLoop(){
        if(frameLoopActive||video.paused||video.ended)return;frameLoopActive=true;
        const tick=()=>{frameLoopActive=false;if(video.paused||video.ended)return;updateTime();startFrameLoop();};
        if(typeof video.requestVideoFrameCallback==="function")video.requestVideoFrameCallback(tick);else requestAnimationFrame(tick);
      }
      video.addEventListener("timeupdate",updateTime);video.addEventListener("playing",startFrameLoop);video.addEventListener("seeked",updateTime);video.addEventListener("ended",updateTime);video.addEventListener("play",()=>{$("#playPause").textContent="Ⅱ";startFrameLoop();syncMusicToVideo();});video.addEventListener("pause",()=>{$("#playPause").textContent="▶";if(!state.exporting&&!state.busy&&!state.clipPreview&&state.musicAudio)stopMusic();});video.addEventListener("seeked",()=>{if(!video.paused)syncMusicToVideo();});video.addEventListener("error",()=>toast("This browser could not decode the selected video."));window.addEventListener("resize",resizeOverlay);
      $("#playPause").addEventListener("click",()=>video.paused?video.play().catch((error)=>toast(error.message)):video.pause());$("#stepBack").addEventListener("click",()=>{video.pause();seekSequenceTime(Math.max(0,getCurrentSequenceTime()-1/state.frameRate));});$("#stepForward").addEventListener("click",()=>{video.pause();seekSequenceTime(Math.min(sequenceDuration(),getCurrentSequenceTime()+1/state.frameRate));});$("#playbackRate").addEventListener("change",(e)=>{video.playbackRate=Number(e.target.value);});$("#frameRate").addEventListener("change",(e)=>{state.frameRate=Number(e.target.value);updateExportSummary();});if($("#exportFps"))$("#exportFps").addEventListener("change",updateExportSummary);$("#seek").addEventListener("input",(e)=>seekSequenceTime(Number(e.target.value)));
      document.querySelectorAll(".aspect-button").forEach((button)=>button.addEventListener("click",()=>{if(state.busy)return;$("#exportAspect").value=button.dataset.aspect;updateExportDimensions();updateShortFormatStatus();}));
      $("#safeZoneToggle").addEventListener("change",drawOverlay);
      $("#longFormMode").addEventListener("click",()=>{if(state.busy)return;$("#exportAspect").value="16:9";updateExportDimensions();updateShortFormatStatus();});
      $("#shortFormMode").addEventListener("click",()=>{if(state.busy)return;$("#exportAspect").value="9:16";updateExportDimensions();updateShortFormatStatus();});
      $("#exportFit").addEventListener("change",()=>{state.fitChosen=true;});$("#exportAspect").addEventListener("change",()=>{if($("#exportAspect").value==="9:16"&&!state.fitChosen&&$("#exportFit").value==="fit")$("#exportFit").value="blur";updateExportDimensions();updateShortFormatStatus();});$("#exportFit").addEventListener("change",updateExportDimensions);$("#exportQuality").addEventListener("change",updateExportDimensions);$("#exportFormat").addEventListener("change",()=>{clearRenderedClipDownload();updateExportFormatLabels();updateExportSummary();});$("#cancelRender").addEventListener("click",()=>{if(!state.busy)return;state.cancelRequested=true;$("#cancelRender").disabled=true;if(state.nativeExporting&&window.desktopAPI)window.desktopAPI.cancelExport();setStatus($("#renderStatus"),"Canceling local render…","");video.pause();if(state.musicAudio)state.musicAudio.pause();if(state.exportAbort){try{state.exportAbort();}catch{}}if(state.ffmpeg)state.ffmpeg.terminate();});
      function updateFullscreenButton(){const expanded=document.fullscreenElement===layout||layout.classList.contains("focus-mode");$("#fullscreenToggle").textContent=expanded?"✕ Exit fullscreen":"⛶ Fullscreen";$("#fullscreenToggle").setAttribute("aria-label",expanded?"Exit fullscreen editing workspace":"Expand editing workspace to fullscreen");}
      $("#fullscreenToggle").addEventListener("click",async()=>{if(document.fullscreenElement===layout){await document.exitFullscreen();updateFullscreenButton();return;}if(layout.classList.contains("focus-mode")){layout.classList.remove("focus-mode");updateFullscreenButton();return;}if(typeof layout.requestFullscreen!=="function"){layout.classList.add("focus-mode");updateFullscreenButton();return;}try{await layout.requestFullscreen();}catch(error){layout.classList.add("focus-mode");updateFullscreenButton();toast("Browser fullscreen was blocked; expanded editing workspace instead.");}});
      document.addEventListener("fullscreenchange",updateFullscreenButton);
      $("#timelineTrack").addEventListener("click",(e)=>seekTimelineAt(e,e.currentTarget));$("#textLane").addEventListener("click",(e)=>seekTimelineAt(e,e.currentTarget));$("#markerLane").addEventListener("click",(e)=>seekTimelineAt(e,e.currentTarget));$("#audioLane").addEventListener("click",(e)=>seekTimelineAt(e,e.currentTarget));$("#timeRuler").addEventListener("click",(e)=>seekTimelineAt(e,e.currentTarget));
      function snapSequenceTime(time){
        if(!state.snapEnabled)return time;
        const points=[0,sequenceDuration(),...state.markers.map((item)=>sourceToSequenceTime(item.time,item.clipId))];
        let boundary=0;
        state.segments.forEach((segment,index)=>{boundary+=segment.end-segment.start;if(index<state.segments.length-1)points.push(boundary);});
        const nearest=points.filter(Number.isFinite).reduce((best,point)=>Math.abs(point-time)<Math.abs(best-time)?point:best,time);
        return Math.abs(nearest-time)<=.25?nearest:time;
      }
      function seekTimelineAt(event,element){const total=sequenceDuration();if(!total)return;const rect=element.getBoundingClientRect(),time=Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width))*total;seekSequenceTime(snapSequenceTime(time));}
      $("#splitClip").addEventListener("click",()=>{
        stopClipPreview();
        const index=state.segments.findIndex((segment)=>segment.clipId===state.activeClipId&&video.currentTime>=segment.start&&video.currentTime<segment.end),segment=state.segments[index],frame=1/state.frameRate;
        if(!segment||video.currentTime<=segment.start+frame/2||video.currentTime>=segment.end-frame/2){toast("Move the playhead inside a piece before splitting.");return;}
        saveEditHistory();state.segments.splice(index,1,{clipId:segment.clipId,start:segment.start,end:video.currentTime},{clipId:segment.clipId,start:video.currentTime,end:segment.end});renderTimeline();toast("Split at the playhead. Move into a piece and choose Delete piece to remove it.");
      });
      $("#deleteSegment").addEventListener("click",()=>{
        stopClipPreview();
        const index=state.segments.findIndex((segment)=>segment.clipId===state.activeClipId&&video.currentTime>=segment.start&&video.currentTime<segment.end);
        if(index<0){toast("Move the playhead onto a video piece first.");return;}
        if(state.segments.length===1){toast("A video must keep at least one piece.");return;}
        if(!state.rippleEnabled){toast("Ripple is off, but this timeline currently supports ripple deletion only.");return;}
        saveEditHistory();const removed=state.segments.splice(index,1)[0],next=state.segments[index],previous=state.segments[index-1],target=next?{clipId:next.clipId,time:next.start}:{clipId:previous.clipId,time:Math.max(previous.start,previous.end-1/state.frameRate)};
        video.pause();adjustTimelineRange();renderTimeline();activateClip(target.clipId,target.time).catch((error)=>toast(error.message));toast(`Removed ${formatTime(removed.start,false)}–${formatTime(removed.end,false)}; later pieces shifted left.`);
      });
      $("#addMarker").addEventListener("click",()=>{const label=prompt("Name this marker (optional):","");if(label===null)return;saveEditHistory();state.markers.push({clipId:state.activeClipId,time:video.currentTime,label:label.trim()});state.markers.sort((a,b)=>sourceToSequenceTime(a.time,a.clipId)-sourceToSequenceTime(b.time,b.clipId));renderTimeline();});
      $("#saveNote").addEventListener("click",()=>{const field=$("#noteInput"),text=field.value.trim();if(!text){field.focus();return;}saveEditHistory();state.notes.push({clipId:state.activeClipId,time:video.currentTime,text});state.notes.sort((a,b)=>sourceToSequenceTime(a.time,a.clipId)-sourceToSequenceTime(b.time,b.clipId));field.value="";renderNotes();});$("#noteInput").addEventListener("keydown",(e)=>{if(e.key==="Enter")$("#saveNote").click();});
      document.querySelectorAll("[data-tool]").forEach((button)=>button.addEventListener("click",()=>{state.tool=button.dataset.tool;state.measureStart=null;document.querySelectorAll("[data-tool]").forEach((item)=>item.classList.toggle("active",item===button));overlay.style.cursor=state.tool==="select"?"default":"crosshair";$("#toolHelp").textContent=state.tool==="measure"?"Click two points in the image to measure their distance in source pixels (not real-world units).":state.tool==="track"?"Click a subject to add a manually placed point at this frame. Add more points as you step through frames.":"Choose a tool, then click or tap the video. With Select, drag a caption to move it. Measurements and track points are manual annotations; no automatic detection runs."; }));
      overlay.addEventListener("pointerdown",(event)=>{
        if(event.button!==0||state.busy||!state.loaded||state.tool!=="select")return;
        const box=overlay.getBoundingClientRect(),px=event.clientX-box.left,py=event.clientY-box.top,slop=event.pointerType==="touch"?10:4;
        const hit=[...state.textHits].reverse().find((h)=>px>=h.x-slop&&px<=h.x+h.w+slop&&py>=h.y-slop&&py<=h.y+h.h+slop);
        if(hit){
          state.textDrag={pointerId:event.pointerId,id:hit.id,startX:px,startY:py,box:{x:hit.x,y:hit.y,w:hit.w,h:hit.h},moved:false,snapX:null};
          overlay.setPointerCapture(event.pointerId);event.preventDefault();return;
        }
        const guide=getFramingGuideGeometry(),travel=getHorizontalCropTravel();
        if(!guide||travel<=1||event.clientX<guide.left||event.clientX>guide.left+guide.width||event.clientY<guide.top||event.clientY>guide.top+guide.height)return;
        state.cropPointer={pointerId:event.pointerId,startX:event.clientX,startOffset:state.cropOffsetX,travel,moved:false};
        overlay.setPointerCapture(event.pointerId);$("#stageWrap").classList.add("crop-dragging");event.preventDefault();
      });
      overlay.addEventListener("pointermove",(event)=>{
        const td=state.textDrag;
        if(td&&td.pointerId===event.pointerId){
          const box=overlay.getBoundingClientRect(),px=event.clientX-box.left,py=event.clientY-box.top;
          if(!td.moved){if(Math.hypot(px-td.startX,py-td.startY)<5)return;td.moved=true;saveEditHistory();selectCanvasItem("text",td.id);overlay.style.cursor="grabbing";}
          const item=state.texts.find((entry)=>entry.id===td.id),content=getVideoContentRect();if(!item||!content.width)return;
          const area=getTextCropFrame(box)||{left:content.left-box.left,top:content.top-box.top,width:content.width,height:content.height};
          let cx=td.box.x+td.box.w/2+(px-td.startX),cy=td.box.y+td.box.h/2+(py-td.startY);
          cx=Math.max(area.left+td.box.w/2,Math.min(area.left+area.width-td.box.w/2,cx));cy=Math.max(area.top+td.box.h/2,Math.min(area.top+area.height-td.box.h/2,cy));
          const mid=area.left+area.width/2;td.snapX=Math.abs(cx-mid)<8?mid:null;if(td.snapX!==null)cx=mid;
          item.x=Math.round(((cx-area.left)/area.width)*1000)/1000;item.y=Math.round(((cy-area.top)/area.height)*1000)/1000;
          item.position="auto";$("#miniTextPosition").value="custom";drawOverlay();return;
        }
        const drag=state.cropPointer;if(!drag||drag.pointerId!==event.pointerId)return;
        const delta=event.clientX-drag.startX;if(Math.abs(delta)>2)drag.moved=true;
        if(drag.moved){state.cropOffsetX=Math.max(-1,Math.min(1,drag.startOffset+delta/drag.travel));updatePreviewPanTransform();drawOverlay();}
      });
      const finishTextDrag=(event)=>{
        const td=state.textDrag;if(!td||td.pointerId!==event.pointerId)return;
        state.suppressOverlayClick=td.moved;state.textDrag=null;overlay.style.cursor="";
        if(overlay.hasPointerCapture(event.pointerId))overlay.releasePointerCapture(event.pointerId);
        if(td.moved){const item=state.texts.find((entry)=>entry.id===td.id);if(item)positionCanvasToolbar("text",item);renderTimeline();renderTexts();drawOverlay();}
      };
      overlay.addEventListener("pointerup",finishTextDrag);overlay.addEventListener("pointercancel",finishTextDrag);
      const finishCropDrag=(event)=>{
        const drag=state.cropPointer;if(!drag||drag.pointerId!==event.pointerId)return;
        state.suppressOverlayClick=drag.moved;state.cropPointer=null;$("#stageWrap").classList.remove("crop-dragging");
        if(overlay.hasPointerCapture(event.pointerId))overlay.releasePointerCapture(event.pointerId);
      };
      overlay.addEventListener("pointerup",finishCropDrag);overlay.addEventListener("pointercancel",finishCropDrag);
      overlay.addEventListener("click",(e)=>{if(state.suppressOverlayClick){state.suppressOverlayClick=false;return;}if(!state.file)return;const r=getVideoContentRect();if(!r.width||e.clientX<r.left||e.clientX>r.left+r.width||e.clientY<r.top||e.clientY>r.top+r.height)return;const x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;if(state.tool==="select"){selectCanvasItemAt(x,y);return;}if(state.tool==="track"){saveEditHistory();const track={id:createId(),clipId:state.activeClipId,time:video.currentTime,x,y};state.tracks.push(track);state.tracks.sort((a,b)=>sourceToSequenceTime(a.time,a.clipId)-sourceToSequenceTime(b.time,b.clipId));renderTracks();selectCanvasItem("track",track.id);}else if(!state.measureStart||state.measureStart.clipId!==state.activeClipId){state.measureStart={clipId:state.activeClipId,x,y};toast("Click the second point to complete the measurement.");}else{saveEditHistory();state.measurements.push({clipId:state.activeClipId,time:video.currentTime,x1:state.measureStart.x,y1:state.measureStart.y,x2:x,y2:y});state.measureStart=null;drawOverlay();}});
      function resizeOverlay(){updatePreviewPanTransform();drawOverlay();drawExportPreviewOverlay();}
      function setClipPoint(id){stopClipPreview();$(`#${id}`).value=String(Number(getCurrentSequenceTime().toFixed(3)));updateTimelineSelection();updateExportSummary();}$("#setIn").addEventListener("click",()=>setClipPoint("inPoint"));$("#setOut").addEventListener("click",()=>setClipPoint("outPoint"));["inPoint","outPoint"].forEach((id)=>$(`#${id}`).addEventListener("input",()=>{stopClipPreview();updateTimelineSelection();updateExportSummary();}));
      $("#overlayText").addEventListener("input",()=>{$("#addOverlayText").disabled=!state.file||!$("#overlayText").value.trim();});
      $("#addOverlayText").addEventListener("click",()=>{
        const text=$("#overlayText").value.trim(),duration=Number($("#overlayDuration").value),start=video.currentTime,end=Math.min(video.duration,start+duration);
        if(!text){$("#overlayText").focus();return;}
        if(!Number.isFinite(duration)||duration<.5||duration>3600){toast("Choose a text duration between 0.5 and 3600 seconds.");return;}
        if(end<=start){toast("There is no remaining video time at the playhead.");return;}
        const id=createId();
        saveEditHistory();state.texts.push({id,clipId:state.activeClipId,text,kind:$("#overlayKind").value,size:$("#overlaySize").value,position:$("#overlayPosition").value,start,end});state.texts.sort((a,b)=>sourceToSequenceTime(a.start,a.clipId)-sourceToSequenceTime(b.start,b.clipId));$("#overlayText").value="";$("#addOverlayText").disabled=true;renderTexts();selectCanvasItem("text",id);
      });
      $("#miniTextSize").addEventListener("change",(event)=>{const item=getSelectedAnnotation();if(!item||state.selectedAnnotation.type!=="text"||item.size===event.target.value)return;saveEditHistory();item.size=event.target.value;renderTimeline();drawOverlay();});
      $("#miniTextPosition").addEventListener("change",(event)=>{const item=getSelectedAnnotation();if(!item||state.selectedAnnotation.type!=="text"||event.target.value==="custom"||(item.position===event.target.value&&typeof item.x!=="number"))return;saveEditHistory();item.position=event.target.value;delete item.x;delete item.y;positionCanvasToolbar("text",item);renderTimeline();drawOverlay();});
      ["miniTrackX","miniTrackY"].forEach((id)=>$(`#${id}`).addEventListener("change",(event)=>{const item=getSelectedAnnotation();if(!item||state.selectedAnnotation.type!=="track")return;const value=Number(event.target.value);if(!Number.isFinite(value)||value<0||value>1){event.target.value=String(item[id==="miniTrackX"?"x":"y"]);return;}const key=id==="miniTrackX"?"x":"y";if(item[key]===value)return;saveEditHistory();item[key]=value;if(key==="y")positionCanvasToolbar("track",item);drawOverlay();}));
      $("#deleteCanvasItem").addEventListener("click",()=>{const selection=state.selectedAnnotation;if(!selection)return;saveEditHistory();if(selection.type==="text")state.texts=state.texts.filter((item)=>item.id!==selection.id);else state.tracks=state.tracks.filter((item)=>item.id!==selection.id);state.selectedAnnotation=null;$("#canvasMiniToolbar").hidden=true;renderTexts();renderTracks();renderTimeline();drawOverlay();});
      $("#closeCanvasToolbar").addEventListener("click",()=>selectCanvasItem(null,null));
      function captureFrame(canvas){if(!video.videoWidth||!video.videoHeight)return false;canvas.width=video.videoWidth;canvas.height=video.videoHeight;const context=canvas.getContext("2d");context.filter=getColorFilter();context.drawImage(video,0,0,canvas.width,canvas.height);context.filter="none";return true;}
      $("#compareButton").addEventListener("click",()=>{if(!captureFrame($("#savedFrame")))return;$("#comparePanel").classList.add("visible");drawCurrentCompareFrame();});function drawCurrentCompareFrame(){if($("#comparePanel").classList.contains("visible"))captureFrame($("#currentFrame"));}$("#closeCompare").addEventListener("click",()=>$("#comparePanel").classList.remove("visible"));
      function getClipRange(){const start=Number($("#inPoint").value),end=Number($("#outPoint").value);if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>sequenceDuration())throw new Error("Choose a valid in/out range within the edited timeline.");return{start,end};}
      function getClipRanges(start,end){return TimelineMath.getClipRanges(state.segments,start,end);}
      function getSequenceRangeForSource(clipId,start,end){return TimelineMath.getSequenceRangeForSource(state.segments,clipId,start,end);}
      function stopClipPreview(message,atEnd){
        if(!state.clipPreview)return;
        const ranges=state.clipPreview.ranges;state.clipPreview=null;video.pause();
        if(state.musicAudio)state.musicAudio.pause();
        if(atEnd){const last=ranges[ranges.length-1],frameStep=Math.min(1/state.frameRate,(last.end-last.start)/2);activateClip(last.clipId,Math.max(last.start,last.end-frameStep/2)).then(updateTime).catch((error)=>toast(error.message));}
        $("#previewClip").textContent="Preview selected edit";$("#previewClip").setAttribute("aria-pressed","false");$("#workspacePreviewToggle").hidden=true;$("#stageTitle").textContent=state.file?state.file.name:"Review workspace";
        if(message)setStatus($("#renderStatus"),message,"success");
      }
      async function previewSelectedRange(){
        if(state.busy)return;
        if(state.clipPreview){stopClipPreview("Clip preview stopped. Adjust the range or preview again.");return;}
        try{
          const range=getClipRange(),ranges=getClipRanges(range.start,range.end);
          if(!ranges.length)throw new Error("The selected source range contains no remaining video pieces.");
          stopExportPreview(true);state.clipPreview={ranges,index:0};$("#previewClip").textContent="Stop preview";$("#previewClip").setAttribute("aria-pressed","true");$("#workspacePreviewToggle").hidden=false;$("#stageTitle").textContent=`Clip preview · ${formatTime(range.start,false)}–${formatTime(range.end,false)}`;
          setStatus($("#renderStatus"),"Previewing the selected edit in the review workspace; deleted pieces are skipped.","");
          video.pause();if(state.musicAudio)startMusicAt(range.start);await activateClip(ranges[0].clipId,ranges[0].start,true);
        }catch(error){stopClipPreview();setStatus($("#renderStatus"),error.message,"error");}
      }
      function waitForExportPreviewMetadata(clip){
        const media=$("#exportPreviewVideo");if(media.currentSrc===clip.url&&media.readyState>=1)return Promise.resolve();
        return new Promise((resolve,reject)=>{
          let timeout;const cleanup=()=>{clearTimeout(timeout);media.removeEventListener("loadedmetadata",onReady);media.removeEventListener("error",onError);};
          const finish=(error)=>{cleanup();error?reject(error):resolve();},onReady=()=>finish(),onError=()=>finish(new Error(`The preview could not decode ${clip.file.name}.`));
          media.pause();media.addEventListener("loadedmetadata",onReady);media.addEventListener("error",onError);timeout=setTimeout(()=>finish(new Error(`Timed out loading ${clip.file.name} for preview.`)),15000);
          media.src=clip.url;media.load();if(media.readyState>=1)finish();
        });
      }
      function seekExportPreview(time){
        const media=$("#exportPreviewVideo");if(Math.abs(media.currentTime-time)<.015&&!media.seeking)return Promise.resolve();
        return new Promise((resolve,reject)=>{
          let timeout;const cleanup=()=>{clearTimeout(timeout);media.removeEventListener("seeked",onSeek);media.removeEventListener("error",onError);};
          const finish=(error)=>{cleanup();error?reject(error):resolve();},onSeek=()=>finish(),onError=()=>finish(new Error("The preview could not seek to the selected edit range."));
          media.addEventListener("seeked",onSeek);media.addEventListener("error",onError);timeout=setTimeout(()=>{if(!media.seeking||Math.abs(media.currentTime-time)<.05){finish();return;}timeout=setTimeout(()=>finish(new Error("Timed out seeking within the export preview.")),9400);},600);
          try{media.currentTime=time;}catch(error){finish(error);}
        });
      }
      async function setExportPreviewRange(index,shouldPlay){
        const preview=state.exportPreview;if(!preview)return;
        const range=preview.ranges[index],clip=range&&getClipById(range.clipId);if(!clip)throw new Error("A clip in the selected preview is no longer available.");
        preview.index=index;preview.range=range;preview.loading=true;
        const media=$("#exportPreviewVideo");await waitForExportPreviewMetadata(clip);
        if(state.exportPreview!==preview)return;
        await seekExportPreview(range.start);if(state.exportPreview!==preview)return;
        preview.loading=false;$("#exportPreviewPlaceholder").hidden=true;drawExportPreviewOverlay();
        if(shouldPlay)await media.play();
      }
      function stopExportPreview(clearSource=false){
        const media=$("#exportPreviewVideo");state.exportPreview=null;media.pause();
        if(state.musicAudio)state.musicAudio.pause();
        $("#previewClip").textContent="Preview selected edit";$("#previewClip").setAttribute("aria-pressed","false");
        if(clearSource){media.removeAttribute("src");media.load();$("#exportPreviewPlaceholder").hidden=false;}
        drawExportPreviewOverlay();
      }
      function updateExportPreview(){
        const preview=state.exportPreview,media=$("#exportPreviewVideo");
        if(!preview||preview.loading)return;
        drawExportPreviewOverlay();
        const range=preview.range;if(!range)return;
        if(media.currentTime<range.start-.03){seekExportPreview(range.start).catch((error)=>setStatus($("#renderStatus"),error.message,"error"));return;}
        if(media.currentTime<range.end-.025&&!media.ended)return;
        const next=preview.index+1;
        if(next<preview.ranges.length){setExportPreviewRange(next,true).catch((error)=>{if(state.exportPreview===preview){stopExportPreview();setStatus($("#renderStatus"),error.message,"error");}});return;}
        const finalFrame=Math.max(range.start,range.end-Math.min(1/state.frameRate,.025));
        state.exportPreview=null;media.pause();media.currentTime=finalFrame;
        $("#previewClip").textContent="Preview selected edit";$("#previewClip").setAttribute("aria-pressed","false");
        if(state.musicAudio)state.musicAudio.pause();drawExportPreviewOverlay();
      }
      async function toggleExportPreview(){
        if(state.busy)return;
        if(state.exportPreview){stopExportPreview();return;}
        try{
          const range=getClipRange(),ranges=getClipRanges(range.start,range.end);
          if(!ranges.length)throw new Error("The selected range contains no remaining video pieces.");
          stopClipPreview();state.exportPreview={ranges,index:0,range:ranges[0],loading:true};
          $("#previewClip").textContent="Stop preview";$("#previewClip").setAttribute("aria-pressed","true");$("#exportPreviewPlaceholder").hidden=true;
          await setExportPreviewRange(0,true);
        }catch(error){if(state.exportPreview)stopExportPreview();setStatus($("#renderStatus"),error.message,"error");}
      }
      $("#previewClip").addEventListener("click",toggleExportPreview);
      $("#previewWorkspace").addEventListener("click",()=>{previewSelectedRange();});
      $("#workspacePreviewToggle").addEventListener("click",()=>stopClipPreview("Clip preview stopped."));
      $("#exportPreviewVideo").addEventListener("loadedmetadata",drawExportPreviewOverlay);
      $("#exportPreviewVideo").addEventListener("timeupdate",updateExportPreview);
      $("#exportPreviewVideo").addEventListener("seeked",drawExportPreviewOverlay);
      (function(){const media=$("#exportPreviewVideo");let looping=false;const tick=()=>{if(media.paused||media.ended||$("#exportFit").value!=="blur"){looping=false;return;}drawExportPreviewBackdrop();requestAnimationFrame(tick);};media.addEventListener("play",()=>{if(!looping){looping=true;requestAnimationFrame(tick);}});media.addEventListener("loadeddata",drawExportPreviewBackdrop);}());
      $("#exportPreviewVideo").addEventListener("play",()=>{const preview=state.exportPreview;if(preview&&state.musicAudio)startMusicAt(preview.range.sequenceStart+$("#exportPreviewVideo").currentTime-preview.range.start);});
      $("#exportPreviewVideo").addEventListener("pause",()=>{if(state.musicAudio)state.musicAudio.pause();});
      
      function ensureAudioGraph(){
        const AudioContextType=window.AudioContext||window.webkitAudioContext;
        if(!AudioContextType)throw new Error("This browser does not support local audio mixing for a joined export.");
        if(!state.audioContext){
          const audioContext=new AudioContextType(),source=audioContext.createMediaElementSource(video),sourceGain=audioContext.createGain(),destination=audioContext.createMediaStreamDestination();
          sourceGain.gain.value=state.sourceMuted?0:state.sourceVolume;video.volume=1;source.connect(sourceGain);sourceGain.connect(audioContext.destination);sourceGain.connect(destination);
          state.audioContext=audioContext;state.audioSource=source;state.audioSourceGain=sourceGain;state.audioDestination=destination;
        }
        if(state.musicAudio&&!state.musicSource){
          state.musicSource=state.audioContext.createMediaElementSource(state.musicAudio);state.musicGain=state.audioContext.createGain();state.musicGain.gain.value=state.musicVolume;
          state.musicAudio.volume=1;state.musicSource.connect(state.musicGain);state.musicGain.connect(state.audioContext.destination);state.musicGain.connect(state.audioDestination);
        }
        return state.audioContext;
      }
      function getMusicBegin(){const audio=state.musicAudio;if(!audio||!Number.isFinite(audio.duration))return 0;return Math.min(Math.max(0,state.musicBegin||0),Math.max(0,audio.duration-.1));}
      function getMusicEnd(){const audio=state.musicAudio;if(!audio||!Number.isFinite(audio.duration))return 0;const end=state.musicEnd===null||state.musicEnd===undefined?audio.duration:state.musicEnd;return Math.min(audio.duration,Math.max(getMusicBegin()+.1,end));}
      function getMusicLength(){return Math.max(0,getMusicEnd()-getMusicBegin());}
      function applySourceGain(){
        const value=state.sourceMuted?0:state.sourceVolume;
        if(state.audioSourceGain)state.audioSourceGain.gain.value=value;else video.volume=Math.min(1,value);
      }
      function clampFades(){const length=getMusicLength();state.musicFadeIn=Math.min(Math.max(0,state.musicFadeIn||0),length);state.musicFadeOut=Math.min(Math.max(0,state.musicFadeOut||0),Math.max(0,length-state.musicFadeIn));}
      function applyMusicEnvelope(offset){
        const gain=state.musicGain&&state.audioContext?state.musicGain.gain:null;if(!gain)return;
        clampFades();const length=getMusicLength(),fadeIn=state.musicFadeIn,fadeOut=state.musicFadeOut,volume=state.musicVolume,now=state.audioContext.currentTime;
        const level=(t)=>volume*Math.min(fadeIn>0?t/fadeIn:1,fadeOut>0?(length-t)/fadeOut:1,1);
        gain.cancelScheduledValues(now);gain.setValueAtTime(Math.max(0,level(offset)),now);
        if(fadeIn>0&&offset<fadeIn)gain.linearRampToValueAtTime(volume,now+(fadeIn-offset));
        if(fadeOut>0){const outStart=length-fadeOut;if(offset<outStart){gain.setValueAtTime(volume,now+(outStart-offset));}gain.linearRampToValueAtTime(0,now+Math.max(0,length-offset));}
      }
      function stopMusic(){clearTimeout(state.musicTimer);clearTimeout(state.musicStopTimer);if(state.musicAudio)state.musicAudio.pause();}
      function playMusicFrom(offset){
        const audio=state.musicAudio;if(!audio)return;
        try{ensureAudioGraph().resume().catch(()=>{});}catch(error){/* plain element playback still works without the mixing graph */}
        const begin=getMusicBegin(),length=getMusicLength();
        if(offset>=length){stopMusic();return;}
        clearTimeout(state.musicStopTimer);audio.currentTime=begin+Math.max(0,offset);
        audio.play().then(()=>applyMusicEnvelope(Math.max(0,offset))).catch((error)=>setStatus($("#audioStatus"),`Music playback failed: ${error.message}`,"error"));
        applyMusicEnvelope(Math.max(0,offset));
        state.musicStopTimer=setTimeout(()=>{if(state.musicAudio===audio&&audio.currentTime>=getMusicEnd()-.08){audio.pause();$("#toggleMusic").textContent="Play";}},Math.max(0,(length-offset)*1000)+60);
      }
      function startMusicAt(sequenceTime){
        const audio=state.musicAudio;if(!audio||!Number.isFinite(audio.duration)||audio.duration<=0)return;
        clearTimeout(state.musicTimer);clearTimeout(state.musicStopTimer);
        const relative=sequenceTime-(state.musicStart||0);
        if(relative>=0){playMusicFrom(relative);return;}
        audio.pause();
        state.musicTimer=setTimeout(()=>{if(state.musicAudio===audio&&(!video.paused||!$("#exportPreviewVideo").paused||state.exporting))playMusicFrom(0);},-relative*1000);
      }
      function getAudioCaptureTrack(){
        const audioContext=ensureAudioGraph();
        return withTimeout(audioContext.resume(),4000,"The browser blocked the audio engine. Click Export again so it can start audio capture.").then(()=>{
          const track=state.audioDestination.stream.getAudioTracks()[0];if(!track)throw new Error("The browser could not capture the clips' audio.");
          return track;
        });
      }
      function drawBlurBackdrop(context,source,sourceWidth,sourceHeight,width,height){
        // Draw a cover-scaled copy at low resolution and stretch it back up: a cheap, smooth blur that holds 30 fps at 4K.
        const smallWidth=Math.max(8,Math.ceil(width/24)),smallHeight=Math.max(8,Math.ceil(height/24));
        let small=state.blurCanvas;if(!small){small=state.blurCanvas=document.createElement("canvas");}
        if(small.width!==smallWidth||small.height!==smallHeight){small.width=smallWidth;small.height=smallHeight;}
        const smallContext=small.getContext("2d"),scale=Math.max(smallWidth/sourceWidth,smallHeight/sourceHeight),drawWidth=sourceWidth*scale,drawHeight=sourceHeight*scale;
        smallContext.imageSmoothingQuality="high";smallContext.drawImage(source,(smallWidth-drawWidth)/2,(smallHeight-drawHeight)/2,drawWidth,drawHeight);
        context.save();context.imageSmoothingEnabled=true;context.imageSmoothingQuality="high";context.drawImage(small,0,0,width,height);
        context.fillStyle="rgba(0,0,0,.35)";context.fillRect(0,0,width,height);context.restore();
      }
      function drawExportPreviewBackdrop(){
        const canvas=$("#exportPreviewBackdrop"),media=$("#exportPreviewVideo");if(!canvas)return;
        const on=$("#exportFit").value==="blur"&&media.videoWidth&&media.videoHeight&&media.readyState>=2;
        canvas.hidden=!on;if(!on)return;
        const rect=canvas.getBoundingClientRect(),w=Math.max(2,Math.round(rect.width)),h=Math.max(2,Math.round(rect.height));
        if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
        drawBlurBackdrop(canvas.getContext("2d"),media,media.videoWidth,media.videoHeight,w,h);
      }
      function drawExportFrame(output,outputContext,fitMode){
        if(video.readyState<2||!video.videoWidth||!video.videoHeight)return false;
        const outputContent=getOutputContentRect(output.width,output.height),previewContent=getVideoContentRect(),overlayScale=previewContent.height?outputContent.height/previewContent.height:output.height/video.videoHeight,outputFrame={left:0,top:0,width:output.width,height:output.height};
        outputContext.imageSmoothingEnabled=true;outputContext.imageSmoothingQuality="high";outputContext.fillStyle="#000";outputContext.fillRect(0,0,output.width,output.height);outputContext.filter=getColorFilter();if(fitMode==="blur"&&(outputContent.width<output.width-1||outputContent.height<output.height-1))drawBlurBackdrop(outputContext,video,video.videoWidth,video.videoHeight,output.width,output.height);outputContext.drawImage(video,outputContent.left,outputContent.top,outputContent.width,outputContent.height);outputContext.filter="none";drawOverlayItems(outputContext,outputContent,overlayScale,outputFrame,fitMode);
        return true;
      }
      async function getMP4WebCodecsConfig(outputSize){
        if(typeof VideoEncoder==="undefined"||typeof AudioEncoder==="undefined"||typeof AudioData==="undefined"||typeof VideoFrame==="undefined"||typeof AudioWorkletNode==="undefined")return null;
        await getAudioCaptureTrack();
        const fps=Math.round(getExportFps()),sampleRate=state.audioContext.sampleRate;
        const macroblocks=Math.ceil(outputSize.width/16)*Math.ceil(outputSize.height/16),macroblocksPerSecond=macroblocks*fps;
        const level=macroblocks<=3600&&macroblocksPerSecond<=108000?"1f"
          :macroblocks<=8192&&macroblocksPerSecond<=245760?"28"
            :macroblocks<=8704&&macroblocksPerSecond<=522240?"2a"
              :macroblocks<=22080&&macroblocksPerSecond<=589824?"32"
                :macroblocks<=36864&&macroblocksPerSecond<=983040?"33"
                  :macroblocks<=36864&&macroblocksPerSecond<=2073600?"34":null;
        if(!level)return null;
        const videoConfig={codec:`avc1.6400${level}`,width:outputSize.width,height:outputSize.height,bitrate:getVideoBitrate(outputSize),bitrateMode:"variable",framerate:fps,latencyMode:"quality",avc:{format:"avc"}};
        const audioConfig={codec:"mp4a.40.2",sampleRate,numberOfChannels:2,bitrate:160000};
        try{
          let audioSupport=await AudioEncoder.isConfigSupported(audioConfig),videoSupport=null;
          search:for(const profile of ["6400","4d00","4200"]){for(const acceleration of ["prefer-hardware","no-preference"]){const candidate={...videoConfig,codec:`avc1.${profile}${level}`,hardwareAcceleration:acceleration};try{videoSupport=await VideoEncoder.isConfigSupported(candidate);}catch(error){videoSupport=null;}if(videoSupport&&videoSupport.supported){videoConfig.codec=candidate.codec;videoConfig.hardwareAcceleration=acceleration;break search;}}}
          if(!videoSupport||!videoSupport.supported||!audioSupport.supported)return null;
          return{videoConfig,audioConfig,fps,sampleRate};
        }catch(error){
          console.warn("WebCodecs MP4 configuration is unavailable; using the local FFmpeg fallback.",error);
          return null;
        }
      }
      async function renderMP4WithWebCodecs(ranges,renderedDuration,output,outputContext,fitMode,config){
        if(!window.Mp4Muxer)throw new Error("The local MP4 multiplexer did not load. Run npm run build:encoders and reload the app.");
        const {Muxer,ArrayBufferTarget}=window.Mp4Muxer,fps=config.fps,frameDuration=Math.round(1000000/fps),maxAudioTimestamp=renderedDuration*1000000,muxer=new Muxer({target:new ArrayBufferTarget(),video:{codec:"avc",width:output.width,height:output.height,frameRate:fps},audio:{codec:"aac",numberOfChannels:2,sampleRate:config.sampleRate},fastStart:"in-memory",firstTimestampBehavior:"offset"});
        const audioContext=state.audioContext,workletSource=`class LocalAudioCapture extends AudioWorkletProcessor{process(inputs,outputs){const input=inputs[0]||[],output=outputs[0]||[];for(let i=0;i<output.length;i++){const source=input[Math.min(i,input.length-1)];if(source)output[i].set(source);else output[i].fill(0)}if(input.length&&input[0].length){const channels=[input[0],input[1]||input[0]].map((channel)=>new Float32Array(channel));this.port.postMessage({channels},channels.map((channel)=>channel.buffer))}return true}}registerProcessor("local-audio-capture",LocalAudioCapture);`;
        const moduleUrl=URL.createObjectURL(new Blob([workletSource],{type:"text/javascript"}));
        let audioNode=null,mixedAudioSource=null,mutedGain=null,audioCaptureEnabled=false,encodingFailure=null,frameCount=0,audioTimestampFrames=0,queuedAudioFrames=0,lastVideoTimestamp=-1,lastKeyTimestamp=-1,droppedFrames=0;
        const audioQueue=[];
        const maxAudioFrames=Math.ceil(renderedDuration*config.sampleRate/1024)*1024;
        const failEncoding=(error)=>{encodingFailure=error instanceof Error?error:new Error(String(error));};
        let videoEncoder=null,audioEncoder=null;
        const encodeQueuedAudio=(flushPartial)=>{
          while((queuedAudioFrames>=1024||(flushPartial&&queuedAudioFrames>0))&&audioTimestampFrames<maxAudioFrames){
            const copiedFrames=Math.min(1024,queuedAudioFrames),planar=new Float32Array(2048);let written=0;
            while(written<copiedFrames){
              const head=audioQueue[0],count=Math.min(copiedFrames-written,head.channels[0].length-head.offset);
              planar.set(head.channels[0].subarray(head.offset,head.offset+count),written);
              planar.set(head.channels[1].subarray(head.offset,head.offset+count),1024+written);
              head.offset+=count;written+=count;
              if(head.offset===head.channels[0].length)audioQueue.shift();
            }
            const timestamp=Math.round(audioTimestampFrames*1000000/config.sampleRate),audioData=new AudioData({format:"f32-planar",sampleRate:config.sampleRate,numberOfFrames:1024,numberOfChannels:2,timestamp,data:planar});
            try{audioEncoder.encode(audioData);}catch(error){failEncoding(error);}finally{audioData.close();}
            audioTimestampFrames+=1024;queuedAudioFrames-=copiedFrames;
          }
        };
        try{
          videoEncoder=new VideoEncoder({output:(chunk,metadata)=>{try{muxer.addVideoChunk(chunk,metadata);}catch(error){failEncoding(error);}},error:failEncoding});
          audioEncoder=new AudioEncoder({output:(chunk,metadata)=>{if(chunk.timestamp>=maxAudioTimestamp)return;try{muxer.addAudioChunk(chunk,metadata);}catch(error){failEncoding(error);}},error:failEncoding});
          await withTimeout(audioContext.audioWorklet.addModule(moduleUrl),10000,"The audio capture module did not load. Reload the page and try again.");
          audioNode=new AudioWorkletNode(audioContext,"local-audio-capture",{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],channelCount:2,channelCountMode:"explicit"});
          mutedGain=audioContext.createGain();mutedGain.gain.value=0;
          mixedAudioSource=audioContext.createMediaStreamSource(state.audioDestination.stream);mixedAudioSource.connect(audioNode);audioNode.connect(mutedGain);mutedGain.connect(audioContext.destination);
          audioNode.port.onmessage=(event)=>{
            if(!audioCaptureEnabled||audioEncoder.state!=="configured")return;
            const channels=event.data.channels;
            audioQueue.push({channels,offset:0});queuedAudioFrames+=channels[0].length;encodeQueuedAudio(false);
          };
          videoEncoder.configure(config.videoConfig);audioEncoder.configure(config.audioConfig);
          state.exportAbort=()=>{audioCaptureEnabled=false;audioQueue.length=0;queuedAudioFrames=0;if(videoEncoder&&videoEncoder.state!=="closed")videoEncoder.close();if(audioEncoder&&audioEncoder.state!=="closed")audioEncoder.close();};
          const fitModeValue=fitMode;
          let previousProgress=0;
          const totalFrames=Math.max(1,Math.ceil(renderedDuration*config.fps));updateRenderProgress(.05,`Rendering frame 0 of ${totalFrames} (0%)…`);
          for(let index=0;index<ranges.length;index++){
            if(state.cancelRequested)throw new Error("Export canceled.");
            const range=ranges[index];setStatus($("#renderStatus"),`Encoding piece ${index+1} of ${ranges.length} locally…`,"");
            await activateClip(range.clipId,range.start);
            if(encodingFailure)throw encodingFailure;
            let videoFrameCallback=0;
            const encodeVideoFrame=(mediaTime,firstFrame)=>{
              if(encodingFailure)throw encodingFailure;
              if(mediaTime>=range.end||state.cancelRequested)return;
              // Back-pressure: if the encoder is behind, skip this frame instead of piling up raw frames in memory.
              if(!firstFrame&&videoEncoder.encodeQueueSize>6){droppedFrames++;return;}
              if(!drawExportFrame(output,outputContext,fitModeValue))return;
              const mediaElapsed=Math.max(0,Math.min(range.end-range.start,mediaTime-range.start)),timestamp=Math.round((previousProgress+mediaElapsed)*1000000);
              if(timestamp<=lastVideoTimestamp||(!firstFrame&&timestamp-lastVideoTimestamp<frameDuration*.8))return;
              const videoFrame=new VideoFrame(output,{timestamp,duration:frameDuration});
              try{videoEncoder.encode(videoFrame,{keyFrame:firstFrame||lastKeyTimestamp<0||timestamp-lastKeyTimestamp>=1990000?(lastKeyTimestamp=timestamp,true):false});}catch(error){failEncoding(error);}finally{videoFrame.close();}
              lastVideoTimestamp=timestamp;frameCount++;
            };
            await new Promise((resolve,reject)=>{
              let frame=0,settled=false;
              const finish=(error)=>{
                if(settled)return;settled=true;cancelAnimationFrame(frame);if(videoFrameCallback&&video.cancelVideoFrameCallback)video.cancelVideoFrameCallback(videoFrameCallback);audioCaptureEnabled=false;video.pause();error?reject(error):resolve();
              };
              const captureVideoFrame=(_now,metadata)=>{
                videoFrameCallback=0;
                if(settled)return;
                try{encodeVideoFrame(metadata.mediaTime,frameCount===0||Math.abs(metadata.mediaTime-range.start)<.001);}catch(error){finish(error);return;}
                if(!settled&&video.requestVideoFrameCallback)videoFrameCallback=video.requestVideoFrameCallback(captureVideoFrame);
              };
              const check=()=>{
                if(state.cancelRequested){finish(new Error("Export canceled."));return;}
                if(encodingFailure){finish(encodingFailure);return;}
                if(!video.requestVideoFrameCallback&&video.readyState>=2){try{encodeVideoFrame(video.currentTime,frameCount===0||Math.abs(video.currentTime-range.start)<.001);}catch(error){finish(error);return;}}
                const pieceElapsed=Math.max(0,Math.min(range.end-range.start,video.currentTime-range.start));
                const overall=previousProgress+pieceElapsed;
                updateRenderProgress(.05+.85*overall/renderedDuration,`Rendering frame ${Math.min(totalFrames,Math.round(overall*config.fps))} of ${totalFrames} (${Math.round(overall/renderedDuration*100)}%)…`);
                if(video.currentTime>=range.end-.025||video.ended){finish();return;}
                frame=requestAnimationFrame(check);
              };
              video.play().then(()=>{
                if(state.musicAudio){startMusicAt(range.sequenceStart||0);}
                audioCaptureEnabled=true;
                if(video.requestVideoFrameCallback)videoFrameCallback=video.requestVideoFrameCallback(captureVideoFrame);
                frame=requestAnimationFrame(check);
              }).catch(()=>finish(new Error("The browser could not play the video for MP4 export.")));
            });
            previousProgress+=range.end-range.start;
          }
          if(encodingFailure)throw encodingFailure;
          encodeQueuedAudio(true);
          await new Promise((resolve)=>setTimeout(resolve,0));updateRenderProgress(.95,"Finishing the last frames…");await withTimeout(Promise.all([videoEncoder.flush(),audioEncoder.flush()]),120000,"The video encoder stopped responding while finishing. Try a lower resolution.");
          if(state.cancelRequested)throw new Error("Export canceled.");
          if(encodingFailure)throw encodingFailure;
          muxer.finalize();updateRenderProgress(.97,"Finalizing MP4 file locally…");
          const buffer=muxer.target.buffer;if(!buffer||!buffer.byteLength)throw new Error("The MP4 encoder produced an empty file.");
          return new Blob([buffer],{type:"video/mp4"});
        }finally{
          audioCaptureEnabled=false;state.exportAbort=null;audioQueue.length=0;URL.revokeObjectURL(moduleUrl);
          if(audioNode){audioNode.port.onmessage=null;audioNode.disconnect();audioNode.port.close();}
          if(mixedAudioSource)mixedAudioSource.disconnect();
          if(mutedGain){mutedGain.disconnect();mutedGain=null;}
          if(videoEncoder&&videoEncoder.state!=="closed")videoEncoder.close();
          if(audioEncoder&&audioEncoder.state!=="closed")audioEncoder.close();
        }
      }
      async function renderWebM(ranges,renderedDuration,output,outputContext,outputSize,progressLimit){
        if(typeof MediaRecorder==="undefined"||typeof HTMLCanvasElement.prototype.captureStream!=="function")throw new Error("Local video rendering is not supported by this browser. Try a current version of Chrome or Edge.");
        const audioTrack=await getAudioCaptureTrack(),stream=output.captureStream(getExportFps()),fitMode=$("#exportFit").value;
        stream.addTrack(audioTrack);
        const mimeType=["video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"].find((type)=>MediaRecorder.isTypeSupported(type));
        if(!mimeType){stream.getVideoTracks().forEach((track)=>track.stop());throw new Error("This browser cannot encode WebM video for the local MP4 fallback.");}
        const recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:getVideoBitrate(outputSize)}),chunks=[];
        recorder.addEventListener("dataavailable",(event)=>{if(event.data.size)chunks.push(event.data);});
        const finished=new Promise((resolve,reject)=>{recorder.addEventListener("stop",resolve,{once:true});recorder.addEventListener("error",()=>reject(new Error("The browser could not render this clip.")),{once:true});});
        finished.catch(()=>{});
        let animationFrame=0,completedDuration=0;
        const paint=()=>{drawExportFrame(output,outputContext,fitMode);animationFrame=requestAnimationFrame(paint);};
        try{
          state.exportAbort=()=>{cancelAnimationFrame(animationFrame);if(recorder.state!=="inactive"){try{recorder.stop();}catch{}}stream.getVideoTracks().forEach((track)=>track.stop());chunks.length=0;};
          video.pause();video.playbackRate=1;paint();recorder.start(1000);
          for(let index=0;index<ranges.length;index++){
            if(state.cancelRequested)throw new Error("Export canceled.");
            const range=ranges[index];setStatus($("#renderStatus"),`Rendering piece ${index+1} of ${ranges.length} locally…`,"");
            if(index>0&&recorder.state==="recording")recorder.pause();
            await activateClip(range.clipId,range.start);
            if(index>0&&recorder.state==="paused")recorder.resume();
            await new Promise((resolve,reject)=>{
              let frame=0,settled=false;
              const finish=(error)=>{if(settled)return;settled=true;cancelAnimationFrame(frame);video.pause();error?reject(error):resolve();};
              const check=()=>{
                if(state.cancelRequested){finish(new Error("Export canceled."));return;}
                const elapsed=Math.max(0,Math.min(range.end-range.start,video.currentTime-range.start));
                updateRenderProgress(Math.min(progressLimit,.05+progressLimit*(completedDuration+elapsed)/renderedDuration),`Rendering frame ${Math.min(Math.ceil(renderedDuration*getExportFps()),Math.round((completedDuration+elapsed)*getExportFps()))} of ${Math.ceil(renderedDuration*getExportFps())} (${Math.round((completedDuration+elapsed)/renderedDuration*100)}%)…`);
                if(video.currentTime>=range.end-.025||video.ended){finish();return;}
                frame=requestAnimationFrame(check);
              };
              video.play().then(()=>{if(state.musicAudio)startMusicAt(range.sequenceStart||0);frame=requestAnimationFrame(check);}).catch(()=>finish(new Error("The browser could not play the video for export.")));
            });
            completedDuration+=range.end-range.start;
          }
          video.pause();recorder.stop();await finished;
          const blob=new Blob(chunks,{type:mimeType});if(!blob.size)throw new Error("No video data was recorded. Try a different browser or video format.");
          return blob;
        }finally{
          cancelAnimationFrame(animationFrame);state.exportAbort=null;
          if(recorder.state!=="inactive")recorder.stop();
          stream.getVideoTracks().forEach((track)=>track.stop());
        }
      }
      async function renderMP4WithFFmpeg(ranges,renderedDuration,output,outputContext,outputSize){
        const webmBlob=await renderWebM(ranges,renderedDuration,output,outputContext,outputSize,.58);
        if(state.cancelRequested)throw new Error("Export canceled.");
        updateRenderProgress(.62,"Loading the local MP4 compatibility encoder…");
        let ffmpeg;
        try{
          const {FFmpeg}=await import("./vendor/ffmpeg/esm/index.js");
          if(state.cancelRequested)throw new Error("Export canceled.");
          ffmpeg=new FFmpeg();state.ffmpeg=ffmpeg;
          ffmpeg.on("progress",({progress})=>updateRenderProgress(.62+.34*Math.max(0,Math.min(1,progress)),"Converting to MP4 on this device…"));
          const coreURL=new URL("./vendor/ffmpeg/core/esm/ffmpeg-core.js",document.baseURI).href;
          await ffmpeg.load({coreURL,wasmURL:coreURL.replace(/\.js(?:\?.*)?$/,".wasm")});
          if(state.cancelRequested)throw new Error("Export canceled.");
          await ffmpeg.writeFile("input.webm",new Uint8Array(await webmBlob.arrayBuffer()));
          if(state.cancelRequested)throw new Error("Export canceled.");
          const result=await ffmpeg.exec(["-i","input.webm","-map","0:v:0","-map","0:a:0?","-c:v","libx264","-preset","ultrafast","-crf","23","-pix_fmt","yuv420p","-c:a","aac","-b:a","160k","-movflags","+faststart","output.mp4"]);
          if(result!==0)throw new Error(`FFmpeg exited with code ${result}.`);
          if(state.cancelRequested)throw new Error("Export canceled.");
          const data=await ffmpeg.readFile("output.mp4");
          if(typeof data==="string"||!data.length)throw new Error("The local MP4 encoder returned an empty file.");
          updateRenderProgress(.98,"Finalizing MP4 file locally…");
          return new Blob([data],{type:"video/mp4"});
        }catch(error){
          if(state.cancelRequested||error.message==="Export canceled.")throw new Error("Export canceled.");
          {const missing=/dynamically imported module|Failed to fetch|NetworkError|wasm/i.test(error.message);const sel=$("#exportFormat");if(missing&&sel&&sel.value==="mp4")sel.value="webm";throw new Error(missing?"This browser cannot encode MP4 audio (AAC) directly and the offline converter is not installed. The format was switched to WebM · Fast; press Render again, or use Chrome or Edge on desktop for MP4.":`Local MP4 fallback failed: ${error.message}`);}
        }finally{
          state.ffmpeg=null;if(ffmpeg)ffmpeg.terminate();
        }
      }
      /* ---- Desktop app bridge: native FFmpeg export and audio extraction (falls back to the browser code when absent) ---- */
      function nativeBridge(){return window.desktopAPI&&window.desktopAPI.isDesktop?window.desktopAPI:null;}
      function nativePathFor(file){const api=nativeBridge();if(!api||!file||typeof file!=="object")return null;if(file.__nativePath===undefined){let found=null;try{found=api.getPathForFile(file)||null;}catch{}try{file.__nativePath=found;}catch{}return found;}return file.__nativePath;}
      function buildNativeExportOptions(ranges,rangeStart,size){
        const inputs=[];
        for(const range of ranges){const clip=getClipById(range.clipId),file=clip&&nativePathFor(clip.file);if(!file)return null;inputs.push({path:file,start:range.start,end:range.end});}
        if(state.tracks.some((item)=>ranges.some((range)=>range.clipId===item.clipId&&item.time>=range.start-.05&&item.time<=range.end+.05)))return null;
        const texts=[];let elapsed=0;
        for(const range of ranges){
          for(const item of state.texts){if(item.clipId!==range.clipId)continue;const from=Math.max(item.start,range.start),to=Math.min(item.end,range.end);if(to-from<.04)continue;texts.push({text:item.text,kind:item.kind,size:item.size,position:item.position,x:item.x,y:item.y,start:elapsed+from-range.start,end:elapsed+to-range.start});}
          elapsed+=range.end-range.start;
        }
        let music=null;
        if(state.musicAudio&&state.musicFile){
          const file=nativePathFor(state.musicFile);if(!file)return null;
          clampFades();const length=getMusicLength(),relative=(state.musicStart||0)-rangeStart;let offset=getMusicBegin(),start=relative,duration=length;
          if(relative<0){offset-=relative;start=0;duration=length+relative;}
          if(duration>.1)music={path:file,start,offset,duration,volume:state.musicVolume,fadeIn:Math.min(state.musicFadeIn||0,duration),fadeOut:Math.min(state.musicFadeOut||0,duration)};
        }
        return{inputs,width:size.width,height:size.height,fit:$("#exportFit").value,cropOffsetX:state.cropOffsetX||0,fps:getExportFps(),videoBitrate:getVideoBitrate(size),audioBitrate:192000,
          sourceVolume:state.sourceVolume,sourceMuted:state.sourceMuted,music,color:{brightness:Number($("#colorBrightness").value),contrast:Number($("#colorContrast").value),saturation:Number($("#colorSaturation").value)},texts};
      }
      // Returns true when the clip was exported natively, false when the caller should use the browser encoder.
      async function tryNativeExport(ranges,rangeStart,title,size,options){
        const api=nativeBridge();if(!api)return false;const payload=buildNativeExportOptions(ranges,rangeStart,size);if(!payload)return false;
        const name=(title||"short").replace(/[^\w-]+/g,"-").replace(/^-|-$/g,"").slice(0,60)||"short";
        const unsubscribe=api.onExportProgress((progress)=>updateRenderProgress(Math.max(.02,Math.min(1,(progress.percent||0)/100)),"Exporting with native FFmpeg…"));
        state.nativeExporting=true;let result;
        try{
          setStatus($("#renderStatus"),options.outputDir?"Exporting with native FFmpeg…":"Choose where to save the clip…","");
          result=await api.exportClipNative({...payload,suggestedName:name,...(options.outputDir?{outputDir:options.outputDir,fileName:options.fileName||name}:{})});
        }finally{unsubscribe();state.nativeExporting=false;}
        if(state.cancelRequested||(result&&result.canceled))throw new Error("Export canceled.");
        if(!result||!result.ok){console.warn("Native export failed; using the browser encoder.",result&&result.error);setStatus($("#renderStatus"),`Native export failed (${(result&&result.error)||"unknown error"}); using the browser encoder instead.`,"");return false;}
        updateRenderProgress(1,"Render complete.");
        if(!options.skipSave){try{saveMadeClip({title:options.clipTitle,auto:true});}catch{}}
        setStatus($("#renderStatus"),`Clip saved to ${result.path}`,"success");return true;
      }
      async function geminiAudioParts(file,key,task,duration){
        const api=nativeBridge(),source=api&&nativePathFor(file);if(!source)return null;
        const chunkSeconds=3600,count=Math.max(1,Math.ceil(duration/chunkSeconds-1e-6)),parts=[],baseName=file.name.replace(/\.[^.]+$/,"").slice(0,60)||"audio";
        try{
          for(let i=0;i<count;i++){
            task.check();const offset=i*chunkSeconds,length=Math.min(chunkSeconds,duration-offset),label=count>1?` (part ${i+1} of ${count})`:"";
            setAiProgress(`Extracting audio${label}…`,.02+.9*i/count,"Native FFmpeg · 32 kbps mono");
            let result;try{result=await api.extractAudioChunk({path:source,start:offset,duration:length,format:"mp3",bitrate:32000});}catch(error){throw new Error(error&&error.message||"Audio extraction failed.");}
            if(!result||!result.ok||!result.data)throw new Error((result&&result.error)||"Audio extraction failed.");
            task.check();const blob=new Blob([result.data],{type:result.mime||"audio/mpeg"}),startedAt=performance.now();
            const remote=await uploadVideo(blob,key,task,(sent,total)=>{const elapsed=(performance.now()-startedAt)/1000,eta=elapsed>1.5&&sent>0?(total-sent)/(sent/elapsed):NaN;setAiProgress(`Uploading audio${label}…`,(i+.95*sent/total)/count,[`${megabytes(sent)} MB / ${megabytes(total)} MB`,formatEta(eta)].filter(Boolean).join(" · "));},`${baseName}-audio-${i+1}.mp3`);
            parts.push({offset,duration:length,remote:{...remote,mimeType:remote.mimeType||"audio/mpeg"}});
          }
        }catch(error){
          if(error&&error.name==="AbortError")throw error;
          if(parts.length){await Promise.all(parts.map((part)=>deleteRemoteFile(part.remote.name,key).catch(()=>{})));}
          if(/Audio extraction|audio stream|no audio|Output file does not contain/i.test(error.message||"")){console.warn("Native audio extraction unavailable; using the video upload instead.",error);return null;}
          throw error;
        }
        return parts;
      }
      async function geminiGenerateText(model,key,task,parts,generationConfig){
        const abort=new AbortController(),stop=()=>abort.abort();task.aborts.add(stop);
        try{const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:"POST",signal:abort.signal,headers:{"x-goog-api-key":key,"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts}],generationConfig})});
          const data=await readApiResponse(response);return(data.candidates||[]).flatMap((candidate)=>candidate.content&&candidate.content.parts?candidate.content.parts:[]).map((part)=>part.text||"").join("\n");
        }finally{task.aborts.delete(stop);}
      }
      async function renderRange(start,end,title,options={}){
        if(state.busy)return;stopClipPreview();stopExportPreview(true);const ranges=getClipRanges(start,end);
        if(!ranges.length)throw new Error("The selected source range contains no remaining video pieces.");
        const renderedDuration=ranges.reduce((total,range)=>total+range.end-range.start,0);
        const output=document.createElement("canvas"),outputContext=output.getContext("2d"),originalPlaybackRate=video.playbackRate,restoreClipId=state.activeClipId,restoreTime=video.currentTime,format=$("#exportFormat").value;
        if(!outputContext)throw new Error("The browser could not create an export canvas.");
        clearRenderedClipDownload();if(state.musicAudio)state.musicAudio.pause();$("#renderStatus").textContent="";state.cancelRequested=false;state.busy=true;state.exporting=true;
        setLoaded(true);renderClipList();$("#renderClip").disabled=true;$("#topExport").disabled=true;$("#previewClip").disabled=true;$("#previewWorkspace").disabled=true;$("#exportAspect").disabled=true;$("#exportFit").disabled=true;$("#exportQuality").disabled=true;$("#exportFormat").disabled=true;$("#longFormMode").disabled=true;$("#shortFormMode").disabled=true;$("#cancelRender").disabled=false;
        
        updateRenderProgress(0,"Preparing local render…");
        try{
          await new Promise((resolve)=>setTimeout(resolve,0));
          await activateClip(ranges[0].clipId,ranges[0].start);
          video.playbackRate=1;updateRenderProgress(.01,"Preparing local render…");
          if(state.cancelRequested)throw new Error("Export canceled.");
          const outputSize=getExportDimensions();output.width=outputSize.width;output.height=outputSize.height;
          if(!output.width||!output.height)throw new Error("The selected video has no decoded frame to export.");
          if(format==="mp4"&&await tryNativeExport(ranges,start,title,outputSize,options))return;
          let blob;
          if(format==="mp4"){
            const config=await getMP4WebCodecsConfig(outputSize);
            updateRenderProgress(.03,"Preparing local render…");if(state.cancelRequested)throw new Error("Export canceled.");
            if(config){
              try{blob=await renderMP4WithWebCodecs(ranges,renderedDuration,output,outputContext,$("#exportFit").value,config);}
              catch(error){
                if(state.cancelRequested)throw error;
                console.warn("WebCodecs MP4 encoding failed; restarting with the local FFmpeg fallback.",error);
                setStatus($("#renderStatus"),"Browser MP4 encoding failed; restarting with the local FFmpeg compatibility encoder.","");
                blob=await renderMP4WithFFmpeg(ranges,renderedDuration,output,outputContext,outputSize);
              }
            }else{
              setStatus($("#renderStatus"),"WebCodecs H.264/AAC is unavailable; using the local FFmpeg compatibility encoder.","");
              blob=await renderMP4WithFFmpeg(ranges,renderedDuration,output,outputContext,outputSize);
            }
          }else blob=await renderWebM(ranges,renderedDuration,output,outputContext,outputSize,.98);
          if(state.cancelRequested)throw new Error("Export canceled.");
          if(!blob.size)throw new Error("The local encoder produced an empty file.");
          const extension=format==="mp4"?"mp4":"webm",link=$("#saveRenderedClip");
          state.downloadUrl=URL.createObjectURL(blob);link.href=state.downloadUrl;link.download=`${title.replace(/[^\w-]+/g,"-").replace(/^-|-$/g,"").slice(0,60)||"short"}.${extension}`;link.hidden=false;link.click();
          updateRenderProgress(1,"Render complete.");if(!options.skipSave){try{saveMadeClip({title:options.clipTitle,auto:true});}catch{}}setStatus($("#renderStatus"),`Clip rendered as ${extension.toUpperCase()}. If it did not download automatically, click Save rendered clip.`,"success");
        }finally{
          video.playbackRate=originalPlaybackRate;video.pause();state.exporting=false;state.exportAbort=null;
          output.width=0;output.height=0;if(state.blurCanvas){state.blurCanvas.width=0;state.blurCanvas.height=0;}
          if(state.musicAudio){state.musicAudio.pause();$("#toggleMusic").textContent="Play";}
          if(restoreClipId&&getClipById(restoreClipId)){try{await activateClip(restoreClipId,restoreTime);}catch(error){setStatus($("#renderStatus"),`Export finished, but the preview could not return to its previous position: ${error.message}`,"error");}}
          state.busy=false;state.cancelRequested=false;state.ffmpeg=null;$("#renderProgress").hidden=true;$("#cancelRender").disabled=false;$("#exportAspect").disabled=false;$("#exportFit").disabled=false;$("#exportQuality").disabled=false;$("#exportFormat").disabled=false;$("#longFormMode").disabled=false;$("#shortFormMode").disabled=false;setLoaded(Boolean(state.clips.length));renderClipList();updateShortFormatStatus();updateAIAvailability();
        }
      }
      async function exportSelectedRange(){try{const range=getClipRange(),base=state.clips.length>1?"joined-clips":(state.file&&state.file.name||"video").replace(/\.[^.]+$/,""),title=`${base}-${formatTime(range.start,false)}-${formatTime(range.end,false)}`;await renderRange(range.start,range.end,title);}catch(error){const canceled=error.message==="Export canceled.";setStatus($("#renderStatus"),canceled?"Export canceled.":error.message,canceled?"":"error");}}
      $("#renderClip").addEventListener("click",exportSelectedRange);
      $("#topExport").addEventListener("click",()=>{$("#tab-export").click();updateExportSummary();requestAnimationFrame(drawExportPreviewOverlay);});
      const phoneQuery=window.matchMedia("(max-width:760px)"),layoutEl=$("#layout");
      const setSheet=(open)=>{layoutEl.classList.toggle("sheet-open",open);document.documentElement.classList.toggle("sheet-open",open);};
      if(phoneQuery.matches)setSheet(true);
      $("#sheetClose").addEventListener("click",()=>setSheet(false));
      document.addEventListener("keydown",(event)=>{if(event.key==="Escape"&&layoutEl.classList.contains("sheet-open")&&phoneQuery.matches&&!document.querySelector(".settings-panel:not([hidden])"))setSheet(false);});
      $("#settingsClear").addEventListener("click",()=>{$("#settingsPanel").hidden=true;$("#settingsBtn").setAttribute("aria-expanded","false");$("#clearSession").click();});
      new MutationObserver(()=>{if(phoneQuery.matches&&state.loaded&&$("#tab-media").classList.contains("active"))setSheet(false);}).observe($("#projectFilename"),{childList:true,characterData:true,subtree:true});
      document.querySelectorAll(".rail-tab").forEach((button)=>button.addEventListener("click",(event)=>{const wasOpen=layoutEl.classList.contains("sheet-open"),wasActive=button.classList.contains("active");if(phoneQuery.matches)setSheet(!(event.isTrusted&&wasOpen&&wasActive));if(button.dataset.tab!=="export"&&(state.exportPreview||$("#exportPreviewVideo").hasAttribute("src")))stopExportPreview(true);
        document.querySelectorAll(".rail-tab").forEach((tab)=>{const active=tab===button;tab.classList.toggle("active",active);tab.setAttribute("aria-selected",String(active));});
        document.querySelectorAll(".drawer-panel").forEach((panel)=>{const active=panel.dataset.panel===button.dataset.tab;panel.hidden=!active;panel.classList.toggle("active",active);});
      }));
      $("#undoAction").addEventListener("click",()=>{if(!state.undoStack.length)return;state.redoStack.push(editSnapshot());restoreEditSnapshot(state.undoStack.pop());});
      $("#redoAction").addEventListener("click",()=>{if(!state.redoStack.length)return;state.undoStack.push(editSnapshot());restoreEditSnapshot(state.redoStack.pop());});
      $("#timelineZoom").addEventListener("input",(event)=>{state.timelineZoom=Number(event.target.value);renderTimeline();});
      $("#snapToggle").addEventListener("click",()=>{state.snapEnabled=!state.snapEnabled;$("#snapToggle").classList.toggle("active",state.snapEnabled);$("#snapToggle").setAttribute("aria-pressed",String(state.snapEnabled));});
      $("#rippleToggle").addEventListener("click",()=>{state.rippleEnabled=!state.rippleEnabled;$("#rippleToggle").classList.toggle("active",state.rippleEnabled);$("#rippleToggle").setAttribute("aria-pressed",String(state.rippleEnabled));$("#rippleToggle").textContent=state.rippleEnabled?"Ripple":"No ripple";$("#rippleToggle").title=state.rippleEnabled?"Ripple delete closes the gap after deleting a piece.":"Gap-preserving deletion is not supported; Delete is disabled in this mode.";$("#deleteSegment").disabled=!state.loaded||state.busy||!state.rippleEnabled;});
      function syncSourceAudioUI(){
        const percent=Math.round(state.sourceVolume*100);$("#sourceVolume").value=String(percent);$("#sourceVolumeValue").value=state.sourceMuted?"Muted":`${percent}%`;
        const mute=$("#muteSource");mute.setAttribute("aria-pressed",String(state.sourceMuted));mute.textContent=state.sourceMuted?"Unmute original":"Mute original";
      }
      $("#sourceVolume").addEventListener("input",(event)=>{state.sourceVolume=Number(event.target.value)/100;if(state.sourceMuted&&state.sourceVolume>0)state.sourceMuted=false;try{if(state.sourceVolume>1)ensureAudioGraph().resume().catch(()=>{});}catch(error){/* over 100% needs the mixer */}applySourceGain();syncSourceAudioUI();});
      $("#muteSource").addEventListener("click",()=>{state.sourceMuted=!state.sourceMuted;applySourceGain();syncSourceAudioUI();});
      $("#musicVolume").addEventListener("input",(event)=>{state.musicVolume=Number(event.target.value)/100;$("#musicVolumeValue").value=`${event.target.value}%`;if(state.musicAudio&&!state.musicSource)state.musicAudio.volume=state.musicVolume;if(state.musicGain){if(state.musicAudio&&!state.musicAudio.paused)applyMusicEnvelope(Math.max(0,state.musicAudio.currentTime-getMusicBegin()));else state.musicGain.gain.value=state.musicVolume;}});
      $("#chooseMusic").addEventListener("click",()=>$("#musicFile").click());
      function loadMusicFile(file,label){
        clearTimeout(state.musicTimer);
        if(state.musicAudio){state.musicAudio.pause();state.musicAudio.removeAttribute("src");state.musicAudio.load();}
        if(state.musicSource)state.musicSource.disconnect();if(state.musicGain)state.musicGain.disconnect();state.musicSource=null;state.musicGain=null;
        if(state.musicUrl)URL.revokeObjectURL(state.musicUrl);
        state.musicStart=0;state.musicBegin=0;state.musicEnd=null;state.musicSelected=false;$("#musicStart").value="0";$("#musicBegin").value="0";
        state.musicUrl=URL.createObjectURL(file);state.musicFile=file;const audio=new Audio(state.musicUrl);state.musicAudio=audio;audio.volume=state.musicVolume;audio.addEventListener("loadedmetadata",renderTimeline,{once:true});
        audio.addEventListener("ended",()=>{if(state.musicAudio===audio)$("#toggleMusic").textContent="Play";});
        if(state.audioContext)ensureAudioGraph();
        $("#musicName").textContent=label||file.name;$("#toggleMusic").disabled=false;$("#removeMusic").disabled=false;$("#musicStart").disabled=false;$("#musicBegin").disabled=false;$("#musicVolume").disabled=false;$("#musicFadeIn").disabled=false;$("#musicFadeOut").disabled=false;renderTimeline();
      }
      $("#musicFile").addEventListener("change",(event)=>{
        const file=event.target.files&&event.target.files[0];event.target.value="";
        if(!file)return;if(!file.type.startsWith("audio/")&&!/\.(mp3|wav|m4a|aac)$/i.test(file.name)){setStatus($("#audioStatus"),"Choose an MP3, WAV, M4A or AAC file.","error");return;}
        loadMusicFile(file);setStatus($("#audioStatus"),"Audio imported. Drag it on the timeline to place it; it stays on this device and is mixed into exports.","success");
      });
      function readMusicTime(input,max){const value=Number(String(input.value).replace(",","."));return Number.isFinite(value)?Math.min(Math.max(0,value),max):0;}
      $("#musicStart").addEventListener("change",()=>{state.musicStart=readMusicTime($("#musicStart"),Math.max(0,sequenceDuration()-.1));$("#musicStart").value=String(Math.round(state.musicStart*1000)/1000);renderTimeline();});
      $("#musicBegin").addEventListener("change",()=>{const length=state.musicAudio&&Number.isFinite(state.musicAudio.duration)?state.musicAudio.duration:0;state.musicBegin=readMusicTime($("#musicBegin"),Math.max(0,length-.1));$("#musicBegin").value=String(Math.round(state.musicBegin*1000)/1000);if(state.musicEnd!==null&&state.musicEnd<state.musicBegin+.1)state.musicEnd=null;clampFades();renderTimeline();});
      function readFade(input){const v=Number(String(input.value).replace(",","."));return Number.isFinite(v)?Math.max(0,v):0;}
      $("#musicFadeIn").addEventListener("change",()=>{state.musicFadeIn=readFade($("#musicFadeIn"));clampFades();$("#musicFadeIn").value=String(Math.round(state.musicFadeIn*100)/100);$("#musicFadeOut").value=String(Math.round(state.musicFadeOut*100)/100);renderTimeline();});
      $("#musicFadeOut").addEventListener("change",()=>{state.musicFadeOut=readFade($("#musicFadeOut"));clampFades();$("#musicFadeOut").value=String(Math.round(state.musicFadeOut*100)/100);renderTimeline();});
      let musicPreview=null,musicSearchToken=0;
      function syncMusicToVideo(){
        if(!state.musicAudio||state.exporting||state.busy||state.switchingClip)return;
        const position=sourceToSequenceTime(video.currentTime,state.activeClipId);if(position===null)return;
        startMusicAt(position);
      }
      function stopMusicPreview(){if(musicPreview){musicPreview.audio.pause();musicPreview.button.textContent="▶ Preview";musicPreview=null;}}
      function formatTrackLength(ms){const total=Math.round(Number(ms)/1000);return Number.isFinite(total)&&total>0?`${Math.floor(total/60)}:${String(total%60).padStart(2,"0")}`:"";}
      async function useOnlineTrack(track,button){
        const status=$("#musicSearchStatus");button.disabled=true;button.textContent="Downloading…";setStatus(status,`Downloading “${track.title}”…`,"");
        try{
          const response=await fetch(track.url,{mode:"cors"});if(!response.ok)throw new Error(`The server answered ${response.status}.`);
          const blob=await response.blob();if(!blob.size)throw new Error("The file was empty.");
          const type=blob.type&&blob.type.startsWith("audio/")?blob.type:"audio/mpeg",extension=type.includes("ogg")?"ogg":type.includes("wav")?"wav":type.includes("mp4")||type.includes("aac")?"m4a":"mp3";
          const safeName=track.title.replace(/[^\p{L}\p{N} ._-]/gu,"").trim().slice(0,60)||"music";
          stopMusicPreview();loadMusicFile(new File([blob],`${safeName}.${extension}`,{type}),`${track.title} — ${track.creator}`);
          setStatus(status,`Added “${track.title}”. Licence: ${track.license}. Credit ${track.creator} if the licence requires it.`,"success");setStatus($("#audioStatus"),"Music added from the online search. Set when it starts below.","success");
        }catch(error){
          setStatus(status,`Couldn't download this track (${error.message}) — its host may block direct downloads. Open the source page, download it, then use Add music.`,"error");
        }finally{button.disabled=false;button.textContent="Use";}
      }
      function renderMusicResults(tracks){
        const list=$("#musicResults");list.replaceChildren();
        tracks.forEach((track)=>{
          const item=document.createElement("li");item.className="music-result";
          const info=document.createElement("div");info.className="music-result-info";
          const title=document.createElement("strong");title.textContent=track.title;
          const meta=document.createElement("span");meta.textContent=[track.creator,formatTrackLength(track.duration),track.license].filter(Boolean).join(" · ");
          info.append(title,meta);
          const actions=document.createElement("div");actions.className="music-result-actions";
          const preview=document.createElement("button");preview.type="button";preview.className="button subtle";preview.textContent="▶ Preview";
          preview.addEventListener("click",()=>{
            if(musicPreview&&musicPreview.button===preview){stopMusicPreview();return;}
            stopMusicPreview();const audio=new Audio(track.url);musicPreview={audio,button:preview};preview.textContent="■ Stop";
            audio.addEventListener("ended",stopMusicPreview);audio.addEventListener("error",()=>{if(musicPreview&&musicPreview.audio===audio){stopMusicPreview();setStatus($("#musicSearchStatus"),"This preview couldn't play. Try another track.","error");}});
            audio.play().catch(()=>{stopMusicPreview();setStatus($("#musicSearchStatus"),"This preview couldn't play. Try another track.","error");});
          });
          const use=document.createElement("button");use.type="button";use.className="button primary";use.textContent="Use";use.addEventListener("click",()=>useOnlineTrack(track,use));
          actions.append(preview,use);
          if(track.landing){const link=document.createElement("a");link.className="button subtle";link.href=track.landing;link.target="_blank";link.rel="noopener noreferrer";link.textContent="Source";actions.append(link);}
          item.append(info,actions);list.append(item);
        });
      }
      $("#musicSearchForm").addEventListener("submit",async(event)=>{
        event.preventDefault();const query=$("#musicQuery").value.trim(),status=$("#musicSearchStatus");
        if(!query){setStatus(status,"Type a song, mood or genre to search.","error");return;}
        const token=++musicSearchToken;stopMusicPreview();$("#musicSearchBtn").disabled=true;$("#musicResults").replaceChildren();setStatus(status,"Searching…","");
        try{
          const response=await fetch(`https://api.openverse.org/v1/audio/?q=${encodeURIComponent(query)}&page_size=12&mature=false`,{headers:{Accept:"application/json"}});
          if(!response.ok)throw new Error(response.status===429?"Too many searches right now. Wait a minute and try again.":`The music service answered ${response.status}.`);
          const data=await response.json();if(token!==musicSearchToken)return;
          const tracks=(Array.isArray(data.results)?data.results:[]).filter((item)=>item&&typeof item.url==="string"&&/^https:/i.test(item.url)).map((item)=>({url:item.url,title:String(item.title||"Untitled"),creator:String(item.creator||"Unknown artist"),duration:item.duration,license:[item.license?String(item.license).toUpperCase():"",item.license_version||""].filter(Boolean).join(" "),landing:typeof item.foreign_landing_url==="string"&&/^https:/i.test(item.foreign_landing_url)?item.foreign_landing_url:""}));
          if(!tracks.length){setStatus(status,"No tracks found. Try a different word.","");return;}
          setStatus(status,`${tracks.length} tracks found.`,"success");renderMusicResults(tracks);
        }catch(error){if(token===musicSearchToken)setStatus(status,error instanceof TypeError?"Couldn't reach the music service. Check your connection.":error.message,"error");}
        finally{if(token===musicSearchToken)$("#musicSearchBtn").disabled=false;}
      });
      $("#toggleMusic").addEventListener("click",()=>{
        if(!state.musicAudio)return;
        if(state.musicAudio.paused){
          const begin=getMusicBegin();let offset=state.musicAudio.currentTime-begin;if(offset<0||offset>=getMusicLength()-.05)offset=0;
          playMusicFrom(offset);$("#toggleMusic").textContent="Pause";
        }else{stopMusic();$("#toggleMusic").textContent="Play";}
      });
      $("#removeMusic").addEventListener("click",()=>{
        if(state.musicAudio){state.musicAudio.pause();state.musicAudio.removeAttribute("src");state.musicAudio.load();}
        if(state.musicUrl)URL.revokeObjectURL(state.musicUrl);
        if(state.musicSource)state.musicSource.disconnect();if(state.musicGain)state.musicGain.disconnect();
        state.musicAudio=null;state.musicFile=null;state.musicUrl=null;state.musicSource=null;state.musicGain=null;clearTimeout(state.musicTimer);clearTimeout(state.musicStopTimer);state.musicStart=0;state.musicBegin=0;state.musicEnd=null;state.musicSelected=false;$("#musicFadeIn").disabled=true;$("#musicFadeOut").disabled=true;$("#musicStart").value="0";$("#musicBegin").value="0";$("#musicStart").disabled=true;$("#musicBegin").disabled=true;
        $("#musicName").textContent="No music track";$("#toggleMusic").disabled=true;$("#toggleMusic").textContent="Play";$("#removeMusic").disabled=true;setStatus($("#audioStatus"),"Music track removed.","");renderTimeline();
      });
      ["colorBrightness","colorContrast","colorSaturation"].forEach((id)=>$(`#${id}`).addEventListener("input",applyColorAdjustments));
      $("#resetColor").addEventListener("click",()=>{["colorBrightness","colorContrast","colorSaturation"].forEach((id)=>$(`#${id}`).value="100");applyColorAdjustments();});
      const legacyGeminiKeyStorageName="derricks-edits-gemini-api-key";
      const providerNames={gemini:"Google Gemini",openai:"OpenAI",anthropic:"Anthropic Claude","openai-compatible":"OpenAI-compatible provider"};
      function getCompatibleBaseUrl(){
        const value=$("#apiEndpoint").value.trim();let endpoint;
        try{endpoint=new URL(value);}catch{throw new Error("Enter a valid compatible API base URL.");}
        const localHttp=endpoint.protocol==="http:"&&["localhost","127.0.0.1","[::1]"].includes(endpoint.hostname);
        if(endpoint.protocol!=="https:"&&!localHttp)throw new Error("Use HTTPS for the compatible API URL, or HTTP only for a local endpoint.");
        if(endpoint.username||endpoint.password||endpoint.search||endpoint.hash)throw new Error("The compatible API URL cannot include credentials, a query, or a fragment.");
        endpoint.pathname=endpoint.pathname.replace(/\/+$/,"");
        return endpoint.toString().replace(/\/$/,"");
      }
      function getProviderKeyStorageName(provider){
        if(provider==="gemini")return legacyGeminiKeyStorageName;
        const scope=provider==="openai-compatible"?$("#apiEndpoint").value.trim().replace(/\/+$/,""):provider;
        return `derricks-edits-api-key:${provider}:${encodeURIComponent(scope)}`;
      }
      function resetModelOptions(message){
        const provider=$("#aiProvider").value;
        $("#modelSelect").replaceChildren(new Option(message||`Load ${providerNames[provider]} models first`,""));
      }
      function restoreProviderSettings(){
        const provider=$("#aiProvider").value;
        $("#customEndpointField").hidden=provider!=="openai-compatible";
        $("#apiKeyLabel").textContent=`${providerNames[provider]} API key`;
        $("#apiKey").placeholder=`Paste your ${providerNames[provider]} key`;
        $("#apiKey").value="";$("#modelId").value="";resetModelOptions();
        try{$("#apiKey").value=localStorage.getItem(getProviderKeyStorageName(provider))||"";}
        catch(error){setStatus($("#aiStatus"),"Browser storage is unavailable; the API key cannot be remembered here.","error");}
        updateAIAvailability();
      }
      function updateAIAvailability(){try{updateGeminiUploadUI();}catch{}
        updateAiConn();
        const provider=$("#aiProvider").value,hasEndpoint=provider!=="openai-compatible"||Boolean($("#apiEndpoint").value.trim()),model=$("#modelId").value.trim()||$("#modelSelect").value;
        const singleClip=state.aiMode==="edit"?state.loaded&&state.clips.length>0:state.clips.length===1;
        $("#generateShorts").disabled=!singleClip||!$("#apiKey").value.trim()||!model||!$("#prompt").value.trim()||!hasEndpoint||state.busy;
        if(state.clips.length>1&&state.aiMode!=="edit"&&$("#aiStatus").textContent!=="AI suggestions work on one source clip at a time. Remove the other clips to analyze a video."){
          setStatus($("#aiStatus"),"AI suggestions work on one source clip at a time. Remove the other clips to analyze a video.","");
        }else if((state.clips.length<=1||state.aiMode==="edit")&&$("#aiStatus").textContent==="AI suggestions work on one source clip at a time. Remove the other clips to analyze a video.")setStatus($("#aiStatus"),state.file?"Ready for local clip suggestions.":"No video has been sent to AI.","");
      }
      $("#aiProvider").addEventListener("change",restoreProviderSettings);
      $("#apiEndpoint").addEventListener("input",()=>{if($("#aiProvider").value!=="openai-compatible")return;$("#apiKey").value="";$("#modelId").value="";resetModelOptions("Load models for this endpoint");updateAIAvailability();});
      $("#apiEndpoint").addEventListener("change",restoreProviderSettings);
      $("#apiKey").addEventListener("input",updateAIAvailability);$("#modelId").addEventListener("input",updateAIAvailability);$("#prompt").addEventListener("input",updateAIAvailability);
      $("#saveKey").addEventListener("click",()=>{
        const provider=$("#aiProvider").value,key=$("#apiKey").value.trim();if(!key){setStatus($("#aiStatus"),"Enter an API key before saving it.","error");return;}
        try{if(provider==="openai-compatible")getCompatibleBaseUrl();localStorage.setItem(getProviderKeyStorageName(provider),key);setStatus($("#aiStatus"),"API key saved in this browser on this device.","success");}
        catch(error){setStatus($("#aiStatus"),error.message||"The browser could not save this API key.","error");}
      });
      $("#clearKey").addEventListener("click",()=>{
        try{localStorage.removeItem(getProviderKeyStorageName($("#aiProvider").value));$("#apiKey").value="";updateAIAvailability();setStatus($("#aiStatus"),"Saved API key forgotten from this browser.","success");}
        catch(error){setStatus($("#aiStatus"),"The browser could not clear saved storage. Clear this site's browser data to remove the key.","error");}
      });
      async function readApiResponse(response){
        const body=await response.text();let data={},invalidJson=false;
        try{data=body?JSON.parse(body):{};}catch{invalidJson=true;}
        if(!response.ok){const detail=data.error&&data.error.message||data.message||body;let where="";try{const u=new URL(response.url);where=` [${response.status} ${u.host}${u.pathname.replace(/^\/(v1beta\/)?/,"/").slice(0,70)}]`;}catch{}throw new Error(detail?(String(detail).length<40?detail+where:detail):`Provider request failed (${response.status}).${where}`);}
        if(invalidJson)throw new Error("The provider returned an invalid JSON response.");
        return data;
      }
      function providerHeaders(provider,key){
        if(provider==="anthropic")return{"Content-Type":"application/json","x-api-key":key,"anthropic-version":"2023-06-01","anthropic-dangerous-direct-browser-access":"true"};
        return{"Content-Type":"application/json","Authorization":`Bearer ${key}`};
      }
      function explainProviderError(error){
        if(error instanceof TypeError)return`${error.message} Check the provider's browser/CORS access settings and endpoint URL.`;
        return error.message||"The provider request failed.";
      }
      $("#loadModels").addEventListener("click",async()=>{
        const provider=$("#aiProvider").value,key=$("#apiKey").value.trim();if(!key){setStatus($("#aiStatus"),`Enter your ${providerNames[provider]} API key first.`,"error");return;}
        let endpoint="";try{if(provider==="openai-compatible")endpoint=getCompatibleBaseUrl();}catch(error){setStatus($("#aiStatus"),error.message,"error");return;}
        $("#loadModels").disabled=true;setStatus($("#aiStatus"),`Loading ${providerNames[provider]} models available to this key…`,"");
        try{
          let response;
          if(provider==="gemini")response=await fetch("https://generativelanguage.googleapis.com/v1beta/models",{headers:{"x-goog-api-key":key}});
          else if(provider==="openai")response=await fetch("https://api.openai.com/v1/models",{headers:providerHeaders(provider,key)});
          else if(provider==="anthropic")response=await fetch("https://api.anthropic.com/v1/models?limit=1000",{headers:providerHeaders(provider,key)});
          else response=await fetch(`${endpoint}/models`,{headers:providerHeaders(provider,key)});
          const data=await readApiResponse(response);
          const models=provider==="gemini"?(data.models||[]).filter((model)=>(model.supportedGenerationMethods||[]).includes("generateContent")):(data.data||[]);
          const normalized=models.map((model)=>({id:provider==="gemini"?String(model.name||"").replace(/^models\//,""):model.id||model.name,label:model.displayName||model.display_name||model.id||model.name})).filter((model)=>model.id);
          if(!normalized.length){resetModelOptions("No models found");throw new Error(`This ${providerNames[provider]} key returned no available models.`);}
          const select=$("#modelSelect");select.replaceChildren();normalized.sort((a,b)=>a.label.localeCompare(b.label)).forEach((model)=>select.add(new Option(model.label,model.id)));
          updateAIAvailability();setStatus($("#aiStatus"),`${normalized.length} ${providerNames[provider]} models available. Choose a vision-capable model and enter a prompt.`,"success");
        }catch(error){setStatus($("#aiStatus"),explainProviderError(error),"error");}
        finally{$("#loadModels").disabled=false;}
      });
      $("#modelSelect").addEventListener("change",()=>{$("#modelId").value="";updateAIAvailability();});
      restoreProviderSettings();
      function parseSuggestions(text,duration,allowEmpty){
        const clean=text.trim().replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/,"");let parsed;
        try{parsed=JSON.parse(clean);}catch{throw new Error("The AI provider did not return valid JSON. Try again with a simpler prompt.");}
        const items=Array.isArray(parsed)?parsed:parsed.shorts;if(!Array.isArray(items))throw new Error("The AI provider did not return a list of clip suggestions. Try a more specific prompt.");
        // Models sometimes answer "01:23", "1:02:03", "83s" or use start_time/end_time; accept those and clamp a slightly-too-late end to the duration.
        const toSeconds=(value)=>{if(typeof value==="number")return value;const text=String(value===undefined||value===null?"":value).trim().replace(/s$/i,"");if(/^\d+(?::\d+){1,2}(?:\.\d+)?$/.test(text))return text.split(":").reduce((total,part)=>total*60+Number(part),0);return Number(text);};
        const shorts=items.map((item)=>({title:String(item.title||item.name||"Suggested Short").slice(0,90),reason:String(item.reason||item.rationale||item.description||"").slice(0,260),start:toSeconds(item.start!==undefined?item.start:item.start_time!==undefined?item.start_time:item.startTime),end:toSeconds(item.end!==undefined?item.end:item.end_time!==undefined?item.end_time:item.endTime)}))
          .map((item)=>({...item,end:Number.isFinite(item.end)&&item.end>duration&&item.end<=duration+Math.max(5,duration*.02)?duration:item.end}))
          .filter((item)=>Number.isFinite(item.start)&&Number.isFinite(item.end)&&item.start>=0&&item.end>item.start&&item.end<=duration);
        if(!shorts.length&&allowEmpty)return[];if(!shorts.length)throw new Error(items.length?`Gemini suggested ${items.length} clip${items.length===1?"":"s"} but none had times inside this video's ${Math.round(duration)} seconds. Try again, or ask for a different kind of moment.`:"The AI returned no clip suggestions. Try a more specific prompt, for example: the funniest or most important moments.");return shorts;
      }
      function waitForVideoMetadata(media){
        return new Promise((resolve,reject)=>{
          let timeout;const cleanup=()=>{clearTimeout(timeout);media.removeEventListener("loadedmetadata",onReady);media.removeEventListener("error",onError);};
          const finish=(error)=>{cleanup();error?reject(error):resolve();},onReady=()=>finish(),onError=()=>finish(new Error("The selected video could not be decoded for local frame sampling."));
          media.addEventListener("loadedmetadata",onReady);media.addEventListener("error",onError);timeout=setTimeout(()=>finish(new Error("Timed out preparing the video for frame sampling.")),15000);
          media.src=state.url;media.load();if(media.readyState>=1)finish();
        });
      }
      function seekForVideoSample(media,time){
        if(Math.abs(media.currentTime-time)<.02&&!media.seeking)return Promise.resolve();
        return new Promise((resolve,reject)=>{
          let timeout;const cleanup=()=>{clearTimeout(timeout);media.removeEventListener("seeked",onSeek);media.removeEventListener("error",onError);};
          const finish=(error)=>{cleanup();error?reject(error):resolve();},onSeek=()=>finish(),onError=()=>finish(new Error("The video could not seek to a frame for AI analysis."));
          media.addEventListener("seeked",onSeek);media.addEventListener("error",onError);timeout=setTimeout(()=>{if(!media.seeking||Math.abs(media.currentTime-time)<.05){finish();return;}timeout=setTimeout(()=>finish(new Error("Timed out seeking while sampling video frames.")),9400);},600);
          try{media.currentTime=time;}catch(error){finish(error);}
        });
      }
      async function sampleVideoFrames(onProgress){
        const sampler=document.createElement("video");sampler.crossOrigin="anonymous";sampler.preload="auto";sampler.muted=true;
        try{
          await waitForVideoMetadata(sampler);
          const duration=sampler.duration;if(!Number.isFinite(duration)||duration<=0)throw new Error("The video duration is unavailable for frame sampling.");
          const count=Math.min(32,Math.max(1,Math.ceil(duration/5))),size=768,scale=Math.min(1,size/Math.max(sampler.videoWidth,sampler.videoHeight));
          const canvas=document.createElement("canvas");canvas.width=Math.max(2,Math.round(sampler.videoWidth*scale));canvas.height=Math.max(2,Math.round(sampler.videoHeight*scale));
          const context=canvas.getContext("2d");if(!context)throw new Error("The browser could not create a frame-sampling canvas.");
          const frames=[];
          for(let index=0;index<count;index++){
            const time=duration*(index+.5)/count;await seekForVideoSample(sampler,time);
            if(sampler.readyState<2)throw new Error("A decoded video frame was not available for sampling.");
            context.drawImage(sampler,0,0,canvas.width,canvas.height);
            const dataUrl=canvas.toDataURL("image/jpeg",.72),separator=dataUrl.indexOf(",");
            if(separator<0)throw new Error("The browser could not encode a sampled video frame.");
            frames.push({time,data:dataUrl.slice(separator+1)});onProgress(index+1,count);
          }
          return{duration,frames};
        }finally{sampler.pause();sampler.removeAttribute("src");sampler.load();}
      }
      function analysisInstruction(promptText,duration){
        return`Analyze the video represented by up to 32 JPEG frames sampled evenly across the original footage. Frame labels give their timestamps in seconds. Audio is not included. Use only visible evidence and acknowledge that fast events between sampled frames may be missed. User request: ${promptText}\n\n${aiSuggestLine()} Return only valid JSON in this shape: {"shorts":[{"title":"short title","start":12.3,"end":38.2,"reason":"why this moment fits"}]}. Times must be seconds from the beginning of the video, stay within its ${duration.toFixed(2)} second duration, and be plausible from the sampled evidence.`;
      }
      async function requestSampledFrameAnalysis(provider,endpoint,key,model,promptText,sampled){
        const instruction=analysisInstruction(promptText,sampled.duration);
        if(provider==="anthropic"){
          const content=[{type:"text",text:instruction}];
          sampled.frames.forEach((frame)=>{content.push({type:"text",text:`Frame at ${frame.time.toFixed(2)} seconds`},{type:"image",source:{type:"base64",media_type:"image/jpeg",data:frame.data}});});
          const response=await fetch("https://api.anthropic.com/v1/messages",{method:"POST",headers:providerHeaders(provider,key),body:JSON.stringify({model,max_tokens:1200,system:"Return precise video clip suggestions using the requested JSON format.",messages:[{role:"user",content}]})});
          const data=await readApiResponse(response);return(data.content||[]).filter((block)=>block.type==="text").map((block)=>block.text||"").join("\n");
        }
        const content=[{type:"text",text:instruction}];
        sampled.frames.forEach((frame)=>{content.push({type:"text",text:`Frame at ${frame.time.toFixed(2)} seconds`},{type:"image_url",image_url:{url:`data:image/jpeg;base64,${frame.data}`}});});
        const url=provider==="openai"?"https://api.openai.com/v1/chat/completions":`${endpoint}/chat/completions`;
        const requestBody={model,messages:[{role:"user",content}]};requestBody[provider==="openai"?"max_completion_tokens":"max_tokens"]=1200;
        const response=await fetch(url,{method:"POST",headers:providerHeaders(provider,key),body:JSON.stringify(requestBody)});
        const data=await readApiResponse(response),message=data.choices&&data.choices[0]&&data.choices[0].message;
        if(!message)throw new Error("The provider returned no chat-completion message.");
        if(typeof message.content==="string")return message.content;
        return Array.isArray(message.content)?message.content.map((block)=>block.text||"").join("\n"):"";
      }
      function setAIRequestBusy(busy){
        ["aiProvider","apiEndpoint","apiKey","saveKey","clearKey","modelSelect","modelId","loadModels","prompt"].forEach((id)=>{$(`#${id}`).disabled=busy;});
        $("#attachClips").disabled=busy||!state.loaded;$("#chooseVideo").disabled=busy;$("#clearSession").disabled=busy;renderClipList();
      }
      const geminiCacheName="derricks-edits-gemini-files",geminiProxyThreshold=15*1024*1024;
      function readGeminiCache(){try{const data=JSON.parse(localStorage.getItem(geminiCacheName)||"{}");return data&&typeof data==="object"?data:{};}catch{return{};}}
      function writeGeminiCache(cache){try{const now=Date.now();Object.keys(cache).forEach((k)=>{if(!(Date.parse(cache[k].expires)>now))delete cache[k];});localStorage.setItem(geminiCacheName,JSON.stringify(cache));}catch{}}
      function geminiCacheKey(file,key){return `${file.name}|${file.size}|${file.lastModified}|${key.slice(-8)}`;}
      function getCachedGeminiFile(file,key){const entry=readGeminiCache()[geminiCacheKey(file,key)];return entry&&Date.parse(entry.expires)-Date.now()>600000?entry:null;}
      function setCachedGeminiFile(file,key,remote){const cache=readGeminiCache();cache[geminiCacheKey(file,key)]={name:remote.name,uri:remote.uri,mimeType:remote.mimeType||"video/mp4",expires:remote.expirationTime||new Date(Date.now()+47*3600*1000).toISOString()};writeGeminiCache(cache);}
      function dropCachedGeminiFile(file,key){const cache=readGeminiCache();delete cache[geminiCacheKey(file,key)];writeGeminiCache(cache);}
      function createAiTask(){const task={cancelled:false,aborts:new Set(),cancel(){task.cancelled=true;task.aborts.forEach((abort)=>{try{abort();}catch{}});},check(){if(task.cancelled)throw new DOMException("Cancelled","AbortError");}};return task;}
      function setAiProgress(stage,fraction,stats){const row=$("#aiProgressRow"),bar=$("#aiProgress");$("#aiStatus").hidden=true;$("#aiUploadError").hidden=true;row.hidden=false;$("#aiStage").textContent=stage;
        if(Number.isFinite(fraction)){const value=Math.max(0,Math.min(1,fraction));bar.value=value;$("#aiPct").textContent=`${Math.floor(value*100)}%`;}else{bar.removeAttribute("value");$("#aiPct").textContent="";}
        $("#aiStats").textContent=stats||"";if(state.captionBusy)setStatus($("#autoCaptionStatus"),`${stage}${Number.isFinite(fraction)?` ${Math.floor(Math.max(0,Math.min(1,fraction))*100)}%`:""}${stats?` · ${stats}`:""}`,"");}
      function hideAiProgress(){$("#aiProgressRow").hidden=true;$("#aiStatus").hidden=false;}
      function formatEta(seconds){if(!Number.isFinite(seconds)||seconds<0)return"";if(seconds<60)return`~${Math.max(1,Math.round(seconds))}s left`;const m=Math.floor(seconds/60),r=Math.round(seconds%60);return`~${m}m ${String(r).padStart(2,"0")}s left`;}
      function updateGeminiUploadUI(){const key=$("#apiKey").value.trim(),button=$("#forgetUpload");button.hidden=!(state.file&&key&&getCachedGeminiFile(state.file,key));}
      function megabytes(bytes){return (bytes/1048576).toFixed(bytes<10485760?1:0);}
      async function buildGeminiProxy(file,task,onProgress){
        if(typeof VideoEncoder==="undefined"||typeof AudioEncoder==="undefined"||typeof AudioData==="undefined"||typeof VideoFrame==="undefined"||!window.Mp4Muxer||!HTMLVideoElement.prototype.requestVideoFrameCallback||file.size>1.5*1024*1024*1024)return null;
        const fps=3,sampleRate=16000,videoConfigBase={codec:"avc1.42001f",bitrate:500000,framerate:fps,avc:{format:"avc"}},audioConfig={codec:"mp4a.40.2",sampleRate,numberOfChannels:1,bitrate:64000};
        const url=fileUrl(file),media=document.createElement("video");media.crossOrigin="anonymous";let audioContext=null,videoEncoder=null,audioEncoder=null,abortPlayback=null;
        const unregister=()=>{if(abortPlayback)task.aborts.delete(abortPlayback);};
        try{
          media.muted=true;media.playsInline=true;media.preload="auto";media.src=url;
          await new Promise((resolve,reject)=>{media.onloadedmetadata=resolve;media.onerror=()=>reject(new Error("proxy source unreadable"));});
          const duration=media.duration,sw=media.videoWidth,sh=media.videoHeight;if(!Number.isFinite(duration)||duration<=0||!sw||!sh)return null;
          const box=sw>=sh?[640,360]:[360,640],scale=Math.min(box[0]/sw,box[1]/sh,1),width=Math.max(2,Math.round(sw*scale/2)*2),height=Math.max(2,Math.round(sh*scale/2)*2);
          const videoConfig={...videoConfigBase,width,height};
          const [vs,as]=await Promise.all([VideoEncoder.isConfigSupported(videoConfig),AudioEncoder.isConfigSupported(audioConfig)]);if(!vs.supported||!as.supported)return null;
          audioContext=new AudioContext({sampleRate});let decoded;
          try{decoded=await audioContext.decodeAudioData(await file.arrayBuffer());}catch{return null;}
          task.check();
          const {Muxer,ArrayBufferTarget}=window.Mp4Muxer,target=new ArrayBufferTarget(),muxer=new Muxer({target,video:{codec:"avc",width,height,frameRate:fps},audio:{codec:"aac",numberOfChannels:1,sampleRate},fastStart:"in-memory",firstTimestampBehavior:"offset"});
          let failure=null;const fail=(error)=>{failure=failure||error;};
          videoEncoder=new VideoEncoder({output:(chunk,meta)=>{try{muxer.addVideoChunk(chunk,meta);}catch(error){fail(error);}},error:fail});videoEncoder.configure(videoConfig);
          audioEncoder=new AudioEncoder({output:(chunk,meta)=>{try{muxer.addAudioChunk(chunk,meta);}catch(error){fail(error);}},error:fail});audioEncoder.configure(audioConfig);
          const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;const context=canvas.getContext("2d");context.imageSmoothingEnabled=true;context.imageSmoothingQuality="high";
          const frameDuration=Math.round(1000000/fps);let nextTime=0,lastTimestamp=-1,lastKey=-1,lastProgressAt=performance.now(),lastMedia=-1;
          const encodeFrame=(mediaTime)=>{let timestamp=Math.round(mediaTime*1000000);if(timestamp<=lastTimestamp)timestamp=lastTimestamp+1;context.drawImage(media,0,0,width,height);const frame=new VideoFrame(canvas,{timestamp,duration:frameDuration}),key=lastKey<0||timestamp-lastKey>=3000000;if(key)lastKey=timestamp;try{videoEncoder.encode(frame,{keyFrame:key});}finally{frame.close();}lastTimestamp=timestamp;};
          await new Promise((resolve,reject)=>{
            abortPlayback=()=>{media.pause();reject(new DOMException("Cancelled","AbortError"));};task.aborts.add(abortPlayback);
            const watchdog=setInterval(()=>{if(performance.now()-lastProgressAt>20000){clearInterval(watchdog);media.pause();reject(new Error("proxy capture stalled"));}},2000);
            const finish=()=>{clearInterval(watchdog);resolve();};
            const tick=(now,meta)=>{
              if(failure){clearInterval(watchdog);reject(failure);return;}
              if(meta.mediaTime>lastMedia){lastMedia=meta.mediaTime;lastProgressAt=performance.now();}
              if(meta.mediaTime>=nextTime){encodeFrame(meta.mediaTime);while(nextTime<=meta.mediaTime)nextTime+=1/fps;onProgress(Math.min(.9,meta.mediaTime/duration*.9));}
              if(media.ended){finish();return;}media.requestVideoFrameCallback(tick);
            };
            media.onended=()=>{try{if(lastTimestamp<(duration-1/fps/2)*1000000){media.currentTime=duration;}}catch{}finish();};
            media.onerror=()=>{clearInterval(watchdog);reject(new Error("proxy capture failed"));};
            media.playbackRate=8;media.requestVideoFrameCallback(tick);media.play().catch(reject);
          });
          unregister();task.check();
          const endTimestamp=Math.round(duration*1000000)-Math.round(frameDuration/2);if(lastTimestamp<endTimestamp){try{encodeFrame(endTimestamp/1000000);}catch{}}
          const mono=new Float32Array(decoded.length),channels=decoded.numberOfChannels;for(let c=0;c<channels;c++){const data=decoded.getChannelData(c);for(let i=0;i<mono.length;i++)mono[i]+=data[i]/channels;}
          const chunkFrames=sampleRate;for(let offset=0;offset<mono.length;offset+=chunkFrames){task.check();if(failure)throw failure;const part=mono.subarray(offset,Math.min(mono.length,offset+chunkFrames)),audioData=new AudioData({format:"f32-planar",sampleRate,numberOfFrames:part.length,numberOfChannels:1,timestamp:Math.round(offset/sampleRate*1000000),data:part});audioEncoder.encode(audioData);audioData.close();while(audioEncoder.encodeQueueSize>16)await new Promise((r)=>setTimeout(r,5));onProgress(.9+.1*Math.min(1,offset/mono.length));}
          await videoEncoder.flush();await audioEncoder.flush();if(failure)throw failure;muxer.finalize();onProgress(1);
          const base=file.name.replace(/\.[^.]+$/,"")||"video";return new File([target.buffer],`${base}-preview.mp4`,{type:"video/mp4"});
        }finally{unregister();media.pause();media.removeAttribute("src");media.load();URL.revokeObjectURL(url);try{if(videoEncoder&&videoEncoder.state!=="closed")videoEncoder.close();}catch{}try{if(audioEncoder&&audioEncoder.state!=="closed")audioEncoder.close();}catch{}if(audioContext)audioContext.close().catch(()=>{});}
      }
      function xhrSend(task,url,headers,body,onProgress){
        return new Promise((resolve,reject)=>{
          const request=new XMLHttpRequest();request.open("POST",url);Object.keys(headers).forEach((name)=>request.setRequestHeader(name,headers[name]));
          let stalled=false,stallTimer=0;const arm=(ms)=>{clearTimeout(stallTimer);stallTimer=setTimeout(()=>{stalled=true;request.abort();},ms);};
          request.upload.onprogress=(event)=>{arm(30000);if(onProgress&&event.lengthComputable)onProgress(event.loaded);};
          request.upload.onload=()=>arm(120000);
          const abort=()=>request.abort();task.aborts.add(abort);request.onloadend=()=>{clearTimeout(stallTimer);task.aborts.delete(abort);};
          request.onload=()=>resolve(request);request.onerror=()=>reject(new Error("Network error while uploading to Google. Check your connection."));
          request.onabort=()=>reject(stalled?new Error("The upload stalled: no data moved for a while. Check your connection."):new DOMException("Cancelled","AbortError"));
          arm(30000);request.send(body);
        });
      }
      function uploadError(request){let message="";try{message=(JSON.parse(request.responseText).error||{}).message;}catch{}return new Error(message||`Google upload failed (${request.status}).`);}
      async function uploadVideo(file,key,task,onProgress,displayName){
        const controller=new AbortController(),abortStart=()=>controller.abort();task.aborts.add(abortStart);let uploadUrl;
        try{
          const start=await fetch("https://generativelanguage.googleapis.com/upload/v1beta/files",{method:"POST",signal:controller.signal,headers:{"x-goog-api-key":key,"X-Goog-Upload-Protocol":"resumable","X-Goog-Upload-Command":"start","X-Goog-Upload-Header-Content-Length":String(file.size),"X-Goog-Upload-Header-Content-Type":file.type||"video/mp4","Content-Type":"application/json"},body:JSON.stringify({file:{display_name:displayName||file.name}})});
          if(!start.ok)await readApiResponse(start);uploadUrl=start.headers.get("X-Goog-Upload-URL")||start.headers.get("Location");
        }finally{task.aborts.delete(abortStart);}
        if(!uploadUrl)throw new Error("Google did not return a resumable upload URL. Check your API key and try again.");
        const total=file.size,chunkSize=16*1024*1024;let offset=0,retries=0,uploaded=null;onProgress(0,total);
        while(!uploaded){
          task.check();const end=Math.min(total,offset+chunkSize),last=end>=total,base=offset;
          try{
            const request=await xhrSend(task,uploadUrl,{"X-Goog-Upload-Offset":String(base),"X-Goog-Upload-Command":last?"upload, finalize":"upload"},file.slice(base,end),(loaded)=>onProgress(base+loaded,total));
            if(request.status<200||request.status>=300)throw uploadError(request);
            if(last){try{uploaded=JSON.parse(request.responseText);}catch{throw new Error("Google did not confirm the uploaded video.");}}else{offset=end;onProgress(offset,total);}
          }catch(error){
            if(error.name==="AbortError"||++retries>4||(last&&offset>=total))throw error;
            await new Promise((r)=>setTimeout(r,800*retries));task.check();
            try{const query=await xhrSend(task,uploadUrl,{"X-Goog-Upload-Command":"query"},null),received=Number(query.getResponseHeader("X-Goog-Upload-Size-Received"));if(Number.isFinite(received)&&received>=0&&received<=total)offset=received;}catch(queryError){if(queryError.name==="AbortError")throw queryError;}
          }
        }
        if(!uploaded.file||!uploaded.file.name||!uploaded.file.uri)throw new Error("Google did not confirm the uploaded video.");let remote=uploaded.file;setAiProgress("Processing video on Gemini…",.95,"Waiting for Gemini to finish preparing the video");
        for(let i=0;remote.state&&remote.state!=="ACTIVE"&&i<45;i++){task.check();if(remote.state==="FAILED")throw new Error("Gemini could not process this uploaded video.");setAiProgress("Processing video on Gemini…",Math.min(.995,.95+.05*(i+1)/20),"Waiting for Gemini to finish preparing the video");await new Promise((r)=>setTimeout(r,2000));const polled=await readApiResponse(await fetch(`https://generativelanguage.googleapis.com/v1beta/${remote.name}`,{headers:{"x-goog-api-key":key}}));remote=polled.file||polled;}
        if(remote.state&&remote.state!=="ACTIVE")throw new Error("Gemini is still processing the video. Try again shortly.");return remote;
      }
      async function prepareGeminiFile(file,key,task){
        const cached=getCachedGeminiFile(file,key);
        if(cached){
          setAiProgress("Checking your earlier upload…");
          try{const info=await readApiResponse(await fetch(`https://generativelanguage.googleapis.com/v1beta/${cached.name}`,{headers:{"x-goog-api-key":key}})),current=info.file||info;if(!current.state||current.state==="ACTIVE")return{...cached,...current,uri:current.uri||cached.uri};}catch{}
          dropCachedGeminiFile(file,key);
        }
        let source=file;
        if(file.size>geminiProxyThreshold){
          try{
            setAiProgress("Preparing lightweight preview…",0,"Shrinking a copy on this device; your original is untouched");
            const proxy=await buildGeminiProxy(file,task,(fraction)=>setAiProgress("Preparing lightweight preview…",fraction,"Shrinking a copy on this device; your original is untouched"));
            if(proxy&&proxy.size<file.size)source=proxy;
          }catch(error){if(error.name==="AbortError")throw error;console.warn("Could not build a lightweight preview; uploading the original video.",error);}
        }
        const startedAt=performance.now();
        const remote=await uploadVideo(source,key,task,(sent,total)=>{const elapsed=(performance.now()-startedAt)/1000,eta=elapsed>1.5&&sent>0?(total-sent)/(sent/elapsed):NaN;setAiProgress("Uploading to Google Gemini…",.95*sent/total,[`${megabytes(sent)} MB / ${megabytes(total)} MB`,formatEta(eta)].filter(Boolean).join(" · "));},file.name);
        setCachedGeminiFile(file,key,remote);return remote;
      }
      async function deleteRemoteFile(name,key){const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/${name}`,{method:"DELETE",headers:{"x-goog-api-key":key}});if(!response.ok)await readApiResponse(response);}
      $("#cancelAi").addEventListener("click",()=>{if(state.aiTask){state.aiTask.cancel();$("#aiStage").textContent="Cancelling…";}});
      $("#aiRetry").addEventListener("click",()=>{$("#aiUploadError").hidden=true;$("#generateShorts").click();});
      $("#forgetUpload").addEventListener("click",async()=>{const key=$("#apiKey").value.trim(),entry=state.file&&key?getCachedGeminiFile(state.file,key):null;if(!entry)return;try{await deleteRemoteFile(entry.name,key);}catch(error){if(!/not.?found|403|permission/i.test(error.message)){setStatus($("#aiStatus"),`Could not remove the uploaded copy: ${error.message}`,"error");return;}}dropCachedGeminiFile(state.file,key);updateGeminiUploadUI();setStatus($("#aiStatus"),"The uploaded copy was removed from your Gemini account.","success");});
      $("#generateShorts").addEventListener("click",async()=>{
        if(state.aiMode==="edit"){runAiEdit();return;}
        const provider=$("#aiProvider").value,key=$("#apiKey").value.trim(),model=$("#modelId").value.trim()||$("#modelSelect").value,promptText=$("#prompt").value.trim();
        if(state.clips.length>1){setStatus($("#aiStatus"),"AI suggestions work on one source clip at a time. Remove the other clips to analyze a video.","error");return;}
        if(!state.file||!key||!model||!promptText){setStatus($("#aiStatus"),"Choose a video and model, enter your API key and prompt.","error");return;}
        if(!Number.isFinite(video.duration)||video.duration<=0){setStatus($("#aiStatus"),"The selected video's duration is unavailable for AI analysis.","error");return;}
        let endpoint="";if(provider==="openai-compatible"){try{endpoint=getCompatibleBaseUrl();}catch(error){setStatus($("#aiStatus"),error.message,"error");return;}}
        const sampleCount=Math.min(32,Math.max(1,Math.ceil(video.duration/5)));
        // Audio-only upload is for very long videos (over an hour), where shrinking or uploading the picture is impractical; shorter videos are sent with the picture, exactly like the website.
        const audioOnly=provider==="gemini"&&Boolean(nativePathFor(state.file))&&video.duration>3600;
        const confirmation=provider==="gemini"&&audioOnly
          ?"This extracts the audio on this computer into a small 32 kbps mono file (split into 60-minute parts for long videos) and uploads only that audio to Google Gemini for AI analysis, so Gemini hears the video but does not see the picture. Gemini keeps the uploaded audio for up to 48 hours; the app asks Google to delete it when the analysis finishes. Continue?"
          :provider==="gemini"
          ?"This uploads the selected video to Google Gemini for AI analysis (videos over 15 MB are first shrunk to a small preview on this device, with the same length and audio). Manual editing does not upload it. Gemini keeps the uploaded copy for up to 48 hours so you can try other prompts without uploading again; use “Remove uploaded copy” to delete it sooner. Continue?"
          :`This samples up to ${sampleCount} frames locally, then sends those images and your prompt to ${providerNames[provider]}. The full video file and audio are not sent by this app. Your API key is sent to the provider${provider==="openai-compatible"?` at ${endpoint}`:""}. Provider charges may apply. Continue?`;
        if(!confirm(confirmation))return;
        state.busy=true;setAIRequestBusy(true);updateAIAvailability();let resultError=null;const task=state.aiTask=createAiTask();
        setStatus($("#aiStatus"),provider==="gemini"?"Preparing your video for Gemini…":"Sampling video frames locally…","");$("#aiUploadError").hidden=true;let stage="upload";if(provider==="gemini")setAiProgress("Preparing your video for Gemini…",NaN);
        try{
          let text="";
          let audioParts=null;
          if(provider==="gemini"&&audioOnly){
            try{
            audioParts=await geminiAudioParts(state.file,key,task,video.duration);task.check();
            if(audioParts){
              stage="analyze";hideAiProgress();const found=[];
              try{
                for(let i=0;i<audioParts.length;i++){
                  const part=audioParts[i];setStatus($("#aiStatus"),audioParts.length>1?`Asking Gemini for clip ranges (part ${i+1} of ${audioParts.length})…`:"Asking Gemini for clip ranges…","");
                  const reply=await geminiGenerateText(model,key,task,[{file_data:{mime_type:part.remote.mimeType,file_uri:part.remote.uri}},{text:`You are given only the audio track of a video${audioParts.length>1?` (part ${i+1} of ${audioParts.length}, ${part.duration.toFixed(0)} seconds long)`:""}. Based on what is said and heard, ${aiIntro(promptText)}\n\nReturn only valid JSON in this shape: {"shorts":[{"title":"short title","start":12.3,"end":38.2,"reason":"why this moment fits"}]}. "start" and "end" must be plain numbers of seconds (for example 83.5, never "01:23") measured from the beginning of this audio, between 0 and ${part.duration.toFixed(2)}, with end greater than start. Choose only moments supported by the audio; do not invent events. ${aiTail()}`}],{temperature:0.2,responseMimeType:"application/json"});
                  if(reply){try{parseSuggestions(reply,part.duration+.5,momentsMode()).forEach((item)=>found.push({...item,start:item.start+part.offset,end:item.end+part.offset}));}catch(parseError){if(audioParts.length===1)throw parseError;}}
                }
              }finally{await Promise.all(audioParts.map((part)=>deleteRemoteFile(part.remote.name,key).catch(()=>{})));}
              if(!found.length&&!momentsMode())throw new Error("Gemini returned no clip suggestions. Try a different model or prompt.");
              text=JSON.stringify({shorts:found});
            }
            }catch(audioError){
              if(audioError&&audioError.name==="AbortError")throw audioError;
              console.warn("Audio-only analysis failed; sending the video instead.",audioError);audioParts=null;text="";
              setStatus($("#aiStatus"),`Audio-only analysis failed (${audioError.message||"unknown error"}). Sending the video instead…`,"");
            }
          }
          if(provider==="gemini"&&!audioParts){
            const remote=await prepareGeminiFile(state.file,key,task);task.check();stage="analyze";hideAiProgress();setStatus($("#aiStatus"),"Asking Gemini for clip ranges…","");
            const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:"POST",headers:{"x-goog-api-key":key,"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:[{file_data:{mime_type:remote.mimeType||state.file.type||"video/mp4",file_uri:remote.uri}},{text:`Analyze the supplied video and ${aiIntro(promptText)}\n\nReturn only valid JSON in this shape: {"shorts":[{"title":"short title","start":12.3,"end":38.2,"reason":"why this moment fits"}]}. Times must be seconds from the beginning of the video, within its duration (${video.duration.toFixed(2)} seconds). Choose only moments supported by the footage; do not invent events. ${aiTail()}`}]}],generationConfig:{temperature:0.2,responseMimeType:"application/json"}})});
            const data=await readApiResponse(response);text=(data.candidates||[]).flatMap((candidate)=>candidate.content&&candidate.content.parts?candidate.content.parts:[]).map((part)=>part.text||"").join("\n");
            if(!text)throw new Error("Gemini returned no clip suggestions. Try a different model or prompt.");
          }else{
            const sampled=await sampleVideoFrames((index,count)=>setStatus($("#aiStatus"),`Sampling video frames locally (${index}/${count})…`,""));
            setStatus($("#aiStatus"),`Sending ${sampled.frames.length} sampled frames to ${providerNames[provider]}…`,"");
            text=await requestSampledFrameAnalysis(provider,endpoint,key,model,promptText,sampled);
            if(!text)throw new Error(`${providerNames[provider]} returned no clip suggestions.`);
          }
          if(momentsMode()){const found=parseSuggestions(text,video.duration,true).sort((a,b)=>a.start-b.start).slice(0,30);state.moments=found.map((item)=>({...item,id:createId()}));renderMoments();setStatus($("#aiStatus"),found.length?`${found.length} moment${found.length===1?"":"s"} found. Preview, trim and attach the ones you want.`:"No moments matched that search. Try describing it differently.",found.length?"success":"");if(found.length&&$("#aiJoin").checked)joinMoments();}else{state.shorts=parseSuggestions(text,video.duration);renderShorts();setStatus($("#aiStatus"),`${state.shorts.length} clip suggestion${state.shorts.length===1?"":"s"} ready. Review each range before rendering.`,"success");}
        }catch(error){resultError=error;hideAiProgress();if(error&&error.name==="AbortError")setStatus($("#aiStatus"),"Cancelled. Nothing more was sent to Gemini.","");else if(provider==="gemini"&&stage==="upload"){setStatus($("#aiStatus"),"","");$("#aiUploadErrorText").textContent=`Upload failed: ${explainProviderError(error)}`;$("#aiUploadError").hidden=false;}else setStatus($("#aiStatus"),explainProviderError(error),"error");}
        finally{
          state.aiTask=null;hideAiProgress();updateGeminiUploadUI();
          state.busy=false;setAIRequestBusy(false);updateAIAvailability();updateShortFormatStatus();renderMoments();
        }
      });
      /* ---- Auto captions: Gemini transcribes the speech, the app adds timed captions ---- */
      function parseCaptionJson(text,duration){
        let data=null;const cleaned=String(text).replace(/```(?:json)?/gi,"").trim();
        try{data=JSON.parse(cleaned);}catch{const m=cleaned.match(/\{[\s\S]*\}|\[[\s\S]*\]/);if(m){try{data=JSON.parse(m[0]);}catch{}}}
        const list=Array.isArray(data)?data:data&&Array.isArray(data.captions)?data.captions:[];
        const items=list.map((c)=>({start:Number(c.start),end:Number(c.end),text:String(c.text||"").replace(/\s+/g," ").trim().slice(0,180)})).filter((c)=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.end>c.start&&c.text&&c.start<duration).map((c)=>({...c,start:Math.max(0,c.start),end:Math.min(duration,Math.max(c.end,c.start+.4))})).sort((a,b)=>a.start-b.start).slice(0,500);
        for(let i=0;i<items.length-1;i++)if(items[i].end>items[i+1].start)items[i].end=Math.max(items[i].start+.3,items[i+1].start);
        return items.filter((c)=>c.end-c.start>=.2);
      }
      $("#cancelAutoCaption").addEventListener("click",()=>{if(state.aiTask)state.aiTask.cancel();});
      $("#autoCaption").addEventListener("click",async()=>{
        const status=$("#autoCaptionStatus"),provider=$("#aiProvider").value,key=$("#apiKey").value.trim(),model=$("#modelId").value.trim()||$("#modelSelect").value;
        if(state.busy||state.exporting)return;
        if(!state.file){setStatus(status,"Load a video first.","error");return;}
        if(state.clips.length>1){setStatus(status,"Auto-captions work on one source clip at a time. Remove the other clips first.","error");return;}
        if(provider!=="gemini"||!key||!model){setStatus(status,"Open AI Shorts → AI connection, choose Google Gemini, enter your API key and pick a model. Then come back and try again.","error");return;}
        if(!Number.isFinite(video.duration)||video.duration<=0){setStatus(status,"This video's duration is unavailable.","error");return;}
        const audioOnly=Boolean(nativePathFor(state.file));
        if(!confirm(audioOnly?"This extracts the speech audio on this computer into a small 32 kbps mono file (split into 60-minute parts for long videos) and uploads only that audio to Google Gemini to transcribe it. Gemini keeps the uploaded copy for up to 48 hours; the app asks Google to delete it as soon as the captions are ready. Continue?":"This uploads the video's audio and picture to Google Gemini to transcribe the speech (videos over 15 MB are first shrunk to a small preview on this device, with the same length and audio). Gemini keeps the uploaded copy for up to 48 hours; use “Remove uploaded copy” in AI Shorts to delete it sooner. Continue?"))return;
        state.busy=true;state.captionBusy=true;updateAIAvailability();$("#autoCaption").disabled=true;$("#cancelAutoCaption").hidden=false;const task=state.aiTask=createAiTask(),clipId=state.activeClipId;
        setStatus(status,"Preparing your video for Gemini…","");
        try{
          const audioParts=audioOnly?await geminiAudioParts(state.file,key,task,video.duration):null;task.check();
          if(audioParts){
            hideAiProgress();let captions=[];
            try{
              for(let i=0;i<audioParts.length;i++){
                const part=audioParts[i];setStatus(status,audioParts.length>1?`Gemini is transcribing the speech (part ${i+1} of ${audioParts.length})…`:"Gemini is transcribing the speech…","");
                const reply=await geminiGenerateText(model,key,task,[{file_data:{mime_type:part.remote.mimeType,file_uri:part.remote.uri}},{text:`Transcribe the speech in this audio into subtitle captions. Return only valid JSON in this shape: {"captions":[{"start":0.0,"end":2.4,"text":"caption text"}]}. Times are seconds from the very beginning of this audio (total length ${part.duration.toFixed(2)} seconds). Keep each caption to one short line of at most 42 characters and at most 5 seconds, splitting long sentences. Transcribe exactly what is said, in the language spoken. Skip silence, music and sound effects. Do not add words that were not spoken.`}],{responseMimeType:"application/json",temperature:0});
                captions=captions.concat(parseCaptionJson(reply,part.duration).map((c)=>({...c,start:c.start+part.offset,end:c.end+part.offset})));
              }
            }finally{await Promise.all(audioParts.map((part)=>deleteRemoteFile(part.remote.name,key).catch(()=>{})));}
            if(!captions.length)throw new Error("Gemini did not find any speech to caption in this video.");
            saveEditHistory();state.texts=state.texts.filter((item)=>!(item.auto&&item.clipId===clipId));
            captions.forEach((c)=>state.texts.push({id:createId(),clipId,text:c.text,kind:"caption",size:$("#overlaySize").value,position:$("#overlayPosition").value,start:c.start,end:Math.min(c.end,video.duration),auto:true}));
            state.texts.sort((x,y)=>sourceToSequenceTime(x.start,x.clipId)-sourceToSequenceTime(y.start,y.clipId));
            renderTexts();renderTimeline();drawOverlay();
            setStatus(status,`Added ${captions.length} caption${captions.length===1?"":"s"}. Check the wording and timing below; each one can be edited or deleted. Running this again replaces the automatic captions.`,"success");return;
          }
          const remote=await prepareGeminiFile(state.file,key,task);task.check();hideAiProgress();setStatus(status,"Gemini is transcribing the speech…","");
          const prompt=`Transcribe the speech in this video into subtitle captions. Return only valid JSON in this shape: {"captions":[{"start":0.0,"end":2.4,"text":"caption text"}]}. Times are seconds from the very beginning of the video (total length ${video.duration.toFixed(2)} seconds). Keep each caption to one short line of at most 42 characters and at most 5 seconds, splitting long sentences. Transcribe exactly what is said, in the language spoken. Skip silence, music and sound effects. Do not add words that were not spoken.`;
          const abort=new AbortController(),stopFetch=()=>abort.abort();task.aborts.add(stopFetch);
          let data;try{const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:"POST",signal:abort.signal,headers:{"x-goog-api-key":key,"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:[{file_data:{mime_type:remote.mimeType||state.file.type||"video/mp4",file_uri:remote.uri}},{text:prompt}]}],generationConfig:{responseMimeType:"application/json",temperature:0}})});data=await readApiResponse(response);}finally{task.aborts.delete(stopFetch);}
          const text=(data.candidates||[]).flatMap((c)=>c.content&&c.content.parts?c.content.parts:[]).map((part)=>part.text||"").join("\n");
          const captions=parseCaptionJson(text,video.duration);
          if(!captions.length)throw new Error("Gemini did not find any speech to caption in this video.");
          saveEditHistory();state.texts=state.texts.filter((item)=>!(item.auto&&item.clipId===clipId));
          captions.forEach((c)=>state.texts.push({id:createId(),clipId,text:c.text,kind:"caption",size:$("#overlaySize").value,position:$("#overlayPosition").value,start:c.start,end:c.end,auto:true}));
          state.texts.sort((a,b)=>sourceToSequenceTime(a.start,a.clipId)-sourceToSequenceTime(b.start,b.clipId));
          renderTexts();renderTimeline();drawOverlay();
          setStatus(status,`Added ${captions.length} caption${captions.length===1?"":"s"}. Check the wording and timing below; each one can be edited or deleted. Running this again replaces the automatic captions.`,"success");
        }catch(error){
          hideAiProgress();
          if(error&&error.name==="AbortError")setStatus(status,"Cancelled. No captions were added.","");
          else setStatus(status,explainProviderError(error),"error");
        }finally{
          state.aiTask=null;state.captionBusy=false;state.busy=false;$("#autoCaption").disabled=false;$("#cancelAutoCaption").hidden=true;updateAIAvailability();updateGeminiUploadUI();
        }
      });
      function renderShorts(){
        $("#shortList").innerHTML=state.shorts.map((x,i)=>`<article class="short-card"><div class="short-title">${safeText(x.title)}</div><div class="short-reason">${formatTime(x.start,true)}–${formatTime(x.end,true)} · ${safeText(x.reason)}</div><div class="short-actions"><button class="button" data-use="${i}" type="button">Use range</button><button class="button primary" data-render="${i}" type="button">Render locally</button></div></article>`).join("");
        $("#shortList").querySelectorAll("[data-use]").forEach((b)=>b.addEventListener("click",()=>{const x=state.shorts[Number(b.dataset.use)],range=getSequenceRangeForSource(state.activeClipId,x.start,x.end);if(!range){setStatus($("#renderStatus"),"This suggestion no longer overlaps a piece in the edited timeline.","error");return;}$("#inPoint").value=String(Number(range.start.toFixed(3)));$("#outPoint").value=String(Number(range.end.toFixed(3)));updateTimelineSelection();updateExportSummary();seekSequenceTime(range.start);$("#renderStatus").textContent=`Range set to “${x.title}”.`;saveMadeClip({title:x.title,auto:true});}));
        $("#shortList").querySelectorAll("[data-render]").forEach((b)=>b.addEventListener("click",async()=>{const x=state.shorts[Number(b.dataset.render)],range=getSequenceRangeForSource(state.activeClipId,x.start,x.end);if(!range){setStatus($("#renderStatus"),"This suggestion no longer overlaps a piece in the edited timeline.","error");return;}try{await renderRange(range.start,range.end,x.title,{clipTitle:x.title});}catch(error){setStatus($("#renderStatus"),error.message,"error");}}));
      }
      /* ---- Find moments: search the video with the same AI connection, then preview, trim, caption and attach ---- */
      const momentNudge=.5,momentMinLength=.3,momentThumbs=new Map(),aiPromptDraft={shorts:"",moments:"",edit:""};let momentThumbRun=false;
      function momentsMode(){return state.aiMode==="moments";}
      function aiIntro(promptText){return momentsMode()?`find the moments that match this search: ${promptText}`:`suggest short-form video clip ranges for this user request: ${promptText}`;}
      function aiTail(){return momentsMode()?'Each range is one moment, usually 2 to 30 seconds, starting just before it begins and ends just after it ends. List every distinct match in chronological order, at most 30. If nothing matches, return {"shorts":[]}.':"Keep clips suitable for a standalone short.";}
      function aiSuggestLine(){return momentsMode()?'Find every moment that matches the request and give each as its own range, usually 2 to 30 seconds, in chronological order, at most 30. If nothing matches, return {"shorts":[]}.':"Suggest standalone short-form ranges.";}
      const aiModeText={
        shorts:{lede:"Describe the Shorts you want. The editor finds the moments and lets you review each one before anything is cut.",placeholder:"Describe your Shorts",label:"How should the Shorts feel?",button:"Generate"},
        moments:{lede:"Search the video in plain words. Each match can be previewed, trimmed, captioned and attached to your timeline.",placeholder:"Search for a moment",label:"What moment should the AI find?",button:"Find"},
        edit:{lede:"Tell the AI what to change. It can add, change or delete on-screen text and captions on your command, and every command can be undone.",placeholder:"Tell the AI what to change",label:"What should the AI change?",button:"Apply"}
      };
      function setAiMode(mode){
        const previous=state.aiMode,text=aiModeText[mode];
        aiPromptDraft[previous]=$("#prompt").value;state.aiMode=mode;
        document.querySelectorAll("[data-ai-mode]").forEach((button)=>{const on=button.dataset.aiMode===mode;button.classList.toggle("active",on);button.setAttribute("aria-pressed",String(on));});
        $("#shortList").hidden=mode!=="shorts";$("#momentSection").hidden=mode!=="moments";$("#editSection").hidden=mode!=="edit";
        $("#aiChipsShorts").hidden=mode!=="shorts";$("#aiChipsMoments").hidden=mode!=="moments";$("#aiChipsEdit").hidden=mode!=="edit";
        $("#aiLede").textContent=text.lede;$("#prompt").placeholder=text.placeholder;
        const label=document.querySelector('label[for="prompt"]');if(label)label.textContent=text.label;
        $("#aiJoinRow").hidden=mode!=="moments";updateFindLabel();
        $("#prompt").value=aiPromptDraft[mode]||"";setIdeasOpen(false);fitPrompt();updateAIAvailability();if(mode==="moments")renderMoments();
      }
      function updateFindLabel(){$("#generateShorts").textContent=state.aiMode==="moments"&&$("#aiJoin").checked?"Make video":aiModeText[state.aiMode].button;}
      $("#aiJoin").addEventListener("change",updateFindLabel);
      document.querySelectorAll("[data-ai-mode]").forEach((button)=>button.addEventListener("click",()=>{if(state.busy||button.dataset.aiMode===state.aiMode)return;setAiMode(button.dataset.aiMode);}));
      function getMoment(id){return state.moments.find((item)=>item.id===id);}
      function isMomentAttached(moment){return state.markers.some((marker)=>marker.momentId===moment.id);}
      function momentSortKey(item){const value=sourceToSequenceTime(item.time,item.clipId);return value===null?1e9:value;}
      function sortMarkers(){state.markers.sort((a,b)=>momentSortKey(a)-momentSortKey(b));}
      function momentOnTimeline(moment){return getSequenceRangeForSource(state.activeClipId,moment.start,moment.end);}
      function renderMoments(){
        const list=$("#momentList"),tray=$("#momentTray");if(!list||!tray)return;
        if(!state.moments.length){list.innerHTML='<div class="empty-list">Search the video for a moment, e.g. “when everyone laughs”. Each match can be previewed, trimmed, captioned and attached to the timeline.</div>';tray.hidden=true;return;}
        list.innerHTML=state.moments.map((moment)=>{
          const attached=isMomentAttached(moment),thumb=momentThumbs.get(moment.id),title=safeText(moment.title);
          return`<article class="short-card moment-card${attached?" attached":""}" data-moment="${moment.id}"><div class="moment-head"><div class="moment-thumb" aria-hidden="true">${thumb?`<img src="${thumb}" alt="">`:""}</div><div class="moment-info"><div class="short-title">${title}</div><div class="short-reason">${formatTime(moment.start,true)}–${formatTime(moment.end,true)} · ${(moment.end-moment.start).toFixed(1)}s${moment.reason?` · ${safeText(moment.reason)}`:""}</div></div></div>`
            +`<div class="moment-trim" role="group" aria-label="Trim ${title}"><div class="moment-trim-row"><span class="moment-trim-label">Start</span><button class="button" type="button" data-act="start-" aria-label="Start ${momentNudge} seconds earlier">−${momentNudge}s</button><button class="button" type="button" data-act="start+" aria-label="Start ${momentNudge} seconds later">+${momentNudge}s</button><button class="button" type="button" data-act="start=" aria-label="Set start to the playhead">Playhead</button></div><div class="moment-trim-row"><span class="moment-trim-label">End</span><button class="button" type="button" data-act="end-" aria-label="End ${momentNudge} seconds earlier">−${momentNudge}s</button><button class="button" type="button" data-act="end+" aria-label="End ${momentNudge} seconds later">+${momentNudge}s</button><button class="button" type="button" data-act="end=" aria-label="Set end to the playhead">Playhead</button></div></div>`
            +`<div class="short-actions"><button class="button" type="button" data-act="play">▶ Play</button><button class="button" type="button" data-act="use">Use range</button><button class="button" type="button" data-act="caption">Add text</button><button class="button${attached?"":" primary"}" type="button" data-act="attach" aria-pressed="${attached}">${attached?"✓ Attached":"Attach"}</button></div></article>`;
        }).join("");
        const attachedMoments=state.moments.filter(isMomentAttached),total=attachedMoments.reduce((sum,moment)=>sum+moment.end-moment.start,0);
        tray.hidden=false;$("#momentTrayCount").textContent=attachedMoments.length?`${attachedMoments.length} attached · ${formatTimelineSeconds(total)}`:"None attached yet";
        $("#momentDetachAll").disabled=!attachedMoments.length;$("#momentKeepOnly").disabled=!attachedMoments.length||state.busy;$("#momentAttachAll").disabled=attachedMoments.length===state.moments.length;
        fillMomentThumbs();
      }
      async function fillMomentThumbs(){
        if(momentThumbRun||!state.url||!state.moments.some((moment)=>!momentThumbs.has(moment.id)))return;
        momentThumbRun=true;const sampler=document.createElement("video");sampler.crossOrigin="anonymous";sampler.preload="auto";sampler.muted=true;
        try{
          await waitForVideoMetadata(sampler);const canvas=document.createElement("canvas"),context=canvas.getContext("2d"),scale=Math.min(1,160/Math.max(1,sampler.videoWidth));
          canvas.width=Math.max(2,Math.round(sampler.videoWidth*scale));canvas.height=Math.max(2,Math.round(sampler.videoHeight*scale));
          for(;;){
            const moment=state.moments.find((item)=>!momentThumbs.has(item.id));if(!moment)break;
            const at=Math.min(Math.max(0,sampler.duration-.05),moment.start+Math.min(1,(moment.end-moment.start)/2));await seekForVideoSample(sampler,at);
            context.drawImage(sampler,0,0,canvas.width,canvas.height);const url=canvas.toDataURL("image/jpeg",.7);momentThumbs.set(moment.id,url);
            const holder=$("#momentList").querySelector(`[data-moment="${moment.id}"] .moment-thumb`);if(holder)holder.innerHTML=`<img src="${url}" alt="">`;
          }
        }catch{state.moments.forEach((moment)=>{if(!momentThumbs.has(moment.id))momentThumbs.set(moment.id,"");});}
        finally{sampler.pause();sampler.removeAttribute("src");sampler.load();momentThumbRun=false;}
      }
      function setMomentRange(moment,start,end){
        moment.start=Number(start.toFixed(3));moment.end=Number(end.toFixed(3));momentThumbs.delete(moment.id);
        const marker=state.markers.find((item)=>item.momentId===moment.id);if(marker){marker.time=moment.start;sortMarkers();renderTimeline();}
        renderMoments();
      }
      function trimMoment(moment,edge,delta){
        const limit=Number.isFinite(video.duration)?video.duration:Infinity;
        if(edge==="start")setMomentRange(moment,Math.max(0,Math.min(moment.end-momentMinLength,moment.start+delta)),moment.end);
        else setMomentRange(moment,moment.start,Math.min(limit,Math.max(moment.start+momentMinLength,moment.end+delta)));
      }
      function trimMomentToPlayhead(moment,edge){
        const time=video.currentTime;
        if(edge==="start"){if(time>moment.end-momentMinLength){toast("The playhead is after the end of this moment.");return;}setMomentRange(moment,Math.max(0,time),moment.end);}
        else{if(time<moment.start+momentMinLength){toast("The playhead is before the start of this moment.");return;}setMomentRange(moment,moment.start,time);}
      }
      async function playMoment(moment){
        const range=momentOnTimeline(moment);if(!range){toast("This moment was cut out of the timeline.");return;}
        stopClipPreview();video.pause();state.momentPlay=null;
        try{const location=sequenceToSourceTime(range.start);await activateClip(location.clipId,location.time,true);state.momentPlay={end:moment.end};}catch(error){toast(error.message);}
      }
      video.addEventListener("timeupdate",()=>{const play=state.momentPlay;if(play&&!video.paused&&video.currentTime>=play.end-.03){state.momentPlay=null;video.pause();}});
      video.addEventListener("pause",()=>{state.momentPlay=null;});
      function useMomentRange(moment){
        const range=momentOnTimeline(moment);if(!range){setStatus($("#renderStatus"),"This moment was cut out of the timeline.","error");toast("This moment was cut out of the timeline.");return;}
        $("#inPoint").value=String(Number(range.start.toFixed(3)));$("#outPoint").value=String(Number(range.end.toFixed(3)));updateTimelineSelection();updateExportSummary();seekSequenceTime(range.start);$("#renderStatus").textContent=`Range set to “${moment.title}”.`;
        Promise.resolve(saveMadeClip({title:moment.title,auto:true})).catch(()=>{});toast(`Export range set to “${moment.title}”.`);
      }
      function captionMoment(moment){
        const end=Math.min(moment.end,Number.isFinite(video.duration)?video.duration:moment.end);
        if(!momentOnTimeline(moment)){toast("This moment was cut out of the timeline.");return;}
        saveEditHistory();state.texts.push({id:createId(),clipId:state.activeClipId,text:moment.title,kind:"title",size:$("#overlaySize").value,position:$("#overlayPosition").value,start:moment.start,end});
        state.texts.sort((a,b)=>sourceToSequenceTime(a.start,a.clipId)-sourceToSequenceTime(b.start,b.clipId));renderTexts();renderTimeline();drawOverlay();
        toast(`Added “${moment.title}” as on-screen text. Edit or delete it in the Text tab.`);
      }
      function attachMoment(moment){state.markers.push({clipId:state.activeClipId,time:moment.start,label:`Moment: ${moment.title}`,momentId:moment.id});}
      function toggleMomentAttach(moment){
        const index=state.markers.findIndex((item)=>item.momentId===moment.id);
        if(index<0&&!momentOnTimeline(moment)){toast("This moment was cut out of the timeline, so it can't be attached.");return;}
        saveEditHistory();if(index>=0)state.markers.splice(index,1);else{attachMoment(moment);sortMarkers();}
        renderTimeline();renderMoments();
      }
      $("#momentAttachAll").addEventListener("click",()=>{
        const pending=state.moments.filter((moment)=>!isMomentAttached(moment)&&momentOnTimeline(moment));if(!pending.length){toast("Every moment is already attached or has been cut from the timeline.");return;}
        saveEditHistory();pending.forEach(attachMoment);sortMarkers();renderTimeline();renderMoments();
      });
      $("#momentDetachAll").addEventListener("click",()=>{
        const ids=new Set(state.moments.map((moment)=>moment.id));if(!state.markers.some((marker)=>ids.has(marker.momentId)))return;
        saveEditHistory();state.markers=state.markers.filter((marker)=>!ids.has(marker.momentId));renderTimeline();renderMoments();
      });
      $("#momentKeepOnly").addEventListener("click",()=>{
        if(state.busy)return;const attached=state.moments.filter(isMomentAttached);if(!attached.length){toast("Attach at least one moment first.");return;}
        const next=TimelineMath.keepOnlyRanges(state.segments,state.activeClipId,attached.map((moment)=>({start:moment.start,end:moment.end}))),total=TimelineMath.sequenceDuration(next);
        if(!next.length){toast("None of the attached moments are still on the timeline.");return;}
        if(!confirm(`Cut the timeline down to the ${attached.length} attached moment${attached.length===1?"":"s"} (${formatTimelineSeconds(total)})? Everything else is removed from the edit. You can undo this.`))return;
        stopClipPreview();saveEditHistory();state.segments=next;$("#inPoint").value="0";$("#outPoint").value=String(Number(total.toFixed(3)));
        renderTimeline();seekSequenceTime(0);toast(`Timeline now holds ${attached.length} moment${attached.length===1?"":"s"} · ${formatTimelineSeconds(total)}. Undo restores the full video.`);
      });
      // Cut the timeline to every found moment, in order, as one undoable step. A new search right after a join starts from the uncut timeline again.
      function joinMoments(){
        const joined=state.joined,base=joined&&joined.after===JSON.stringify(state.segments)?joined.base:state.segments;
        const next=TimelineMath.keepOnlyRanges(base,state.activeClipId,state.moments.map((moment)=>({start:moment.start,end:moment.end})));
        if(!next.length){setStatus($("#aiStatus"),"Those moments are no longer on the timeline. Press Undo to get the full video back, then search again.","error");return;}
        stopClipPreview();video.pause();saveEditHistory();state.joined={base:base.map((segment)=>({...segment})),after:JSON.stringify(next)};state.segments=next;
        state.markers=state.markers.filter((marker)=>!marker.momentId);state.moments.filter(momentOnTimeline).forEach(attachMoment);sortMarkers();
        const total=TimelineMath.sequenceDuration(next),count=state.moments.length;$("#inPoint").value="0";$("#outPoint").value=String(Number(total.toFixed(3)));
        renderTimeline();renderMoments();seekSequenceTime(0);
        setStatus($("#aiStatus"),`Made one video from ${count} moment${count===1?"":"s"} · ${formatTimelineSeconds(total)}. Press play to watch it, then Export. Undo brings back the full video.`,"success");
      }
      $("#momentList").addEventListener("click",(event)=>{
        const button=event.target.closest("[data-act]"),card=button&&button.closest("[data-moment]"),moment=card&&getMoment(card.dataset.moment);if(!moment||state.busy)return;
        const act=button.dataset.act;
        if(act==="start-")trimMoment(moment,"start",-momentNudge);else if(act==="start+")trimMoment(moment,"start",momentNudge);else if(act==="start=")trimMomentToPlayhead(moment,"start");
        else if(act==="end-")trimMoment(moment,"end",-momentNudge);else if(act==="end+")trimMoment(moment,"end",momentNudge);else if(act==="end=")trimMomentToPlayhead(moment,"end");
        else if(act==="play")playMoment(moment);else if(act==="use")useMomentRange(moment);else if(act==="caption")captionMoment(moment);else if(act==="attach")toggleMomentAttach(moment);
      });
      /* ---- AI edit commands: the AI turns a typed command into a short list of allowed actions; the app checks and applies them ---- */
      const editMaxActions=40,editTextMax=180,editMinLength=.5,editDefaultLength=3,editEnums={position:["auto","top","center","bottom"],size:["small","medium","large"],kind:["title","caption"]};
      function editLogLine(kind,text){const row=document.createElement("div");row.className=`edit-log-line ${kind}`;row.textContent=text;return row;}
      function parseEditJson(text){
        const cleaned=String(text||"").replace(/```(?:json)?/gi,"").trim();let data=null;
        try{data=JSON.parse(cleaned);}catch{const match=cleaned.match(/\{[\s\S]*\}/);if(match){try{data=JSON.parse(match[0]);}catch{}}}
        if(!data||typeof data!=="object")throw new Error("The AI did not return a usable edit. Try rephrasing the command.");
        return{actions:Array.isArray(data.actions)?data.actions:[],note:typeof data.note==="string"?data.note.slice(0,300):""};
      }
      function buildEditContext(){
        const total=sequenceDuration(),described=state.texts.map((item,index)=>{const start=sourceToSequenceTime(item.start,item.clipId),end=sourceToSequenceTime(item.end,item.clipId);return{index,text:item.text,kind:item.kind,start:start===null?null:Number(start.toFixed(2)),end:end===null?null:Number(end.toFixed(2)),position:item.position,size:item.size};}).filter((item)=>item.start!==null);
        const moments=state.moments.map((moment)=>({moment,range:getSequenceRangeForSource(state.activeClipId,moment.start,moment.end)})).filter((entry)=>entry.range).map(({moment,range})=>({title:moment.title,start:Number(range.start.toFixed(2)),end:Number(range.end.toFixed(2))}));
        return{texts:state.texts.slice(),context:{timelineSeconds:Number(total.toFixed(2)),playheadSeconds:Number(getCurrentSequenceTime().toFixed(2)),existingText:described,moments}};
      }
      function editSystemPrompt(){
        return'You turn a video editor user\'s command into edit actions. Reply with only JSON: {"actions":[...],"note":"one short sentence, only if part of the command cannot be done"}. '
          +'Allowed actions, and nothing else: '
          +'{"type":"add_text","text":"...","kind":"title"|"caption","start":seconds,"end":seconds,"position":"auto"|"top"|"center"|"bottom","size":"small"|"medium"|"large"}; '
          +'{"type":"update_text","index":n,"text":"...","kind":"...","start":seconds,"end":seconds,"position":"...","size":"..."} (index from existingText; include only fields that change); '
          +'{"type":"delete_text","index":n}; '
          +'{"type":"auto_caption"} (transcribe the speech into timed captions). '
          +'All times are seconds on the edited timeline, where 0 is the start and timelineSeconds is the end; "the end" means the last seconds before timelineSeconds, and "now" or "here" means playheadSeconds. '
          +'Use "caption" for subtitles or lower-third captions and "title" for headlines and labels. The text must be what the user asked for, with no invented wording; you may only write wording yourself when the user asks you to (for example to use each moment\'s title). '
          +'If the command asks for something outside these actions (cutting, colour, audio, effects), leave it out and say so in note. If the command is unclear, return no actions and explain in note.';
      }
      async function requestAiText(provider,endpoint,key,model,system,user,task){
        if(provider==="gemini")return geminiGenerateText(model,key,task,[{text:`${system}\n\n${user}`}],{responseMimeType:"application/json",temperature:0});
        if(provider==="anthropic"){
          const data=await readApiResponse(await fetch("https://api.anthropic.com/v1/messages",{method:"POST",headers:providerHeaders(provider,key),body:JSON.stringify({model,max_tokens:1500,system,messages:[{role:"user",content:user}]})}));
          return(data.content||[]).filter((block)=>block.type==="text").map((block)=>block.text||"").join("\n");
        }
        const url=provider==="openai"?"https://api.openai.com/v1/chat/completions":`${endpoint}/chat/completions`,body={model,messages:[{role:"system",content:system},{role:"user",content:user}]};body[provider==="openai"?"max_completion_tokens":"max_tokens"]=1500;
        const data=await readApiResponse(await fetch(url,{method:"POST",headers:providerHeaders(provider,key),body:JSON.stringify(body)})),message=data.choices&&data.choices[0]&&data.choices[0].message;
        if(!message)throw new Error("The provider returned no chat-completion message.");
        return typeof message.content==="string"?message.content:Array.isArray(message.content)?message.content.map((block)=>block.text||"").join("\n"):"";
      }
      function pickEnum(value,allowed,fallback){return allowed.includes(value)?value:fallback;}
      function cleanEditText(value){return String(value==null?"":value).replace(/\s+/g," ").trim().slice(0,editTextMax);}
      // Turn a timeline range into a source range inside the piece the start falls in; texts live on one clip.
      function editRangeToSource(startSeconds,endSeconds){
        const total=sequenceDuration();if(!Number.isFinite(startSeconds)||total<=0)return null;
        const start=Math.max(0,Math.min(total-.05,startSeconds));let length=Number.isFinite(endSeconds)?endSeconds-start:editDefaultLength;if(!(length>=editMinLength))length=Math.max(editMinLength,Number.isFinite(endSeconds)?editMinLength:editDefaultLength);
        let elapsed=0;
        for(const segment of state.segments){const size=segment.end-segment.start;if(start<elapsed+size||segment===state.segments[state.segments.length-1]){const sourceStart=segment.start+Math.max(0,Math.min(size-.05,start-elapsed)),sourceEnd=Math.min(segment.end,sourceStart+length);if(sourceEnd-sourceStart<.2)return null;return{clipId:segment.clipId,start:sourceStart,end:sourceEnd};}elapsed+=size;}
        return null;
      }
      function applyEditActions(actions,snapshotTexts){
        const log=[],problems=[];let wantsCaption=false,firstStart=null,changed=false;
        const list=actions.slice(0,editMaxActions);if(actions.length>editMaxActions)problems.push(`Only the first ${editMaxActions} actions were used.`);
        const touch=()=>{if(!changed){saveEditHistory();changed=true;}};
        const clock=(item)=>formatTimelineSeconds(sourceToSequenceTime(item.start,item.clipId)||0);
        list.forEach((action)=>{
          if(!action||typeof action!=="object")return;
          if(action.type==="add_text"){
            const text=cleanEditText(action.text);if(!text){problems.push("Skipped a text with no wording.");return;}
            const range=editRangeToSource(Number(action.start),Number(action.end));if(!range){problems.push(`Skipped “${text}”: its time is outside the video.`);return;}
            const kind=pickEnum(action.kind,editEnums.kind,"title");
            touch();const item={id:createId(),clipId:range.clipId,text,kind,size:pickEnum(action.size,editEnums.size,$("#overlaySize").value),position:pickEnum(action.position,editEnums.position,$("#overlayPosition").value),start:range.start,end:range.end};
            state.texts.push(item);const at=sourceToSequenceTime(item.start,item.clipId);if(firstStart===null||at<firstStart)firstStart=at;
            log.push(`Added ${kind==="caption"?"caption":"text"} “${text}” at ${formatTimelineSeconds(at||0)} for ${formatTimelineSeconds(item.end-item.start)}`);
          }else if(action.type==="update_text"||action.type==="delete_text"){
            const item=snapshotTexts[Number(action.index)];if(!item||!state.texts.includes(item)){problems.push("Skipped a change to text that no longer exists.");return;}
            if(action.type==="delete_text"){touch();state.texts=state.texts.filter((entry)=>entry!==item);log.push(`Deleted “${item.text}”`);return;}
            const before=item.text;touch();
            if(action.text!==undefined){const text=cleanEditText(action.text);if(text)item.text=text;}
            item.kind=pickEnum(action.kind,editEnums.kind,item.kind);item.size=pickEnum(action.size,editEnums.size,item.size);item.position=pickEnum(action.position,editEnums.position,item.position);
            if(action.start!==undefined||action.end!==undefined){
              const currentStart=sourceToSequenceTime(item.start,item.clipId)||0,currentEnd=sourceToSequenceTime(item.end,item.clipId),startSeconds=action.start!==undefined?Number(action.start):currentStart,endSeconds=action.end!==undefined?Number(action.end):(currentEnd===null?startSeconds+(item.end-item.start):currentEnd),range=editRangeToSource(startSeconds,endSeconds);
              if(range){item.clipId=range.clipId;item.start=range.start;item.end=range.end;}else problems.push(`Could not move “${before}”: the new time is outside the video.`);
            }
            log.push(`Updated “${before}”${item.text!==before?` → “${item.text}”`:""} · ${clock(item)}`);
          }else if(action.type==="auto_caption")wantsCaption=true;
          else problems.push(`Skipped an unsupported action${action.type?` (${String(action.type).slice(0,30)})`:""}.`);
        });
        if(changed){state.texts.sort((a,b)=>(sourceToSequenceTime(a.start,a.clipId)||0)-(sourceToSequenceTime(b.start,b.clipId)||0));renderTexts();renderTimeline();drawOverlay();if(firstStart!==null)seekSequenceTime(firstStart);}
        return{log,problems,wantsCaption,changed};
      }
      async function runAiEdit(){
        const provider=$("#aiProvider").value,key=$("#apiKey").value.trim(),model=$("#modelId").value.trim()||$("#modelSelect").value,command=$("#prompt").value.trim(),log=$("#editLog");
        if(!state.loaded||!state.clips.length){setStatus($("#aiStatus"),"Load a video first.","error");return;}
        if(!key||!model||!command){setStatus($("#aiStatus"),"Choose a model, enter your API key and type a command.","error");return;}
        let endpoint="";if(provider==="openai-compatible"){try{endpoint=getCompatibleBaseUrl();}catch(error){setStatus($("#aiStatus"),error.message,"error");return;}}
        if(state.busy||state.exporting)return;
        const {texts,context}=buildEditContext(),task=state.aiTask=createAiTask();
        state.busy=true;setAIRequestBusy(true);updateAIAvailability();
        if(log.querySelector(".empty-list"))log.replaceChildren();
        const you=editLogLine("you",command),working=editLogLine("working","Working on it…");log.append(you,working);
        setStatus($("#aiStatus"),`Sending your command to ${providerNames[provider]}. No video is sent.`,"");
        try{
          const reply=await requestAiText(provider,endpoint,key,model,editSystemPrompt(),`User command: ${command}\n\nProject (JSON): ${JSON.stringify(context)}`,task);
          if(!reply)throw new Error(`${providerNames[provider]} returned no answer. Try again or pick another model.`);
          const plan=parseEditJson(reply),result=applyEditActions(plan.actions,texts);working.remove();
          result.log.forEach((line)=>log.append(editLogLine("done",line)));
          if(result.wantsCaption){
            if(provider!=="gemini")log.append(editLogLine("warn","Captioning speech needs Google Gemini. Switch the AI provider to Gemini, or add the captions as text."));
            else{log.append(editLogLine("done","Captioning the speech with Gemini. Progress shows in the Text tab."));setTimeout(()=>$("#autoCaption").click(),0);}
          }
          result.problems.forEach((line)=>log.append(editLogLine("warn",line)));
          if(plan.note)log.append(editLogLine("note",plan.note));
          if(!result.log.length&&!result.wantsCaption&&!result.problems.length&&!plan.note)log.append(editLogLine("note","Nothing to change. Try describing the text and when it should appear."));
          const count=result.log.length;setStatus($("#aiStatus"),count?`${count} change${count===1?"":"s"} made. Undo reverts them all.`:"No changes were made.",count?"success":"");
          if(result.changed)toast(`${count} change${count===1?"":"s"} made. Undo reverts them all.`);
        }catch(error){working.remove();log.append(editLogLine("error",explainProviderError(error)));setStatus($("#aiStatus"),"The command could not be applied.","error");}
        finally{state.aiTask=null;state.busy=false;setAIRequestBusy(false);updateAIAvailability();updateShortFormatStatus();renderMoments();updateHistoryButtons();$("#aiScroll").scrollTop=$("#aiScroll").scrollHeight;}
      }
      $("#clearSession").addEventListener("click",()=>{
        if(!confirm("Clear the current video, its edits and the autosaved copy on this device? Your saved API key will remain."))return;autosaveClear();
        stopClipPreview();stopExportPreview(true);state.cropOffsetX=0;video.style.transform="";
        if(state.musicAudio){state.musicAudio.pause();state.musicAudio.removeAttribute("src");state.musicAudio.load();}
        if(state.musicUrl)URL.revokeObjectURL(state.musicUrl);if(state.musicSource)state.musicSource.disconnect();if(state.musicGain)state.musicGain.disconnect();
        video.pause();video.removeAttribute("src");video.load();state.clips.forEach((clip)=>URL.revokeObjectURL(clip.url));clearRenderedClipDownload();Object.assign(state,{url:null,file:null,clips:[],activeClipId:null,mediaClipId:null,sourceLoadToken:state.sourceLoadToken+1,segments:[],markers:[],notes:[],tracks:[],measurements:[],texts:[],measureStart:null,selectedAnnotation:null,shorts:[],moments:[],clipPreview:null,exportPreview:null,cropOffsetX:0,cropPointer:null,exporting:false,musicAudio:null,musicFile:null,musicUrl:null,musicSource:null,musicGain:null,musicStart:0,musicBegin:0,undoStack:[],redoStack:[]});$("#canvasMiniToolbar").hidden=true;$("#videoFile").value="";$("#attachVideoFiles").value="";$("#musicFile").value="";$("#musicName").textContent="No music track";$("#toggleMusic").disabled=true;$("#removeMusic").disabled=true;$("#seek").value="0";$("#seek").max="0";$("#inPoint").value="0";$("#outPoint").value="0";$("#overlayText").value="";$("#durationLabel").textContent=formatTimelineSeconds(0);$("#videoDimensions").textContent="No media";$("#exportDimensions").textContent="Output size follows source video";$("#projectFilename").textContent="No video loaded";$("#shortList").innerHTML='<div class="empty-list">Prompt-generated clip suggestions appear here. Rendering each suggestion is a separate local action.</div>';$("#comparePanel").classList.remove("visible");$("#renderStatus").textContent="";$("#clipStatus").textContent="";setLoaded(false);renderClipList();renderTimeline();renderNotes();renderTracks();renderTexts();drawOverlay();updateHistoryButtons();setStatus($("#aiStatus"),"No video has been sent to AI.","");renderMoments();
      });
      window.addEventListener("keydown",(e)=>{if(e.key==="Escape"&&layout.classList.contains("focus-mode")){layout.classList.remove("focus-mode");updateFullscreenButton();return;}if(e.target.matches("input,textarea,select")||!state.file)return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();(e.shiftKey?$("#redoAction"):$("#undoAction")).click();}else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="y"){e.preventDefault();$("#redoAction").click();}else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="e"){e.preventDefault();$("#topExport").click();}else if(e.key==="ArrowLeft"){e.preventDefault();video.pause();seekSequenceTime(Math.max(0,getCurrentSequenceTime()-1/state.frameRate));}else if(e.key==="ArrowRight"){e.preventDefault();seekSequenceTime(Math.min(sequenceDuration(),getCurrentSequenceTime()+1/state.frameRate));}else if(e.key===" "){e.preventDefault();video.paused?video.play().catch((error)=>toast(error.message)):video.pause();}else if(e.key.toLowerCase()==="s")$("#splitClip").click();else if(e.key.toLowerCase()==="m")$("#addMarker").click();else if((e.key==="Delete"||e.key==="Backspace")&&state.selectedAnnotation)$("#deleteCanvasItem").click();});
      renderTimeline();renderNotes();renderTracks();renderTexts();updateExportFormatLabels();updateExportDimensions();applyColorAdjustments();setLoaded(false);

      /* ---- Autosave: keeps the project (videos, cuts, markers, music) in this browser's IndexedDB ---- */
      const sessionDb=(()=>{
        let opening=null;
        const open=()=>opening||(opening=new Promise((resolve,reject)=>{const request=indexedDB.open("derricks-edits",1);request.onupgradeneeded=()=>{request.result.createObjectStore("kv");request.result.createObjectStore("files");};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);}));
        const run=async(store,mode,work)=>{const db=await open();return new Promise((resolve,reject)=>{const tx=db.transaction(store,mode);const request=work(tx.objectStore(store));tx.oncomplete=()=>resolve(request&&request.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});};
        return{get:(store,key)=>run(store,"readonly",(s)=>s.get(key)),put:(store,key,value)=>run(store,"readwrite",(s)=>s.put(value,key)),clear:(store)=>run(store,"readwrite",(s)=>s.clear()),del:(store,key)=>run(store,"readwrite",(s)=>s.delete(key))};
      })();
      let autosaveSignature="",autosaveFilesKey="",autosaveStopped=false,autosaveRestoring=false,autosaveSaving=false;
      function autosaveSnapshot(){
        const edit=editSnapshot();
        return{v:1,savedAt:Date.now(),activeClipId:state.activeClipId,
          clips:state.clips.map((clip)=>({id:clip.id,path:nativeBridge()?nativePathFor(clip.file):null,name:clip.file.name,type:clip.file.type,duration:clip.duration,width:clip.width,height:clip.height})),
          edit:{segments:edit.segments,markers:edit.markers,notes:edit.notes,tracks:edit.tracks,measurements:edit.measurements,texts:edit.texts,inPoint:edit.inPoint,outPoint:edit.outPoint},
          music:state.musicFile?{name:state.musicFile.name,type:state.musicFile.type,start:state.musicStart||0,begin:state.musicBegin||0,end:state.musicEnd,fadeIn:state.musicFadeIn,fadeOut:state.musicFadeOut,volume:state.musicVolume,label:$("#musicName").textContent}:null,
          source:{volume:state.sourceVolume,muted:state.sourceMuted}};
      }
      async function autosaveTick(){
        if(autosaveStopped||autosaveRestoring||autosaveSaving||!state.loaded||state.busy||state.exporting||!state.clips.length||!state.clips.every((clip)=>Number.isFinite(clip.duration)))return;
        const meta=autosaveSnapshot(),signature=JSON.stringify({c:meta.clips,e:meta.edit,m:meta.music,a:meta.activeClipId});
        if(signature===autosaveSignature)return;
        autosaveSaving=true;
        try{
          const filesKey=state.clips.map((clip)=>`${clip.id}:${clip.file.size}`).join(",")+"|"+(state.musicFile?`${state.musicFile.name}:${state.musicFile.size}`:"");
          if(filesKey!==autosaveFilesKey){
            await sessionDb.clear("files");
            for(const clip of state.clips){if(nativeBridge()&&nativePathFor(clip.file))continue;await sessionDb.put("files",clip.id,clip.file);}
            if(state.musicFile)await sessionDb.put("files","music",state.musicFile);
            autosaveFilesKey=filesKey;
          }
          await sessionDb.put("kv","session",meta);autosaveSignature=signature;
          $("#autosaveStatus").textContent=`Saved on this device at ${new Date(meta.savedAt).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}`;
        }catch(error){
          autosaveStopped=true;$("#autosaveStatus").textContent="Autosave is off for this project.";
          toast(error&&error.name==="QuotaExceededError"?"Autosave stopped: this device has no room to keep the video. Your edits won't survive a reload.":"Autosave stopped: this browser blocked saving. Your edits won't survive a reload.");
        }finally{autosaveSaving=false;}
      }
      async function autosaveClear(){
        autosaveSignature="";autosaveFilesKey="";autosaveStopped=false;$("#autosaveStatus").textContent="";
        try{await sessionDb.del("kv","session");await sessionDb.clear("files");}catch(error){console.warn("Could not clear the saved session.",error);}
      }
      async function restoreSavedSession(){
        const banner=$("#restoreBanner");
        if(state.busy||autosaveRestoring)return;autosaveRestoring=true;banner.hidden=true;
        try{
          const meta=await sessionDb.get("kv","session");if(!meta||!Array.isArray(meta.clips)||!meta.clips.length)throw new Error("There is no saved session to restore.");
          const files=[];for(const info of meta.clips){
            let file=null;
            if(info.path&&nativeBridge()){try{const opened=await nativeBridge().openPath(info.path);if(opened&&opened.ok)file=makeNativeFile(opened);}catch{}}
            if(!file){const blob=await sessionDb.get("files",info.id);if(!blob)throw new Error(info.path?"The saved video was moved or deleted. Open it again from its folder.":"The saved video is no longer on this device.");file=new File([blob],info.name,{type:info.type||blob.type||"video/mp4"});}
            files.push(file);
          }
          const metadataLoaded=new Promise((resolve)=>video.addEventListener("loadedmetadata",resolve,{once:true}));
          loadFile(files[0]);const first=state.clips[0];first.id=meta.clips[0].id;state.activeClipId=first.id;state.mediaClipId=first.id;
          await metadataLoaded;
          for(let i=1;i<files.length;i++){const info=await readVideoMetadata(files[i]);state.clips.push({id:meta.clips[i].id,file:files[i],url:info.url,duration:info.duration,width:info.width,height:info.height});}
          const keep=(list)=>(list||[]).filter((item)=>state.clips.some((clip)=>clip.id===item.clipId));
          state.segments=keep(meta.edit.segments);if(!state.segments.length)state.segments=state.clips.map((clip)=>({clipId:clip.id,start:0,end:clip.duration}));
          state.markers=keep(meta.edit.markers);state.notes=keep(meta.edit.notes);state.tracks=keep(meta.edit.tracks);state.measurements=keep(meta.edit.measurements);state.texts=keep(meta.edit.texts);
          $("#inPoint").value=meta.edit.inPoint;$("#outPoint").value=meta.edit.outPoint;
          if(meta.music){const blob=await sessionDb.get("files","music");if(blob){loadMusicFile(new File([blob],meta.music.name,{type:meta.music.type||blob.type||"audio/mpeg"}),meta.music.label);state.musicStart=meta.music.start;state.musicBegin=meta.music.begin;state.musicVolume=meta.music.volume;$("#musicStart").value=String(meta.music.start);$("#musicBegin").value=String(meta.music.begin);$("#musicVolume").value=String(Math.round(meta.music.volume*100));$("#musicVolumeValue").value=`${Math.round(meta.music.volume*100)}%`;state.musicEnd=meta.music.end===undefined?null:meta.music.end;state.musicFadeIn=meta.music.fadeIn||0;state.musicFadeOut=meta.music.fadeOut||0;syncMusicInputs();}}
          if(meta.source){state.sourceVolume=meta.source.volume;state.sourceMuted=Boolean(meta.source.muted);applySourceGain();syncSourceAudioUI();}
          adjustTimelineRange();renderClipList();renderNotes();renderTracks();renderTexts();renderTimeline();updateShortFormatStatus();updateExportDimensions();updateAIAvailability();updateExportSummary();
          autosaveSignature="";autosaveFilesKey=state.clips.map((clip)=>`${clip.id}:${clip.file.size}`).join(",")+"|"+(state.musicFile?`${state.musicFile.name}:${state.musicFile.size}`:"");
          setStatus($("#clipStatus"),"Session restored.","success");
        }catch(error){toast(error.message||"The saved session couldn't be restored.");}
        finally{autosaveRestoring=false;}
      }
      async function offerSavedSession(){
        if(!window.indexedDB)return;
        try{
          const meta=await sessionDb.get("kv","session");if(!meta||!Array.isArray(meta.clips)||!meta.clips.length||state.loaded)return;
          const when=new Date(meta.savedAt).toLocaleString([],{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
          $("#restoreText").textContent=`Pick up where you left off? ${meta.clips.length===1?meta.clips[0].name:`${meta.clips.length} clips`}, saved ${when}.`;$("#restoreBanner").hidden=false;
        }catch(error){console.warn("Saved session unavailable.",error);}
      }
      $("#restoreSession").addEventListener("click",restoreSavedSession);
      $("#discardSession").addEventListener("click",()=>{$("#restoreBanner").hidden=true;autosaveClear();});
      /* ---- Made Clips: saved ranges with their framing, captions, audio and colour, kept in IndexedDB ---- */
      let madeClips=[],madeClipsTimer=0,madeActiveId=null;const madeSelected=new Set();
      const madeId=()=>"mc"+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
      function persistMadeClips(){clearTimeout(madeClipsTimer);madeClipsTimer=setTimeout(()=>{if(!window.indexedDB)return;sessionDb.put("kv","madeClips",{v:1,items:madeClips}).catch((error)=>console.warn("Could not save Made Clips.",error));},300);}
      function nextClipTitle(){const used=madeClips.map((c)=>{const m=/^Clip #(\d+)$/.exec(c.title);return m?Number(m[1]):0;});return `Clip #${Math.max(0,...used)+1}`;}
      function findSourceClip(piece){return state.clips.find((clip)=>clip.id===piece.clipId)||state.clips.find((clip)=>clip.file.name===piece.name&&clip.file.size===piece.size)||null;}
      function madeClipSignature(pieces,aspect,fit){return JSON.stringify([pieces.map((p)=>[p.name,p.size,Number(p.start.toFixed(2)),Number(p.end.toFixed(2))]),aspect,fit]);}
      function captureClipThumb(url,time){
        return new Promise((resolve)=>{
          const media=document.createElement("video");media.crossOrigin="anonymous";media.muted=true;media.preload="auto";media.playsInline=true;let done=false,timer=0;
          const finish=(data)=>{if(done)return;done=true;clearTimeout(timer);media.onloadedmetadata=media.onseeked=media.onerror=null;media.removeAttribute("src");media.load();resolve(data);};
          timer=setTimeout(()=>finish(null),8000);
          media.onloadedmetadata=()=>{try{media.currentTime=Math.min(Math.max(0,time),Math.max(0,media.duration-.05));}catch{finish(null);}};
          media.onseeked=()=>{try{const width=240,height=Math.max(2,Math.round(width*media.videoHeight/media.videoWidth))||135,canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;canvas.getContext("2d").drawImage(media,0,0,width,height);const data=canvas.toDataURL("image/jpeg",.72);canvas.width=0;finish(data);}catch{finish(null);}};
          media.onerror=()=>finish(null);media.src=url;
        });
      }
      function snapshotMadeClip(){
        const range=getClipRange(),pieces=getClipRanges(range.start,range.end).map((r)=>{const clip=getClipById(r.clipId);return{clipId:r.clipId,name:clip?clip.file.name:"",size:clip?clip.file.size:0,start:r.start,end:r.end};});
        if(!pieces.length)throw new Error("The selected range contains no video.");
        const overlaps=(item)=>pieces.some((p)=>p.clipId===item.clipId&&item.start<p.end&&item.end>p.start);
        return{
          pieces,seqStart:range.start,seqEnd:range.end,duration:pieces.reduce((t,p)=>t+p.end-p.start,0),
          aspect:$("#exportAspect").value,fit:$("#exportFit").value,
          settings:{quality:$("#exportQuality").value,fps:$("#exportFps")?$("#exportFps").value:null,format:$("#exportFormat").value},
          texts:state.texts.filter(overlaps).map((item)=>({...item})),
          audio:{sourceVolume:state.sourceVolume,sourceMuted:state.sourceMuted,music:state.musicFile?{name:state.musicFile.name,volume:state.musicVolume,start:state.musicStart||0,begin:state.musicBegin||0,end:state.musicEnd,fadeIn:state.musicFadeIn,fadeOut:state.musicFadeOut}:null},
          color:{brightness:$("#colorBrightness").value,contrast:$("#colorContrast").value,saturation:$("#colorSaturation").value}
        };
      }
      async function saveMadeClip({title,auto=false,reuseId=null}={}){
        let snap;try{snap=snapshotMadeClip();}catch(error){if(!auto)toast(error.message);return null;}
        const signature=madeClipSignature(snap.pieces,snap.aspect,snap.fit);
        const existing=reuseId?madeClips.find((c)=>c.id===reuseId):auto?madeClips.find((c)=>c.signature===signature):null;
        if(existing){Object.assign(existing,snap,{signature,updatedAt:Date.now()});persistMadeClips();renderMadeClips();return existing;}
        const entry={id:madeId(),title:(title||"").trim().slice(0,80)||nextClipTitle(),createdAt:Date.now(),updatedAt:Date.now(),thumb:null,signature,...snap};
        madeClips.unshift(entry);persistMadeClips();renderMadeClips();
        const source=findSourceClip(snap.pieces[0]);
        if(source){const thumb=await captureClipThumb(source.url,snap.pieces[0].start);if(thumb&&madeClips.includes(entry)){entry.thumb=thumb;persistMadeClips();renderMadeClips();}}
        return entry;
      }
      function resolveMadeClipRange(entry){
        const mapped=entry.pieces.map((p)=>{const clip=findSourceClip(p);return clip?{clip,piece:p}:null;});
        if(mapped.some((m)=>!m))return{error:`Load “${entry.pieces.find((p)=>!findSourceClip(p)).name||"the source video"}” to edit this clip.`};
        const first=mapped[0],last=mapped[mapped.length-1];
        const a=getSequenceRangeForSource(first.clip.id,first.piece.start,first.piece.end),b=mapped.length===1?a:getSequenceRangeForSource(last.clip.id,last.piece.start,last.piece.end);
        if(a&&b&&b.end>a.start)return{start:a.start,end:b.end};
        if(entry.seqEnd<=sequenceDuration()+.001)return{start:entry.seqStart,end:entry.seqEnd};
        return{error:"This clip's section is no longer in the edited timeline."};
      }
      function setSelectValue(selector,value){const element=$(selector);if(!element||value==null||![...element.options].some((o)=>o.value===value))return;if(element.value!==value){element.value=value;element.dispatchEvent(new Event("change"));}}
      async function loadMadeClip(id){
        const entry=madeClips.find((c)=>c.id===id);if(!entry)return false;
        if(state.busy){toast("Wait for the current task to finish.");return false;}
        if(!state.loaded){toast(`Load “${entry.pieces[0].name||"the source video"}” to edit this clip.`);return false;}
        const range=resolveMadeClipRange(entry);if(range.error){toast(range.error);return false;}
        stopClipPreview();stopExportPreview(true);state.fitChosen=true;
        setSelectValue("#exportAspect",entry.aspect);setSelectValue("#exportFit",entry.fit);
        setSelectValue("#exportQuality",entry.settings&&entry.settings.quality);setSelectValue("#exportFps",entry.settings&&entry.settings.fps);setSelectValue("#exportFormat",entry.settings&&entry.settings.format);
        if(entry.color){$("#colorBrightness").value=entry.color.brightness;$("#colorContrast").value=entry.color.contrast;$("#colorSaturation").value=entry.color.saturation;applyColorAdjustments();}
        if(entry.audio){state.sourceVolume=entry.audio.sourceVolume;state.sourceMuted=Boolean(entry.audio.sourceMuted);applySourceGain();syncSourceAudioUI();const m=entry.audio.music;if(m&&state.musicFile&&state.musicFile.name===m.name){state.musicVolume=m.volume;state.musicStart=m.start;state.musicBegin=m.begin;state.musicEnd=m.end;state.musicFadeIn=m.fadeIn;state.musicFadeOut=m.fadeOut;try{syncMusicInputs();}catch{}}}
        const missing=(entry.texts||[]).map((t)=>{const clip=findSourceClip({clipId:t.clipId,name:(entry.pieces.find((p)=>p.clipId===t.clipId)||{}).name,size:(entry.pieces.find((p)=>p.clipId===t.clipId)||{}).size});return clip?{...t,clipId:clip.id}:null;}).filter((t)=>t&&!state.texts.some((x)=>x.clipId===t.clipId&&x.text===t.text&&Math.abs(x.start-t.start)<.01&&Math.abs(x.end-t.end)<.01));
        if(missing.length){saveEditHistory();missing.forEach((t)=>state.texts.push({...t,id:madeId()}));renderTexts();renderTimeline();drawOverlay();}
        $("#inPoint").value=String(Number(range.start.toFixed(3)));$("#outPoint").value=String(Number(range.end.toFixed(3)));
        updateTimelineSelection();updateExportSummary();updateExportDimensions();seekSequenceTime(range.start);
        madeActiveId=id;renderMadeClips();setStatus($("#madeClipsStatus"),`“${entry.title}” is loaded in the workspace and timeline. Trim, caption or recolour it, then press Update.`,"success");
        return true;
      }
      function describeMadeClip(entry){
        const parts=[];const caps=(entry.texts||[]).length;if(caps)parts.push(`${caps} caption${caps===1?"":"s"}`);
        if(entry.audio&&(entry.audio.sourceMuted||entry.audio.sourceVolume!==1))parts.push(entry.audio.sourceMuted?"original muted":`original ${Math.round(entry.audio.sourceVolume*100)}%`);
        if(entry.audio&&entry.audio.music)parts.push("music");
        if(entry.color&&(entry.color.brightness!=="100"||entry.color.contrast!=="100"||entry.color.saturation!=="100"))parts.push("colour adjusted");
        parts.push(entry.fit==="blur"?"blurred fit":entry.fit==="fill"?"fill":"fit");return parts.join(" · ");
      }
      function renderMadeClips(){
        const badge=$("#clipsBadge");badge.textContent=String(madeClips.length);badge.hidden=!madeClips.length;$("#tab-clips").setAttribute("aria-label",madeClips.length?`Clips, ${madeClips.length} saved`:"Clips");
        const list=$("#madeClipsList");
        if(!madeClips.length){updateBatchControls();list.innerHTML='<div class="empty-list">No clips yet. Use a suggestion in AI Shorts, export a range, or press Save as Clip.</div>';return;}
        list.innerHTML="";
        madeClips.forEach((entry)=>{
          const card=document.createElement("article");card.className=`made-clip${entry.id===madeActiveId?" active":""}`;card.dataset.id=entry.id;
          const aspectLabel=entry.aspect==="source"?"Source":entry.aspect;
          card.innerHTML=`<label class="made-check"><input type="checkbox" data-select aria-label="Select this clip for batch export"></label><button class="made-thumb" type="button" data-act="load" aria-label="Open this clip in the workspace">${entry.thumb?`<img alt="" src="${entry.thumb}">`:'<span class="made-thumb-empty" aria-hidden="true">▶</span>'}<span class="made-badge made-aspect">${safeText(aspectLabel)}</span><span class="made-badge made-dur">${formatTime(entry.duration,false)}</span></button><div class="made-body"><input class="made-title" type="text" maxlength="80" aria-label="Clip title"><div class="made-meta"><span>In ${formatTime(entry.pieces[0].start,true)}</span><span>Out ${formatTime(entry.pieces[entry.pieces.length-1].end,true)}</span></div><div class="made-tags">${safeText(describeMadeClip(entry))}</div><div class="made-actions"><button class="button primary" type="button" data-act="edit">Edit in Timeline</button><button class="button" type="button" data-act="preview">Preview</button><button class="button" type="button" data-act="export">Export</button><button class="button" type="button" data-act="duplicate">Duplicate</button>${entry.id===madeActiveId?'<button class="button" type="button" data-act="update">Update</button>':""}<button class="button subtle danger" type="button" data-act="delete">Delete</button></div></div>`;
          card.querySelector(".made-title").value=entry.title;card.querySelector("[data-select]").checked=madeSelected.has(entry.id);list.appendChild(card);
        });
        updateBatchControls();
      }
      $("#madeClipsList").addEventListener("click",async(event)=>{
        const button=event.target.closest("[data-act]"),card=event.target.closest(".made-clip");if(!button||!card)return;
        const id=card.dataset.id,entry=madeClips.find((c)=>c.id===id);if(!entry)return;
        try{
          switch(button.dataset.act){
            case"load":await loadMadeClip(id);break;
            case"edit":if(await loadMadeClip(id))$("#tab-review").click();break;
            case"preview":if(await loadMadeClip(id)){const preview=$("#previewClip");if(!preview.disabled)preview.click();}break;
            case"export":if(await loadMadeClip(id)){$("#tab-export").click();await exportSelectedRange();}break;
            case"duplicate":{const copy={...entry,id:madeId(),title:`${entry.title} copy`.slice(0,80),createdAt:Date.now(),updatedAt:Date.now(),signature:entry.signature+"#"+madeId()};madeClips.splice(madeClips.indexOf(entry)+1,0,copy);persistMadeClips();renderMadeClips();setStatus($("#madeClipsStatus"),`Duplicated “${entry.title}”.`,"success");break;}
            case"update":{const updated=await saveMadeClip({reuseId:id});if(updated)setStatus($("#madeClipsStatus"),`“${updated.title}” updated from the current range and settings.`,"success");break;}
            case"delete":if(confirm(`Delete “${entry.title}”? This only removes the saved clip, not your video.`)){madeClips=madeClips.filter((c)=>c.id!==id);madeSelected.delete(id);if(madeActiveId===id)madeActiveId=null;persistMadeClips();renderMadeClips();setStatus($("#madeClipsStatus"),"Clip deleted.","");}break;
          }
        }catch(error){toast(error.message||"That clip action failed.");}
      });
      $("#madeClipsList").addEventListener("change",(event)=>{if(!event.target.classList.contains("made-title"))return;const id=event.target.closest(".made-clip").dataset.id,entry=madeClips.find((c)=>c.id===id);if(!entry)return;entry.title=event.target.value.trim().slice(0,80)||nextClipTitle();event.target.value=entry.title;persistMadeClips();});
      $("#madeClipsList").addEventListener("keydown",(event)=>{if(event.target.classList.contains("made-title")&&event.key==="Enter")event.target.blur();});
      async function saveCurrentRangeAsClip(){const entry=await saveMadeClip({});if(entry){setStatus($("#madeClipsStatus"),`Saved “${entry.title}” to Clips.`,"success");toast(`Saved “${entry.title}” to Clips.`);}}
      $("#saveClip").addEventListener("click",saveCurrentRangeAsClip);$("#saveClipPanel").addEventListener("click",saveCurrentRangeAsClip);
      (async()=>{if(!window.indexedDB)return;try{const stored=await sessionDb.get("kv","madeClips");if(stored&&Array.isArray(stored.items)){madeClips=stored.items.concat(madeClips.filter((c)=>!stored.items.some((s)=>s.id===c.id)));renderMadeClips();}}catch(error){console.warn("Made Clips unavailable.",error);}})();
      renderMadeClips();
      /* ---- Batch export: saved clips render strictly one after another ---- */
      const batchPresets={own:null,"9x16-1080":{aspect:"9:16",fit:"blur",quality:"1080",format:"mp4"},"9x16-720":{aspect:"9:16",fit:"blur",quality:"720",format:"mp4"},"16x9-1080":{aspect:"16:9",fit:"fit",quality:"1080",format:"mp4"},"1x1-1080":{aspect:"1:1",fit:"blur",quality:"1080",format:"mp4"}};
      function batchTargetIds(){return madeClips.filter((c)=>madeSelected.size?madeSelected.has(c.id):true).map((c)=>c.id);}
      function updateBatchControls(){
        const running=Boolean(state.batch),n=madeSelected.size,button=$("#batchExport"),all=$("#batchSelectAll");
        button.textContent=n?`Export Selected (${n})`:"Export All Clips";button.disabled=running||!madeClips.length;
        all.disabled=running||!madeClips.length;all.checked=Boolean(madeClips.length)&&n===madeClips.length;all.indeterminate=n>0&&n<madeClips.length;$("#batchPreset").disabled=running;
        document.querySelectorAll(".made-check input").forEach((box)=>{box.disabled=running;});
      }
      function updateBatchClipProgress(fraction){if(!state.batch)return;$("#batchClipBar").value=fraction;$("#batchClipLabel").textContent=`${Math.round(fraction*100)}%`;}
      function setBatchOverall(done,total,message){$("#batchOverallBar").max=total;$("#batchOverallBar").value=done;$("#batchOverallLabel").textContent=`${done} / ${total}`;if(message)$("#batchTitle").textContent=message;}
      async function runBatchExport(){
        if(state.batch||state.busy)return;
        const ids=batchTargetIds();if(!ids.length)return;
        if(!state.loaded){toast("Load the source video first, then export your clips.");return;}
        const desktop=nativeBridge();let outputDir=null;
        if(desktop&&$("#exportFormat").value==="mp4"||desktop&&batchPresets[$("#batchPreset").value]&&batchPresets[$("#batchPreset").value].format==="mp4"){
          const pick=await desktop.selectOutputFolder();
          if(pick&&pick.ok&&pick.canceled){toast("Batch export canceled. Choose a folder to save the clips into.");return;}
          if(pick&&pick.ok&&pick.path)outputDir=pick.path;
        }
        const preset=batchPresets[$("#batchPreset").value]||null,batch=state.batch={cancelled:false},done=[],failed=[];
        $("#batchCard").hidden=false;$("#batchCancel").disabled=false;updateBatchControls();setBatchOverall(0,ids.length,"Starting batch export…");updateBatchClipProgress(0);
        try{
          for(let i=0;i<ids.length&&!batch.cancelled;i++){
            const entry=madeClips.find((c)=>c.id===ids[i]);if(!entry)continue;
            setBatchOverall(i,ids.length,`Exporting clip ${i+1} of ${ids.length}: ‘${entry.title}’…`);updateBatchClipProgress(0);
            if(!(await loadMadeClip(entry.id))){failed.push(`${entry.title} (source not loaded)`);continue;}
            if(batch.cancelled)break;
            if(preset){setSelectValue("#exportAspect",preset.aspect);setSelectValue("#exportFit",preset.fit);setSelectValue("#exportQuality",preset.quality);setSelectValue("#exportFormat",preset.format);}
            try{
              const range=getClipRange();await renderRange(range.start,range.end,`${entry.title}-short`,{skipSave:true,...(outputDir?{outputDir,fileName:`${entry.title}-short`}:{})});done.push(entry.title);
            }catch(error){
              if(batch.cancelled||error.message==="Export canceled.")break;
              failed.push(`${entry.title} (${error.message})`);
            }
            setBatchOverall(i+1,ids.length);
            // Let the browser start the download, then release the finished file before the next render begins.
            await new Promise((resolve)=>setTimeout(resolve,1200));clearRenderedClipDownload();
          }
        }finally{
          clearRenderedClipDownload();state.batch=null;$("#batchCancel").disabled=true;updateBatchControls();
          const summary=batch.cancelled?`Batch canceled. ${done.length} clip${done.length===1?"":"s"} already downloaded${done.length?" and kept":""}; the rest of the queue was cleared.`:`Batch finished: ${done.length} of ${ids.length} clip${ids.length===1?"":"s"} exported${failed.length?`. Skipped: ${failed.join("; ")}`:"."}`;
          setBatchOverall(done.length,ids.length,summary);setStatus($("#madeClipsStatus"),summary,failed.length&&!done.length?"error":batch.cancelled?"":"success");
          setTimeout(()=>{if(!state.batch&&!$("#batchCard").hidden){$("#batchCard").hidden=true;}},9000);
        }
      }
      $("#batchExport").addEventListener("click",runBatchExport);
      $("#batchCancel").addEventListener("click",()=>{if(!state.batch)return;state.batch.cancelled=true;$("#batchCancel").disabled=true;$("#batchTitle").textContent="Canceling batch…";if(state.busy)$("#cancelRender").click();});
      $("#batchSelectAll").addEventListener("change",(event)=>{madeSelected.clear();if(event.target.checked)madeClips.forEach((c)=>madeSelected.add(c.id));renderMadeClips();});
      $("#madeClipsList").addEventListener("change",(event)=>{if(!event.target.matches("[data-select]"))return;const id=event.target.closest(".made-clip").dataset.id;event.target.checked?madeSelected.add(id):madeSelected.delete(id);updateBatchControls();});
      $("#openBatchFromExport").addEventListener("click",()=>{$("#tab-clips").click();$("#batchExport").focus();});
      updateBatchControls();
      if(window.indexedDB){setInterval(autosaveTick,3000);offerSavedSession();}
      /* ---------- Settings: appearance + saved keys ---------- */
      const THEME_KEY="derricks-edits-theme",ACCENT_KEY="derricks-edits-accent",THEME_COLORS={light:"#e8ebe6",dark:"#171b19",midnight:"#0d1220"};
      const darkQuery=window.matchMedia?matchMedia("(prefers-color-scheme: dark)"):null;
      function readPref(key,fallback){try{return localStorage.getItem(key)||fallback;}catch(error){return fallback;}}
      function writePref(key,value){try{localStorage.setItem(key,value);}catch(error){/* storage blocked: the choice still applies for this visit */}}
      function applyTheme(pref){
        const resolved=pref==="system"?(darkQuery&&darkQuery.matches?"dark":"light"):pref;
        const rootEl=document.documentElement;rootEl.dataset.theme=resolved;rootEl.dataset.themePref=pref;
        const meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.content=THEME_COLORS[resolved]||THEME_COLORS.light;
        document.querySelectorAll("[data-theme-choice]").forEach((b)=>b.setAttribute("aria-checked",String(b.dataset.themeChoice===pref)));
      }
      function applyAccent(name){
        document.documentElement.dataset.accent=name;
        document.querySelectorAll("[data-accent-choice]").forEach((b)=>b.setAttribute("aria-checked",String(b.dataset.accentChoice===name)));
      }
      document.querySelectorAll("[data-theme-choice]").forEach((b)=>b.addEventListener("click",()=>{writePref(THEME_KEY,b.dataset.themeChoice);applyTheme(b.dataset.themeChoice);}));
      document.querySelectorAll("[data-accent-choice]").forEach((b)=>b.addEventListener("click",()=>{writePref(ACCENT_KEY,b.dataset.accentChoice);applyAccent(b.dataset.accentChoice);}));
      if(darkQuery)darkQuery.addEventListener("change",()=>{if(readPref(THEME_KEY,"dark")==="system")applyTheme("system");});
      applyTheme(readPref(THEME_KEY,"dark"));applyAccent(readPref(ACCENT_KEY,"red"));

      function listSavedKeys(){
        const found=[];
        try{
          if(localStorage.getItem(legacyGeminiKeyStorageName))found.push({name:"gemini",label:providerNames.gemini,storage:legacyGeminiKeyStorageName});
          for(let i=0;i<localStorage.length;i++){
            const storage=localStorage.key(i);if(!storage||!storage.startsWith("derricks-edits-api-key:"))continue;
            const [,provider,...rest]=storage.split(":"),scope=decodeURIComponent(rest.join(":"));
            if(!providerNames[provider])continue;
            found.push({name:provider,label:provider==="openai-compatible"?(scope||providerNames[provider]):providerNames[provider],storage});
          }
        }catch(error){return null;}
        return found;
      }
      function renderKeyList(){
        const list=$("#keyList"),keys=listSavedKeys();
        if(keys===null){list.innerHTML='<li class="key-empty">Browser storage is unavailable, so keys cannot be kept here.</li>';return;}
        if(!keys.length){list.innerHTML='<li class="key-empty">No keys saved on this device.</li>';return;}
        list.replaceChildren(...keys.map((k)=>{
          const li=document.createElement("li");li.className="key-row";
          const label=document.createElement("span");label.className="key-label";label.textContent=k.label;
          const mask=document.createElement("span");mask.className="key-mask";mask.textContent="saved";
          const btn=document.createElement("button");btn.type="button";btn.className="button subtle danger";btn.textContent="Forget";btn.setAttribute("aria-label",`Forget the ${k.label} key`);
          btn.addEventListener("click",()=>{try{localStorage.removeItem(k.storage);}catch(error){/* nothing to remove */}renderKeyList();restoreProviderSettings();});
          li.append(label,mask,btn);return li;
        }));
      }
      function updateAiConn(){
        const pill=$("#aiConn");if(!pill)return;
        const provider=$("#aiProvider").value,key=$("#apiKey").value.trim();
        let saved=false;try{saved=Boolean(key)&&localStorage.getItem(getProviderKeyStorageName(provider))===key;}catch(error){saved=false;}
        pill.dataset.state=!key?"off":saved?"saved":"set";
        $("#aiConnText").textContent=!key?"No key yet":`${providerNames[provider]} · ${saved?"key saved":"key not saved"}`;
        const model=$("#modelId").value.trim()||$("#modelSelect").value;
        $("#aiConnSummary").textContent=key?(model||"Load a model to continue"):"Choose a provider and add a key";
      }
      $("#saveKey").addEventListener("click",()=>{updateAiConn();renderKeyList();});
      $("#clearKey").addEventListener("click",()=>{updateAiConn();renderKeyList();});
      $("#aiProvider").addEventListener("change",()=>{if(!$("#apiKey").value.trim())$("#aiConnection").open=true;});
      $("#modelSelect").addEventListener("change",updateAiConn);
      if(!$("#apiKey").value.trim())$("#aiConnection").open=true;
      updateAiConn();renderKeyList();

      const settingsPanel=$("#settingsPanel"),settingsBtn=$("#settingsBtn");
      function setSettingsOpen(open){
        settingsPanel.hidden=!open;settingsBtn.setAttribute("aria-expanded",String(open));
        if(open){renderKeyList();const first=settingsPanel.querySelector('[aria-checked="true"]')||settingsPanel.querySelector("button");if(first)first.focus();}
        else settingsBtn.focus({preventScroll:true});
      }
      settingsBtn.addEventListener("click",()=>setSettingsOpen(settingsPanel.hidden));
      $("#closeSettings").addEventListener("click",()=>setSettingsOpen(false));
      document.addEventListener("keydown",(event)=>{if(event.key==="Escape"&&!settingsPanel.hidden){event.preventDefault();setSettingsOpen(false);}});
      document.addEventListener("pointerdown",(event)=>{if(!settingsPanel.hidden&&!settingsPanel.contains(event.target)&&!settingsBtn.contains(event.target)){settingsPanel.hidden=true;settingsBtn.setAttribute("aria-expanded","false");}});
      $("#openAiConnection").addEventListener("click",()=>{settingsPanel.hidden=true;settingsBtn.setAttribute("aria-expanded","false");$("#tab-ai").click();$("#aiConnection").open=true;$("#apiKey").focus();});

      /* ---------- AI editor composer ---------- */
      function fitPrompt(){const box=$("#prompt");box.style.height="auto";if(box.value&&box.scrollHeight)box.style.height=`${Math.min(box.scrollHeight,180)}px`;}
      function setIdeasOpen(open){$("#aiIdeas").hidden=!open;$("#aiIdeasToggle").setAttribute("aria-expanded",String(open));}
      $("#aiIdeasToggle").addEventListener("click",()=>setIdeasOpen($("#aiIdeas").hidden));
      document.querySelector(".ai-composer").addEventListener("keydown",(event)=>{if(event.key==="Escape"&&!$("#aiIdeas").hidden){event.preventDefault();event.stopPropagation();setIdeasOpen(false);$("#aiIdeasToggle").focus();}});
      document.addEventListener("pointerdown",(event)=>{if(!event.target.closest(".ai-composer"))setIdeasOpen(false);});
      document.querySelectorAll(".ai-chip").forEach((chip)=>chip.addEventListener("click",()=>{const box=$("#prompt");box.value=chip.dataset.prompt;box.dispatchEvent(new Event("input",{bubbles:true}));setIdeasOpen(false);box.focus();}));
      $("#prompt").addEventListener("input",fitPrompt);
      $("#tab-ai").addEventListener("click",fitPrompt);
      $("#prompt").addEventListener("keydown",(event)=>{if((event.ctrlKey||event.metaKey)&&event.key==="Enter"){event.preventDefault();const go=$("#generateShorts");if(!go.disabled)go.click();}});
      if("serviceWorker" in navigator&&location.protocol!=="file:"){
        navigator.serviceWorker.register("./service-worker.js").catch((error)=>console.error("Offline app cache could not register.",error));
      }
    })();
