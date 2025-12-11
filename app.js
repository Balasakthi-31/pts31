// app.js - PlayToStudy frontend logic
// NOTE: For email flows, set window.backendAvailable = true and window.backendBase to your backend URL.

window.backendBase = 'http://localhost:4000'; // change when deploying backend
window.backendAvailable = false; // set true if you run the backend

// ---------------- Storage helpers ----------------
function readJSON(k, fallback){ try{ return JSON.parse(localStorage.getItem(k) || 'null') || fallback;}catch(e){return fallback;} }
function writeJSON(k,v){ localStorage.setItem(k, JSON.stringify(v)); }

// ---------- Auth helpers ----------
async function sha256(str){
  const enc = new TextEncoder(); const buf = enc.encode(str);
  const h = await crypto.subtle.digest('SHA-256', buf); return Array.from(new Uint8Array(h)).map(b=>b.toString(16).padStart(2,'0')).join('');
}

function getAllUsers(){ return readJSON('playtostudy_users', []); }
function saveAllUsers(u){ writeJSON('playtostudy_users', u); }

async function createUser({name, email, password, role='student'}){
  email = email.toLowerCase();
  const users = getAllUsers();
  if(users.find(x=>x.email===email)) throw new Error('User already exists');
  const hash = await sha256(password);
  users.push({ name, email, passwordHash:hash, role, verified: window.backendAvailable ? 0 : 1 });
  saveAllUsers(users);
  // session
  localStorage.setItem('playtostudy_session', JSON.stringify({ email }));
  // Optionally notify backend to create user (if backendAvailable)
  if(window.backendAvailable){
    try {
      await fetch(window.backendBase + '/api/create-user', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name, email, password, role })});
    } catch(e){ console.warn('backend create-user failed', e); }
  }
  return { name, email, role };
}

async function signIn({ email, password }){
  email = email.toLowerCase();
  const users = getAllUsers();
  const u = users.find(x=>x.email===email);
  if(!u) throw new Error('No such user');
  const hash = await sha256(password);
  if(hash !== u.passwordHash) throw new Error('Invalid password');
  // if backend verification required, you can check u.verified
  if(window.backendAvailable && u.verified === 0) {
    // optionally check backend for verified status
    // but for demo, allow sign-in
  }
  localStorage.setItem('playtostudy_session', JSON.stringify({ email }));
  return u;
}

function signOut(){ localStorage.removeItem('playtostudy_session'); window.location='index.html'; }
function getCurrentUser(){ const s = readJSON('playtostudy_session', null); if(!s) return null; return getAllUsers().find(x=>x.email===s.email) || null; }
function ensureSignedIn(){ const u = getCurrentUser(); if(!u) { window.location='index.html'; throw new Error('Not signed in'); } return u; }

// ---------- Results storage ----------
function getAllResults(){ return readJSON('playtostudy_results', []); }
function getResultsForUser(email){ return getAllResults().filter(r=>r.userEmail===email); }
function saveResultForCurrentUser(result){
  const cur = getCurrentUser(); if(!cur) throw new Error('Not signed in');
  const all = getAllResults(); all.push({ userEmail: cur.email, ...result }); writeJSON('playtostudy_results', all);
}

// ---------- Email helpers ----------
async function requestEmailVerification(email){
  if(!window.backendAvailable) return { ok:false, message:'No backend' };
  return fetch(window.backendBase + '/api/send-verification', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ email })});
}
window.requestEmailVerification = requestEmailVerification;

// ---------- Mock OCR & File handling ----------
async function mockExtractText(file){
  // if plain text, read; else return summary mock
  if(file.type.startsWith('text/')) return await file.text();
  return `Extracted (mock) text from ${file.name}. Use backend OCR for real extraction.`;
}

// ---------- Mock AI Generators ----------
function simpleSplitIntoSentences(text){ return text.replace(/\n+/g,' ').split(/[.?!]\s+/).map(s=>s.trim()).filter(Boolean); }
function mockGenerateMCQs(text,count=5){ const s = simpleSplitIntoSentences(text); const qs=[]; for(let i=0;i<count;i++){ const q = s[i % s.length] || 'Sample question.'; const correct = q.split(' ').slice(0,4).join(' '); qs.push({ id:'mcq-'+i, type:'mcq', question:'Explain: '+q, options:[correct, correct+' X', correct+' Y', correct+' Z'], answerIndex:0 }); } return qs; }
function mockGenerateTFs(text,count=5){ const s = simpleSplitIntoSentences(text); return s.slice(0,count).map((t,i)=>({ id:'tf-'+i, type:'tf', question:'Is this statement true? '+t, answer: Math.random()>0.5 })); }
function mockGenerateFillBlanks(text,count=5){ const s = simpleSplitIntoSentences(text); return s.slice(0,count).map((t,i)=>{ const words=t.split(' '); const idx=Math.min(1, Math.floor(words.length/3)); const ans=words[idx]||'_'; words[idx]='_____'; return { id:'fb-'+i, type:'fill', question: words.join(' '), answer: ans }; }); }
function mockGenerateFlashcards(text,count=5){ const s = simpleSplitIntoSentences(text); return s.slice(0,count).map((t,i)=>({ id:'fc-'+i, type:'flash', front: t.split(' ').slice(0,5).join(' ')+'...', back: t })); }
function mockGenerate(type, text, count){ switch(type){ case 'mcq': return mockGenerateMCQs(text,count); case 'tf': return mockGenerateTFs(text,count); case 'fill': return mockGenerateFillBlanks(text,count); case 'flash': return mockGenerateFlashcards(text,count); default: return []; } }
window.mockGenerate = mockGenerate;

// ---------- Game renderers ----------
function renderGame(questions, rootEl, onFinish){
  if(!questions || questions.length===0) { rootEl.innerHTML = '<div class="muted">No questions</div>'; return; }
  const t = questions[0].type;
  if(t==='mcq') renderMCQ(questions, rootEl, onFinish);
  else if(t==='tf') renderTF(questions, rootEl, onFinish);
  else if(t==='fill') renderFill(questions, rootEl, onFinish);
  else if(t==='flash') renderFlash(questions, rootEl, onFinish);
}

function renderMCQ(questions, root, onFinish){
  let idx=0, score=0; root.innerHTML=''; const container = document.createElement('div'); root.appendChild(container);
  function show(){
    container.innerHTML='';
    const q = questions[idx];
    const title = document.createElement('div'); title.innerHTML = `<strong>Q ${idx+1}/${questions.length}</strong>`; container.appendChild(title);
    const qn = document.createElement('div'); qn.className='mt'; qn.textContent=q.question; container.appendChild(qn);
    q.options.forEach((opt,i)=>{ const b = document.createElement('button'); b.className='option-btn'; b.textContent=opt; b.onclick = ()=>{ if(i===q.answerIndex) score++; Array.from(container.querySelectorAll('button')).forEach(x=>x.disabled=true); setTimeout(()=>{ idx++; if(idx<questions.length) show(); else onFinish({ type:'mcq', total:questions.length, score, date:new Date().toISOString() }); }, 400); }; container.appendChild(b); });
    const sc = document.createElement('div'); sc.className='mt small muted'; sc.textContent = `Score: ${score}`; container.appendChild(sc);
  }
  show();
}

function renderTF(questions, root, onFinish){
  let idx=0, score=0; root.innerHTML=''; const container = document.createElement('div'); root.appendChild(container);
  function show(){ container.innerHTML=''; const q=questions[idx]; const t=document.createElement('div'); t.innerHTML=`<strong>Q ${idx+1}/${questions.length}</strong>`; container.appendChild(t); const qn=document.createElement('div'); qn.className='mt'; qn.textContent=q.question; container.appendChild(qn);
    const tbtn=document.createElement('button'); tbtn.className='option-btn'; tbtn.textContent='True'; tbtn.onclick=()=>{ if(q.answer===true) score++; next(); }; container.appendChild(tbtn);
    const fbtn=document.createElement('button'); fbtn.className='option-btn'; fbtn.textContent='False'; fbtn.onclick=()=>{ if(q.answer===false) score++; next(); }; container.appendChild(fbtn);
    const sc = document.createElement('div'); sc.className='mt small muted'; sc.textContent = `Score: ${score}`; container.appendChild(sc);
  }
  function next(){ idx++; if(idx<questions.length) show(); else onFinish({ type:'tf', total:questions.length, score, date:new Date().toISOString() }); }
  show();
}

function renderFill(questions, root, onFinish){
  let idx=0, score=0; root.innerHTML=''; const container=document.createElement('div'); root.appendChild(container);
  function show(){ container.innerHTML=''; const q=questions[idx]; const t=document.createElement('div'); t.innerHTML=`<strong>Q ${idx+1}/${questions.length}</strong>`; container.appendChild(t); const qn=document.createElement('div'); qn.className='mt'; qn.textContent=q.question; container.appendChild(qn);
    const input=document.createElement('input'); input.type='text'; input.placeholder='Type answer'; input.style.marginTop='8px'; container.appendChild(input);
    const btn=document.createElement('button'); btn.className='btn primary mt'; btn.textContent='Submit'; btn.onclick=()=>{ if(input.value.trim().toLowerCase()===(q.answer||'').toLowerCase()) score++; idx++; if(idx<questions.length) show(); else onFinish({ type:'fill', total:questions.length, score, date:new Date().toISOString() }); }; container.appendChild(btn);
    const sc=document.createElement('div'); sc.className='mt small muted'; sc.textContent=`Score: ${score}`; container.appendChild(sc);
  }
  show();
}

function renderFlash(questions, root, onFinish){
  let idx=0; root.innerHTML=''; const container=document.createElement('div'); root.appendChild(container);
  function show(){ container.innerHTML=''; const title=document.createElement('div'); title.innerHTML=`<strong>Flash ${idx+1}/${questions.length}</strong>`; container.appendChild(title);
    const card=document.createElement('div'); card.className='flashcard mt'; card.textContent=questions[idx].front; container.appendChild(card);
    const flip=document.createElement('button'); flip.className='btn mt'; flip.textContent='Flip'; flip.onclick=()=>{ card.textContent = card.textContent===questions[idx].front ? questions[idx].back : questions[idx].front; };
    const nextBtn=document.createElement('button'); nextBtn.className='btn mt'; nextBtn.textContent = (idx+1<questions.length)?'Next':'Finish'; nextBtn.onclick = ()=>{ idx++; if(idx<questions.length) show(); else onFinish({ type:'flash', total:questions.length, date:new Date().toISOString() }); };
    container.appendChild(flip); container.appendChild(nextBtn);
  }
  show();
}

// ---------- Utilities exposed globally ----------
window.createUser = createUser;
window.signIn = signIn;
window.signOut = signOut;
window.getCurrentUser = getCurrentUser;
window.ensureSignedIn = ensureSignedIn;
window.getAllUsers = getAllUsers;
window.getAllResults = getAllResults;
window.getResultsForUser = getResultsForUser;
window.saveResultForCurrentUser = saveResultForCurrentUser;
window.mockExtractText = mockExtractText;
window.mockGenerate = mockGenerate;
window.renderGame = renderGame;

// ---------- Dark mode & UI helpers ----------
function toggleDarkMode(){
  document.body.classList.toggle('dark');
  const on = document.body.classList.contains('dark');
  localStorage.setItem('playtostudy_dark', JSON.stringify(on));
}
(function initTheme(){ const s = JSON.parse(localStorage.getItem('playtostudy_dark')||'false'); if(s) document.body.classList.add('dark'); })();

// ---------- Admin helper for reset / other tasks ----------
function getAllResultsForAdmin(){ return getAllResults(); }

// expose admin helpers
window.getAllResults = getAllResults;
window.getAllResultsForAdmin = getAllResultsForAdmin;

// ---------------- LOADER CONTROL ----------------
function showLoader() {
  document.getElementById("loader-overlay").style.display = "flex";
}

function hideLoader() {
  document.getElementById("loader-overlay").style.display = "none";
}

// Smooth loading on first page load
window.addEventListener("load", () => {
  hideLoader();
});

// Show loader on navigation clicks
document.addEventListener("click", (e) => {
  if (e.target.tagName === "A" && e.target.href) {
    showLoader();
  }
});
