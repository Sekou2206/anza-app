const TREND_TOOL = {
  name: 'tendances',
  description: 'Les tendances et actualités de la semaine utiles à cette activité',
  input_schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            titre: { type: 'string' },
            pourquoi: { type: 'string' },
            idee: { type: 'string' },
            format: { type: 'string', enum: ['Story', 'Carrousel', 'Post'] },
            angle: { type: 'string', enum: ['Erreurs', 'Conseils', 'Histoire', 'Preuve', 'Offre', 'Coulisses', 'Objection', 'Occasion'] },
            hashtags: { type: 'array', items: { type: 'string' } },
            jusqu_au: { type: 'string' },
            source: { type: 'string' }
          },
          required: ['titre', 'pourquoi', 'idee', 'hashtags', 'jusqu_au']
        }
      }
    },
    required: ['items']
  }
};
let trendsBusy = false;
const longDate = d => toDate(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function activeTrends() {
  const t = iso(Date.now());
  return ((st.trends && st.trends.items) || []).filter(x => x && x.until >= t);
}
function trendsDue() { return !st.trends || st.trends.at !== iso(Date.now()); }
function cleanTrend(x) {
  const today = iso(Date.now()), max = iso(Date.now() + 45 * DAY);
  let until = /^\d{4}-\d{2}-\d{2}$/.test(String(x.jusqu_au || '')) ? x.jusqu_au : iso(Date.now() + 7 * DAY);
  if (until > max) until = max;
  const src = /^https:\/\/[^\s"'<>]+$/.test(String(x.source || '')) ? String(x.source).slice(0, 300) : '';
  const tags = (Array.isArray(x.hashtags) ? x.hashtags : []).map(t => slug(t)).filter(t => t.length > 2 && t.length < 30).slice(0, 5);
  const clip = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  return {
    title: clip(x.titre, 90), why: clip(x.pourquoi, 220), idea: clip(x.idee, 260),
    format: ['Story', 'Carrousel', 'Post'].includes(x.format) ? x.format : 'Story',
    angle: ANGLES.includes(x.angle) ? x.angle : 'Conseils', tags, until, src
  };
}
async function aiTrends(force) {
  if (trendsBusy || !aiOn() || !canWrite()) return false;
  if (!force && !trendsDue()) return false;
  if (!force && st.trendsTry === iso(Date.now())) return false;
  trendsBusy = true; st.trendsTry = iso(Date.now());
  const p = st.profile, today = iso(Date.now());
  const ask = `Nous sommes le ${longDate(today)}. Activité : ${p.business || ''}, ${p.activity || ''}. Secteur : ${p.sector || sectorKey()}. Lieu : ${p.city || 'non précisé'}. Clients idéaux : ${p.target || ''}.
Cherche sur le web ce qui se passe CETTE semaine et dans les 14 prochains jours, là où se trouve cette personne et dans son secteur : actualité, événements locaux, temps forts, sujets et formats qui marchent en ce moment sur Instagram et TikTok, sujets dont parlent ses clients.
Ignore tout ce qui est déjà terminé, même si c’était récent. Pas de sujet politique, de drame ou de faits divers.
Garde 5 idées au plus, utiles tout de suite pour cette activité. Pour chacune : un titre court, pourquoi c’est le moment (une phrase), une idée de contenu concrète pour cette activité, le format, l’angle, 3 à 5 hashtags réellement utilisés en ce moment (sans #), la date jusqu’à laquelle c’est pertinent (AAAA-MM-JJ, jamais avant aujourd’hui) et l’adresse de la source.
Réponds en appelant l’outil tendances.`;
  try {
    const r = await callClaude('trends', NIA_SYSTEM, [{ role: 'user', content: ask }], TREND_TOOL, 3000);
    const items = (Array.isArray(r.items) ? r.items : []).map(cleanTrend).filter(x => x.title && x.idea && x.until >= today).slice(0, 5);
    st.trends = { at: today, items };
    save();
    return true;
  } catch (e) {
    return false;
  } finally { trendsBusy = false; }
}

function staleMention(d) {
  const list = d.frames || d.slides || [];
  const txt = list.map(f => `${f.k || ''} ${f.t || ''} ${f.s || ''} ${f.p || ''}`).join(' ') + ' ' + (d.caption || '');
  const low = txt.toLowerCase();
  const hit = pastOccasions(60).find(o => {
    const n = o.name.toLowerCase().replace(/^(le|la|les|l’|l')\s*/, '');
    return n.length > 3 && low.includes(n);
  });
  return hit || null;
}
function freshen() {
  if (!canWrite()) return;
  const today = iso(Date.now());
  if (st.freshDay === today) return;
  st.freshDay = today;
  const bad = pastOccasionTags(150), cur = currentOccasion(), ck = cur ? cur.key : '';
  ((st.trends && st.trends.items) || []).filter(x => x.until < today).forEach(x => x.tags.forEach(t => bad.add(t)));
  if (st.trends && Array.isArray(st.trends.items)) st.trends.items = st.trends.items.filter(x => x.until >= today);
  const d = st.drafts || {};
  if (d.post && Array.isArray(d.post.tags)) {
    const keep = d.post.tags.filter(t => !bad.has(slug(t)));
    if (keep.length < d.post.tags.length) {
      const lim = TAG_LIMIT[d.post.net] || 5;
      d.post.tags = [...new Set(keep.concat(hashtags(d.post.net, keep.map(t => t.replace('#', '')))))].slice(0, lim);
    }
  }
  if (d.post && d.post.angle === 'Occasion' && d.post.occKey !== undefined && d.post.occKey !== ck) { regenPost(d.post); d.post.occKey = ck; }
  if (d.post && d.post.occKey === undefined) d.post.occKey = ck;
  if (d.story && d.story.type === 'Occasion' && d.story.occKey !== undefined && d.story.occKey !== ck) { d.story.frames = keepPhotos(d.story.frames, storyFrames('Occasion', d.story.subj)); d.story.ai = false; d.story.occKey = ck; }
  if (d.story && d.story.occKey === undefined) d.story.occKey = ck;
  rollCalendar();
  save();
}
function rollCalendar() {
  if (!st.onboarded || typeof planMonth !== 'function') return;
  const today = iso(Date.now()), past = pastOccasions(90);
  st.calNo = (st.calNo || []).filter(x => x >= today).slice(-80);
  const hold = st.calNo.map(date => ({ id: 'hold' + date, date, hold: true }));
  st.calendar.push(...hold);
  const before = new Set(st.calendar.map(e => e.id));
  try { planMonth(); } finally { st.calendar = st.calendar.filter(e => !e.hold); }
  st.calendar.forEach(e => { if (!before.has(e.id)) e.auto = true; });
  st.calendar.filter(e => e.date >= today && !e.done && e.auto).forEach(e => {
    const low = String(e.title || '').toLowerCase();
    if (past.some(o => { const n = o.name.toLowerCase().replace(/^(le|la|les|l’|l')\s*/, ''); return n.length > 3 && low.includes(n); })) {
      const c = currentOccasion();
      e.angle = c ? 'Occasion' : 'Conseil';
      e.title = 'Story ' + e.angle.toLowerCase() + ', ' + ((storyFrames(e.angle)[0] || {}).t || '');
    }
  });
}

function trendIdeaLink(x) {
  const subj = encodeURIComponent(x.title);
  return x.format === 'Story' ? `#/stories?type=${encodeURIComponent(x.angle === 'Occasion' ? 'Occasion' : x.angle === 'Offre' ? 'Offre' : x.angle === 'Coulisses' ? 'Coulisses' : 'Conseil')}&subj=${subj}` : `#/posts?angle=${encodeURIComponent(x.angle)}&subj=${subj}`;
}
function actuCard() {
  const tr = activeTrends(), occ = upcomingOccasions(30).slice(0, 3), ai = aiOn();
  const head = `<h3>L’actualité pour vous <small>${fdateL(iso(Date.now()))}</small>${ai ? `<button class="btn ghost sm" data-a="trendsRefresh" ${trendsBusy ? 'disabled' : ''}>${trendsBusy ? 'Recherche' : 'Actualiser'}</button>` : ''}</h3>`;
  const rows = tr.map(x => `<li><div class="grow"><b>${esc(x.title)}</b><span class="mute" style="display:block;font-size:13px;margin-top:2px">${esc(x.why)}</span><span style="display:block;font-size:14px;margin-top:6px">${esc(x.idea)}</span><small class="mute" style="display:block;margin-top:4px">Jusqu’au ${fdate(x.until)}${x.tags.length ? ' · ' + x.tags.slice(0, 3).map(t => '#' + esc(t)).join(' ') : ''}${x.src ? ` · <a href="${esc(x.src)}" target="_blank" rel="noopener noreferrer">source</a>` : ''}</small></div><a class="btn sec sm" href="${trendIdeaLink(x)}">Créer</a></li>`).join('');
  const occRows = occ.map(o => `<li><div class="grow"><b>${esc(o.name)}</b><span class="mute" style="display:block;font-size:13px;margin-top:2px">${esc(uc(occWhen(o)))}${o.live ? '' : ', le ' + fdate(iso(o.date))} · #${esc(o.tag)}</span></div><a class="btn sec sm" href="#/stories?type=Occasion&subj=${encodeURIComponent(o.name)}">Préparer</a></li>`).join('');
  const note = ai ? (tr.length ? '' : `<p class="mute" style="font-size:14px;margin-top:8px">${trendsBusy ? 'Nia cherche ce qui se passe en ce moment autour de votre activité.' : 'Nia regarde l’actualité une fois par jour pour vous proposer des sujets du moment.'}</p>`)
    : '<p class="mute" style="font-size:13px;margin-top:8px">Avec le Magasin, Nia lit aussi l’actualité du jour pour vous proposer des sujets et des hashtags du moment.</p>';
  return `<div class="card actu" style="margin-top:16px">${head}${note}${tr.length ? `<ul class="list" style="margin-top:8px">${rows}</ul>` : ''}${occRows ? `<p class="kick" style="margin:14px 0 4px">Les temps forts à venir</p><ul class="list">${occRows}</ul>` : ''}</div>`;
}
A.trendsRefresh = async () => { if (trendsBusy) return; const p = aiTrends(true); refresh(); const ok = await p; refresh(); toast(ok ? 'Actualité mise à jour' : 'Impossible de lire l’actualité pour le moment'); };

(() => {
  const lay = layout;
  layout = function () { try { freshen(); } catch (e) {} return lay.apply(this, arguments); };
  const home = VIEWS.accueil;
  VIEWS.accueil = () => {
    const h = home(), card = actuCard();
    const k = h.indexOf('<div class="card" style="margin-top:16px"><h3>Idées du jour');
    return k < 0 ? h + card : h.slice(0, k) + card + h.slice(k);
  };
  const after = AFTER.accueil;
  AFTER.accueil = () => { if (after) after(); if (aiOn() && trendsDue() && !trendsBusy && st.trendsTry !== iso(Date.now())) aiTrends(false).then(ok => { if (ok && route && route.name === 'accueil') refresh(); }); };
  const ideas = dailyIdeas;
  dailyIdeas = function () {
    const out = ideas.apply(this, arguments), tr = activeTrends()[0];
    if (tr) out.unshift({ t: tr.title, w: tr.idea, h: trendIdeaLink(tr) });
    return out.slice(0, 3);
  };
  const tags = hashtags;
  hashtags = function (net, extra, shuffle) {
    const tr = activeTrends().find(x => x.tags.length);
    const more = (extra || []).slice();
    if (tr && net !== 'LinkedIn' && !more.includes(tr.tags[0])) more.push(tr.tags[0]);
    return tags.call(this, net, more, shuffle);
  };
  const br = brief;
  brief = function () {
    const o = JSON.parse(br.apply(this, arguments));
    o.date_du_jour = longDate(iso(Date.now()));
    o.tendances_du_moment = activeTrends().map(x => `${x.title} (jusqu’au ${x.until}) : ${x.why}`);
    o.evenements_a_venir = upcomingOccasions(30).slice(0, 4).map(x => `${x.name}, ${occWhen(x)}`);
    o.evenements_passes_a_ne_pas_citer = pastOccasions(60).map(x => x.name);
    o.regle_actualite = 'Ne parle jamais d’un événement déjà passé. Appuie toi sur la date du jour, les tendances du moment et les événements à venir.';
    return JSON.stringify(o);
  };
  ['stories', 'posts'].forEach(v => {
    const base = VIEWS[v];
    VIEWS[v] = () => {
      const h = base(), d = v === 'stories' ? storyDraft() : postDraft(), hit = staleMention(d);
      if (!hit) return h;
      const tip = `<div class="tip warn" style="margin-bottom:14px"><i>!</i><div>Ce contenu parle de « ${esc(hit.name)} », qui est déjà passé. <button class="btn sec sm" data-a="${v === 'stories' ? 'storyGen' : 'pGen'}" style="margin-left:6px">Réécrire pour aujourd’hui</button></div></div>`;
      const k = h.indexOf('<div class="grid g12">');
      return k < 0 ? tip + h : h.slice(0, k) + tip + h.slice(k);
    };
  });
  const st0 = A.storyType;
  A.storyType = el => { st0(el); const c = currentOccasion(); storyDraft().occKey = c ? c.key : ''; save(); };
  const del = A.evDel;
  A.evDel = () => { const e = window._ev; if (e && e.date >= iso(Date.now())) st.calNo = (st.calNo || []).concat(e.date).slice(-80); del(); };
  const rp = regenPost;
  regenPost = function (d) { rp.apply(this, arguments); const c = currentOccasion(); d.occKey = c ? c.key : ''; };
})();
