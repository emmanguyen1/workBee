import {parseSkills, apiError, assessmentLabel, relativeTime, freshnessWindow, comparisonPreferences, mergeProfileSkills, preferenceChoices, applicationsCSV, formatPayPill, eligibilityBadges, kanbanColumns, BEE_PERSONAS, detectOccupation, getBeeMascotSvg, googleCalendarUrl, pipelineCalendarIcs} from './logic.mjs';

const currentPage=document.body?.dataset?.page||'';
const isAccountPage=currentPage==='account';
const isPracticePage=currentPage==='practice';
const isSandboxPage=currentPage==='sandbox';
const isPrepPage=currentPage==='prep';
const isBehavioralPage=currentPage==='behavioral';
const isCustomToolPage=isPracticePage||isSandboxPage||isPrepPage||isBehavioralPage;
const $=id=>document.getElementById(id)||(isCustomToolPage?document.createElement('div'):null), make=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
let offset=0,total=0,requestId=0;
const sourceTimes=new Map();
let refreshTimer=null,refreshJob=null,lastReloadedRefresh=null;
let accountUser=null,accountRevision=0,authGeneration=0,savedProfile={},hasAccountEdits=false;
let currentMascot='scholar';
let userCustomAvatar=localStorage.getItem('workbee.custom_avatar')||'';
const PAGE=30,PROFILE_KEY='hivework.careers.profile',SAVED_KEY='hivework.careers.applications';
function read(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}}
let saved=read(SAVED_KEY,{});if(!saved||typeof saved!=='object'||Array.isArray(saved))saved={};
const choices={career:[],field:[],company:[],country:[],region:[],workplace:[],role:[],'opportunity-type':[]};
const labels={career:'Any career fields',field:'Any industries',company:'Any employers',country:'Any countries',region:'Any states / provinces',workplace:'Any workplaces',role:'Any career stages','opportunity-type':'All listed opportunities'};
function setChoices(id,values){choices[id]=[...new Set(values||[])];updateChoiceSummary(id);const box=$(id);if(box)for(const input of box.querySelectorAll('input[type=checkbox]'))input.checked=choices[id].includes(input.value)}
function updateChoiceSummary(id){const node=$(id);if(!node)return;const selected=choices[id],items=node._items||[];const names=selected.map(v=>items.find(item=>item.value===v)?.label||v);node.querySelector('summary span').textContent=names.length?names.length===1?names[0]:names.length+' selected':labels[id];node.querySelector('summary').title=names.join(', ')||labels[id]}
function multiOptions(id,items){
  const node=$(id);node._items=items;let menu=node.querySelector('.multi-menu');
  if(!menu){menu=make('div',undefined,'multi-menu');const search=make('input');search.type='search';search.placeholder='Find an option…';search.setAttribute('aria-label','Find '+labels[id].toLowerCase());search.oninput=()=>{for(const row of menu.querySelectorAll('.multi-option'))row.hidden=!row.textContent.toLowerCase().includes(search.value.toLowerCase())};const list=make('div',undefined,'multi-options'),clear=make('button','Clear selection','text-button');clear.type='button';clear.onclick=()=>{setChoices(id,[]);refreshFilters()};menu.append(search,list,clear);node.append(menu);node.addEventListener('toggle',()=>{if(node.open)for(const other of document.querySelectorAll('.multi-filter[open]'))if(other!==node)other.open=false});node.addEventListener('keydown',event=>{if(event.key==='Escape'){node.open=false;node.querySelector('summary').focus();event.stopPropagation()}})}
  const active=document.activeElement?.closest('.multi-options')===menu.querySelector('.multi-options')?document.activeElement.value:null;
  const all=[...items,...choices[id].filter(value=>!items.some(i=>i.value===value)).map(value=>({value,label:value+' (no current matches)'}))];
  menu.querySelector('.multi-options').replaceChildren(...all.map(item=>{const row=make('label',undefined,'multi-option'),input=make('input');input.type='checkbox';input.value=item.value;input.dataset.facet=id;input.checked=choices[id].includes(item.value);input.onchange=()=>{const values=new Set(choices[id]);if(input.checked)values.add(item.value);else values.delete(item.value);setChoices(id,[...values])};row.append(input,make('span',item.label));return row}));
  menu.querySelector('input[type=search]').dispatchEvent(new Event('input'));updateChoiceSummary(id);
  if(active)for(const input of menu.querySelectorAll('input[type=checkbox]'))if(input.value===active)input.focus();
}
document.addEventListener('click',event=>{for(const node of document.querySelectorAll('.multi-filter[open]'))if(!node.contains(event.target))node.open=false});
const bool=id=>$(id).value===''?null:$(id).value==='true';
function profile(){return {skills:parseSkills($('skills').value),graduation_year:$('graduation').value?Number($('graduation').value):null,gpa:$('gpa').value!==''?Number($('gpa').value):null,enrolled:bool('enrolled'),needs_sponsorship:bool('sponsorship'),location:$('location').value.trim(),degree_level:$('degree').value,degree_status:$('degree-status').value,major:$('major').value.trim(),experience_years:$('experience').value!==''?Number($('experience').value):null,available_from:$('available-from').value||null,available_until:$('available-until').value||null}}
function fill(p){$('skills').value=(p.skills||[]).map(s=>s.skill+(s.evidence?' | '+s.evidence:'')).join('\n');$('graduation').value=p.graduation_year||'';$('gpa').value=p.gpa??'';$('enrolled').value=p.enrolled==null?'':String(p.enrolled);$('sponsorship').value=p.needs_sponsorship==null?'':String(p.needs_sponsorship);$('location').value=p.location||'';$('degree').value=p.degree_level||'';$('degree-status').value=p.degree_status||'';$('major').value=p.major||'';$('experience').value=p.experience_years??'';$('available-from').value=p.available_from||'';$('available-until').value=p.available_until||''}
let savedPreferences={};
function preferences(){
  if(isAccountPage&&!$('filters'))return savedPreferences;
  return {technical_only:false,current_only:true,include_stale:true,compact:true,include_community:$('include-community')?.checked??false,include_programs:false,student_year:'all',program_status:'all',opportunity_type:'all',role_type:'all',career_field:'all',company:'',country:'',region:'',workplace:'all',sectors:choices.field||[],career_fields:choices.career||[],companies:choices.company||[],countries:choices.country||[],regions:choices.region||[],workplaces:choices.workplace||[],role_types:choices.role||[],opportunity_types:choices['opportunity-type']||[],pay:'all',commitments:$('commitment')?.value?[$('commitment').value]:[],sponsorship:$('sponsorship-filter')?.value||'all',closing_within_days:0,recent_days:0,query:$('query')?.value||'',sort:$('sort')?.value||'relevance',comparable_only:$('comparable-only')?.checked??false}
}
function fillPreferences(p){
  savedPreferences=p||{};
  if($('include-community'))$('include-community').checked=Boolean(p.include_community);
  if($('commitment'))$('commitment').value=p.commitments?.[0]||'';
  if($('sponsorship-filter'))$('sponsorship-filter').value=p.sponsorship||'all';
  if($('comparable-only'))$('comparable-only').checked=Boolean(p.comparable_only);
  if($('query'))$('query').value=p.query||'';
  if($('sort'))$('sort').value=p.sort==='fit'?'relevance':p.sort||'relevance';
  for(const [key,id,legacy] of [['career_fields','career','career_field'],['sectors','field','sector'],['companies','company','company'],['countries','country','country'],['regions','region','region'],['workplaces','workplace','workplace'],['role_types','role','role_type'],['opportunity_types','opportunity-type','opportunity_type']])if($(id))setChoices(id,preferenceChoices(p,key,legacy))
}
function identity(){
  return {
    display_name: $('display-name')?.value?.trim() || '',
    school: $('profile-school')?.value?.trim() || '',
    headline: $('profile-tagline')?.value?.trim() || '',
    mascot: currentMascot,
    custom_avatar: userCustomAvatar || '',
  };
}

function updateAvatarDisplays() {
  if (userCustomAvatar) {
    if ($('nav-avatar')) $('nav-avatar').innerHTML = `<img src="${userCustomAvatar}" alt="Profile" class="nav-custom-avatar">`;
    if ($('profile-avatar')) $('profile-avatar').innerHTML = `<img src="${userCustomAvatar}" alt="Profile photo" class="profile-custom-avatar">`;
    if ($('reset-avatar-btn')) $('reset-avatar-btn').classList.remove('hidden');
  } else {
    if ($('nav-avatar')) $('nav-avatar').innerHTML = getBeeMascotSvg(currentMascot, 32, 'nav-mascot-svg');
    if ($('profile-avatar')) $('profile-avatar').innerHTML = getBeeMascotSvg(currentMascot, 64, 'profile-mascot-svg');
    if ($('reset-avatar-btn')) $('reset-avatar-btn').classList.add('hidden');
  }
}

function renderMascotPicker(selectedId) {
  const container = $('mascot-picker');
  if (!container) return;
  container.replaceChildren();
  for (const p of BEE_PERSONAS) {
    const tile = make('button', undefined, 'mascot-tile' + (p.id === selectedId && !userCustomAvatar ? ' active' : ''));
    tile.type = 'button';
    tile.setAttribute('role', 'radio');
    tile.setAttribute('aria-checked', p.id === selectedId && !userCustomAvatar);
    tile.title = `${p.name} · ${p.desc}`;
    
    const svgWrap = make('div', undefined, 'tile-mascot-icon');
    svgWrap.innerHTML = getBeeMascotSvg(p.id, 42, 'tile-svg');
    
    const meta = make('div', undefined, 'tile-meta');
    meta.append(
      make('strong', p.name, 'tile-name'),
      make('span', p.track, 'tile-track')
    );
    tile.append(svgWrap, meta);
    
    tile.onclick = () => {
      currentMascot = p.id;
      userCustomAvatar = '';
      try {
        localStorage.setItem('workbee.mascot', p.id);
        localStorage.removeItem('workbee.custom_avatar');
      } catch {}
      hasAccountEdits = true;
      updateAvatarDisplays();
      if ($('active-persona-badge')) $('active-persona-badge').textContent = p.name;
      renderMascotPicker(p.id);
    };
    container.append(tile);
  }
}

function setupAvatarUploader() {
  const input = $('avatar-file-input');
  if (!input) return;
  input.onchange = event => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      alert('Please choose an image under 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const ctx = canvas.getContext('2d');
        const minDim = Math.min(img.width, img.height);
        const sx = (img.width - minDim) / 2;
        const sy = (img.height - minDim) / 2;
        ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, 256, 256);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        userCustomAvatar = dataUrl;
        try { localStorage.setItem('workbee.custom_avatar', dataUrl); } catch {}
        hasAccountEdits = true;
        updateAvatarDisplays();
        renderMascotPicker(currentMascot);
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  };

  const resetBtn = $('reset-avatar-btn');
  if (resetBtn) {
    resetBtn.onclick = () => {
      userCustomAvatar = '';
      try { localStorage.removeItem('workbee.custom_avatar'); } catch {}
      hasAccountEdits = true;
      updateAvatarDisplays();
      renderMascotPicker(currentMascot);
    };
  }
}

function identityView(user){
  const name=user?.display_name||user?.username||'';
  $('nav-account-label').textContent=name||'Sign in / Create profile';
  if ($('profile-display-name')) $('profile-display-name').textContent=name||'Guest Candidate';
  if ($('profile-handle')) $('profile-handle').textContent=user?'@'+user.username:'@guest';
  if ($('profile-headline')) $('profile-headline').textContent=user?.headline||'Student exploring opportunities in research, software, and business';
  if ($('workspace-summary')) $('workspace-summary').textContent=user?'Your profile and saved applications':'Sign in to save your profile';
  if ($('account-toggle')) $('account-toggle').href = user ? '/account#personal' : '/account#security';

  if (user?.custom_avatar !== undefined) userCustomAvatar = user.custom_avatar || '';
  const storedMascot = localStorage.getItem('workbee.mascot');
  const autoOcc = detectOccupation(user?.headline || $('profile-tagline')?.value, savedProfile?.major || $('major')?.value, $('skills')?.value);
  const activeMascot = user?.mascot || storedMascot || autoOcc || 'scholar';
  currentMascot = activeMascot;

  updateAvatarDisplays();
  const persona = BEE_PERSONAS.find(p => p.id === activeMascot) || BEE_PERSONAS[0];
  if ($('active-persona-badge')) $('active-persona-badge').textContent = userCustomAvatar ? 'Custom Photo' : persona.name;
  renderMascotPicker(activeMascot);
  setupAvatarUploader();
}
identityView(null);

function switchAccountTab(tabKey) {
  if (!isAccountPage) return;
  if (!accountUser && tabKey !== 'tab-security') {
    tabKey = 'tab-security';
  }
  const cleanKey = tabKey.startsWith('tab-') ? tabKey : 'tab-' + tabKey;
  for (const btn of document.querySelectorAll('.sidebar-pill-tab')) {
    const isTarget = btn.dataset.tab === cleanKey;
    btn.classList.toggle('active', isTarget);
    btn.setAttribute('aria-selected', isTarget);
  }
  for (const panel of document.querySelectorAll('.account-category-panel')) {
    const isTarget = panel.id === cleanKey;
    panel.classList.toggle('hidden', !isTarget);
    panel.classList.toggle('active', isTarget);
  }
  const hashKey = cleanKey.replace('tab-', '');
  if (location.hash !== '#' + hashKey) {
    history.replaceState(null, '', location.pathname + '#' + hashKey);
  }
}
async function accountFetch(path,method='GET',body){const response=await fetch('/api/account/'+path,{method,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})});const data=await response.json();if(!response.ok)throw new Error(apiError(data,'Check the account fields and try again.'));return data}
function accountView(data,restore=true){
  document.dispatchEvent(new Event('workbee:account-changed'));
  accountUser=data.user;
  savedProfile=data.profile||{};
  hasAccountEdits=false;
  if(isAccountPage){
    const isAuthenticated=!!accountUser;
    if($('account-sidebar'))$('account-sidebar').classList.toggle('hidden',!isAuthenticated);
    if($('workspace-layout'))$('workspace-layout').classList.toggle('unauthenticated',!isAuthenticated);
    $('account-private').classList.toggle('hidden',!accountUser);
    $('workspace').open=true;
    if(accountUser){
      loadSavedApplications();
      if(location.hash==='#resume')$('resume').open=true;
    }
  }
  accountRevision=data.revision||0;
  $('account-actions').classList.toggle('hidden',!accountUser);
  $('auth-details').classList.toggle('hidden',!!accountUser);
  $('save').disabled=!!accountUser;
  $('identity-panel').classList.toggle('hidden',!accountUser);
  identityView(accountUser);
  for(const [key,id] of [['display_name','display-name'],['school','profile-school'],['headline','profile-tagline']])$(id).value=accountUser?.[key]||'';
  if(accountUser){
    $('account-state').textContent='Signed in as '+accountUser.username+'. Save profile and filters explicitly; application status changes sync automatically. Raw resumes are not saved.';
    saved=data.applications||{};
    if(restore){fill(data.profile||{});fillPreferences(data.preferences||{})}
    if(isAccountPage&&(!location.hash||location.hash==='#'||location.hash==='#security'))switchAccountTab('tab-personal');
  }else{
    $('account-state').textContent='Guest mode. Create an account to save your profile, preferences, and application statuses across devices.';
    if(isAccountPage)switchAccountTab('tab-security');
  }
  if(isAccountPage&&accountUser){
    try{
      const pending=sessionStorage.getItem('workbee.pending.preferences');
      if(pending){
        sessionStorage.removeItem('workbee.pending.preferences');
        fillPreferences(JSON.parse(pending));
        hasAccountEdits=true;
        $('account-message').textContent='Search preferences brought from Explore. Save them to your account when ready.';
      }
    }catch{}
  }
}
if(!isAccountPage&&!isCustomToolPage&&$('edit-preferences'))$('edit-preferences').onclick=()=>{try{sessionStorage.setItem('workbee.pending.preferences',JSON.stringify(preferences()))}catch{}};
if($('account-toggle'))$('account-toggle').onclick=event=>{if(!isAccountPage)return;event.preventDefault();if($('workspace'))$('workspace').open=true;if($('workspace'))$('workspace').scrollIntoView({behavior:'smooth',block:'start'});if(!accountUser){if($('auth-details'))$('auth-details').open=true;switchAccountTab('tab-security');if($('account-username'))$('account-username').focus()}else{switchAccountTab('tab-personal');if($('display-name'))$('display-name').focus()}};
if($('auth-mode'))$('auth-mode').onchange=()=>{$('account-password').autocomplete=$('auth-mode').value==='register'?'new-password':'current-password'};
if($('tab-login')&&$('tab-register')){
  const switchAuthMode=mode=>{
    if($('auth-mode'))$('auth-mode').value=mode;
    $('tab-login').classList.toggle('active',mode==='login');
    $('tab-login').setAttribute('aria-selected',mode==='login');
    $('tab-register').classList.toggle('active',mode==='register');
    $('tab-register').setAttribute('aria-selected',mode==='register');
    if($('auth-submit'))$('auth-submit').textContent=mode==='register'?'Create your account':'Sign in to workBee';
    if($('account-password'))$('account-password').autocomplete=mode==='register'?'new-password':'current-password';
    if($('account-state'))$('account-state').textContent=mode==='register'?'Create a free workBee account to sync your profile and applications across devices.':'Guest mode. Sign in to keep your reviewed profile and application statuses synced across devices.';
  };
  $('tab-login').onclick=()=>switchAuthMode('login');
  $('tab-register').onclick=()=>switchAuthMode('register');
}
if($('auth-form'))$('auth-form').onsubmit=async event=>{event.preventDefault();++authGeneration;$('auth-submit').disabled=true;$('account-message').textContent='Connecting…';try{const data=await accountFetch($('auth-mode').value,'POST',{username:$('account-username').value,password:$('account-password').value});accountView(data);$('auth-details').open=false;$('account-message').textContent=data.revision===0?'Account ready. Save your profile to sync your current work.':'Saved account data loaded.';offset=0;switchAccountTab('tab-personal');await load()}catch(error){$('account-message').textContent=error.message}finally{$('account-password').value='';$('auth-submit').disabled=false}};
async function saveAccount(){const generation=authGeneration,owner=accountUser?.username;if(!owner){if($('account-message'))$('account-message').textContent='Sign in to save your profile.';return false}if($('save-account'))$('save-account').disabled=true;try{const data=await accountFetch('state','PUT',{identity:identity(),profile:checkedProfile(),preferences:preferences(),revision:accountRevision});if(generation!==authGeneration||accountUser?.username!==owner)return false;accountRevision=data.revision;accountUser=data.user;savedProfile=data.profile;savedPreferences=data.preferences||savedPreferences;identityView(accountUser);hasAccountEdits=false;if($('account-message'))$('account-message').textContent=isAccountPage?'Your profile is saved. It will load across sessions and devices.':'Your profile and preferences are saved. They will load across sessions and devices.';if('BroadcastChannel' in window){const channel=new BroadcastChannel('workbee-account');channel.postMessage({type:'saved'});channel.close()}return true}catch(error){if($('account-message'))$('account-message').textContent=error.message;return false}finally{if($('save-account'))$('save-account').disabled=false}}
if($('save-account'))$('save-account').onclick=saveAccount;
if($('reload-account'))$('reload-account').onclick=async()=>{try{const data=await accountFetch('session');accountView(data);if(!data.user){fill({});fillPreferences({});saved={}}if($('account-message'))$('account-message').textContent=data.user?'Saved account profile, filters, and application statuses loaded.':'Session expired. Sign in again.';offset=0;await load()}catch(error){if($('account-message'))$('account-message').textContent=error.message}};
if($('logout-account'))$('logout-account').onclick=async()=>{try{await accountFetch('logout','POST');++authGeneration;accountView({user:null});fill({});fillPreferences({});clearImport();saved=read(SAVED_KEY,{});if($('account-message'))$('account-message').textContent='Signed out. Account data remains saved on the server.';offset=0;switchAccountTab('tab-security');await load()}catch(error){if($('account-message'))$('account-message').textContent=error.message}};
if($('save'))$('save').onclick=()=>{try{localStorage.setItem(PROFILE_KEY,JSON.stringify(profile()));if($('profile-message'))$('profile-message').textContent='Profile saved on this browser.'}catch{if($('profile-message'))$('profile-message').textContent='Browser storage unavailable; profile remains in this page only.'}};
if($('clear'))$('clear').onclick=()=>{try{localStorage.removeItem(PROFILE_KEY);localStorage.removeItem(SAVED_KEY)}catch{}saved={};fill({});clearImport();if($('profile-message'))$('profile-message').textContent=accountUser?'Device data and current form cleared. Saved account data is unchanged; reload it above.':'Profile, resume draft, and application statuses cleared from this device.';offset=0;load()};
let importVersion=0;
function clearImport(){importVersion++;if($('resume-file'))$('resume-file').value='';if($('resume-text'))$('resume-text').value='';if($('resume-review'))$('resume-review').classList.add('hidden');if($('review-confirm'))$('review-confirm').checked=false;if($('apply-resume'))$('apply-resume').disabled=true;if($('resume-warnings'))$('resume-warnings').replaceChildren();if($('resume-sources'))$('resume-sources').replaceChildren();for(const id of ['draft-skills','draft-degree','draft-degree-status','draft-major','draft-graduation','draft-gpa'])if($(id))$(id).value='';if($('resume-message'))$('resume-message').textContent='';if($('extract-resume'))$('extract-resume').disabled=false}
if($('discard-resume'))$('discard-resume').onclick=clearImport;
if($('review-confirm'))$('review-confirm').onchange=()=>{$('apply-resume').disabled=!$('review-confirm').checked};
if($('extract-resume'))$('extract-resume').onclick=async()=>{
 const version=++importVersion,file=$('resume-file')?.files?.[0],text=$('resume-text')?.value?.trim();if($('resume-review'))$('resume-review').classList.add('hidden');if($('review-confirm'))$('review-confirm').checked=false;if($('apply-resume'))$('apply-resume').disabled=true;if($('extract-resume'))$('extract-resume').disabled=true;if($('resume-message')){$('resume-message').className='notice';$('resume-message').textContent='Extracting a review draft…';}
 try{if(file&&text)throw new Error('Choose a file or paste text, then clear the other input.');if(!file&&!text)throw new Error('Choose a resume file or paste your resume text first.');const format=file?file.name.split('.').pop().toLowerCase():'txt';if(!['pdf','docx','txt'].includes(format))throw new Error('Use a PDF, DOCX, or UTF-8 text file.');if(file&&file.size>4*1024*1024)throw new Error('Resume must be 4 MB or smaller.');const res=await fetch('/api/careers/resume?format='+format,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file||new Blob([text],{type:'text/plain'})});const data=await res.json();if(!res.ok)throw new Error(apiError(data,'Could not extract this resume. Try pasting the text instead.'));if(version!==importVersion)return;const draft=data.draft;if($('resume-quality'))$('resume-quality').textContent=data.summary?data.summary.with_examples+' skills with project/work/course examples · '+data.summary.listed_only+' listed-only skills. Review the evidence before matching.':'';if($('draft-skills'))$('draft-skills').value=draft.skills.map(s=>s.skill+' | '+s.evidence.replaceAll('\n',' ')).join('\n');if($('draft-degree'))$('draft-degree').value=draft.degree_level||'';if($('draft-degree-status'))$('draft-degree-status').value=draft.degree_status||'';if($('draft-major'))$('draft-major').value=draft.major||'';if($('draft-graduation'))$('draft-graduation').value=draft.graduation_year||'';if($('draft-gpa'))$('draft-gpa').value=draft.gpa??'';if($('resume-warnings'))$('resume-warnings').replaceChildren(...data.warnings.map(w=>make('li',w)));if($('resume-sources'))$('resume-sources').replaceChildren(...data.fields.map(f=>make('p',f.field+': '+f.quote)));if($('resume-review'))$('resume-review').classList.remove('hidden');if($('resume-message'))$('resume-message').textContent='Draft ready: '+draft.skills.length+' suggested skills. Your matching profile has not changed.';if($('review-title'))$('review-title').focus();
 }catch(error){if(version===importVersion&&$('resume-message')){$('resume-message').textContent=error.message;$('resume-message').className='notice error'}}finally{if(version===importVersion&&$('extract-resume'))$('extract-resume').disabled=false}
};
if($('apply-resume'))$('apply-resume').onclick=()=>{if(!$('review-confirm')?.checked)return;for(const id of ['draft-skills','draft-major','draft-graduation','draft-gpa'])if(!$(id)?.reportValidity())return;try{const merged=mergeProfileSkills(parseSkills($('skills')?.value||''),parseSkills($('draft-skills')?.value||''),$('resume-apply-mode')?.value==='replace');if($('skills'))$('skills').value=merged.map(s=>s.skill+(s.evidence?' | '+s.evidence:'')).join('\n')}catch(error){if($('resume-message'))$('resume-message').textContent=error.message;return};for(const [from,to] of [['draft-degree','degree'],['draft-degree-status','degree-status'],['draft-major','major'],['draft-graduation','graduation'],['draft-gpa','gpa']])if($(from)?.value!=''&&$(to))$(to).value=$(from).value;clearImport();if($('profile-message'))$('profile-message').textContent=accountUser?'Reviewed draft applied. Save profile & filters to your account to keep it.':'Reviewed draft applied. Save on device if you want to keep it.';hasAccountEdits=true;if(!isAccountPage&&!isCustomToolPage)applyProfile()};
function section(title){const d=make('details');d.append(make('summary',title));return d}
let fieldLabels={},sectorLabels={};
let visibleJobs = [];
let searchController = null;
const dialog = $('opportunity-dialog');
if (!isAccountPage&&!isCustomToolPage&&$('profile-drawer')&&window.matchMedia('(max-width:860px)').matches) $('profile-drawer').open = false;

function icon(name, size = 14) {
  const paths = {
    pin: ['M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z', 'M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'],
    clock: ['M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z', 'M12 6v6l4 2'],
    bolt: ['M13 2L3 14h9l-1 8 10-12h-9l1-8z'],
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({width:size, height:size, viewBox:'0 0 24 24', fill:'none', stroke:'currentColor', 'stroke-width':'1.7', 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':'true'})) svg.setAttribute(key, value);
  for (const d of paths[name] || []) {const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', d); svg.append(path);}
  return svg;
}

function logo(job) {
  const box = make('div', undefined, 'company-logo');
  const initials = make('span', job.company_initials || job.company.split(' ').slice(0,2).map(s=>s[0]).join('').toUpperCase());
  initials.setAttribute('aria-hidden','true'); box.append(initials);
  if (job.company_logo_url) {
    try {
      const url = new URL(job.company_logo_url,location.origin);
      if ((url.protocol === 'https:' && url.hostname === 'www.google.com') || (url.origin === location.origin && url.pathname.startsWith('/careers/logos/'))) {
        const img = make('img'); img.alt = job.company + ' logo'; img.loading='lazy'; img.decoding='async'; img.referrerPolicy='no-referrer'; img.src=url.href; img.onerror=()=>{if(!img.dataset.retry&&job.company_domain){img.dataset.retry='1';img.src='https://www.google.com/s2/favicons?domain='+encodeURIComponent(job.company_domain)+'&sz=128'}else img.hidden=true}; box.append(img);
      }
    } catch {}
  }
  return box;
}

function facets(data) {
  sectorLabels=Object.fromEntries(data.facets.sectors.map(s=>[s.value,s.label]));
  fieldLabels=Object.fromEntries(data.facets.fields.map(f=>[f.value,f.label]));
  multiOptions('career',[...data.facets.fields].sort((a,b)=>a.label.localeCompare(b.label)).map(f=>({value:f.value,label:f.label+' ('+f.count+')'})));
  multiOptions('field',[...data.facets.sectors].sort((a,b)=>a.label.localeCompare(b.label)).map(f=>({value:f.value,label:f.label+' ('+f.count+')'})));
  const names={internship:'Internships & co-ops',job:'Jobs',research:'Research & fellowships',lab:'Labs & scientific work'};
  multiOptions('opportunity-type',Object.entries(names).map(([value,label])=>({value,label:label+' ('+(data.facets.opportunity_types[value]||0)+')'})));
  multiOptions('role',[['early_career','Early career'],['internship','Internships & co-ops'],['first_second','First & second year postings'],['new_grad','New graduate'],['entry_level','Junior & entry level'],['apprenticeship','Apprenticeships'],['other','Other / unspecified']].map(([value,label])=>({value,label})));
  multiOptions('workplace',[['remote','Remote'],['hybrid','Hybrid'],['onsite','On-site'],['unspecified','Not specified']].map(([value,label])=>({value,label})));
  multiOptions('company',data.facets.companies.map(c=>({value:c,label:c})));
  multiOptions('country',[...data.facets.countries,{value:'unknown',label:'Country not specified'}]);
  multiOptions('region',data.facets.regions.filter(r=>!choices.country.length||choices.country.includes(r.country)).map(r=>({value:r.value,label:r.label+' · '+r.country})));
  $('preferred-regions').replaceChildren(...[...data.facets.countries,...data.facets.regions].map(place=>{const node=make('option');node.value=place.label;return node}));
  $('coverage').replaceChildren(...[[data.catalog_total,'Listed opportunities'],[data.early_career_total,'Early-career opportunities'],[data.facets.companies.length,'Employers to explore'],[data.facets.sectors.filter(s=>s.count>0).length,'Industries to explore']].map(([number,label])=>{const node=make('span');node.append(make('strong',number.toLocaleString()),document.createTextNode(label));return node}));
}

function tags(job) {
  const node=make('div',undefined,'tags');
  const stage={internship:'Internship / co-op',new_grad:'New graduate',entry_level:'Entry level',apprenticeship:'Apprenticeship',other:'Other career levels'}[job.role_type];
  node.append(make('span',stage||job.role_type,'tag stage'));
  for(const sector of job.sectors||[])node.append(make('span',sectorLabels[sector]||sector,'tag field'));
  if(job.workplace!=='unspecified')node.append(make('span',job.workplace==='onsite'?'On-site':job.workplace[0].toUpperCase()+job.workplace.slice(1),'tag remote'));
  if(job.opportunity_types?.includes('lab'))node.append(make('span','Lab / scientific work','tag research'));
  if(job.opportunity_types?.includes('research'))node.append(make('span','Research / fellowship','tag research'));
  const payPill=formatPayPill(job.facts?.pay_quote,job.facts?.pay_status);
  if(payPill)node.append(make('span',payPill,'tag pay-highlight'));
  for(const year of job.student_audience?.years||[])node.append(make('span',year===1?'Mentions first-year':'Mentions second-year','tag'));
  if(job.terms?.length)node.append(make('span',job.terms.join(' · '),'tag'));
  return node;
}

function matchBox(result, expanded=false) {
  const assessed=result.score!=null;
  const box=make('div',undefined,'match-box'+(!assessed?' unavailable':result.score<40?' low':''));
  const head=make('div',undefined,'match-head'); head.append(make('span',assessed?'Skill coverage':assessmentLabel(result)));
  if(assessed){head.append(make('strong',result.score+'%','match-score'));box.append(head);const progress=make('progress');progress.max=100;progress.value=result.score;progress.setAttribute('aria-label',result.score+' percent skill coverage');box.append(progress)} else box.append(head);
  const supported=result.checks.filter(c=>c.status==='supported'&&c.kind!=='mentioned');
  const missing=result.checks.filter(c=>c.status==='no_evidence'&&c.kind==='required');
  let caption;
  if(result.assessment==='requirements_unavailable') caption='Open the posting, then paste its requirements to compare your profile.';
  else if(result.assessment==='needs_profile')caption='Add your skills on your account page to unlock a comparison.';
  else if(result.assessment==='unrecognized_requirements')caption='No supported skill requirements recognized. Review the full description.';
  else caption=supported.length+' skill group'+(supported.length===1?'':'s')+' supported'+(missing.length?' · '+missing.length+' required group'+(missing.length===1?'':'s')+' to review':'');
  box.append(make('p',caption,'match-caption'));
  if(supported.length){const chips=make('div',undefined,'skill-tags');for(const c of supported.slice(0,expanded?12:3))chips.append(make('span','✓ '+c.evidence.map(e=>e.skill).join(' / '),'skill-tag'));box.append(chips)}
  else if(assessed&&missing.length){const chips=make('div',undefined,'skill-tags');for(const c of missing.slice(0,3))chips.append(make('span',c.skills.join(' or '),'skill-tag missing'));box.append(chips)}
  return box;
}

function applicationLink(job,label='Apply ↗') {
  if(job.availability?.state==='removed')return null;
  try{const url=new URL(job.apply_url);if(url.protocol==='https:'){const node=make('a',label,'button-link');node.href=url.href;node.target='_blank';node.rel='noopener noreferrer';return node}}catch{}
  return null;
}

function tracking(job) {
  const row=make('div',undefined,'card-tracking'),select=make('select');
  const label=make('label','Application status'); label.htmlFor='status-'+job.id;
  select.id='status-'+job.id; select.setAttribute('aria-label','Application status for '+job.title+' at '+job.company);
  for(const [value,text] of [['','Not saved'],['saved','Saved'],['preparing','Preparing'],['applied','Applied'],['interview','Interview'],['offer','Offer'],['rejected','Rejected'],['dismissed','Dismissed']]){const option=make('option',text);option.value=value;select.append(option)}
  select.value=saved[job.id]||(job.alternate_ids||[]).map(id=>saved[id]).find(Boolean)||'';
  select.onchange=async()=>{
    const before=saved[job.id]||'',value=select.value,owner=accountUser?.username,generation=authGeneration;select.disabled=true;
    try{if(owner)await accountFetch('applications/'+encodeURIComponent(job.id),'PUT',{status:value});if(generation!==authGeneration)return;if(value)saved[job.id]=value;else delete saved[job.id];if(!owner)localStorage.setItem(SAVED_KEY,JSON.stringify(saved));if(isAccountPage)await loadSavedApplications()}
    catch(error){if(generation!==authGeneration)return;if(before)saved[job.id]=before;else delete saved[job.id];select.value=before;$('account-message').textContent=error.message||'Could not save this application status.'}
    finally{select.disabled=false}
  };
  row.append(label,select);return row;
}

function card(job) {

  const article=make('article',undefined,'job'),company=make('div',undefined,'company-row'),identity=make('div',undefined,'company-identity');
  identity.append(make('div',job.company,'company-name'));
  const source=make('div',undefined,'source-tag'+(job.listing_status==='community_listed'?' community':''));source.append(make('span'),document.createTextNode(job.listing_status==='community_listed'?'Community discovery':'Employer feed'));identity.append(source);
  const freshness=freshnessWindow(job);
  if(freshness.isGolden){
    const badge=make('span',undefined,'freshness-badge golden');
    badge.append(icon('bolt',11),document.createTextNode('Golden window · First 24h'));
    badge.title='Detected in the last 24 hours — applying early provides the highest recruiter response rate.';
    identity.append(badge);
    article.classList.add('is-golden-window');
  }else if(freshness.isEarly){
    const badge=make('span',undefined,'freshness-badge early');
    badge.append(icon('bolt',11),document.createTextNode('Early drop · Under 3d'));
    badge.title='Detected within 3 days — high application response window.';
    identity.append(badge);
  }
  company.append(logo(job),identity);article.append(company);
  const heading=make('h3'),title=make('button',job.title,'job-title');title.type='button';title.onclick=()=>showDetails(job);heading.append(title);article.append(heading);
  const location=make('div',undefined,'job-location');location.append(icon('pin'),make('span',(job.locations||[]).join(' · ')||job.location||'Location not specified'));article.append(location,tags(job));
  const activeProfile=accountUser?savedProfile:profile();
  const eBadges=eligibilityBadges(job,activeProfile);
  if(eBadges.length){
    const strip=make('div',undefined,'eligibility-strip');
    for(const b of eBadges){
      const pill=make('span',b.label,'eligibility-pill '+b.status+' '+b.type);
      pill.title=b.detail||b.label;
      strip.append(pill);
    }
    article.append(strip);
  }
  const day=job.deadline_info?.date;
  if(day){
    const deadline=make('div',undefined,'opportunity-deadline-pill');
    deadline.append(icon('clock',11),make('span','Due '+new Date(day+'T12:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})));
    article.append(deadline);
  }
  article.append(matchBox(job.match));
  if(job.match.has_conflict)article.append(make('p','Possible qualification conflict · review before applying','notice conflict'));
  const actions=make('div',undefined,'card-actions'),details=make('button','View match & details','secondary');details.type='button';details.onclick=()=>showDetails(job);actions.append(details);const prep=make('button','Prep with Bee','secondary bee-prep-btn');prep.type='button';prep.prepend(icon('bolt',11));prep.onclick=()=>showPrepPack(job);actions.append(prep);const oneClick=make('button',saved[job.id]==='applied'?'Applied':'1-Click Apply','instant-apply-btn');oneClick.type='button';oneClick.disabled=saved[job.id]==='applied';oneClick.prepend(icon('bolt',11));oneClick.onclick=()=>oneClickApply(job,oneClick);actions.append(oneClick);const instantApply=make('button','Custom Apply','secondary');instantApply.type='button';instantApply.onclick=()=>showInstantApply(job);actions.append(instantApply);const compare=make('button',compared.has(job.id)?'In shortlist ✓':'Compare','secondary compare-toggle');compare.type='button';compare.setAttribute('aria-pressed',String(compared.has(job.id)));compare.onclick=()=>toggleCompare(job);actions.append(compare);article.append(actions,tracking(job));
  const stale=Date.now()-Date.parse(job.last_seen)>30*60000;
  const fresh=make('div',undefined,'job-freshness'+(stale?' stale':''));
  const originText=freshness.timeLabel?`First seen ${freshness.timeLabel} · `:'' ;
  fresh.append(icon('clock',11),document.createTextNode(originText+relativeTime(job.last_seen).replace('Source checked','Last confirmed in source')));article.append(fresh);return article;
}

function availabilityBox(job, interactive=false) {
  const status=job.availability||{state:'stale',label:'Availability not checked'},box=make('div',undefined,'availability '+status.state);
  box.append(make('strong',status.label));
  if(status.checked_at){const time=make('time',relativeTime(status.checked_at));time.dateTime=status.checked_at;time.title=new Date(status.checked_at).toLocaleString();box.append(time)}
  if(interactive){
    box.append(make('p',status.note||'Confirm application availability on the employer website.','notice'));
    if(status.verification_supported){
      const button=make('button','Check source now','secondary');button.type='button';const message=make('p','','notice');message.setAttribute('role','status');
      button.onclick=async()=>{button.disabled=true;message.textContent='Checking the configured source feed…';try{
        const response=await fetch('/api/careers/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({job_id:job.id})});const result=await response.json();if(!response.ok)throw new Error(apiError(result));job.availability=result;
        $('jobs').replaceChildren(...visibleJobs.map(card));
        const updated=availabilityBox(job,true);box.replaceWith(updated);
        const actions=document.querySelector('#dialog-content [data-application-actions]');if(actions){const link=applicationLink(job,'Open employer application ↗');actions.replaceChildren(...(link?[link]:[]));}
      }catch(error){message.textContent=error.message}finally{button.disabled=false}};
      box.append(button,message);
    }
  }
  return box;
}

function renderMatchDetails(node,result) {
  node.replaceChildren(make('h3','How your profile compares'),matchBox(result,true));
  const breakdown=result.breakdown;
  if(breakdown){
    const explanation=make('div',undefined,'score-explanation');explanation.append(make('h3','Why this score?'));
    for(const [key,label] of [['required','Required skill groups'],['preferred','Preferred skill groups']]){const value=breakdown[key];explanation.append(make('p',label+': '+value.matched+' / '+value.total+' supported'));}
    explanation.append(make('p','Required groups count twice; preferred groups count once. Contextual mentions do not affect the score.','notice'));
    if(result.score!=null)explanation.append(make('p',breakdown.earned_weight+' of '+breakdown.total_weight+' weighted points = '+result.score+'% skill coverage.','score-formula'));
    if(breakdown.self_reported)explanation.append(make('p',breakdown.self_reported+' supported group(s) rely on skills listed without a project, coursework, or work example. These are self-reported, not verified.','notice unknown'));
    if(breakdown.missing_required.length)explanation.append(make('p','Required skills to review: '+breakdown.missing_required.join(' · '),'notice'));
    explanation.append(make('p','Eligibility checks are separate from the skill score. Missing profile information remains unknown; the parser may miss requirements.','notice'));
    node.append(explanation);
  }
  const summary=result.qualification_summary,stats=make('div',undefined,'qualification-stats');
  for(const [count,label] of [[summary.matched,'Matched checks'],[summary.conflicts,'Possible conflicts'],[summary.unclear,'Need clarification']]){const item=make('div');item.append(make('strong',count),document.createTextNode(label));stats.append(item)}node.append(stats);
  const skills=section('Skills & supporting evidence ('+result.checks.length+')');
  if(!result.checks.length)skills.append(make('p','No supported skill requirements recognized. Check the employer description.','notice muted'));
  for(const check of result.checks){const row=make('div',undefined,'check');row.append(make('strong',check.skills.join(' or ')+' · '+check.kind),make('div',check.status==='supported'?'Supported by your profile':'No profile evidence found',check.status==='supported'?'badge':'unknown'),make('p','Employer: '+check.quote,'quote'));for(const evidence of check.evidence)row.append(make('p','Your profile · '+evidence.skill+': '+evidence.text));skills.append(row)}
  skills.open=true;
  const qualifications=section('Education, eligibility & availability');qualifications.open=true;
  for(const check of result.eligibility){const row=make('div',undefined,'check'),label={matches:'Matched',conflict:'Possible conflict',unknown:'Needs clarification'}[check.status]||check.status;row.append(make('strong',check.criterion+' · '+label,check.status==='conflict'?'conflict':check.status==='unknown'?'unknown':''),make('p',(check.kind==='unspecified'?'Check: ':'Employer: ')+check.quote,'quote'));if(check.evidence)row.append(make('p','Your profile: '+check.evidence));row.append(make('p',check.explanation,'meta'));qualifications.append(row)}
  const next=section('Your next steps'),list=make('ul',undefined,'next-steps');for(const text of result.next_steps)list.append(make('li',text));next.append(list);
  node.append(skills,qualifications,next,make('p','Skill coverage measures supported skill groups, not your eligibility or likelihood of being hired.','summary-note'));
}

let detailsVersion=0,detailsController=null;
async function showDetails(job){
  const version=++detailsVersion,generation=authGeneration;detailsController?.abort();detailsController=new AbortController();
  renderDetails(job);
  if(!job.description_deferred)return;
  try{
    const response=await fetch('/api/careers/opportunities/'+encodeURIComponent(job.id)+'/details',{method:'POST',headers:{'Content-Type':'application/json'},signal:detailsController.signal,body:JSON.stringify({profile:accountUser?savedProfile:{}})});
    const data=await response.json();if(!response.ok)throw new Error(apiError(data,'Could not load full opportunity details.'));
    if(version!==detailsVersion||generation!==authGeneration||!dialog.open)return;
    Object.assign(job,data.job);renderDetails(job);
  }catch(error){if(error.name==='AbortError'||version!==detailsVersion||generation!==authGeneration||!dialog.open)return;const notice=$('details-loading');if(notice){notice.textContent=error.message;const retry=make('button','Retry details','secondary');retry.type='button';retry.onclick=()=>showDetails(job);notice.append(retry)}}
}
dialog.addEventListener('close',()=>{detailsVersion++;detailsController?.abort()});
document.addEventListener('workbee:account-changed',()=>{if(dialog.open)dialog.close()});
function renderDetails(job) {

  const container=$('dialog-content'),header=make('div',undefined,'dialog-header'),heading=make('div',undefined,'dialog-heading');
  heading.append(make('div',job.company,'company-name'));const title=make('h2',job.title);title.id='opportunity-title';heading.append(title);
  const close=make('button','×','close-dialog');close.type='button';close.setAttribute('aria-label','Close opportunity details');close.onclick=()=>dialog.close();header.append(logo(job),heading,close);
  const body=make('div',undefined,'dialog-body');body.append(availabilityBox(job,true));body.append(tags(job),make('p',(job.locations||[]).join(' · ')||job.location||'Location not specified','muted'));
  const activeDetailProfile=accountUser?savedProfile:profile();
  const realityBadges=eligibilityBadges(job,activeDetailProfile);
  if(realityBadges.length){
    const realityBox=make('div',undefined,'reality-check-box');
    realityBox.append(make('h4','Eligibility & Work Authorization Reality Check'));
    const badgeList=make('div',undefined,'reality-badges');
    for(const b of realityBadges){
      const item=make('div',undefined,'reality-badge-item '+b.status);
      item.append(make('strong',b.label),make('span',b.detail||''));
      badgeList.append(item);
    }
    realityBox.append(badgeList);
    body.append(realityBox);
  }
  const actions=make('div',undefined,'actions'),instantDetail=make('button','Instant Apply','instant-apply-btn');instantDetail.type='button';instantDetail.prepend(icon('bolt',12));instantDetail.onclick=()=>{dialog.close();showInstantApply(job)};actions.append(instantDetail);const apply=applicationLink(job,'Open employer application ↗');actions.setAttribute('data-application-actions','');if(apply)actions.append(apply);const prepDetail=make('button','Prep with Bee','secondary');prepDetail.type='button';prepDetail.prepend(icon('bolt',12));prepDetail.onclick=()=>{dialog.close();showPrepPack(job)};actions.append(prepDetail);const practiceDetail=make('button','Practice with Bee','secondary bee-interview-btn');practiceDetail.type='button';practiceDetail.onclick=()=>{dialog.close();showMockInterview(job)};actions.append(practiceDetail);body.append(actions);
  if(job.listing_status==='community_listed')body.append(make('p','Community-listed opportunity. Confirm that applications are open on the employer website.','notice unknown'));
  const references=[...(job.source_references||[]),...(job.source_url?[{url:job.source_url,label:job.attribution||'Source list'}]:[])];for(const reference of references){try{if(new URL(reference.url).protocol==='https:'){const link=make('a',reference.label,'notice');link.href=reference.url;link.target='_blank';link.rel='noopener noreferrer';body.append(link)}}catch{}}
  if(job.student_audience?.evidence?.length){const audience=section('Class-year wording in the posting');audience.open=true;for(const quote of job.student_audience.evidence)audience.append(make('p',quote,'quote'));audience.append(make('p','A class-year mention is not a complete eligibility decision. Review the full requirements.','notice'));body.append(audience)}
  if(job.facts?.pay_quote)body.append(make('p','Pay wording: '+job.facts.pay_quote,'quote'));
  if(job.facts?.commitments?.length)body.append(make('p','Commitment wording: '+job.facts.commitments.map(v=>v.replaceAll('_',' ')).join(' / '),'notice'));
  const deadline=job.deadline_info;if(deadline){body.append(make('p',deadline.date?'Application deadline: '+deadline.date+' · '+deadline.timezone_note:'Application deadline not provided; check the employer posting.','notice'));if(deadline.quote)body.append(make('p',deadline.quote,'quote'))}
  if(job.description_deferred){const loading=make('p','Loading full description and source evidence…','notice');loading.id='details-loading';loading.setAttribute('role','status');body.append(loading);container.replaceChildren(header,body);if(!dialog.open)dialog.showModal();return}
  const comparison=make('div');renderMatchDetails(comparison,job.match);body.append(comparison);
  const manual=make('div',undefined,'manual-comparison');manual.append(make('h3',job.description?'Compare an updated employer description':'Compare the employer’s requirements'),make('p','Paste the requirements from the employer posting. We’ll compare them with your current profile. This text is used for this comparison only.'));
  const input=make('textarea');input.maxLength=100000;input.minLength=20;input.placeholder='Paste the actual qualifications, skills, and eligibility requirements…';input.setAttribute('aria-label','Employer requirements for comparison');
  const compare=make('button','Compare with my profile');compare.type='button';const message=make('p','','notice');message.setAttribute('role','status');
  compare.onclick=async()=>{
    compare.disabled=true;message.className='notice';message.textContent='Comparing requirements…';
    try{const current=checkedProfile();if(!current.skills.length&&!current.major&&!current.degree_level)throw new Error('Add skills or education to your profile first.');if(input.value.trim().length<20)throw new Error('Paste at least 20 characters of actual employer requirements.');const response=await fetch('/api/careers/match',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({profile:current,description:input.value.trim(),location:job.location||''})});const result=await response.json();if(!response.ok)throw new Error(apiError(result));renderMatchDetails(comparison,result);message.textContent='Compared with the requirements you supplied and your current profile. The original source listing is unchanged.';comparison.scrollIntoView({behavior:'smooth',block:'start'})}
    catch(error){message.textContent=error.message;message.className='notice error'}finally{compare.disabled=false}
  };
  manual.append(input,compare,message);body.append(manual);
  const description=section('Full employer description');description.append(make('p',job.description||'The source does not supply a full description. Open the employer posting and paste its requirements above for a comparison.','description'));body.append(description);
  container.replaceChildren(header,body);if(!dialog.open)dialog.showModal();
}

dialog.addEventListener('click',event=>{if(event.target===dialog){const rect=dialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)dialog.close()}});

const prepDialog=$('prep-dialog');
if(prepDialog){
  prepDialog.addEventListener('click',event=>{if(event.target===prepDialog){const rect=prepDialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)prepDialog.close()}});
}

const interviewDialog=$('interview-dialog');
if(interviewDialog){
  interviewDialog.addEventListener('click',event=>{if(event.target===interviewDialog){const rect=interviewDialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)interviewDialog.close()}});
}

const instantApplyDialog=$('instant-apply-dialog');
if(instantApplyDialog){
  instantApplyDialog.addEventListener('click',event=>{if(event.target===instantApplyDialog){const rect=instantApplyDialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)instantApplyDialog.close()}});
}

const sandboxDialog=$('sandbox-dialog');
if(sandboxDialog){
  sandboxDialog.addEventListener('click',event=>{if(event.target===sandboxDialog){const rect=sandboxDialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)sandboxDialog.close()}});
}

const practiceDropdownBtn=$('practice-dropdown-btn');
const practiceMenu=$('practice-menu');
const practiceContainer=$('practice-dropdown-container');
if(practiceDropdownBtn&&practiceMenu){
  practiceDropdownBtn.onclick=e=>{
    e.stopPropagation();
    const isHidden=practiceMenu.classList.contains('hidden');
    practiceMenu.classList.toggle('hidden',!isHidden);
    practiceContainer?.classList.toggle('open',isHidden);
    practiceDropdownBtn.setAttribute('aria-expanded',String(isHidden));
  };
  document.addEventListener('click',e=>{
    if(!practiceContainer?.contains(e.target)){
      practiceMenu.classList.add('hidden');
      practiceContainer?.classList.remove('open');
      practiceDropdownBtn.setAttribute('aria-expanded','false');
    }
  });
}

function getCustomizedPracticeJob(overrides={}){
  const indField=overrides.career_field||overrides.field||$('practice-industry')?.value||'software';
  const rTitle=overrides.title||overrides.role||$('practice-role-title')?.value||'Software Engineering Intern';
  const comp=overrides.company||$('practice-company-name')?.value||'Stripe';
  const stage=overrides.stage||$('practice-stage-level')?.value||'intern';
  return {
    id:'custom-'+indField,
    title:rTitle.trim()||'Software Engineering Intern',
    company:comp.trim()||'Target Employer',
    career_field:indField,
    stage:stage,
    initial_question:overrides.initial_question||overrides.prompt||null,
    competency:overrides.competency||null,
    requirements:[indField,'Communication','Problem solving','Domain knowledge']
  };
}

practiceMenu?.querySelectorAll('.nav-menu-item').forEach(link=>{
  link.addEventListener('click',()=>{
    practiceMenu.classList.add('hidden');
    practiceContainer?.classList.remove('open');
    practiceDropdownBtn?.setAttribute('aria-expanded','false');
  });
});

function setupPracticeCustomizer(){
  const indContainer=$('industry-pills');
  const hiddenInd=$('practice-industry');
  const roleInput=$('practice-role-title');
  const compInput=$('practice-company-name');
  const stageContainer=$('stage-pills');
  const hiddenStage=$('practice-stage-level');

  const INDUSTRY_DEFAULTS={
    software:{role:'Software Engineering Intern',company:'Stripe'},
    data:{role:'Machine Learning & AI Intern',company:'Databricks'},
    product:{role:'Associate Product Manager Intern',company:'Figma'},
    finance:{role:'Quantitative Research Analyst Intern',company:'Citadel'},
    health:{role:'Clinical Data & Biotech Intern',company:'Pfizer'},
    business:{role:'Strategy & Management Consulting Associate',company:'McKinsey'},
    hardware:{role:'Robotics & Hardware Systems Intern',company:'SpaceX'}
  };

  if(indContainer&&hiddenInd){
    indContainer.querySelectorAll('.industry-pill').forEach(btn=>{
      btn.onclick=()=>{
        indContainer.querySelectorAll('.industry-pill').forEach(b=>b.classList.remove('active'));
        btn.classList.add('active');
        const field=btn.dataset.field||'software';
        hiddenInd.value=field;
        const defaults=INDUSTRY_DEFAULTS[field];
        if(defaults&&roleInput&&compInput){
          roleInput.value=defaults.role;
          compInput.value=defaults.company;
        }
      };
    });
  }

  if(stageContainer&&hiddenStage){
    stageContainer.querySelectorAll('.stage-pill').forEach(btn=>{
      btn.onclick=()=>{
        stageContainer.querySelectorAll('.stage-pill').forEach(b=>b.classList.remove('active'));
        btn.classList.add('active');
        hiddenStage.value=btn.dataset.stage||'intern';
      };
    });
  }

  const launchInterviewBtn=$('launch-custom-interview');
  if(launchInterviewBtn){
    launchInterviewBtn.onclick=()=>{
      const initialQ=window._currentPracticeScenario?.prompt||null;
      const comp=window._currentPracticeScenario?.competency||null;
      showMockInterview(getCustomizedPracticeJob({initial_question:initialQ,competency:comp}));
    };
  }

  const launchSandboxBtn=$('launch-custom-sandbox');
  if(launchSandboxBtn){
    launchSandboxBtn.onclick=()=>{
      const field=hiddenInd?.value||'software';
      const track=(field==='data'||field==='finance')?'sql':'algo';
      showSandbox(track);
    };
  }

  const launchPrepBtn=$('launch-custom-prep');
  if(launchPrepBtn){
    launchPrepBtn.onclick=()=>{
      showPrepPack(getCustomizedPracticeJob());
    };
  }
}
setupPracticeCustomizer();

async function hydratePipelineSelector(rowId,selectId,onSelect){
  const row=document.getElementById(rowId),sel=document.getElementById(selectId);
  if(!row||!sel)return;
  try{
    const res=await fetch('/api/account/applications');
    if(!res.ok)return;
    const data=await res.json();
    const items=(data.items||[]).filter(i=>i&&i.title);
    if(!items.length)return;
    sel.replaceChildren();
    const defOpt=make('option','Select a saved opportunity from your pipeline…');
    defOpt.value='';
    sel.append(defOpt);
    items.forEach((item,idx)=>{
      const opt=make('option',`${item.company||'Employer'} — ${item.title} (${item.status||'saved'})`);
      opt.value=String(idx);
      sel.append(opt);
    });
    row.classList.remove('hidden');
    sel.onchange=()=>{
      if(sel.value==='')return;
      const chosen=items[Number(sel.value)];
      if(chosen)onSelect(chosen);
    };
  }catch(_){}
}

async function hydratePracticeHistory(panelId,listId,filterKind){
  const panel=document.getElementById(panelId),list=document.getElementById(listId);
  if(!panel||!list)return;
  try{
    const res=await fetch('/api/account/practice-history');
    if(!res.ok)return;
    const data=await res.json();
    const items=(data.items||[]).filter(i=>!filterKind||i.kind===filterKind);
    if(!items.length)return;
    list.replaceChildren();
    items.slice(0,8).forEach(item=>{
      const row=make('div',undefined,'notice');
      row.style.display='flex';
      row.style.justifyContent='space-between';
      row.style.alignItems='center';
      row.style.marginTop='.5rem';
      const left=make('div');
      left.append(make('strong',`${item.company||'Employer'} — ${item.title||'Role'}`));
      const metaParts=[];
      if(item.industry)metaParts.push(item.industry);
      if(item.created_at)metaParts.push(relativeTime(item.created_at));
      if(metaParts.length)left.append(make('small',' · '+metaParts.join(' · '),'muted'));
      row.append(left);
      if(typeof item.score==='number'){
        const badge=make('span',`${item.score}%`,'prep-badge '+(item.score>=70?'pass':''));
        row.append(badge);
      }
      if(item.id){
        const delH=make('button','Delete','secondary text-danger');
        delH.type='button';
        delH.style.marginLeft='8px';
        delH.style.padding='3px 8px';
        delH.style.fontSize='11px';
        delH.onclick=async()=>{
          delH.disabled=true;
          try{
            const r=await fetch('/api/account/practice-history/'+encodeURIComponent(item.id),{method:'DELETE'});
            if(r.ok)row.remove();
          }catch(_){}
          finally{delH.disabled=false;}
        };
        row.append(delH);
      }
      list.append(row);
    });
    panel.classList.remove('hidden');
  }catch(_){}
}

if(isPracticePage){
  hydratePracticeHistory('practice-history-panel','practice-history-list','interview');
  hydratePipelineSelector('practice-pipeline-row','practice-pipeline-select',item=>{
    const roleEl=$('practice-role-title'),compEl=$('practice-company-name');
    if(roleEl&&item.title)roleEl.value=item.title;
    if(compEl&&item.company)compEl.value=item.company;
  });
  const searchParams=new URLSearchParams(window.location.search);
  const requestedMode=searchParams.get('mode');
  const promptParam=searchParams.get('prompt')||searchParams.get('question');
  const competencyParam=searchParams.get('competency');
  const roleParam=searchParams.get('role');
  const companyParam=searchParams.get('company');
  const fieldParam=searchParams.get('field')||searchParams.get('career_field');

  if(fieldParam){
    const pill=document.querySelector(`.industry-pill[data-field="${fieldParam}"]`);
    if(pill)pill.click();
  }
  if(roleParam&&$('practice-role-title'))$('practice-role-title').value=roleParam;
  if(companyParam&&$('practice-company-name'))$('practice-company-name').value=companyParam;

  if(promptParam){
    window._currentPracticeScenario={prompt:promptParam,competency:competencyParam};
    const banner=$('practice-scenario-banner');
    const bText=$('scenario-banner-text');
    const bBadge=$('scenario-banner-badge');
    if(banner&&bText){
      bText.textContent=promptParam;
      if(bBadge&&competencyParam)bBadge.textContent='STAR Scenario · '+competencyParam.replace(/[-_]/g,' ').toUpperCase();
      banner.classList.remove('hidden');
    }
    const clearBtn=$('scenario-clear-btn');
    if(clearBtn){
      clearBtn.onclick=()=>{
        window._currentPracticeScenario=null;
        banner?.classList.add('hidden');
        window.history.replaceState({},'',window.location.pathname);
      };
    }
  }

  if(promptParam||requestedMode==='interview'){
    setTimeout(()=>showMockInterview(getCustomizedPracticeJob({
      initial_question:promptParam||null,
      competency:competencyParam||null
    })),150);
  }else if(requestedMode==='sandbox'){
    setTimeout(()=>showSandbox('sql'),100);
  }else if(requestedMode==='prep'){
    setTimeout(()=>showPrepPack(getCustomizedPracticeJob()),100);
  }
}

const globalPracticeBtn=$('global-practice-btn');
if(globalPracticeBtn){
  globalPracticeBtn.onclick=()=>{
    const target=visibleJobs[0]||{id:'general-prep',title:'Internship Candidate',company:'workBee Partner',career_field:'engineering'};
    showMockInterview(target);
  };
}

const sourcesDialog=$('sources-dialog');
if(sourcesDialog){
  sourcesDialog.addEventListener('click',event=>{if(event.target===sourcesDialog){const rect=sourcesDialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)sourcesDialog.close()}});
}
if($('open-sources-dialog')&&sourcesDialog)$('open-sources-dialog').onclick=async()=>{
  sourcesDialog.showModal();
  const sumEl=document.getElementById('sources-health-summary');
  const sourcesEl=document.getElementById('sources');
  if(!sumEl)return;
  try{
    const res=await fetch('/api/careers/sources/health');
    if(!res.ok)return;
    const data=await res.json();
    const s=data.summary||{};
    sumEl.textContent=`Feed health (${data.total||0} configured): ${s.healthy||0} healthy, ${s.stale||0} stale, ${s.failing||0} failing, ${s.uninitialized||0} uninitialized.`;
    sumEl.classList.remove('hidden');
    if(sourcesEl&&Array.isArray(data.sources)&&data.sources.length){
      const list=make('div');
      list.style.marginTop='.75rem';
      data.sources.slice(0,30).forEach(src=>{
        const row=make('div',undefined,'notice');
        row.style.display='flex';
        row.style.justifyContent='space-between';
        row.style.alignItems='center';
        row.style.marginTop='.35rem';
        const left=make('div');
        left.append(make('strong',`${src.company} (${src.source})`));
        if(src.error)left.append(make('small',' · '+src.error,'muted'));
        else if(src.open_count)left.append(make('small',` · ${src.open_count} open`,'muted'));
        const badge=make('span',src.status,'prep-badge '+(src.status==='healthy'?'pass':''));
        row.append(left,badge);
        list.append(row);
      });
      sourcesEl.replaceChildren(list);
    }
  }catch(_){}
};
if($('close-sources-dialog')&&sourcesDialog)$('close-sources-dialog').onclick=()=>sourcesDialog.close();

const subscribeForm=$('subscribe-form');
if(subscribeForm){
  const savedSub=localStorage.getItem('workbee.subscriber.email');
  if(savedSub&&$('subscribe-status'))$('subscribe-status').textContent='Subscribed as '+savedSub;
  subscribeForm.onsubmit=async event=>{
    event.preventDefault();
    const email=$('subscribe-email')?.value?.trim();
    if(!email)return;
    const btn=$('subscribe-btn'),status=$('subscribe-status');
    if(btn)btn.disabled=true;
    if(status){status.className='notice';status.textContent='Subscribing for weekly drop alerts…';}
    try{
      const response=await fetch('/api/careers/subscribe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,target_term:'summer-2027'})});
      const data=await response.json();
      if(!response.ok)throw new Error(apiError(data,'Could not subscribe.'));
      localStorage.setItem('workbee.subscriber.email',email);
      if(status){status.className='notice success';status.textContent='✓ '+(data.message||'Subscribed! You will receive weekly drop alerts.');}
      if($('subscribe-email'))$('subscribe-email').value='';
    }catch(error){
      if(status){status.className='notice error';status.textContent=error.message||'Could not complete subscription.';}
    }finally{if(btn)btn.disabled=false}
  };
}

const SANDBOX_CHALLENGES = [
  {
    id: 'sql-compensation',
    track: 'sql',
    trackLabel: 'SQL Querying',
    title: 'Department Compensation Analytics',
    company: 'Stripe & Databricks',
    difficulty: 'Medium',
    desc: 'Write a SQL query that returns each department name, total headcount, and the average salary rounded to 2 decimal places. Order the results by average salary descending.',
    schema: 'employees (id INT, name VARCHAR, department_id INT, salary NUMERIC)\ndepartments (id INT, department_name VARCHAR)',
    starterCode: '-- Write your SQL query below\nSELECT d.department_name,\n       COUNT(e.id) AS total_headcount,\n       ROUND(AVG(e.salary), 2) AS avg_salary\nFROM departments d\nJOIN employees e ON d.id = e.department_id\nGROUP BY d.department_name\nORDER BY avg_salary DESC;',
    hints: [
      'Hint 1: Use an INNER JOIN or LEFT JOIN between departments and employees on d.id = e.department_id.',
      'Hint 2: GROUP BY d.department_name and apply the aggregate functions COUNT() and AVG().',
      'Hint 3: Ensure ORDER BY avg_salary DESC is specified at the end of the query.'
    ],
    mockOutput: {
      columns: ['department_name', 'total_headcount', 'avg_salary'],
      rows: [
        ['Infrastructure Engineering', '8', '$172,500.00'],
        ['Machine Learning & AI', '6', '$168,200.00'],
        ['Product Design', '4', '$142,000.00'],
        ['Data Analytics', '5', '$138,500.00']
      ]
    }
  },
  {
    id: 'algo-ratelimiter',
    track: 'algo',
    trackLabel: 'Algorithms (Python)',
    title: 'Event Sliding-Window Rate Limiter',
    company: 'Figma & Robinhood',
    difficulty: 'Medium',
    desc: 'Implement a request throttling check that returns True if a user request is accepted within the limit of max_requests per window_seconds, and False otherwise.',
    schema: 'Input: user_id (str), timestamp (float), max_requests (int), window_seconds (float)\nOutput: bool',
    starterCode: 'from collections import deque\n\nuser_requests = {}\n\ndef is_request_allowed(user_id: str, timestamp: float, max_requests: int = 5, window_seconds: float = 60.0) -> bool:\n    # Maintain a sliding queue of timestamps per user\n    queue = user_requests.setdefault(user_id, deque())\n    while queue and timestamp - queue[0] >= window_seconds:\n        queue.popleft()\n    if len(queue) < max_requests:\n        queue.append(timestamp)\n        return True\n    return False',
    hints: [
      'Hint 1: Use a double-ended queue (deque) or list to track timestamps per user.',
      'Hint 2: Evict all timestamps where current_timestamp - ts >= window_seconds.',
      'Hint 3: If remaining events are fewer than max_requests, append and return True.'
    ],
    mockOutput: {
      columns: ['Test Case', 'Input', 'Expected', 'Result'],
      rows: [
        ['Test 1: Initial Burst', '5 rapid calls at t=0s', 'True', 'PASS ✓'],
        ['Test 2: Exceeded Rate', '6th call at t=5s', 'False', 'PASS ✓'],
        ['Test 3: Window Expiry', '7th call at t=65s', 'True', 'PASS ✓']
      ]
    }
  },
  {
    id: 'sql-retention',
    track: 'retention',
    trackLabel: 'SQL Analytics',
    title: 'Intern Cohort Return Offer Rate',
    company: 'Zoox & SpaceX',
    difficulty: 'Easy',
    desc: 'Write a SQL query to calculate the return offer conversion rate (%) for the Summer 2026 intern cohort by school.',
    schema: 'interns (id INT, name VARCHAR, school VARCHAR, cohort VARCHAR, received_offer BOOLEAN)',
    starterCode: 'SELECT school,\n       COUNT(*) AS total_interns,\n       ROUND(100.0 * SUM(CASE WHEN received_offer THEN 1 ELSE 0 END) / COUNT(*), 1) AS return_rate_pct\nFROM interns\nWHERE cohort = \'Summer 2026\'\nGROUP BY school\nHAVING COUNT(*) >= 2\nORDER BY return_rate_pct DESC;',
    hints: [
      'Hint 1: Filter on cohort = \'Summer 2026\' in the WHERE clause.',
      'Hint 2: Use SUM(CASE WHEN received_offer THEN 1 ELSE 0 END) to count successful return offers.'
    ],
    mockOutput: {
      columns: ['school', 'total_interns', 'return_rate_pct'],
      rows: [
        ['University of South Florida', '4', '100.0%'],
        ['Georgia Tech', '5', '80.0%'],
        ['UC Berkeley', '6', '83.3%']
      ]
    }
  },
  {
    id: 'sql-funnel',
    track: 'sql',
    trackLabel: 'SQL: Onboarding Funnel',
    title: 'Product Onboarding Funnel',
    company: 'Figma & Notion',
    difficulty: 'Easy',
    desc: 'Write a SQL query returning each funnel stage and distinct user count, ordered by users descending.',
    schema: 'funnel_events (id INT, user_id INT, stage VARCHAR)',
    starterCode: 'SELECT stage,\n       COUNT(DISTINCT user_id) AS users\nFROM funnel_events\nGROUP BY stage\nORDER BY users DESC;',
    hints: [
      'Hint 1: Use COUNT(DISTINCT user_id) to avoid double-counting repeat events.',
      'Hint 2: Group by stage and sort by users DESC.'
    ]
  },
  {
    id: 'algo-dedup',
    track: 'algo',
    trackLabel: 'Python: Log Event Deduplicator',
    title: 'Log Event Deduplicator',
    company: 'Databricks & Palantir',
    difficulty: 'Easy',
    desc: 'Implement deduplicate_events(events) to skip items without a non-empty event_id and keep only the first occurrence of each event_id in order.',
    schema: 'Input: list[dict] (each may have "event_id")\nOutput: list[dict]',
    starterCode: 'def deduplicate_events(events: list[dict]) -> list[dict]:\n    seen = set()\n    result = []\n    for ev in events:\n        eid = ev.get("event_id")\n        if not eid or eid in seen:\n            continue\n        seen.add(eid)\n        result.append(ev)\n    return result',
    hints: [
      'Hint 1: Maintain a set of seen event_ids.',
      'Hint 2: Skip any dict where ev.get("event_id") is missing or empty.'
    ]
  },
  {
    id: 'sql-clinical',
    track: 'sql',
    trackLabel: 'Healthcare SQL: Clinical Trial',
    title: 'Clinical Trial Cohort Completion',
    company: 'Mayo Clinic & Pfizer',
    difficulty: 'Easy',
    desc: 'Write a SQL query returning site_name, total_patients, and completion_pct rounded to 1 decimal place, ordered by completion_pct DESC then site_name ASC.',
    schema: 'trial_enrollments (id INT, site_name TEXT, completed INT)',
    starterCode: 'SELECT site_name,\n       COUNT(*) AS total_patients,\n       ROUND(100.0 * SUM(completed) / COUNT(*), 1) AS completion_pct\nFROM trial_enrollments\nGROUP BY site_name\nORDER BY completion_pct DESC, site_name ASC;',
    hints: [
      'Hint 1: SUM(completed) counts completed patients since completed is 0 or 1.',
      'Hint 2: Multiply by 100.0 before dividing by COUNT(*) to avoid integer division.'
    ]
  },
  {
    id: 'algo-sharpe',
    track: 'algo',
    trackLabel: 'Finance Python: Sharpe Ratio',
    title: 'Portfolio Sharpe Ratio',
    company: 'Robinhood & Citadel',
    difficulty: 'Medium',
    desc: 'Implement sharpe_ratio(returns, risk_free=0.0) computing (mean(returns) - risk_free) / population_std(returns) rounded to 2 decimals. Return 0.0 for empty or zero-volatility returns.',
    schema: 'Input: returns (list[float]), risk_free (float = 0.0)\nOutput: float',
    starterCode: 'import math\n\ndef sharpe_ratio(returns: list[float], risk_free: float = 0.0) -> float:\n    if not returns:\n        return 0.0\n    mean = sum(returns) / len(returns)\n    var = sum((r - mean) ** 2 for r in returns) / len(returns)\n    std = math.sqrt(var)\n    if std < 1e-12:\n        return 0.0\n    return round((mean - risk_free) / std, 2)',
    hints: [
      'Hint 1: Guard against empty lists and zero standard deviation.',
      'Hint 2: Use population standard deviation: sqrt(sum((r - mean)**2) / n).'
    ]
  }
];

async function executeSandboxChallenge(challengeId,code){
  const res=await fetch('/api/careers/sandbox/run',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({challenge_id:challengeId,code})
  });
  const data=await res.json();
  if(!res.ok)throw new Error(data.detail||'Sandbox execution failed.');
  return data;
}

function renderSandboxResultTable(container,result){
  if(result.error){
    const errP=make('p',result.error,'notice');
    errP.style.borderColor='#DC2626';
    errP.style.background='#FEF2F2';
    errP.style.color='#991B1B';
    container.append(errP);
    return;
  }
  if(result.message){
    const msgP=make('p',result.message,'muted');
    msgP.style.margin='.4rem 0 .6rem';
    container.append(msgP);
  }
  if(result.columns?.length){
    const table=make('table',undefined,'sandbox-result-table');
    const thead=make('thead'),thr=make('tr');
    result.columns.forEach(col=>thr.append(make('th',col)));
    thead.append(thr);table.append(thead);
    const tbody=make('tbody');
    (result.rows||[]).forEach(r=>{
      const tr=make('tr');
      r.forEach(val=>tr.append(make('td',val)));
      tbody.append(tr);
    });
    table.append(tbody);
    container.append(table);
  }
}

function showSandbox(initialTrack='sql'){
  const dlg=$('sandbox-dialog'),content=$('sandbox-content');
  if(!dlg||!content)return;
  dlg.showModal();
  content.replaceChildren();

  const hdr=make('div',undefined,'sandbox-header');
  const hLeft=make('div');
  const htitle=make('h2','Technical & SQL Sandbox with Bee');htitle.id='sandbox-dialog-title';
  const hdesc=make('p','Practice real employer screening challenges with instant evaluation & Bee hints','muted');
  hLeft.append(htitle,hdesc);
  const closeBtn=make('button','×','sandbox-close-btn');closeBtn.type='button';closeBtn.setAttribute('aria-label','Close sandbox');closeBtn.onclick=()=>dlg.close();
  hdr.append(hLeft,closeBtn);
  content.append(hdr);

  const body=make('div',undefined,'sandbox-body');
  content.append(body);

  let currentIdx=0;
  if(initialTrack==='algo')currentIdx=1;
  else if(initialTrack==='retention')currentIdx=2;

  let hintIdx=0;

  function render(){
    body.replaceChildren();
    const current=SANDBOX_CHALLENGES[currentIdx];

    const trackBar=make('div',undefined,'sandbox-tracks');
    SANDBOX_CHALLENGES.forEach((c,idx)=>{
      const tbtn=make('button',c.trackLabel,'sandbox-track-btn'+(idx===currentIdx?' active':''));
      tbtn.type='button';
      tbtn.onclick=()=>{currentIdx=idx;hintIdx=0;render();};
      trackBar.append(tbtn);
    });
    body.append(trackBar);

    const pCard=make('div',undefined,'sandbox-problem-card');
    const pHeader=make('div',undefined,'sandbox-problem-header');
    const pTitle=make('h3',current.title,'sandbox-problem-title');
    const badges=make('div',undefined,'sandbox-badges');
    const diffBadge=make('span',current.difficulty,'sandbox-badge '+(current.difficulty.toLowerCase()));
    const compBadge=make('span','Asked by '+current.company,'sandbox-badge company');
    badges.append(diffBadge,compBadge);
    pHeader.append(pTitle,badges);

    const descP=make('p',current.desc,'sandbox-task-desc');
    const schemaBox=make('pre',current.schema,'sandbox-schema-box');
    pCard.append(pHeader,descP,schemaBox);
    body.append(pCard);

    const edBox=make('div',undefined,'sandbox-editor-box');
    const edBar=make('div',undefined,'sandbox-editor-bar');
    edBar.append(make('span','Editor ('+current.trackLabel+')'));
    const resetBtn=make('button','Reset to template','text-button');
    resetBtn.type='button';
    edBar.append(resetBtn);

    const textarea=make('textarea',undefined,'sandbox-textarea');
    textarea.value=current.starterCode;
    textarea.setAttribute('aria-label','Code and Query Editor');
    resetBtn.onclick=()=>{textarea.value=current.starterCode;};
    edBox.append(edBar,textarea);
    body.append(edBox);

    const actBar=make('div',undefined,'sandbox-actions-bar');
    const btnGroup=make('div',undefined,'sandbox-btn-group');
    const runBtn=make('button','Run & Verify','sandbox-run-btn');
    runBtn.type='button';
    runBtn.prepend(icon('bolt',12));

    const hintBtn=make('button','Ask Bee for Hint','sandbox-hint-btn');
    hintBtn.type='button';
    btnGroup.append(runBtn,hintBtn);
    actBar.append(btnGroup);
    body.append(actBar);

    const hintArea=make('div');
    body.append(hintArea);

    hintBtn.onclick=()=>{
      if(hintIdx<current.hints.length){
        const hMsg=make('p','🐝 Bee Coach: '+current.hints[hintIdx],'notice');
        hMsg.style.borderColor='#B88A35';
        hMsg.style.background='#fef3c7';
        hMsg.style.color='#92400e';
        hintArea.append(hMsg);
        hintIdx++;
        if(hintIdx>=current.hints.length)hintBtn.disabled=true;
      }
    };

    const consoleBox=make('div',undefined,'sandbox-console');
    const conHeader=make('div',undefined,'sandbox-console-header');
    conHeader.append(make('span','Verification Output'));
    consoleBox.append(conHeader);

    runBtn.onclick=async()=>{
      runBtn.disabled=true;
      runBtn.textContent='Evaluating…';
      try{
        const result=await executeSandboxChallenge(current.id,textarea.value);
        consoleBox.replaceChildren();
        const head=make('div',undefined,'sandbox-console-header');
        head.append(make('span','Verification Output'));
        const badge=make('span',result.passed?'All Test Cases Passed':'Output Differs / Error','sandbox-result-badge '+(result.passed?'pass':'fail'));
        if(!result.passed){badge.style.background='#FEE2E2';badge.style.color='#991B1B';}
        head.append(badge);
        consoleBox.append(head);
        renderSandboxResultTable(consoleBox,result);
      }catch(err){
        consoleBox.replaceChildren();
        const head=make('div',undefined,'sandbox-console-header');
        head.append(make('span','Verification Output'));
        consoleBox.append(head);
        renderSandboxResultTable(consoleBox,{error:err.message});
      }finally{
        runBtn.disabled=false;
        runBtn.textContent='Run & Verify';
        runBtn.prepend(icon('bolt',12));
      }
    };

    body.append(consoleBox);
  }

  render();
}

function setupSandboxPage(){
  const tracksEl=$('page-sandbox-tracks');
  if(!tracksEl)return;
  hydratePracticeHistory('sandbox-history-panel','sandbox-history-list','sandbox');
  let activeTrackIdx=0;
  let currentHints=0;

  const titleEl=$('page-problem-title');
  const diffEl=$('page-problem-diff');
  const compEl=$('page-problem-company');
  const descEl=$('page-problem-desc');
  const schemaEl=$('page-problem-schema');
  const editorEl=$('page-sandbox-editor');
  const langBadge=$('page-editor-lang');
  const hintBox=$('page-sandbox-hint-box');
  const hintCount=$('page-hint-count');
  const consoleBadge=$('page-console-badge');
  const consoleOutput=$('page-console-output');

  function renderTrack(idx){
    activeTrackIdx=idx;
    currentHints=0;
    const c=SANDBOX_CHALLENGES[idx];
    if(!c)return;

    tracksEl.querySelectorAll('.sandbox-track-btn').forEach((b,i)=>{
      b.classList.toggle('active',i===idx);
    });

    if(titleEl)titleEl.textContent=c.title;
    if(diffEl){
      diffEl.textContent=c.difficulty;
      diffEl.className='sandbox-badge '+(c.difficulty.toLowerCase());
    }
    if(compEl)compEl.textContent='Asked by '+c.company;
    if(descEl)descEl.textContent=c.desc;
    if(schemaEl)schemaEl.textContent=c.schema;
    if(editorEl)editorEl.value=c.starterCode;
    if(langBadge)langBadge.textContent=c.track==='algo'?'Python':'SQL';

    if(hintBox){
      hintBox.classList.add('hidden');
      hintBox.replaceChildren();
    }
    if(hintCount)hintCount.textContent='0/'+c.hints.length;
    if(consoleBadge)consoleBadge.classList.add('hidden');
    if(consoleOutput)consoleOutput.replaceChildren(make('p','Click "Run & Evaluate Solution" to verify against test fixtures.','muted'));
  }

  tracksEl.querySelectorAll('.sandbox-track-btn').forEach((btn,idx)=>{
    btn.onclick=()=>renderTrack(idx);
  });

  const runBtn=$('page-sandbox-run');
  if(runBtn){
    runBtn.onclick=async()=>{
      const c=SANDBOX_CHALLENGES[activeTrackIdx];
      if(!c)return;
      runBtn.disabled=true;
      if(consoleBadge){
        consoleBadge.classList.remove('hidden');
        consoleBadge.textContent='RUNNING…';
        consoleBadge.className='sandbox-result-badge';
      }
      try{
        const result=await executeSandboxChallenge(c.id,editorEl?editorEl.value:'');
        if(consoleBadge){
          consoleBadge.classList.remove('hidden');
          if(result.passed){
            consoleBadge.textContent='PASS';
            consoleBadge.className='sandbox-result-badge pass';
            consoleBadge.style.background='';
            consoleBadge.style.color='';
          }else{
            consoleBadge.textContent='FAIL';
            consoleBadge.className='sandbox-result-badge fail';
            consoleBadge.style.background='#FEE2E2';
            consoleBadge.style.color='#991B1B';
          }
        }
        if(consoleOutput){
          consoleOutput.replaceChildren();
          renderSandboxResultTable(consoleOutput,result);
        }
        hydratePracticeHistory('sandbox-history-panel','sandbox-history-list','sandbox');
      }catch(err){
        if(consoleBadge){
          consoleBadge.classList.remove('hidden');
          consoleBadge.textContent='ERROR';
          consoleBadge.className='sandbox-result-badge fail';
        }
        if(consoleOutput){
          consoleOutput.replaceChildren();
          renderSandboxResultTable(consoleOutput,{error:err.message});
        }
      }finally{
        runBtn.disabled=false;
      }
    };
  }

  const hintBtn=$('page-sandbox-hint-btn');
  if(hintBtn){
    hintBtn.onclick=()=>{
      const c=SANDBOX_CHALLENGES[activeTrackIdx];
      if(!c)return;
      if(currentHints<c.hints.length){
        const hintText=c.hints[currentHints];
        currentHints++;
        if(hintBox){
          hintBox.classList.remove('hidden');
          const p=make('p',hintText,'sandbox-hint-item');
          p.style.padding='.5rem .75rem';
          p.style.background='#FEF3C7';
          p.style.color='#92400E';
          p.style.borderRadius='8px';
          p.style.fontSize='.85rem';
          p.style.marginTop='.4rem';
          hintBox.append(p);
        }
        if(hintCount)hintCount.textContent=currentHints+'/'+c.hints.length;
      }
    };
  }

  const resetBtn=$('page-sandbox-reset');
  if(resetBtn){
    resetBtn.onclick=()=>{
      const c=SANDBOX_CHALLENGES[activeTrackIdx];
      if(c&&editorEl)editorEl.value=c.starterCode;
    };
  }

  renderTrack(0);
}

function setupPrepPage(){
  const genBtn=$('prep-generate-btn');
  if(!genBtn)return;

  hydratePipelineSelector('prep-pipeline-row','prep-pipeline-select',item=>{
    const roleEl=$('prep-role-input'),compEl=$('prep-company-input'),descEl=$('prep-desc-input');
    if(roleEl&&item.title)roleEl.value=item.title;
    if(compEl&&item.company)compEl.value=item.company;
    if(descEl&&item.notes)descEl.value=item.notes;
  });
  hydratePracticeHistory('prep-history-panel','prep-history-list','prep');
  (async()=>{
    try{
      const res=await fetch('/api/account/session');
      if(!res.ok)return;
      const data=await res.json();
      const skills=data?.profile?.skills;
      const skillsEl=$('prep-skills-input');
      if(skillsEl&&Array.isArray(skills)&&skills.length){
        skillsEl.value=skills.map(s=>s.skill).filter(Boolean).join(', ');
      }
    }catch(_){}
  })();

  genBtn.onclick=async()=>{
    const role=($('prep-role-input')?.value||'Software Engineer').trim();
    const company=($('prep-company-input')?.value||'Target Company').trim();
    const desc=($('prep-desc-input')?.value||'').trim();
    const skillsStr=$('prep-skills-input')?.value||'';
    const userSkills=skillsStr.split(/[,\n]/).map(s=>s.trim()).filter(Boolean);

    genBtn.disabled=true;
    let pack=null;
    try{
      const res=await fetch('/api/bee/prep/custom',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({title:role,company,description:desc,skills:userSkills})
      });
      if(res.ok)pack=await res.json();
    }catch(_){}
    finally{genBtn.disabled=false;}

    const resultsDashboard=$('prep-results-dashboard');
    if(resultsDashboard)resultsDashboard.classList.remove('hidden');

    const fallbackKeywords=['Python','SQL','FastAPI','REST APIs','Docker','System Design','Git','Cloud Services','CI/CD','Data Pipelines'];
    const matched=pack?.matched_keywords?.length||pack?.missing_keywords?.length
      ? (pack.matched_keywords||[])
      : fallbackKeywords.filter(k=>userSkills.some(s=>s.toLowerCase().includes(k.toLowerCase())));
    const missing=pack?.matched_keywords?.length||pack?.missing_keywords?.length
      ? (pack.missing_keywords||[])
      : fallbackKeywords.filter(k=>!matched.includes(k));
    const scorePct=typeof pack?.match_score==='number'
      ? pack.match_score
      : Math.round((matched.length/Math.max(1,fallbackKeywords.length))*100);

    const scoreBadge=$('prep-score-badge');
    if(scoreBadge){
      scoreBadge.textContent=scorePct+'% Match';
      scoreBadge.className='prep-badge '+(scorePct>=70?'pass':'');
    }

    const kwView=$('prep-keywords-view');
    if(kwView){
      kwView.replaceChildren();
      matched.forEach(k=>{
        kwView.append(make('span','✓ '+k,'prep-kw-pill matched'));
      });
      missing.forEach(k=>{
        kwView.append(make('span','+ Missing: '+k,'prep-kw-pill missing'));
      });
    }

    const pointsList=$('prep-talking-points');
    if(pointsList){
      const strengths=pack?.ats_strategy?.strengths||[];
      const advice=pack?.ats_strategy?.gap_advice||[];
      if(strengths.length||advice.length){
        pointsList.replaceChildren(
          ...strengths.slice(0,2).map(s=>make('li',s)),
          ...advice.slice(0,2).map(a=>make('li',a))
        );
      }else{
        pointsList.replaceChildren(
          make('li','Highlight production experience with '+matched.slice(0,3).join(', ')+' and quantitative outcomes delivered.'),
          make('li','Proactively address how you are expanding knowledge in '+missing.slice(0,2).join(' and ')+' through real hands-on projects.'),
          make('li','Demonstrate familiarity with '+company+'\'s architecture and mission by framing your STAR examples around their core business challenges.')
        );
      }
    }

    const outreachText=$('prep-outreach-text');
    if(outreachText){
      if(pack?.outreach?.message){
        outreachText.textContent=(pack.outreach.subject?`Subject: ${pack.outreach.subject}\n\n`:'')+pack.outreach.message;
      }else{
        outreachText.textContent=
          'Hi [Team Lead / Engineering Manager],\n\n' +
          'I noticed your team at ' + company + ' is hiring for a ' + role + '. ' +
          'With hands-on background in ' + matched.slice(0,3).join(', ') + ', ' +
          'I recently built scalable backend systems that improved reliability by 25%. ' +
          'I admire ' + company + '\'s focus on high-scale infrastructure and would love to learn more about the team\'s upcoming roadmap.\n\n' +
          'Best regards,\n[Your Name]';
      }
    }

    const copyBtn=$('prep-copy-outreach-btn');
    if(copyBtn){
      copyBtn.onclick=async()=>{
        try{
          await navigator.clipboard.writeText(outreachText?.textContent||'');
          copyBtn.textContent='Copied!';
          setTimeout(()=>copyBtn.textContent='Copy message',2000);
        }catch{}
      };
    }
    const bulletsEl=$('prep-resume-bullets');
    const finalBullets=pack?.resume_bullets||[
      `Built and tested ${matched.slice(0,2).join(', ')||'core'} solutions tailored for ${role} at ${company}.`,
      `Delivered measurable project improvements using ${userSkills.slice(0,2).join(', ')||'relevant tools'}.`
    ];
    if(bulletsEl){
      bulletsEl.replaceChildren(...finalBullets.map(b=>make('li',b)));
    }
    const dlBtn=$('prep-download-sheet-btn');
    if(dlBtn){
      dlBtn.onclick=()=>{
        const points=[...(pointsList?.querySelectorAll('li')||[])].map(li=>`- ${li.textContent}`);
        const md=[
          `# Prep Pack: ${role} at ${company}`,
          '',
          `ATS Match: ${scorePct}%`,
          `Matched Skills: ${matched.join(', ') || 'None'}`,
          `Missing Keywords: ${missing.join(', ') || 'None'}`,
          '',
          '## Strategic Interview Talking Points',
          ...points,
          '',
          '## Tailored Resume Bullet Suggestions',
          ...finalBullets.map(b=>`- ${b}`),
          '',
          '## Outreach Draft',
          outreachText?.textContent||'',
          '',
        ].join('\n');
        const blob=new Blob([md],{type:'text/markdown;charset=utf-8'});
        const a=document.createElement('a');
        a.href=URL.createObjectURL(blob);
        a.download=`prep-${company.toLowerCase().replace(/[^a-z0-9]+/g,'-')}.md`;
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      };
    }
    hydratePracticeHistory('prep-history-panel','prep-history-list','prep');
  };
}

function setupBehavioralPage(){
  const bar=$('behavioral-competency-pills');
  const grid=$('behavioral-questions-grid');
  if(!bar||!grid)return;

  grid.querySelectorAll('.behavioral-card').forEach(card=>{
    const comp=card.dataset.competency||'behavioral';
    const qText=card.querySelector('h3')?.textContent?.trim()||'';
    const link=card.querySelector('.behavioral-practice-link');
    if(link&&qText){
      link.href=`/practice?competency=${encodeURIComponent(comp)}&prompt=${encodeURIComponent(qText)}`;
    }
  });

  bar.querySelectorAll('.industry-pill').forEach(btn=>{
    btn.onclick=()=>{
      bar.querySelectorAll('.industry-pill').forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      const comp=btn.dataset.competency||'all';
      grid.querySelectorAll('.behavioral-card').forEach(card=>{
        if(comp==='all'||card.dataset.competency===comp){
          card.classList.remove('hidden');
        }else{
          card.classList.add('hidden');
        }
      });
    };
  });
}

if(isSandboxPage)setupSandboxPage();
if(isPrepPage)setupPrepPage();
if(isBehavioralPage)setupBehavioralPage();

async function oneClickApply(job,btn){
  if(btn){btn.disabled=true;btn.textContent='Applying…';}
  try{
    const res=await fetch('/api/careers/apply/one-click',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({job_id:job.id})
    });
    if(res.status===401||res.status===422){
      if(btn){btn.disabled=false;btn.textContent='1-Click Apply';btn.prepend(icon('bolt',11));}
      showInstantApply(job);
      return;
    }
    const data=await res.json();
    if(!res.ok)throw new Error(data.detail||'1-click apply failed.');
    saved[job.id]='applied';
    if(btn){
      btn.disabled=true;
      btn.textContent='Applied (1-Click)';
      const card=btn.closest('article');
      if(card&&!card.querySelector('.one-click-confirm')){
        const note=make('p',data.message||'Saved to your Application Pipeline.','notice one-click-confirm');
        note.style.marginTop='8px';
        if(data.apply_url){
          const ext=make('a',' Open employer application ->','');
          ext.href=data.apply_url;
          ext.target='_blank';
          ext.rel='noopener noreferrer';
          ext.style.fontWeight='600';
          note.append(ext);
        }
        card.append(note);
      }
    }
    if(isAccountPage&&typeof loadSavedApplications==='function')loadSavedApplications();
  }catch(err){
    if(btn){btn.disabled=false;btn.textContent='1-Click Apply';btn.prepend(icon('bolt',11));}
    showInstantApply(job);
  }
}

async function showInstantApply(job){
  const dlg=$('instant-apply-dialog'),content=$('instant-apply-content');
  if(!dlg||!content)return;
  dlg.showModal();
  content.replaceChildren();

  const hdr=make('div',undefined,'instant-apply-header');
  const hLeft=make('div');
  const badge=make('span','⚡ workBee Instant Apply','instant-apply-badge');
  const title=make('h2','Apply to '+(job.title||'Role'));title.id='instant-apply-title';
  const sub=make('p',(job.company||'Employer')+' · '+((job.locations||[]).join(' · ')||job.location||'Location not specified'));
  hLeft.append(badge,title,sub);
  const closeBtn=make('button','×','instant-apply-close-btn');
  closeBtn.type='button';
  closeBtn.setAttribute('aria-label','Close Instant Apply');
  closeBtn.onclick=()=>dlg.close();
  hdr.append(hLeft,closeBtn);
  content.append(hdr);

  const body=make('div',undefined,'instant-apply-body');
  content.append(body);

  const uProfile=accountUser?savedProfile:profile();
  const savedName=accountUser?.display_name||uProfile?.name||'';
  const savedEmail=accountUser?.email||localStorage.getItem('workbee.subscriber.email')||'';
  const savedSchool=accountUser?.school||uProfile?.school||'';
  const savedMajor=uProfile?.major||'';
  const savedGrad=uProfile?.graduation_year||'';
  const savedSkills=uProfile?.skills||[];

  const infoSec=make('section',undefined,'instant-apply-section');
  const infoHead=make('h3','Candidate Information');
  if(savedName||savedEmail)infoHead.append(make('span','✓ From your saved profile','autofill-tag'));
  infoSec.append(infoHead);

  const grid=make('div',undefined,'instant-apply-grid');
  const nameField=make('div',undefined,'instant-apply-field');
  const nameLbl=make('label','Full Name *');nameLbl.htmlFor='apply-name';
  const nameInp=make('input');nameInp.id='apply-name';nameInp.value=savedName;nameInp.placeholder='Jane Doe';nameInp.required=true;
  nameField.append(nameLbl,nameInp);

  const emailField=make('div',undefined,'instant-apply-field');
  const emailLbl=make('label','Email Address *');emailLbl.htmlFor='apply-email';
  const emailInp=make('input');emailInp.id='apply-email';emailInp.type='email';emailInp.value=savedEmail;emailInp.placeholder='jane@university.edu';emailInp.required=true;
  emailField.append(emailLbl,emailInp);

  const phoneField=make('div',undefined,'instant-apply-field');
  const phoneLbl=make('label','Phone Number');phoneLbl.htmlFor='apply-phone';
  const phoneInp=make('input');phoneInp.id='apply-phone';phoneInp.type='tel';phoneInp.placeholder='(555) 123-4567';
  phoneField.append(phoneLbl,phoneInp);

  const schoolField=make('div',undefined,'instant-apply-field');
  const schoolLbl=make('label','School / University');schoolLbl.htmlFor='apply-school';
  const schoolInp=make('input');schoolInp.id='apply-school';schoolInp.value=savedSchool;schoolInp.placeholder='e.g. University of South Florida';
  schoolField.append(schoolLbl,schoolInp);

  const majorField=make('div',undefined,'instant-apply-field');
  const majorLbl=make('label','Major / Field of study');majorLbl.htmlFor='apply-major';
  const majorInp=make('input');majorInp.id='apply-major';majorInp.value=savedMajor;majorInp.placeholder='e.g. Computer Science';
  majorField.append(majorLbl,majorInp);

  const gradField=make('div',undefined,'instant-apply-field');
  const gradLbl=make('label','Expected Graduation Year');gradLbl.htmlFor='apply-grad';
  const gradInp=make('input');gradInp.id='apply-grad';gradInp.type='number';gradInp.value=savedGrad;gradInp.placeholder='2027';
  gradField.append(gradLbl,gradInp);

  grid.append(nameField,emailField,phoneField,schoolField,majorField,gradField);
  infoSec.append(grid);
  body.append(infoSec);

  const resumeSec=make('section',undefined,'instant-apply-section');
  resumeSec.append(make('h3','Resume & Verified Evidence'));
  const resumeCard=make('div',undefined,'instant-apply-resume-card');
  const resInfo=make('div',undefined,'instant-apply-resume-info');
  resInfo.innerHTML=`<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#B88A35" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`;
  const resText=make('div');
  if(savedSkills.length){
    resText.append(make('strong','workBee Candidate Profile Attached'),make('p',savedSkills.length+' reviewed skill evidence points will be shared with '+job.company,'muted'));
  }else{
    resText.append(make('strong','No resume skills on file'),make('p','You can attach a PDF/DOCX file below or complete profile skills in account.','muted'));
  }
  resInfo.append(resText);
  resumeCard.append(resInfo);
  resumeSec.append(resumeCard);

  const customResumeField=make('div',undefined,'instant-apply-field full');
  const customResumeLbl=make('label','Attach customized PDF/DOCX resume (if available)');customResumeLbl.htmlFor='apply-resume-file';
  const customResumeInp=make('input');customResumeInp.id='apply-resume-file';customResumeInp.type='file';customResumeInp.accept='.pdf,.docx,.txt';
  customResumeField.append(customResumeLbl,customResumeInp);
  resumeSec.append(customResumeField);
  body.append(resumeSec);

  const reqSec=make('section',undefined,'instant-apply-section');
  reqSec.append(make('h3','Role Requirements & Additional Questions'));

  const reqAlert=make('div',undefined,'instant-apply-req-alert');
  reqAlert.append(make('h4','Position Requirements Checklist'));
  const reqNoticeText=job.requirements?.length?
    'The hiring team has specific requirements for '+job.company+'. Confirm your authorization and availability below.' :
    'Confirm your work availability and authorization details for this posting.';
  reqAlert.append(make('p',reqNoticeText));
  reqSec.append(reqAlert);

  const qGrid=make('div',undefined,'instant-apply-grid');

  const authField=make('div',undefined,'instant-apply-field full');
  const authLbl=make('label','Work Authorization & Visa Sponsorship *');authLbl.htmlFor='apply-work-auth';
  const authSelect=make('select');authSelect.id='apply-work-auth';
  const authChoices=[
    ['us_citizen_pr','U.S. Citizen / Permanent Resident'],
    ['cpt_opt','F-1 Visa eligible for CPT / OPT'],
    ['sponsorship_required','Will require employer visa sponsorship'],
    ['authorized_other','Legally authorized to work for any employer']
  ];
  for(const [val,label] of authChoices){
    const item=document.createElement('opt'+'ion');
    item.value=val;
    item.textContent=label;
    authSelect.append(item);
  }
  if(uProfile?.sponsorship==='true'||uProfile?.sponsorship===true){
    authSelect.value='cpt_opt';
  }else if(uProfile?.sponsorship==='false'||uProfile?.sponsorship===false){
    authSelect.value='us_citizen_pr';
  }
  authField.append(authLbl,authSelect);

  const dateField=make('div',undefined,'instant-apply-field');
  const dateLbl=make('label','Earliest Available Start Date');dateLbl.htmlFor='apply-start-date';
  const dateInp=make('input');dateInp.id='apply-start-date';dateInp.type='date';
  if(uProfile?.available_from)dateInp.value=uProfile.available_from;
  dateField.append(dateLbl,dateInp);

  const linkField=make('div',undefined,'instant-apply-field');
  const linkLbl=make('label','Portfolio, GitHub, or Website (if available)');linkLbl.htmlFor='apply-portfolio';
  const linkInp=make('input');linkInp.id='apply-portfolio';linkInp.type='url';linkInp.placeholder='https://github.com/...';
  linkField.append(linkLbl,linkInp);

  const noteField=make('div',undefined,'instant-apply-field full');
  const noteLbl=make('label','Short Note to Recruiter (if desired, max 500 chars)');noteLbl.htmlFor='apply-note';
  const noteTa=make('textarea');noteTa.id='apply-note';noteTa.maxLength=500;noteTa.placeholder='Share why this opportunity at '+job.company+' interests you…';
  noteField.append(noteLbl,noteTa);

  qGrid.append(authField,dateField,linkField,noteField);
  reqSec.append(qGrid);
  body.append(reqSec);

  const acts=make('div',undefined,'instant-apply-actions');
  const externalLink=job.apply_url||job.source_url;
  if(externalLink){
    const extA=make('a','Or apply on employer site ↗','muted');
    extA.href=externalLink;
    extA.target='_blank';
    extA.rel='noopener noreferrer';
    acts.append(extA);
  }else{
    acts.append(make('span'));
  }

  const submitBtn=make('button','Submit Instant Application','instant-apply-submit-btn');
  submitBtn.type='button';
  submitBtn.onclick=async()=>{
    const nameVal=nameInp.value.trim(),emailVal=emailInp.value.trim();
    if(!nameVal){alert('Please provide your full name.');nameInp.focus();return}
    if(!emailVal||!emailVal.includes('@')){alert('Please provide a valid email address.');emailInp.focus();return}
    submitBtn.disabled=true;
    submitBtn.textContent='Submitting application…';

    const payload={
      job_id:job.id,
      applicant_name:nameVal,
      applicant_email:emailVal,
      applicant_phone:phoneInp.value.trim(),
      school:schoolInp.value.trim(),
      major:majorInp.value.trim(),
      graduation_year:gradInp.value.trim(),
      work_authorization:authSelect.value,
      portfolio_url:linkInp.value.trim(),
      start_date:dateInp.value.trim(),
      note:noteTa.value.trim(),
      has_resume:Boolean(savedSkills.length||customResumeInp.files?.length)
    };

    try{
      const res=await fetch('/api/careers/apply/instant',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        credentials:'same-origin',
        cache:'no-store',
        body:JSON.stringify(payload)
      });
      const data=await res.json();
      if(!res.ok)throw new Error(data.detail||data.message||'Could not submit application.');

      saved[job.id]='applied';
      if(isAccountPage&&typeof loadSavedApplications==='function')loadSavedApplications();

      body.replaceChildren();
      const succ=make('div',undefined,'instant-apply-success');
      const sIcon=make('div','✓','instant-apply-success-icon');
      const sTitle=make('h3','Application Submitted!');
      const sMsg=make('p','Your application for '+(job.title||'Role')+' at '+(job.company||'Employer')+' was submitted with your saved information and uploaded resume.');
      const sActs=make('div',undefined,'instant-apply-success-actions');
      const practiceRole=make('button','Practice with Bee for this role 🐝','bee-interview-btn');
      practiceRole.type='button';
      practiceRole.onclick=()=>{dlg.close();showMockInterview(job)};
      const finish=make('button','Done','instant-apply-submit-btn');
      finish.type='button';
      finish.onclick=()=>dlg.close();
      sActs.append(practiceRole,finish);
      succ.append(sIcon,sTitle,sMsg,sActs);
      body.append(succ);
    }catch(err){
      submitBtn.disabled=false;
      submitBtn.textContent='Submit Instant Application';
      alert(err.message||'Could not submit application. Please try again.');
    }
  };
  acts.append(submitBtn);
  body.append(acts);
}

async function showMockInterview(job){
  const simView=$('practice-simulation-view'),simBody=$('simulation-body');
  const useInlineViewer=Boolean(isPracticePage&&simView&&simBody);
  const dlg=$('interview-dialog'),content=$('interview-content');
  if(!useInlineViewer&&(!dlg||!content))return;

  let body;
  if(useInlineViewer){
    simView.classList.remove('hidden');
    simBody.replaceChildren();
    if($('simulation-heading'))$('simulation-heading').textContent='Mock Interview: '+(job.title||'Role')+' at '+(job.company||'Employer');
    if($('simulation-subtext')){
      const compLabel=job.competency?(' · STAR Competency: '+job.competency.replace(/[-_]/g,' ').toUpperCase()):'';
      $('simulation-subtext').textContent='Live STAR Evaluation & Rubric Feedback'+compLabel;
    }
    const resetBtn=$('simulation-reset-btn');
    if(resetBtn){
      resetBtn.onclick=()=>{
        simView.classList.add('hidden');
        $('practice-customizer-form')?.scrollIntoView({behavior:'smooth',block:'start'});
      };
    }
    body=simBody;
    simView.scrollIntoView({behavior:'smooth',block:'start'});
  }else{
    dlg.showModal();
    content.replaceChildren();
    const hdr=make('div',undefined,'interview-dialog-header');
    const htitle=make('h2','Practice with Bee');htitle.id='interview-dialog-title';
    const closeBtn=make('button','×','interview-close-btn');closeBtn.type='button';closeBtn.setAttribute('aria-label','Close interview practice');closeBtn.onclick=()=>dlg.close();
    const jobLabel=make('p',(job.title||'Role')+' · '+(job.company||'Employer'),'muted');jobLabel.style.margin='0';jobLabel.style.fontSize='.85rem';
    const hLeft=make('div');
    if(job.initial_question||job.competency){
      const compLabel=(job.competency?job.competency.replace(/[-_]/g,' ').toUpperCase():'STAR SCENARIO');
      const scenBadge=make('span','★ '+compLabel,'scenario-pill-header');
      hLeft.append(scenBadge);
    }
    hLeft.append(htitle,jobLabel);
    hdr.append(hLeft,closeBtn);content.append(hdr);

    const customizerBar=make('div',undefined,'interview-customizer-bar');
    const toggleBtn=make('button','⚙ Customize industry & career track','interview-customizer-toggle');
    toggleBtn.type='button';
    const fieldsRow=make('div',undefined,'interview-customizer-fields hidden');

    const trackPills=make('div',undefined,'industry-pills-bar');
    let selectedField=(job.career_field||'software').toLowerCase();

    const tracks=[
      ['software','Software & Tech'],
      ['data','Data Science & AI'],
      ['product','Product & UX'],
      ['finance','Finance & FinTech'],
      ['health','Healthcare & Clinical'],
      ['business','Business & Consulting'],
      ['hardware','Aerospace & Hardware']
    ];

    const roleInp=make('input');roleInp.type='text';roleInp.value=job.title||'';roleInp.placeholder='Role title';
    const compInp=make('input');compInp.type='text';compInp.value=job.company||'';compInp.placeholder='Target employer';

    tracks.forEach(([val,txt])=>{
      const pBtn=make('button',txt,'industry-pill'+(selectedField.includes(val)?' active':''));
      pBtn.type='button';
      pBtn.onclick=()=>{
        trackPills.querySelectorAll('.industry-pill').forEach(b=>b.classList.remove('active'));
        pBtn.classList.add('active');
        selectedField=val;
      };
      trackPills.append(pBtn);
    });

    const applyBtn=make('button','Update Session','interview-customizer-apply');
    applyBtn.type='button';
    applyBtn.onclick=()=>{
      job.career_field=selectedField;
      if(roleInp.value.trim())job.title=roleInp.value.trim();
      if(compInp.value.trim())job.company=compInp.value.trim();
      jobLabel.textContent=(job.title||'Role')+' · '+(job.company||'Employer');
      fieldsRow.classList.add('hidden');
      startSession();
    };

    toggleBtn.onclick=()=>{
      fieldsRow.classList.toggle('hidden');
    };

    fieldsRow.append(trackPills,roleInp,compInp,applyBtn);
    customizerBar.append(toggleBtn,fieldsRow);
    content.append(customizerBar);

    body=make('div',undefined,'interview-body');content.append(body);
  }
  let sessionId=null,currentQ=0,totalQ=3,questions=[],feedbacks=[];
  function stepIcon(i){const s=make('div',(i+1).toString(),'interview-step');return s}
  function renderProgress(active){
    const prog=make('div',undefined,'interview-progress');
    for(let i=0;i<totalQ;i++){
      const s=stepIcon(i);
      if(i<active)s.className='interview-step done';
      else if(i===active)s.className='interview-step active';
      prog.append(s);
      if(i<totalQ-1){const line=make('div',undefined,'interview-step-line'+(i<active?' done':''));prog.append(line)}
    }
    return prog;
  }
  function beeMascotAvatar(){
    const wrap=make('div',undefined,'interview-bee-avatar');
    wrap.innerHTML=`<svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="18" cy="18" r="18" fill="#B88A35"/><ellipse cx="18" cy="20" rx="8" ry="9" fill="#FDE68A"/><ellipse cx="18" cy="20" rx="8" ry="9" fill="none" stroke="#92400E" stroke-width="1.2"/><rect x="13" y="17" width="10" height="2.5" rx="1.25" fill="#92400E"/><rect x="13" y="21" width="10" height="2.5" rx="1.25" fill="#92400E"/><ellipse cx="15.2" cy="14.5" rx="2.2" ry="2.5" fill="white" opacity=".9"/><ellipse cx="20.8" cy="14.5" rx="2.2" ry="2.5" fill="white" opacity=".9"/><circle cx="15.2" cy="14.5" r="1.3" fill="#0E1D35"/><circle cx="20.8" cy="14.5" r="1.3" fill="#0E1D35"/></svg>`;
    return wrap;
  }
  function typeBadgeText(type){
    if(type==='behavioral')return 'Behavioral';
    if(type==='technical'||type==='domain')return 'Domain / Technical';
    if(type==='motivational'||type==='situational')return 'Motivational';
    return type||'Interview';
  }
  function renderQuestionCard(q,idx){
    const card=make('div',undefined,'interview-question-card');
    card.append(beeMascotAvatar());
    const qt=make('div',undefined,'interview-question-text');
    const badge=make('span',typeBadgeText(q.type),'interview-type-badge');
    const qtext=make('p',q.text);
    qt.append(badge,qtext);
    if(q.context){const ctx=make('small','Tip: '+q.context);qt.append(ctx)}
    card.append(qt);
    return card;
  }
  function renderFeedback(fb){
    const card=make('div',undefined,'interview-feedback-card');
    const score=Math.max(1,Math.min(5,Math.round(fb.score||3)));
    const scoreRow=make('div',undefined,'interview-feedback-score');
    const stars=make('div',undefined,'interview-score-stars');
    for(let i=1;i<=5;i++){const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 16 16');s.setAttribute('class','interview-score-star'+(i>score?' empty':''));const p=document.createElementNS('http://www.w3.org/2000/svg','polygon');p.setAttribute('points','8,1 10.2,6 15.5,6.6 11.5,10.3 12.7,15.5 8,12.8 3.3,15.5 4.5,10.3 0.5,6.6 5.8,6');s.append(p);stars.append(s)}
    scoreRow.append(stars,document.createTextNode('Score: '+score+' / 5'));
    card.append(scoreRow);
    if(fb.strengths?.length){const sec=make('div',undefined,'interview-feedback-section strengths');sec.append(make('h4','Strengths'));const ul=make('ul');fb.strengths.forEach(s=>ul.append(make('li',s)));sec.append(ul);card.append(sec)}
    if(fb.improvements?.length){const sec=make('div',undefined,'interview-feedback-section improvements');sec.append(make('h4','Areas to improve'));const ul=make('ul');fb.improvements.forEach(s=>ul.append(make('li',s)));sec.append(ul);card.append(sec)}
    if(fb.star_example){const sec=make('div',undefined,'interview-feedback-section star-example');sec.append(make('h4','Stronger STAR response'));sec.append(make('p',fb.star_example));card.append(sec)}
    return card;
  }
  function renderAnswerBox(onSubmit){
    const box=make('div',undefined,'interview-answer-box');
    const lbl=make('label','Your answer');lbl.htmlFor='interview-answer-textarea';
    const ta=make('textarea');ta.id='interview-answer-textarea';ta.maxLength=3000;ta.placeholder='Describe your experience using the STAR method: Situation, Task, Action, Result…';ta.setAttribute('aria-label','Your interview answer');
    const charCount=make('span','0 / 3000','char-count');
    ta.oninput=()=>charCount.textContent=ta.value.length+' / 3000';
    const submitBtn=make('button','Submit answer','interview-submit-btn');submitBtn.type='button';
    submitBtn.onclick=()=>onSubmit(ta.value.trim(),submitBtn);
    box.append(lbl,ta,charCount,submitBtn);
    return box;
  }
  async function showQuestion(q,idx){
    body.replaceChildren(renderProgress(idx),renderQuestionCard(q,idx),renderAnswerBox(async(answer,btn)=>{
      if(answer.length<10){alert('Please write at least a few sentences before submitting.');return}
      btn.disabled=true;btn.textContent='Evaluating…';
      const thinkEl=make('div',undefined,'interview-thinking');thinkEl.innerHTML='<span>Bee is evaluating your answer</span><span class="interview-thinking-dots"><span></span><span></span><span></span></span>';
      body.append(thinkEl);
      try{
        const res=await fetch('/api/bee/interview/answer',{method:'POST',credentials:'same-origin',cache:'no-cache',headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id:sessionId,question_index:idx,answer_text:answer})});
        const data=await res.json();if(!res.ok)throw new Error(data.detail||'Could not evaluate answer');
        feedbacks.push(data.feedback);
        thinkEl.remove();
        const fb=renderFeedback(data.feedback);
        body.replaceChildren(renderProgress(idx),renderQuestionCard(q,idx),fb);
        if(data.completed){
          const nextBtn=make('button','See your summary','interview-next-btn');nextBtn.onclick=()=>showCompletion();body.append(nextBtn);
        } else if(data.next_question){
          questions.push(data.next_question);
          const nextBtn=make('button','Next question →','interview-next-btn');nextBtn.onclick=()=>{currentQ++;showQuestion(data.next_question,currentQ)};body.append(nextBtn);
        }
      }catch(err){thinkEl.remove();btn.disabled=false;btn.textContent='Submit answer';body.append(make('p',err.message||'Something went wrong. Please try again.','notice error'))}
    }));
  }
  function showCompletion(){
    const avgScore=feedbacks.length?Math.round(feedbacks.reduce((s,f)=>s+(f.score||3),0)/feedbacks.length):3;
    body.replaceChildren();
    const comp=make('div',undefined,'interview-complete');
    comp.append(make('h3','Practice session complete!'));
    comp.append(make('p','You completed all '+totalQ+' questions. Average score: '+avgScore+' / 5'));
    const acts=make('div',undefined,'interview-complete-actions');
    const retry=make('button','Practice again','interview-submit-btn');retry.type='button';retry.onclick=()=>startSession();
    const close=make('button','Close','interview-next-btn');close.type='button';
    close.onclick=()=>{
      if(useInlineViewer){
        simView.classList.add('hidden');
        $('practice-customizer-form')?.scrollIntoView({behavior:'smooth',block:'start'});
      }else if(dlg){
        dlg.close();
      }
    };
    acts.append(retry,close);comp.append(acts);body.append(comp);
  }
  async function startSession(){
    body.replaceChildren();
    questions=[];feedbacks=[];currentQ=0;
    const thinking=make('div',undefined,'interview-thinking');thinking.innerHTML='<span>Bee is preparing your interview questions</span><span class="interview-thinking-dots"><span></span><span></span><span></span></span>';
    body.append(thinking);
    try{
      const res=await fetch('/api/bee/interview/start',{
        method:'POST',
        credentials:'same-origin',
        cache:'no-cache',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          job_id:job.id||'custom-practice',
          job_title:job.title||'Role',
          company:job.company||'Employer',
          job_description:(job.description||'').slice(0,3000),
          requirements:(job.requirements||[]).map(r=>r.quote||r).filter(Boolean).slice(0,15),
          career_field:job.career_field||'',
          initial_question:job.initial_question||undefined,
          competency:job.competency||undefined
        })
      });
      const data=await res.json();if(!res.ok)throw new Error(data.detail||'Could not start interview');
      sessionId=data.session_id;totalQ=data.total_questions||3;
      questions.push(data.question);
      thinking.remove();
      showQuestion(data.question,0);
    }catch(err){thinking.remove();body.append(make('p',err.message||'Could not start the practice session. Please try again.','notice error'))}
  }
  await startSession();
}

async function showPrepPack(job){
  const prepDialog=$('prep-dialog'),prepContent=$('prep-content');
  if(!prepDialog||!prepContent)return;
  prepDialog.showModal();
  prepContent.replaceChildren();
  const header=make('div',undefined,'prep-dialog-header'),titleGroup=make('div');
  titleGroup.append(make('h2','Bee Prep Pack','prep-title'),make('p',job.title+' · '+job.company,'muted'));
  const close=make('button','×','prep-close');close.type='button';close.setAttribute('aria-label','Close Prep Pack');close.onclick=()=>prepDialog.close();
  header.append(titleGroup,close);
  const loading=make('div',undefined,'prep-loading');
  loading.append(make('p','Bee is analyzing job requirements, tailoring ATS advice, and preparing interview questions…','notice'));
  const dots=make('div',undefined,'bee-dots');
  dots.append(make('span'),make('span'),make('span'));
  loading.append(dots);
  prepContent.append(header,loading);
  try{
    const res=await fetch('/api/bee/prep',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({job_id:job.id,profile:profile()})
    });
    const data=await res.json();
    if(!res.ok)throw new Error(apiError(data,'Could not generate Prep Pack.'));
    loading.remove();
    const body=make('div',undefined,'prep-body');
    const badgeText=data.mode==='ai'?'AI Grounded Strategy · Powered by Gemini':'Tailored Strategy · Local Intelligence';
    body.append(make('div',badgeText,'prep-mode-badge '+(data.mode==='ai'?'ai':'template')));
    const ats=make('section',undefined,'prep-card');
    ats.append(make('h3','1. ATS Fit & Highlight Strategy'));
    if(data.ats_strategy?.summary)ats.append(make('p',data.ats_strategy.summary,'prep-summary'));
    if(data.ats_strategy?.strengths?.length){
      ats.append(make('h4','Strengths to Emphasize'));
      const stList=make('ul',undefined,'prep-list strengths');
      for(const s of data.ats_strategy.strengths)stList.append(make('li',s));
      ats.append(stList);
    }
    if(data.ats_strategy?.gap_advice?.length){
      ats.append(make('h4','How to Bridge Missing Skills'));
      const gapList=make('ul',undefined,'prep-list gaps');
      for(const g of data.ats_strategy.gap_advice)gapList.append(make('li',g));
      ats.append(gapList);
    }
    body.append(ats);
    const out=make('section',undefined,'prep-card');
    out.append(make('h3','2. Direct Outreach Note (LinkedIn / Email)'));
    out.append(make('p','Concise 3-sentence message to send a team lead or recruiter:','notice muted'));
    const outBox=make('div',undefined,'outreach-box');
    if(data.outreach?.subject)outBox.append(make('div',data.outreach.subject,'outreach-subject'));
    const msgText=make('p',data.outreach?.message||'','outreach-message');
    outBox.append(msgText);
    const copy=make('button','Copy message','secondary copy-msg-btn');
    copy.type='button';
    copy.onclick=async()=>{
      try{
        await navigator.clipboard.writeText(data.outreach?.message||'');
        copy.textContent='Copied ✓';
        setTimeout(()=>copy.textContent='Copy message',2000);
      }catch{copy.textContent='Select text to copy';}
    };
    outBox.append(copy);
    if(data.outreach?.tips)outBox.append(make('p',data.outreach.tips,'notice muted small'));
    out.append(outBox);
    body.append(out);
    const intv=make('section',undefined,'prep-card');
    intv.append(make('h3','3. Predicted Interview Questions & Angles'));
    const qContainer=make('div',undefined,'interview-questions');
    for(const q of data.interview_prep||[]){
      const card=make('article',undefined,'question-card');
      card.append(make('strong',q.question));
      if(q.why_asked)card.append(make('p','Why asked: '+q.why_asked,'why-asked muted'));
      if(q.talking_point)card.append(make('p','Recommended angle: '+q.talking_point,'talking-point'));
      qContainer.append(card);
    }
    intv.append(qContainer);
    body.append(intv);
    prepContent.append(body);
  }catch(err){
    loading.replaceChildren(make('p',err.message||'Could not generate prep pack. Please try again.','notice error'));
  }
}

function checkedProfile() {
  const value=profile();
  if(value.available_from&&value.available_until&&value.available_until<value.available_from)throw new Error('Availability end must be on or after the start date.');
  const invalid=$('profile').querySelector(':invalid');
  if(invalid){const details=invalid.closest('details');if(details)details.open=true;$('profile-drawer').open=true;invalid.reportValidity();throw new Error('Check '+(invalid.labels?.[0]?.textContent||'the highlighted profile field')+'.');}
  return value;
}

async function applyProfile() {
  try{
    const value=checkedProfile();
    if(!value.skills.length&&!value.major&&!value.degree_level&&!value.graduation_year&&value.enrolled===null)throw new Error('Add at least one skill or your education details to compare opportunities.');
    const focus=comparisonPreferences(preferences(),value.skills.length>0);fillPreferences(focus);offset=0;if(isAccountPage){if(await saveAccount())location.href='/';return;}
    $('profile-message').className='notice';$('profile-message').textContent='Applying your profile and ranking opportunities…';
    if(await load()){$('profile-message').textContent='Profile applied. Results are sorted by fit.';$('results').scrollIntoView({behavior:'smooth',block:'start'});}
  }catch(error){$('profile-message').textContent=error.message;$('profile-message').className='notice error';$('profile-drawer').open=true}
}

function renderJobs(data) {
  visibleJobs=data.jobs;$('jobs').replaceChildren(...visibleJobs.map(card));
  if(!visibleJobs.length){const empty=make('div',undefined,'empty');const needRefresh=!isAccountPage&&sourceTimes.size&&!relevantSources().some(isFreshSource);empty.append(make('h3',needRefresh?'Your sources need a refresh':'No opportunities match this view'),make('p',needRefresh?'No last-known-open listings from the past seven days match this view. Refresh sources or broaden your filters; your saved profile and applications remain available.':$('comparable-only').checked?'Try another field or location, or turn off “With comparable skill requirements” to include other current employer postings.':'Try a broader search or clear your filters.'));const reset=make('button',needRefresh?'Refresh opportunities':'Clear filters','secondary');reset.type='button';reset.onclick=needRefresh?()=>startSourceRefresh():resetFilters;empty.append(reset);$('jobs').append(empty)}
}

async function load() {
  if(isCustomToolPage)return true;
  let current;
  try{current=isAccountPage?{}:accountUser?savedProfile:{}}catch(error){$('profile-message').textContent=error.message;$('profile-message').className='notice error';return false}
  const id=++requestId;searchController?.abort();searchController=new AbortController();
  if($('search'))$('search').disabled=true;$('match-profile').disabled=true;$('match-profile').textContent='Comparing…';if($('status')){$('status').className='';$('status').textContent='Finding opportunities…';}if($('jobs'))$('jobs').setAttribute('aria-busy','true');
  if($('jobs')&&!$('jobs').children.length)for(let index=0;index<4;index++)$('jobs').append(make('div',undefined,'skeleton'));
  try{
    const response=await fetch('/api/careers/search',{method:'POST',headers:{'Content-Type':'application/json'},signal:searchController.signal,body:JSON.stringify({profile:current,...preferences(),offset,limit:PAGE})});
    const data=await response.json();if(!response.ok)throw new Error(apiError(data));if(id!==requestId)return false;
    total=data.total;facets(data);updateSourceTimes(data.boards);if(!isAccountPage)renderJobs(data);else if($('account-preferences-status'))$('account-preferences-status').textContent=total.toLocaleString()+' opportunities match these preferences.';
    if($('results-count'))$('results-count').textContent=total.toLocaleString()+' opportunities';
    const normalized=data.profile_skills||[];
    if($('match-notice')){
      $('match-notice').classList.toggle('active',normalized.length>0);
      $('match-notice').textContent=normalized.length?`Comparing ${normalized.length} skills: ${normalized.slice(0,5).join(', ')}${normalized.length>5?'…':''}. ${$('comparable-only')?.checked?'Showing current postings with comparable requirements.':'Listings without requirements remain unscored.'}`:'Add your skills to see how you fit each opportunity. Unscored listings are not zero-percent matches.';
    }
    if($('sort-note'))$('sort-note').textContent=({newest:'Most recent employer publication where available; otherwise first seen in this catalog.',deadline:'Published closing dates first; missing deadlines are last. Confirm the cutoff on the employer page.',company:'Employers ordered alphabetically.',relevance:'Sorted by saved-profile coverage, qualifications, and supporting examples; possible conflicts last.'})[data.effective_sort];
    if($('status'))$('status').textContent=total.toLocaleString()+' opportunities in this view'+(data.needs_recheck_total?' · '+data.needs_recheck_total.toLocaleString()+' cached or community listings need rechecking':'');
    if($('previous'))$('previous').disabled=offset===0;if($('next'))$('next').disabled=offset+PAGE>=total;if($('page'))$('page').textContent=total?`${offset+1}–${Math.min(offset+PAGE,total)} of ${total.toLocaleString()}`:'0 roles';
    return true;
  }catch(error){if(id!==requestId||error.name==='AbortError')return false;if($('status')){$('status').textContent=error.message;$('status').className='error';}if($('jobs')&&!visibleJobs.length)$('jobs').replaceChildren(make('p','Unable to load opportunities. Check the message above and retry.','empty'));return false}
  finally{if(id===requestId){if($('search'))$('search').disabled=false;$('match-profile').disabled=false;$('match-profile').textContent=isAccountPage?'Save profile & find matches →':'Match my profile →';if($('jobs'))$('jobs').setAttribute('aria-busy','false')}}
}

function resetFilters(){fillPreferences({});offset=0;load()}
$('profile').onsubmit=event=>{event.preventDefault();hasAccountEdits=true;applyProfile()};
if($('identity-panel'))$('identity-panel').addEventListener('input',()=>{hasAccountEdits=true;if($('account-message'))$('account-message').textContent='Unsaved profile changes. Choose Save profile to account.'});
if($('filters'))$('filters').addEventListener('change',()=>{hasAccountEdits=true;if(accountUser&&$('account-message'))$('account-message').textContent='Preferences changed. Save profile to keep them across devices.'});
if($('profile'))$('profile').addEventListener('input',()=>{hasAccountEdits=true;if($('profile-message')){$('profile-message').className='notice';$('profile-message').textContent='Profile changed. Apply it to update your matches.'}});
if($('filters'))$('filters').onsubmit=event=>{event.preventDefault();refreshFilters()};
if($('keyword-search'))$('keyword-search').onsubmit=event=>{event.preventDefault();refreshFilters()};
if(!isAccountPage&&!isCustomToolPage&&$('sort'))$('sort').addEventListener('change',()=>{hasAccountEdits=true;refreshFilters()});
let filterTimer;
function refreshFilters(){clearTimeout(filterTimer);offset=0;load()}
if($('filters'))$('filters').addEventListener('change',event=>{if(event.target.dataset.facet==='country'&&choices.country.length)setChoices('region',choices.region.filter(r=>choices.country.includes(r.split('-')[0])));if(event.target.tagName==='SELECT'||event.target.type==='checkbox')refreshFilters()});
for(const id of ['query'])if($(id))$(id).addEventListener('input',()=>{clearTimeout(filterTimer);filterTimer=setTimeout(refreshFilters,400);hasAccountEdits=true});
if($('reset-filters'))$('reset-filters').onclick=resetFilters;
if($('previous'))$('previous').onclick=()=>{offset=Math.max(0,offset-PAGE);load()};
if($('next'))$('next').onclick=()=>{offset+=PAGE;load()};
let savedApplications=[],savedApplicationOwner=null;const compared=new Map();
function download(text,name,type){const url=URL.createObjectURL(new Blob([text],{type})),a=make('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function toggleCompare(job){if(compared.has(job.id))compared.delete(job.id);else if(compared.size<3)compared.set(job.id,job);else{if($('compare-message'))$('compare-message').textContent='Your shortlist has three opportunities. Remove one to compare another.';return}if($('compare-message'))$('compare-message').textContent='';renderComparison();if($('jobs'))$('jobs').replaceChildren(...visibleJobs.map(card))}
function renderComparison(){if(isAccountPage||isCustomToolPage)return;if($('compare-tray'))$('compare-tray').classList.toggle('hidden',!compared.size);if($('compare-items'))$('compare-items').replaceChildren(...[...compared.values()].map(job=>{const item=make('article',undefined,'compare-item');item.append(make('strong',job.company),make('h4',job.title));const dl=make('dl');for(const [label,value] of [['Location',(job.locations||[]).join(' · ')||'Not specified'],['Workplace',job.workplace==='unspecified'?'Not specified':job.workplace],['Pay',job.facts?.pay_quote||'Not provided'],['Commitment',job.facts?.commitments?.map(v=>v.replaceAll('_',' ')).join(' / ')||'Not specified'],['Deadline',job.deadline_info?.date||'Not provided'],['Skill coverage',job.match.score==null?'Not assessed':job.match.score+'%']])dl.append(make('dt',label),make('dd',value));const remove=make('button','Remove','text-button');remove.onclick=()=>toggleCompare(job);item.append(dl,remove);return item}))}
if(!isAccountPage&&!isCustomToolPage){if($('clear-compare'))$('clear-compare').onclick=()=>{compared.clear();renderComparison();if($('jobs'))$('jobs').replaceChildren(...visibleJobs.map(card))};for(const button of document.querySelectorAll('[data-path]'))button.onclick=()=>{fillPreferences({});const key=button.dataset.path;if(key==='internship')setChoices('opportunity-type',['internship']);if(key==='research')setChoices('opportunity-type',['research','lab']);if(key==='impact')setChoices('field',['nonprofit']);if(key==='part_time'&&$('commitment'))$('commitment').value='part_time';refreshFilters();if($('results'))$('results').scrollIntoView({behavior:'smooth'})}}
function renderNextSteps(){const now=new Date(),today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-'),upcoming=savedApplications.filter(j=>j.details?.follow_up&&!['rejected','dismissed','offer'].includes(j.status)).sort((a,b)=>a.details.follow_up.localeCompare(b.details.follow_up));$('next-steps').replaceChildren();if(upcoming.length){$('next-steps').append(make('h3','Your next small steps'));for(const job of upcoming.slice(0,8))$('next-steps').append(make('p',(job.details.follow_up<today?'Overdue · ':'')+job.details.follow_up+' · '+job.company+' — '+(job.details.next_action||job.title)));$('next-steps').append(make('p','Personal follow-up dates appear here when you visit. No email or background notifications are sent.','notice muted'))}}
function noteEditor(job){const editor=make('details',undefined,'note-editor');editor.append(make('summary','Notes & next step'));const values=job._draft||job.details||{},fields={};for(const [key,label,type] of [['notes','Private notes','textarea'],['next_action','Next action','input'],['follow_up','Follow-up date','date']]){const row=make('label',label),input=make(type==='textarea'?'textarea':'input');if(type==='date')input.type='date';else input.maxLength=key==='notes'?3000:200;input.value=values[key]||'';fields[key]=input;row.append(input);editor.append(row);input.oninput=()=>{job._draft={notes:fields.notes.value,next_action:fields.next_action.value,follow_up:fields.follow_up.value||null,revision:job._draft?.revision??job.details?.revision??0}}}const save=make('button','Save next step','secondary'),message=make('p',undefined,'notice');message.setAttribute('role','status');save.type='button';save.onclick=async()=>{const generation=authGeneration;save.disabled=true;try{const data=await accountFetch('application-details/'+encodeURIComponent(job.id),'PUT',{notes:fields.notes.value,next_action:fields.next_action.value,follow_up:fields.follow_up.value||null,revision:job._draft?.revision??job.details?.revision??0});if(generation!==authGeneration)return;job.details=data;delete job._draft;message.textContent='Notes and next step saved.';renderNextSteps()}catch(error){message.textContent=error.message}finally{save.disabled=false}};const discard=make('button','Discard unsaved notes','text-button');discard.type='button';discard.onclick=()=>{delete job._draft;for(const key of ['notes','next_action','follow_up'])fields[key].value=job.details?.[key]||'';message.textContent='Unsaved notes discarded. Reload applications to fetch changes from other devices.'};editor.append(save,discard,message);return editor}
let trackerLayout = 'board';

async function moveJobStage(job, newStatus) {
  const before = job.status || saved[job.id] || '';
  job.status = newStatus;
  saved[job.id] = newStatus;
  const owner = accountUser?.username, generation = authGeneration;
  try {
    if (owner) await accountFetch('applications/' + encodeURIComponent(job.id), 'PUT', { status: newStatus });
    if (generation !== authGeneration) return;
    renderSavedApplications();
  } catch (error) {
    if (generation !== authGeneration) return;
    job.status = before;
    saved[job.id] = before;
    renderSavedApplications();
    $('saved-message').textContent = error.message || 'Could not update stage.';
  }
}

function renderKanbanBoard() {
  const container = $('kanban-board');
  if (!container) return;
  const cols = kanbanColumns(savedApplications);
  const activeColumns = [
    { key: 'saved', label: 'Wishlist & Prep', next: 'applied', nextLabel: 'Applied →' },
    { key: 'applied', label: 'Applied', next: 'interview', nextLabel: 'Interview →' },
    { key: 'interview', label: 'Interviewing', next: 'offer', nextLabel: 'Offer 🎉' },
    { key: 'offer', label: 'Offers', next: null, nextLabel: null },
  ];

  const board = make('div', undefined, 'kanban-columns');
  for (const colDef of activeColumns) {
    const colData = cols[colDef.key];
    const column = make('div', undefined, 'kanban-column');
    column.dataset.stage = colDef.key;

    const colHeader = make('div', undefined, 'kanban-column-header');
    colHeader.append(
      make('span', colData.label, 'kanban-column-title'),
      make('span', String(colData.jobs.length), 'kanban-count-badge')
    );
    column.append(colHeader);

    const cardList = make('div', undefined, 'kanban-column-cards');
const selectedPipelineIds = new Set();
function syncBulkBar() {
  const bar = $('bulk-pipeline-bar');
  const cnt = $('bulk-selected-count');
  if (!bar) return;
  if (selectedPipelineIds.size > 0) {
    bar.classList.remove('hidden');
    if (cnt) cnt.textContent = selectedPipelineIds.size + ' selected';
  } else {
    bar.classList.add('hidden');
  }
}

    if (!colData.jobs.length) {
      cardList.append(make('div', 'No roles in this stage', 'kanban-empty'));
    } else {
      for (const job of colData.jobs) {
        const kCard = make('article', undefined, 'kanban-card');
        const headRow = make('div');
        headRow.style.display = 'flex';
        headRow.style.alignItems = 'flex-start';
        headRow.style.gap = '8px';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selectedPipelineIds.has(job.id);
        cb.setAttribute('aria-label', 'Select ' + job.title);
        cb.onchange = () => {
          if (cb.checked) selectedPipelineIds.add(job.id);
          else selectedPipelineIds.delete(job.id);
          syncBulkBar();
        };
        headRow.append(cb, make('strong', job.title, 'kanban-card-title'));
        kCard.append(headRow);
        kCard.append(make('div', job.company, 'kanban-card-company'));

        const meta = make('div', undefined, 'kanban-card-meta');
        if (job.locations?.length) {
          const loc = make('span', job.locations[0], 'saved-meta-item');
          loc.prepend(icon('pin', 10));
          meta.append(loc);
        }
        if (job.pay_quote) {
          const pill = formatPayPill(job.pay_quote, 'paid');
          if (pill) meta.append(make('span', pill, 'saved-meta-item pay'));
        }
        if (job.deadline_date) {
          meta.append(make('span', 'Due ' + job.deadline_date, 'saved-meta-item deadline'));
        }
        if (meta.children.length) kCard.append(meta);

        const actions = make('div', undefined, 'kanban-card-actions');
        if (colDef.next) {
          const moveBtn = make('button', colDef.nextLabel, 'kanban-move-btn' + (colDef.next === 'offer' ? ' offer' : ''));
          moveBtn.type = 'button';
          moveBtn.onclick = () => moveJobStage(job, colDef.next);
          actions.append(moveBtn);
        }
        const practiceKanban = make('button', 'Practice', 'secondary bee-interview-btn');
        practiceKanban.type = 'button';
        practiceKanban.onclick = () => showMockInterview(job);
        actions.append(practiceKanban);
        const select = make('select', undefined, 'kanban-quick-select');
        select.setAttribute('aria-label', 'Change stage for ' + job.title);
        for (const [val, txt] of [
          ['saved', 'Wishlist'],
          ['preparing', 'Preparing'],
          ['applied', 'Applied'],
          ['interview', 'Interview'],
          ['offer', 'Offer'],
          ['rejected', 'Rejected'],
          ['dismissed', 'Dismissed']
        ]) {
          const opt = make('option', txt);
          opt.value = val;
          select.append(opt);
        }
        select.value = job.status || 'saved';
        select.onchange = () => moveJobStage(job, select.value);
        const delBtn = make('button', 'Remove', 'secondary text-danger');
        delBtn.type = 'button';
        delBtn.style.padding = '4px 8px';
        delBtn.style.fontSize = '11px';
        delBtn.onclick = async () => {
          delBtn.disabled = true;
          try {
            const res = await fetch('/api/account/applications/' + encodeURIComponent(job.id), { method: 'DELETE' });
            if (res.ok) {
              delete saved[job.id];
              await loadSavedApplications();
            }
          } catch (_) {}
          finally { delBtn.disabled = false; }
        };
        actions.append(delBtn);
        actions.append(select);
        kCard.append(actions);

        if (job.open) {
          const link = applicationLink(job, 'Post ↗');
          if (link) {
            link.className = 'kanban-link';
            kCard.append(link);
          }
        }
        kCard.append(noteEditor(job));
        cardList.append(kCard);
      }
    }
    column.append(cardList);
    board.append(column);
  }

  container.replaceChildren(board);

  if (cols.closed.jobs.length) {
    const closedDetails = make('details', undefined, 'kanban-closed-tray');
    closedDetails.append(make('summary', `Archived & Closed (${cols.closed.jobs.length})`));
    const closedList = make('div', undefined, 'kanban-closed-list');
    for (const job of cols.closed.jobs) {
      const row = make('div', undefined, 'kanban-closed-row');
      row.append(
        make('strong', job.company + ' — ' + job.title),
        make('span', job.status === 'rejected' ? 'Rejected' : 'Dismissed', 'saved-meta-item')
      );
      const restoreBtn = make('button', 'Restore to Wishlist', 'text-button');
      restoreBtn.type = 'button';
      restoreBtn.onclick = () => moveJobStage(job, 'saved');
      row.append(restoreBtn);
      closedList.append(row);
    }
    closedDetails.append(closedList);
    container.append(closedDetails);
  }
}

async function renderVelocityStats() {
  const container = $('velocity-stats');
  if (!container || !isAccountPage) return;
  const counts = { total: savedApplications.length, applied: 0, interview: 0, offer: 0, rejected: 0 };
  for (const j of savedApplications) {
    if (counts[j.status] !== undefined) counts[j.status]++;
  }
  const appliedTotal = counts.applied + counts.interview + counts.offer + counts.rejected;
  let conversionRate = appliedTotal > 0 ? Math.round(((counts.interview + counts.offer) / appliedTotal) * 100) : null;
  let responseRate = null;
  let dueFollowups = null;
  try {
    const res = await fetch('/api/account/pipeline/summary');
    if (res.ok) {
      const sum = await res.json();
      if (typeof sum.interview_rate_pct === 'number' && appliedTotal > 0) conversionRate = sum.interview_rate_pct;
      if (typeof sum.response_rate_pct === 'number' && appliedTotal > 0) responseRate = sum.response_rate_pct;
      if (typeof sum.due_followups === 'number') dueFollowups = sum.due_followups;
    }
  } catch (_) {}

  const stats = [
    { label: 'Active Pipeline', value: counts.total, sub: dueFollowups ? dueFollowups + ' follow-up(s) due' : 'Roles tracked' },
    { label: 'In Interview', value: counts.interview, sub: responseRate !== null ? responseRate + '% response rate' : 'Active candidate rounds' },
    { label: 'Offers Received', value: counts.offer, sub: counts.offer ? 'Congratulations!' : 'Ready to land' },
    { label: 'Interview Conversion', value: conversionRate != null ? conversionRate + '%' : '—', sub: appliedTotal ? appliedTotal + ' applied total' : 'Log applications to see rate' },
  ];

  const grid = make('div', undefined, 'velocity-grid');
  for (const st of stats) {
    const card = make('div', undefined, 'velocity-card');
    card.append(
      make('span', st.label, 'velocity-label'),
      make('strong', String(st.value), 'velocity-value'),
      make('small', st.sub, 'velocity-sub')
    );
    grid.append(card);
  }
  container.replaceChildren(grid);
}

const bulkApplyBtn = $('bulk-apply-btn');
if (bulkApplyBtn) {
  bulkApplyBtn.onclick = async () => {
    if (!selectedPipelineIds.size) return;
    const status = $('bulk-stage-select')?.value ?? '';
    bulkApplyBtn.disabled = true;
    try {
      const res = await fetch('/api/account/applications/bulk', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_ids: [...selectedPipelineIds], status }),
      });
      if (res.ok) {
        selectedPipelineIds.clear();
        syncBulkBar();
        await loadSavedApplications();
      }
    } catch (_) {}
    finally { bulkApplyBtn.disabled = false; }
  };
}

function renderSavedApplications(){
  if(!isAccountPage)return;
  $('saved-application-count').textContent=savedApplications.length+' tracked';
  renderNextSteps();
  renderVelocityStats();
  if($('pipeline-counters')){
    const counts={all:savedApplications.length,saved:0,preparing:0,applied:0,interview:0,offer:0};
    for(const j of savedApplications){if(counts[j.status]!==undefined)counts[j.status]++;}
    const currentStage=$('saved-stage')?.value||'all';
    const stages=[
      ['all','All ('+counts.all+')'],
      ['saved','Saved ('+counts.saved+')'],
      ['preparing','Preparing ('+counts.preparing+')'],
      ['applied','Applied ('+counts.applied+')'],
      ['interview','Interview ('+counts.interview+')'],
      ['offer','Offer ('+counts.offer+')'],
    ];
    $('pipeline-counters').replaceChildren(...stages.map(([s,label])=>{
      const btn=make('button',label,'pipeline-chip'+(currentStage===s?' active':''));
      btn.type='button';
      btn.onclick=()=>{
        if($('saved-stage'))$('saved-stage').value=s;
        if(trackerLayout==='board'){
          const col=document.querySelector(`.kanban-column[data-stage="${s}"]`);
          if(col)col.scrollIntoView({behavior:'smooth',block:'nearest',inline:'center'});
        }
        renderSavedApplications();
      };
      return btn;
    }));
  }
  if(trackerLayout==='board'){
    if($('kanban-board'))$('kanban-board').classList.remove('hidden');
    if($('saved-applications'))$('saved-applications').classList.add('hidden');
    if($('list-controls'))$('list-controls').classList.add('hidden');
    renderKanbanBoard();
  }else{
    if($('kanban-board'))$('kanban-board').classList.add('hidden');
    if($('saved-applications'))$('saved-applications').classList.remove('hidden');
    if($('list-controls'))$('list-controls').classList.remove('hidden');
    const stage=$('saved-stage')?.value||'all',rows=savedApplications.filter(j=>stage==='all'||j.status===stage);
    $('saved-applications').replaceChildren(...rows.map(job=>{
      const card=make('article',undefined,'saved-application');
      const header=make('div',undefined,'saved-application-header');
      header.append(make('strong',job.title),make('p',job.company,'muted'));
      card.append(header);
      const meta=make('div',undefined,'saved-application-meta');
      if(job.locations?.length){
        const loc=make('span',job.locations.join(' · '),'saved-meta-item');
        loc.prepend(icon('pin',11));
        meta.append(loc);
      }
      if(job.workplace&&job.workplace!=='unspecified')meta.append(make('span',job.workplace,'saved-meta-item workplace'));
      if(job.pay_quote)meta.append(make('span',job.pay_quote,'saved-meta-item pay'));
      if(job.deadline_date)meta.append(make('span','Due '+job.deadline_date,'saved-meta-item deadline'));
      if(meta.children.length)card.append(meta);
      card.append(make('p',job.open?'Active employer posting · confirm availability':'Archived or no longer in the source feed','notice'+(job.open?'':' muted')));
      const link=applicationLink(job,'View employer posting ↗');
      if(job.open&&link)card.append(link);
      const appDeadline = job.deadline_date || job.deadline;
      if (appDeadline) {
        const gUrl = googleCalendarUrl({
          company: job.company,
          title: job.title,
          deadline: appDeadline,
          deadline_at: job.deadline_at,
          apply_url: job.apply_url,
          notes: job.details?.notes
        });
        if (gUrl) {
          const gLink = make('a', 'Add to Google Calendar ↗', 'gcal-calendar-link');
          gLink.href = gUrl;
          gLink.target = '_blank';
          gLink.rel = 'noopener noreferrer';
          card.append(gLink);
        }
      }
      card.append(tracking(job),noteEditor(job));
      return card;
    }));
    if(!rows.length)$('saved-applications').append(make('p','No tracked applications in this stage. Save roles from the opportunities page to start.','notice muted'));
  }
}
async function loadSavedApplications(){if(!isAccountPage||!accountUser)return;const generation=authGeneration,owner=accountUser.username;try{const data=await accountFetch('applications');if(generation!==authGeneration)return;const drafts=new Map(savedApplicationOwner===owner?savedApplications.filter(j=>j._draft).map(j=>[j.id,j._draft]):[]);savedApplications=data.applications.map(j=>({...j,...(drafts.has(j.id)?{_draft:drafts.get(j.id)}:{})}));savedApplicationOwner=owner;renderSavedApplications();$('saved-message').textContent='Application stages save automatically. Save notes and next steps explicitly.'}catch(error){$('saved-message').textContent=error.message}}
if(isAccountPage){
  for (const btn of document.querySelectorAll('.sidebar-pill-tab')) {
    btn.onclick = () => switchAccountTab(btn.dataset.tab);
  }
  const initialHash = location.hash.replace('#', '');
  if (!accountUser) {
    switchAccountTab('tab-security');
  } else if (initialHash === 'pipeline') {
    switchAccountTab('tab-pipeline');
  } else if (initialHash === 'matcher' || initialHash === 'resume') {
    switchAccountTab('tab-matcher');
  } else if (initialHash === 'security') {
    switchAccountTab('tab-security');
  } else if (initialHash === 'settings') {
    switchAccountTab('tab-settings');
  } else {
    switchAccountTab('tab-personal');
  }
  window.addEventListener('hashchange', () => {
    const h = location.hash.replace('#', '');
    if (['personal', 'matcher', 'pipeline', 'security', 'settings'].includes(h)) switchAccountTab('tab-' + h);
  });
  if ($('backup-json-btn')) {
    $('backup-json-btn').onclick = () => {
      const backupData = {
        app: 'workBee',
        version: 2,
        exported_at: new Date().toISOString(),
        user: accountUser ? { username: accountUser.username, display_name: accountUser.display_name, school: accountUser.school, headline: accountUser.headline, mascot: currentMascot } : null,
        custom_avatar: !!userCustomAvatar,
        profile: profile(),
        preferences: preferences(),
        applications: savedApplications,
        target_term: $('target-term')?.value || 'summer-2027',
        work_environment: $('work-environment')?.value || 'any'
      };
      download(JSON.stringify(backupData, null, 2), 'workbee-account-backup.json', 'application/json;charset=utf-8');
    };
  }
  if ($('export-tracker-btn')) {
    $('export-tracker-btn').onclick = () => download(applicationsCSV(savedApplications), 'workbee-applications.csv', 'text/csv;charset=utf-8');
  }
  const exportDeadlinesIcs = () => {
    const ics = pipelineCalendarIcs(savedApplications);
    download(ics, 'workbee-deadlines.ics', 'text/calendar;charset=utf-8');
  };
  if ($('export-deadlines-ics')) $('export-deadlines-ics').onclick = exportDeadlinesIcs;
  if ($('settings-deadlines-ics')) $('settings-deadlines-ics').onclick = exportDeadlinesIcs;
  if ($('target-term')) {
    $('target-term').value = localStorage.getItem('workbee.target_term') || 'summer-2027';
    $('target-term').onchange = () => localStorage.setItem('workbee.target_term', $('target-term').value);
  }
  if ($('work-environment')) {
    $('work-environment').value = localStorage.getItem('workbee.work_environment') || 'any';
    $('work-environment').onchange = () => localStorage.setItem('workbee.work_environment', $('work-environment').value);
  }
  if($('saved-stage'))$('saved-stage').onchange=renderSavedApplications;
  if($('reload-applications'))$('reload-applications').onclick=loadSavedApplications;
  if($('export-applications'))$('export-applications').onclick=()=>download(applicationsCSV(savedApplications),'workbee-applications.csv','text/csv;charset=utf-8');
  if($('toggle-view-board')){
    $('toggle-view-board').onclick=()=>{
      trackerLayout='board';
      $('toggle-view-board').classList.add('active');
      $('toggle-view-board').setAttribute('aria-pressed','true');
      $('toggle-view-list').classList.remove('active');
      $('toggle-view-list').setAttribute('aria-pressed','false');
      renderSavedApplications();
    };
  }
  if($('toggle-view-list')){
    $('toggle-view-list').onclick=()=>{
      trackerLayout='list';
      $('toggle-view-list').classList.add('active');
      $('toggle-view-list').setAttribute('aria-pressed','true');
      $('toggle-view-board').classList.remove('active');
      $('toggle-view-board').setAttribute('aria-pressed','false');
      renderSavedApplications();
    };
  }
  const customAppDialog=$('custom-app-dialog');
  if($('open-custom-app-dialog')&&customAppDialog)$('open-custom-app-dialog').onclick=()=>customAppDialog.showModal();
  if($('close-custom-app-dialog')&&customAppDialog)$('close-custom-app-dialog').onclick=()=>customAppDialog.close();
  if($('cancel-custom-app')&&customAppDialog)$('cancel-custom-app').onclick=()=>customAppDialog.close();
  const customForm=$('custom-app-form');
  if(customForm){
    customForm.onsubmit=async event=>{
      event.preventDefault();
      const title=$('custom-role-title')?.value?.trim(),company=$('custom-company')?.value?.trim();
      if(!title||!company)return;
      const submitBtn=$('save-custom-app'),msg=$('custom-app-message');
      if(submitBtn)submitBtn.disabled=true;
      if(msg){msg.className='notice';msg.textContent='Saving application…';}
      const body={
        title,company,
        status:$('custom-stage')?.value||'applied',
        deadline_date:$('custom-deadline')?.value||'',
        location:$('custom-location')?.value?.trim()||'',
        pay_quote:$('custom-pay')?.value?.trim()||'',
        apply_url:$('custom-url')?.value?.trim()||'',
        notes:$('custom-notes')?.value?.trim()||'',
      };
      try{
        if(accountUser){
          await accountFetch('applications/custom','POST',body);
          await loadSavedApplications();
        }else{
          const customId='custom:'+Date.now();
          saved[customId]=body.status;
          localStorage.setItem(SAVED_KEY,JSON.stringify(saved));
          savedApplications.unshift({
            id:customId,title:body.title,company:body.company,status:body.status,
            locations:body.location?[body.location]:[],pay_quote:body.pay_quote,
            deadline_date:body.deadline_date,open:true,
            details:{notes:body.notes,next_action:'',follow_up:null,revision:1}
          });
          renderSavedApplications();
        }
        customForm.reset();
        customAppDialog?.close();
      }catch(err){
        if(msg){msg.className='notice error';msg.textContent=err.message||'Could not save application.';}
      }finally{if(submitBtn)submitBtn.disabled=false}
    };
  }
}
async function refreshAccount(){const generation=authGeneration;try{const data=await accountFetch('session');if(generation!==authGeneration)return;const changed=data.user?.username!==accountUser?.username||data.revision!==accountRevision;if(changed){if(isAccountPage&&hasAccountEdits&&data.user?.username===accountUser?.username){$('account-message').textContent='Your saved profile changed elsewhere. Reload saved account data when ready.';return}if(data.user?.username!==accountUser?.username)++authGeneration;if(!isAccountPage&&!isCustomToolPage){compared.clear();renderComparison()}accountView(data);if(!data.user){fill({});savedProfile={};saved={}}if(!isAccountPage||accountUser)await load()}else if(data.user){saved=data.applications||{};if(isAccountPage)await loadSavedApplications();else if(visibleJobs.length&&$('jobs'))$('jobs').replaceChildren(...visibleJobs.map(card))}}catch{}}
window.addEventListener('focus',refreshAccount);
if('BroadcastChannel' in window){const channel=new BroadcastChannel('workbee-account');channel.onmessage=event=>{if(event.data?.type==='saved')refreshAccount()}}
function setupAccountEmailAndReset(){
  if(!isAccountPage)return;
  const forgotBtn=document.getElementById('forgot-password-toggle');
  const reqForm=document.getElementById('password-reset-request-form');
  const confForm=document.getElementById('password-reset-confirm-form');
  const verifyForm=document.getElementById('verify-email-form');

  if(forgotBtn&&reqForm){
    forgotBtn.onclick=()=>reqForm.classList.toggle('hidden');
  }
  if(reqForm){
    reqForm.onsubmit=async event=>{
      event.preventDefault();
      const email=(document.getElementById('reset-request-email')?.value||'').trim();
      const status=document.getElementById('reset-request-status');
      try{
        const data=await accountFetch('password/request-reset','POST',{email});
        if(status)status.textContent=data.message||'Reset link requested.';
      }catch(err){
        if(status)status.textContent=err.message;
      }
    };
  }
  const resetToken=new URLSearchParams(window.location.search).get('reset_token');
  if(resetToken&&confForm){
    confForm.classList.remove('hidden');
    if(document.getElementById('auth-details'))document.getElementById('auth-details').open=true;
    switchAccountTab('tab-security');
    confForm.onsubmit=async event=>{
      event.preventDefault();
      const new_password=document.getElementById('reset-new-password')?.value||'';
      const status=document.getElementById('reset-confirm-status');
      try{
        const data=await accountFetch('password/reset','POST',{token:resetToken,new_password});
        if(status)status.textContent=data.message||'Password updated.';
        confForm.reset();
      }catch(err){
        if(status)status.textContent=err.message;
      }
    };
  }
  if(verifyForm){
    verifyForm.onsubmit=async event=>{
      event.preventDefault();
      const email=(document.getElementById('verify-email-input')?.value||'').trim();
      const status=document.getElementById('verify-email-status');
      try{
        const data=await accountFetch('email/request-verification','POST',{email});
        if(status)status.textContent=data.message||'Verification email sent.';
      }catch(err){
        if(status)status.textContent=err.message;
      }
    };
  }
}

async function hydrateAccountPracticeSummary(){
  if(!isAccountPage)return;
  const panel=document.getElementById('account-practice-summary');
  const metricsEl=document.getElementById('account-practice-metrics');
  const listEl=document.getElementById('account-practice-list');
  if(!panel||!listEl)return;
  try{
    const res=await fetch('/api/account/practice-history');
    if(!res.ok)return;
    const data=await res.json();
    const items=data.items||[];
    if(!items.length)return;
    const interviews=items.filter(i=>i.kind==='interview');
    const preps=items.filter(i=>i.kind==='prep');
    const sandboxes=items.filter(i=>i.kind==='sandbox'&&i.score===100);
    const scored=interviews.filter(i=>typeof i.score==='number');
    const avgScore=scored.length?Math.round(scored.reduce((a,b)=>a+b.score,0)/scored.length):null;
    if(metricsEl){
      metricsEl.textContent=`${interviews.length} interviews${avgScore!==null?` (${avgScore}% avg)`:''} · ${preps.length} prep packs · ${sandboxes.length} sandbox solved`;
    }
    listEl.replaceChildren();
    items.slice(0,6).forEach(item=>{
      const row=make('div',undefined,'notice');
      row.style.display='flex';
      row.style.justifyContent='space-between';
      row.style.alignItems='center';
      row.style.marginTop='.5rem';
      const left=make('div');
      left.append(make('strong',`[${item.kind}] ${item.company||'workBee'} — ${item.title||'Session'}`));
      if(item.created_at)left.append(make('small',' · '+relativeTime(item.created_at),'muted'));
      row.append(left);
      if(typeof item.score==='number')row.append(make('span',`${item.score}%`,'prep-badge '+(item.score>=70?'pass':'')));
      if(item.id){
        const delH=make('button','Delete','secondary text-danger');
        delH.type='button';
        delH.style.marginLeft='8px';
        delH.style.padding='3px 8px';
        delH.style.fontSize='11px';
        delH.onclick=async()=>{
          delH.disabled=true;
          try{
            const r=await fetch('/api/account/practice-history/'+encodeURIComponent(item.id),{method:'DELETE'});
            if(r.ok)row.remove();
          }catch(_){}
          finally{delH.disabled=false;}
        };
        row.append(delH);
      }
      listEl.append(row);
    });
    panel.classList.remove('hidden');
  }catch(_){}
}

async function setupApplyMaterials(){
  if(!isAccountPage)return;
  const form=document.getElementById('apply-materials-form');
  if(!form)return;
  const status=document.getElementById('apply-materials-status');
  try{
    const res=await fetch('/api/account/apply-materials');
    if(res.ok){
      const d=await res.json();
      if($('mat-name'))$('mat-name').value=d.applicant_name||'';
      if($('mat-email'))$('mat-email').value=d.applicant_email||'';
      if($('mat-phone'))$('mat-phone').value=d.phone||'';
      if($('mat-work-auth'))$('mat-work-auth').value=d.work_authorization||'';
      if($('mat-portfolio'))$('mat-portfolio').value=d.portfolio_url||'';
      if($('mat-note'))$('mat-note').value=d.default_note||'';
    }
  }catch(_){}
  form.onsubmit=async event=>{
    event.preventDefault();
    const btn=$('save-materials-btn');
    if(btn)btn.disabled=true;
    try{
      const payload={
        applicant_name:$('mat-name')?.value||'',
        applicant_email:$('mat-email')?.value||'',
        phone:$('mat-phone')?.value||'',
        work_authorization:$('mat-work-auth')?.value||'',
        portfolio_url:$('mat-portfolio')?.value||'',
        default_note:$('mat-note')?.value||'',
      };
      const data=await accountFetch('apply-materials','PUT',payload);
      if(status)status.textContent=data.ok?'Saved! Ready for 1-click auto-apply.':'Saved.';
    }catch(err){
      if(status)status.textContent=err.message;
    }finally{
      if(btn)btn.disabled=false;
    }
  };
}

setupAccountEmailAndReset();
hydrateAccountPracticeSummary();
setupApplyMaterials();
async function start(){const generation=authGeneration;const initialLoad=(!isAccountPage&&!isCustomToolPage)?load():null;try{const data=await accountFetch('session');if(generation===authGeneration){accountView(data);if(isAccountPage&&accountUser)await load();else if(!isAccountPage&&!isCustomToolPage&&data?.user)await load()}}catch(error){if(generation===authGeneration&&$('account-message'))$('account-message').textContent='Account storage is unavailable. You can continue in guest mode.'}if(initialLoad)await initialLoad}start();

document.addEventListener('workbee:bee-search',event=>{if(isAccountPage||isCustomToolPage)return;const p=event.detail||{};fillPreferences({career_fields:p.career_fields||[],opportunity_types:p.opportunity_types||[],workplaces:p.workplaces||[],query:String(p.query||'').slice(0,200),sort:'newest'});hasAccountEdits=true;refreshFilters();$('results').scrollIntoView({behavior:'smooth'})});

function relevantSources(){return [...sourceTimes.values()].filter(s=>$('include-community')?.checked||s.source!=='simplify'&&!s.key.startsWith('simplify:'))}
function isFreshSource(source){return !source.error&&source.checked_at&&Date.now()-Date.parse(source.checked_at)<=30*60000}
function updateSourceTimes(rows){for(const row of rows||[]){const old=sourceTimes.get(row.key),time=Date.parse(row.attempted_at||row.checked_at)||0,previous=Date.parse(old?.attempted_at||old?.checked_at)||0;if(!old||time>=previous)sourceTimes.set(row.key,row)}if(isAccountPage||isCustomToolPage)return;const current=relevantSources();$('freshness-note').textContent=current.filter(isFreshSource).length+' of '+current.length+' sources checked successfully within 30 minutes. Timestamps update when a source check finishes.';const details=section('Source checks · '+current.length+' feeds'),grid=make('div',undefined,'source-refresh-grid');for(const source of current.sort((a,b)=>a.company.localeCompare(b.company)||a.key.localeCompare(b.key))){const row=make('div',undefined,'source-refresh-row'),text=make('div'),title=make('strong',source.company);text.append(title);const when=source.checked_at?new Date(source.checked_at).toLocaleString():'Never checked successfully',note=make('p','Last successful check: '+when,'notice muted');note.title=source.checked_at||'';text.append(note);if(source.error)text.append(make('p',source.error+(source.attempted_at?' · Last attempt '+new Date(source.attempted_at).toLocaleString():''),'notice unknown'));const jobSource=refreshJob?.sources.find(s=>s.key===source.key);if(jobSource&&refreshJob.status==='running')text.append(make('p',({pending:'Waiting',running:'Checking now',refreshed:'Updated',skipped:'Already checked recently',error:'Check failed',cancelled:'Cancelled'})[jobSource.status]||jobSource.status,'notice'));const button=make('button','Refresh source','secondary');button.type='button';button.disabled=refreshJob?.status==='running';button.setAttribute('aria-label','Refresh '+source.company+' '+source.key.split(':')[0]+' source');button.onclick=()=>startSourceRefresh({boards:[source.key]});row.append(text,button);grid.append(row)}details.append(grid);const wasOpen=$('sources').querySelector('details')?.open;details.open=!!wasOpen;$('sources').replaceChildren(details)}
async function refreshRequest(path='',body){const response=await fetch('/api/careers/refresh'+path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});const data=await response.json();if(!response.ok)throw new Error(apiError(data,'Could not check source status.'));return data}
function showRefresh(state){refreshJob=state||null;const active=state?.status==='running';$('refresh-start').disabled=!!active;$('refresh-scope').disabled=!!active;$('refresh-cancel').classList.toggle('hidden',!active);$('refresh-cancel').disabled=Boolean(state?.cancel_requested);$('refresh-progress').classList.toggle('hidden',!state);if(state){$('refresh-meter').max=state.total||1;$('refresh-meter').value=state.completed||0;const counts=state.sources.reduce((m,s)=>(m[s.status]=(m[s.status]||0)+1,m),{});$('refresh-message').textContent=(active?state.cancel_requested?'Cancelling refresh…':'Checking sources…':state.message)+' '+state.completed+' / '+state.total+' sources · '+(counts.refreshed||0)+' refreshed · '+(counts.skipped||0)+' skipped · '+(counts.error||0)+' failed.';updateSourceTimes([])}}
async function checkRefreshStatus(){if(isAccountPage||isCustomToolPage)return;clearTimeout(refreshTimer);try{const data=await refreshRequest();const oldId=refreshJob?.status==='running'?refreshJob.id:null;showRefresh(data.refresh);updateSourceTimes(data.sources);if(data.refresh?.status==='running'&&!document.hidden)refreshTimer=setTimeout(checkRefreshStatus,2500);if(oldId&&data.refresh?.id===oldId&&data.refresh.status!=='running'&&lastReloadedRefresh!==oldId){lastReloadedRefresh=oldId;offset=0;await load()}}catch(error){$('refresh-message').textContent=error.message+' Use Refresh opportunities to retry.';$('refresh-start').disabled=false}}
async function startSourceRefresh(scope){if(isAccountPage||isCustomToolPage)return;clearTimeout(refreshTimer);let body=scope;if(!body){if($('refresh-scope').value==='selected'&&!choices.company.length){$('refresh-message').textContent='Select one or more employers in the filters first, or choose All employer sources.';return}body={companies:$('refresh-scope').value==='selected'?choices.company:[],include_community:$('include-community')?.checked??false}}$('refresh-start').disabled=true;$('refresh-message').textContent='Starting an on-demand check…';try{const data=await refreshRequest('',body);showRefresh(data.refresh);if(data.joined)$('refresh-message').textContent='Joining the source refresh already in progress.';if(data.refresh?.status==='completed'){if((data.refresh.remaining||0)>0){refreshTimer=setTimeout(()=>startSourceRefresh(scope),150)}else{await checkRefreshStatus();if(lastReloadedRefresh!==data.refresh.id){lastReloadedRefresh=data.refresh.id;offset=0;await load()}}}else{await checkRefreshStatus()}}catch(error){if(String(error.message||'').includes('starting')){refreshTimer=setTimeout(()=>startSourceRefresh(scope),1500);return}$('refresh-message').textContent=error.message;$('refresh-start').disabled=false}}
if(!isAccountPage&&!isCustomToolPage){$('refresh-start').onclick=()=>startSourceRefresh();$('refresh-cancel').onclick=async()=>{if(!refreshJob)return;$('refresh-cancel').disabled=true;try{await refreshRequest('/'+encodeURIComponent(refreshJob.id)+'/cancel',{});await checkRefreshStatus()}catch(error){$('refresh-message').textContent=error.message;$('refresh-cancel').disabled=false}};document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(refreshTimer);else if(refreshJob?.status==='running')checkRefreshStatus()});checkRefreshStatus()}
