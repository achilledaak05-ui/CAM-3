/* ============================================================
   CAM — APPLICATION MOBILE (espace membres)
   Structure : accueil / communauté / vie spirituelle / pratique
   ============================================================ */
(function(){
'use strict';
var E=window.EGL, C=window.EGLCAM;
function $(id){return document.getElementById(id)}
function esc(s){return E.esc(s)}
var ui={page:'accueil',mediaFavoris:[],member:null,memberProfile:null,memberRegistrations:[],memberAuthError:''};

/* Liste des départements : on accepte les deux emplacements possibles */
function departements(){
  return (E.DEPARTEMENTS||(C&&C.DEPARTEMENTS)||[]);
}

$('hd-church').textContent='CAM — Espace membres';
$('hd-logo').textContent='CAM';

/* Menu regroupé par usage (au lieu d'une liste plate de consignes) */
var GROUPS=[
  {titre:'🏠 Au quotidien',items:['accueil','membres','activites']},
  {titre:'🙏 Vie spirituelle',items:['enseignements','vie-spirituelle','contributions']},
  {titre:'👥 Communauté',items:['departements','notifications']}
];
var SOUS_TITRES={
  accueil:'Votre église, en un coup d’œil',membres:'Profil personnel et carte de membre',
  activites:'Cultes, événements et inscriptions',
  enseignements:'Prédications, Bible et médiathèque','vie-spirituelle':'Prières, témoignages, accompagnement',
  contributions:'Offrandes, dîmes, dons et projets',departements:'Groupes, responsables et plannings',
  notifications:'Communications et rappels',menu:'Toutes les fonctions'
};
var MENU_MAP={};E.MENU_MOBILE.forEach(function(m){MENU_MAP[m.id]=m});

/* Registres de la vie communautaire */
var AUTRES=[
  {id:'newcomers',label:'Nouveaux convertis',desc:'Accueil et orientation',ico:'🌱'},
  {id:'pastoral',label:'Suivi pastoral',desc:'Accompagnement confidentiel',ico:'🕊️'},
  {id:'children',label:'Enfants / classes',desc:'Classes et responsables',ico:'🧒'},
  {id:'house_groups',label:'Groupes de maison',desc:'Réunions et comptes rendus',ico:'🏠'},
  {id:'equipment',label:'Matériel',desc:'Inventaire et affectations',ico:'🎚️'},
  {id:'trainings',label:'Formations',desc:'Inscriptions et attestations',ico:'🎓'},
  {id:'library',label:'Bibliothèque',desc:'Documents et ressources',ico:'📚'},
  {id:'volunteers',label:'Bénévoles',desc:'Disponibilités et plannings',ico:'🤝'}
];

/* Les sessions membre et les contrôles d’origine exigent une API de même origine. */
var apiBase=/^https?:$/.test(location.protocol)?location.origin:'';

/* ---------- Navigation ---------- */
function renderFoot(){
  var items=[['accueil','🏠','Accueil'],['activites','📅','Activités'],['membres','👥','Membres'],['contributions','💰','Contributions'],['menu','☰','Menu']];
  $('foot').innerHTML=items.map(function(x){
    var active=ui.page===x[0];
    return '<button type="button" data-go="'+x[0]+'" class="'+(active?'on':'')+'"'+(active?' aria-current="page"':'')+'>'+
      '<span class="ico" aria-hidden="true">'+x[1]+'</span><span class="nav-label">'+x[2]+'</span></button>';
  }).join('');
}
$('foot').onclick=function(e){var b=e.target.closest('[data-go]');if(b)go(b.dataset.go)};
$('hd-menu').onclick=function(){go('menu')};
function go(p){
  ui.page=p;
  ui.animatePage=true;
  var m=MENU_MAP[p],a=findAutre(p);
  $('hd-title').textContent=m?m.label:(p==='menu'?'Menu':(a?a.label:'CAM'));
  $('hd-church').textContent=SOUS_TITRES[p]||'CAM — Espace membres';
  renderFoot();render();$('body').scrollTop=0;window.scrollTo(0,0);
}
function findAutre(id){return AUTRES.find(function(x){return x.id===id})}
function short(){return '<p class="mu small" style="margin-bottom:12px">'+esc(SOUS_TITRES[ui.page]||'CAM')+'</p>'}
function section(t,body){return '<div class="card"><h2>'+esc(t)+'</h2><hr>'+body+'</div>'}
function empty(t){return '<div class="empty">'+esc(t)+'</div>'}

function apiRequest(path,options){
  options=options||{};
  options.credentials='same-origin';
  return fetch(apiBase+path,options).then(function(response){
    if(response.status===204)return null;
    return response.text().then(function(text){
      var data={};
      if(text){
        try{data=JSON.parse(text)}
        catch(error){throw new Error('Réponse serveur invalide.')}
      }
      if(!response.ok){
        var error=new Error(data.message||'La demande serveur a échoué.');
        error.status=response.status;
        throw error;
      }
      return data;
    });
  });
}

function loadMemberData(member){
  ui.member=member;
  ui.memberLoadError='';
  return Promise.all([
    apiRequest('/api/member/profile'),
    apiRequest('/api/member/registrations')
  ]).then(function(results){
    ui.memberProfile=results[0].profile;
    ui.memberRegistrations=results[1].registrations||[];
  }).catch(function(error){
    ui.memberLoadError=error.message||'Impossible de charger votre espace membre.';
    throw error;
  });
}

/* ---------- Pages ---------- */
function render(){
  var h='';
  switch(ui.page){
    case 'accueil':h=pageAccueil();break;
    case 'membres':h=pageMembres();break;
    case 'activites':h=pageActivites();break;
    case 'enseignements':h=pageEnseignements();break;
    case 'vie-spirituelle':h=pageVieSpirituelle();break;
    case 'contributions':h=pageContributions();break;
    case 'departements':h=pageDepartements();break;
    case 'notifications':h=pageNotifications();break;
    case 'menu':h=pageMenu();break;
    default:h=pageAutres(ui.page);
  }
  var body=$('body');
  body.innerHTML=short()+h;
  if(ui.animatePage){
    body.classList.remove('page-enter');
    void body.offsetWidth;
    body.classList.add('page-enter');
    ui.animatePage=false;
    body.onanimationend=function(e){
      if(e.target===body&&e.animationName==='mobile-page-in'){
        body.classList.remove('page-enter');
        body.onanimationend=null;
      }
    };
  }
  bind();
}

function pageAccueil(){
  var notifs=E.list('notifications').slice(0,4);
  var events=E.list('events').filter(function(x){return (x.date||'')>=E.today()}).sort(function(a,b){return (a.date||'').localeCompare(b.date||'')}).slice(0,3);
  var welcome='<div class="welcome-surface"><img class="welcome-portrait" src="personne-souriante.svg" alt="Illustration d’une personne souriante">'+
      '<span class="welcome-kicker">ESPACE MEMBRES · CAM</span>'+
      '<h1>Bienvenue dans votre communauté</h1>'+
      '<p>Restez connectés à la vie de votre église.</p>'+
    '</div>';
  var stats=welcome+'<div class="stats">'+
      '<div class="stat"><b>'+(ui.member?'1':'—')+'</b><small>Compte actif</small></div>'+
      '<div class="stat ok"><b>'+E.list('events').length+'</b><small>Événements</small></div>'+
      '<div class="stat info"><b>'+ui.memberRegistrations.length+'</b><small>Mes inscriptions</small></div>'+
      '<div class="stat warn"><b>'+departements().length+'</b><small>Départements</small></div>'+
    '</div>';
  return stats+section('Actualités, annonces et informations principales',
      (notifs.length?notifs.map(function(n){return '<div class="item"><div class="grow"><div class="t">'+esc(n.titre)+'</div><div class="s">'+esc(n.corps||'')+' · '+esc(E.fmtShort(n.date))+'</div></div></div>'}).join(''):empty('Aucune annonce.')))+
    section('Verset du jour',
      '<div class="verse">« Car rien n’est impossible à Dieu. » <span class="mu">— Luc 1:37</span></div>'+
      '<p class="mu small">Programmes de lecture et médiathèque disponibles dans <b>Enseignements</b>.</p>')+
    section('Prochains rendez-vous',
      (events.length?events.map(function(e){return '<div class="item"><div class="grow"><div class="t">'+esc(e.titre)+'</div><div class="s">'+esc(E.fmtDate(e.date))+(e.heure?' à '+esc(e.heure):'')+(e.lieu?' · '+esc(e.lieu):'')+'</div></div></div>'}).join(''):empty('Aucun événement à venir.')))+
    section('Mon espace membre',
      ui.member
        ?'<p class="mu">Connecté en tant que <b>'+esc(ui.member.prenom+' '+ui.member.nom)+'</b>.</p><button class="btn sm" data-go="membres">Voir mon profil</button>'
        :'<p class="mu">Connectez-vous pour accéder à votre profil et vous inscrire aux événements.</p><button class="btn sm pri" data-go="membres">Se connecter</button>')+
    section('Accès rapide','<div class="tiles">'+
      '<button class="tile" data-go="activites"><span class="ico">📅</span><b>Activités</b><small>S’inscrire à un culte</small></button>'+
      '<button class="tile" data-go="contributions"><span class="ico">💰</span><b>Contributions</b><small>Faire une offrande</small></button>'+
      '<button class="tile" data-go="membres"><span class="ico">👥</span><b>Ma carte</b><small>Carte numérique</small></button>'+
      '<button class="tile" data-go="menu"><span class="ico">☰</span><b>Toutes les fonctions</b><small>Menu complet</small></button>'+
    '</div>');
}

function pageMembres(){
  if(!apiBase){
    return section('Connexion membre',
      '<p class="mu">La connexion sécurisée nécessite d’ouvrir cette application depuis le serveur CAM en HTTPS.</p>');
  }
  if(!ui.member){
    return section('Connexion membre',
      '<p class="mu">Connectez-vous avec les identifiants remis par l’administration. Seules vos propres informations seront affichées.</p>'+
      '<form id="member-login-form">'+
        '<div class="field"><label for="member-username">Identifiant</label><input id="member-username" autocomplete="username" required></div>'+
        '<div class="field"><label for="member-password">Mot de passe</label><input id="member-password" type="password" autocomplete="current-password" required></div>'+
        '<div class="btn-row"><button class="btn pri" type="submit">Se connecter</button></div>'+
        '<p class="mu small" id="member-auth-message" role="alert"'+(ui.memberAuthError?'':' hidden')+'>'+esc(ui.memberAuthError)+'</p>'+
      '</form>');
  }
  if(!ui.memberProfile){
    return section('Mon espace membre',
      '<p class="mu">'+esc(ui.memberLoadError||'Chargement de votre profil…')+'</p>'+
      '<button class="btn" id="member-logout" type="button">Déconnexion</button>');
  }

  var me=ui.memberProfile||{
    id:'',prenom:'',nom:'',tel:'',email:'',departement:'',naissance:''
  };

  var qr='';
  try{
    if(me.id){
      var qg=qrcode(0,'L');
      qg.addData('MEMBRE|'+me.id);
      qg.make();
      qr=qg.createImgTag(4,2);
    }else{
      qr='<span class="mu">QR indisponible</span>';
    }
  }catch(e){
    qr='<span class="mu">QR indisponible</span>';
  }

  return section('Mon profil personnel',
    '<p class="mu small">Connecté en tant que '+esc(ui.member.username)+'.</p>'+
    '<div class="grid g2">'+
      '<div class="field"><label>Prénoms</label><input id="pf-prenom" value="'+esc(me.prenom||'')+'"></div>'+
      '<div class="field"><label>Nom</label><input id="pf-nom" value="'+esc(me.nom||'')+'"></div>'+
      '<div class="field"><label>Téléphone</label><input id="pf-tel" value="'+esc(me.tel||'')+'"></div>'+
      '<div class="field"><label>E-mail</label><input id="pf-email" value="'+esc(me.email||'')+'"></div>'+
      '<div class="field"><label>Département ou groupe</label><select id="pf-dep">'+
        '<option value="">— Aucun —</option>'+
        departements().map(function(d){
          return '<option'+(d===me.departement?' selected':'')+'>'+esc(d)+'</option>';
        }).join('')+
      '</select></div>'+
      '<div class="field"><label>Date de naissance</label><input type="date" id="pf-naiss" value="'+esc(me.naissance||'')+'"></div>'+
    '</div>'+
    '<div class="btn-row"><button class="btn pri" id="pf-save">💾 Enregistrer mon profil</button><button class="btn" id="member-logout" type="button">Déconnexion</button></div>'
  )+
  section('Ma carte de membre numérique',
    '<div class="member-card">'+
      '<b>'+esc(E.state.settings.short)+'</b>'+
      '<div style="font-size:1.15em;margin:6px 0">'+esc(E.fullName(me))+'</div>'+
      '<div class="mu" style="color:inherit;opacity:.85">'+
        esc(me.departement||'Membre')+' · N° '+esc(me.id||'—')+
      '</div>'+
      '<div class="qr">'+qr+'</div>'+
    '</div>'+
    '<p class="mu small">Cette carte est personnelle. Le QR Code de l’église pour les offrandes est différent.</p>'
  )+
  section('Mon département ou groupe',
    '<p class="mu">'+esc(me.departement||'Aucun département renseigné')+'</p>'+
    '<button class="btn sm" data-go="departements">Voir les départements</button>'
  );
}

function pageActivites(){
  var ev=E.list('events').slice().sort(function(a,b){return (a.date||'').localeCompare(b.date||'')});
  var registrations=ui.memberRegistrations.slice().sort(function(a,b){return (b.registeredAt||'').localeCompare(a.registeredAt||'')});
  return section('Calendrier des cultes, réunions, séminaires et conférences',
      (ev.length?ev.map(function(e){
        var registration=registrations.find(function(r){return r.eventId===e.id});
        return '<div class="item"><div class="grow"><div class="t">'+esc(e.titre)+'</div><div class="s">'+esc(e.type||'')+' · '+esc(E.fmtDate(e.date))+(e.heure?' à '+esc(e.heure):'')+(e.lieu?' · '+esc(e.lieu):'')+'</div></div>'+
        '<div class="acts">'+(registration?'<span class="badge '+(registration.present?'ok':'warn')+'">'+(registration.present?'Présent':'Inscrit')+'</span>':'<button class="btn sm pri" data-inscrire="'+esc(e.id)+'">'+(ui.member?'S’inscrire':'Se connecter')+'</button>')+'</div></div>';
      }).join(''):empty('Aucun événement.')))+
    section('Détails des événements, lieux et horaires',
      ev.length?'<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Événement</th><th>Type</th><th>Date</th><th>Heure</th><th>Lieu</th></tr></thead><tbody>'+
        ev.map(function(e){return '<tr><td>'+esc(e.titre)+'</td><td>'+esc(e.type||'')+'</td><td>'+esc(E.fmtShort(e.date))+'</td><td>'+esc(e.heure||'')+'</td><td>'+esc(e.lieu||'')+'</td></tr>'}).join('')+'</tbody></table></div>':empty('Aucun détail.'))+
    section('Mes inscriptions',
      '<div class="list">'+(registrations.length?registrations.slice(0,8).map(function(r){
        return '<div class="item"><div class="grow"><div class="t">'+esc(r.eventName)+'</div><div class="s">'+esc(E.fmtShort(r.registeredAt))+'</div></div>'+
          '<span class="badge '+(r.present?'ok':'warn')+'">'+(r.present?'Présent':'Inscrit')+'</span></div>';
      }).join(''):empty(ui.member?'Vous n’êtes inscrit à aucun événement.':'Connectez-vous pour consulter vos inscriptions.'))+'</div>')+
    section('Gestion des équipes et des plannings',
      '<p class="mu">Les plannings par département sont consultables dans <b>Départements</b>.</p><button class="btn sm" data-go="departements">Voir les plannings</button>');
}

function openRegistration(eventId){
  if($('registration-modal'))return;
  var event=E.find('events',eventId);
  if(!event){E.toast('Événement introuvable.');return}
  if(!ui.member){E.toast('Connectez-vous pour vous inscrire.');go('membres');return}
  if(ui.memberRegistrations.some(function(registration){return registration.eventId===event.id})){
    E.toast('Vous êtes déjà inscrit à cet événement.');return;
  }
  var overlay=document.createElement('div');
  overlay.className='modal';
  overlay.id='registration-modal';
  overlay.innerHTML='<div class="box"><h2>Inscription à '+esc(event.titre)+'</h2><hr>'+
    '<form id="registration-form"><p class="mu small">'+esc(E.fmtDate(event.date))+(event.heure?' · '+esc(event.heure):'')+'</p>'+
    '<p class="mu">Inscription pour '+esc(ui.member.prenom+' '+ui.member.nom)+'.</p>'+
    '<div class="btn-row"><button class="btn pri" type="submit">Confirmer l’inscription</button>'+
    '<button class="btn" type="button" data-registration-close>Annuler</button></div></form></div>';
  document.body.appendChild(overlay);
  overlay.onclick=function(e){
    if(e.target===overlay||e.target.closest('[data-registration-close]'))overlay.remove();
  };
  $('registration-form').onsubmit=function(e){
    e.preventDefault();
    var registrationButton=$('registration-form').querySelector('button[type="submit"]');
    registrationButton.disabled=true;
    apiRequest('/api/member/registrations',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({eventId:event.id})
    }).then(function(){
      overlay.remove();
      return loadMemberData(ui.member);
    }).then(function(){
      E.toast('✅ Inscription enregistrée');
      render();
    }).catch(function(error){
      E.toast(error.message||'L’inscription n’a pas pu être enregistrée.');
      if(registrationButton.isConnected)registrationButton.disabled=false;
    });
  };
}

function pageEnseignements(){
  var M=E.list('media');
  function typeHas(m,mot){return String(m.type||'').toLowerCase().indexOf(mot)!==-1}
  return section('Prédications audio et vidéo',
      (M.filter(function(m){return typeHas(m,'prédication')}).map(function(m){return '<div class="item"><div class="grow"><div class="t">'+esc(m.titre)+'</div><div class="s">'+esc(m.type)+' · '+esc(m.reference||'')+'</div></div><span class="badge info">'+esc(m.support||'audio')+'</span></div>'}).join('')||empty('Aucune prédication.')))+
    section('Enseignements et études bibliques',
      (M.filter(function(m){return typeHas(m,'enseignement')}).map(function(m){return '<div class="item"><div class="grow"><div class="t">'+esc(m.titre)+'</div><div class="s">'+esc(m.reference||'')+'</div></div></div>'}).join('')||empty('Aucun enseignement.')))+
    section('Verset du jour et programmes de lecture',
      '<div class="verse">« Car rien n’est impossible à Dieu. » <span class="mu">— Luc 1:37</span></div>'+
      '<p class="mu small">Programme de lecture : Évangile selon Luc, 1 chapitre par jour.</p>')+
    section('Favoris et historique de consultation',
      '<div class="list">'+(M.length?M.map(function(m){var f=ui.mediaFavoris.indexOf(m.id)!==-1;return '<div class="item"><div class="grow"><div class="t">'+esc(m.titre)+'</div><div class="s">'+(f?'★ Dans les favoris':'Consulté')+'</div></div><button class="btn sm" data-fav="'+esc(m.id)+'">'+(f?'★ Retirer':'☆ Favori')+'</button></div>'}).join(''):empty('Aucun média.'))+'</div>');
}

function pageVieSpirituelle(){
  var P=E.list('prayers'),T=E.list('testimonies');
  return section('Envoi de demandes de prière',
      '<div class="field"><label>Votre demande</label><textarea id="vs-priere" placeholder="Écrivez votre demande…"></textarea></div>'+
      '<label style="display:flex;gap:8px;align-items:center;color:var(--text);font-size:.9em"><input type="checkbox" id="vs-conf" checked> Confidentielle (suivi réservé aux responsables autorisés)</label>'+
      '<div class="btn-row"><button class="btn pri" id="vs-send">📨 Envoyer la demande</button></div>'+
      '<div class="list" style="margin-top:12px">'+(P.length?P.slice(0,5).map(function(p){return '<div class="item"><div class="grow"><div class="t">'+esc(String(p.contenu||'').slice(0,60))+'</div><div class="s">'+esc(E.fmtShort(p.date))+(p.confidentiel?' · 🔒 Confidentielle':'')+'</div></div></div>'}).join(''):empty('Aucune demande.'))+'</div>')+
    section('Partage de témoignages',
      '<div class="field"><label>Votre témoignage</label><textarea id="vs-temoignage" placeholder="Partagez votre témoignage…"></textarea></div>'+
      '<div class="btn-row"><button class="btn pri" id="vs-pub">📢 Publier</button></div>'+
      '<div class="list" style="margin-top:12px">'+(T.length?T.slice(0,5).map(function(t){return '<div class="item"><div class="grow"><div class="t">'+esc(String(t.contenu||'').slice(0,80))+'</div><div class="s">'+esc(E.fmtShort(t.date))+'</div></div></div>'}).join(''):empty('Aucun témoignage.'))+'</div>')+
    section('Demande d’accompagnement pastoral',
      '<div class="field"><label>Motif</label><input id="vs-pastoral" placeholder="Ex. rendez-vous, suivi, visite…"></div>'+
      '<div class="btn-row"><button class="btn pri" id="vs-past">Demander un accompagnement</button></div>')+
    '<div class="notice">🔒 <b>Confidentialité</b> : le suivi est réservé aux responsables autorisés.</div>';
}

function pageContributions(){
  var C=E.list('contributions');
  var url='../3-E-Offring/index.html';
  return section('Offrandes, dîmes, dons et projets spéciaux',
      '<div class="tiles">'+E.TYPES_CONTRIB.map(function(t){return '<div class="tile"><span class="ico">💰</span><b>'+esc(t)+'</b><small>Contribution en FCFA</small></div>'}).join('')+'</div>')+
    '<div class="btn-row"><a class="btn pri" href="'+url+'">Ouvrir la page de contribution →</a></div>'+
    section('Mes contributions',
      (C.length?'<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Référence</th><th>Type</th><th>Montant</th><th>Statut</th></tr></thead><tbody>'+
        C.slice(0,10).map(function(c){return '<tr><td>'+esc(c.reference)+'</td><td>'+esc(c.type)+'</td><td>'+esc(E.money(c.montant))+'</td><td>'+esc(c.statut)+'</td></tr>'}).join('')+'</tbody></table></div>':empty('Aucune contribution enregistrée.')));
}

function pageDepartements(){
  var D=E.list('departments'),M=E.list('members');
  var parDep={};M.forEach(function(m){var k=m.departement||'—';parDep[k]=(parDep[k]||0)+1});
  var items=D.map(function(d){return {label:d.nom,value:parDep[d.nom]||0}});
  return section('Chorale et louange, accueil, intercession, protocole, jeunesse, évangélisation, etc.',
      E.cssChart(items,'Membres par département — CAM')+
      '<div class="list">'+D.map(function(d){return '<div class="item"><div class="grow"><div class="t">'+esc(d.nom)+'</div><div class="s">'+esc(d.responsable||'Responsable non renseigné')+' · '+(parDep[d.nom]||0)+' membre(s)</div></div></div>'}).join('')+'</div>')+
    section('Gestion des responsables, membres, plannings et activités',
      '<p class="mu">Chaque département dispose de responsables, de membres, de plannings et d’activités.</p>'+
      '<div class="btn-row"><button class="btn" data-go="activites">Voir les activités</button></div>')+
    section('Gestion des bénévoles et des formations',
      '<p class="mu">Disponibilités, plannings des bénévoles, inscriptions aux formations et attestations.</p>'+
      '<div class="tiles"><button class="tile" data-autre="volunteers"><span class="ico">🤝</span><b>Bénévoles</b><small>Disponibilités et plannings</small></button>'+
      '<button class="tile" data-autre="trainings"><span class="ico">🎓</span><b>Formations</b><small>Inscriptions, présences, attestations</small></button></div>');
}

function pageNotifications(){
  var N=E.list('notifications');
  return section('Communications et rappels',
      (N.length?N.map(function(n){return '<div class="item"><div class="grow"><div class="t">🔔 '+esc(n.titre)+'</div><div class="s">'+esc(n.corps||'')+' · '+esc(n.cible||'Tous')+' · '+esc(E.fmtShort(n.date))+'</div></div></div>'}).join(''):empty('Aucune notification.')))+
    '<div class="notice">Annonces et rappels ciblés par département.</div>';
}

function pageMenu(){
  var h=GROUPS.map(function(g){
    return section(g.titre,'<div class="tiles">'+g.items.map(function(id){
      var m=MENU_MAP[id];
      return '<button class="tile" data-go="'+id+'"><span class="ico">'+m.ico+'</span><b>'+esc(m.label)+'</b><small>'+esc(SOUS_TITRES[id]||'')+'</small></button>';
    }).join('')+'</div>');
  }).join('');
  return h+section('🗂️ Registres',
      '<div class="tiles">'+AUTRES.map(function(a){
        return '<button class="tile" data-autre="'+a.id+'"><span class="ico">'+a.ico+'</span><b>'+esc(a.label)+'</b><small>'+E.list(a.id).length+' entrée(s)</small></button>';
      }).join('')+'</div>');
}

function pageAutres(id){
  var a=AUTRES.find(function(x){return x.id===id});if(!a)return empty('Module inconnu.');
  var L=E.list(id);
  return section(a.label,'<p class="mu">'+esc(a.desc)+'</p>'+
    '<div class="field"><label>Ajouter une entrée</label><input id="au-lib" placeholder="Libellé"></div>'+
    '<div class="btn-row"><button class="btn pri" id="au-add">➕ Ajouter</button></div>'+
    '<div class="list" style="margin-top:12px">'+(L.length?L.map(function(x){return '<div class="item"><div class="grow"><div class="t">'+esc(x.libelle||x.titre||x.id)+'</div><div class="s">'+esc(E.fmtShort(x.date))+'</div></div><button class="btn sm danger" data-au-del="'+esc(x.id)+'">🗑</button></div>'}).join(''):empty('Aucune entrée.'))+'</div>');
}

/* ---------- Enregistrement du profil ---------- */
function saveProfile(){
  var profile={
    prenom:$('pf-prenom').value.trim(),
    nom:$('pf-nom').value.trim(),
    tel:$('pf-tel').value.trim(),
    email:$('pf-email').value.trim(),
    departement:$('pf-dep').value,
    naissance:$('pf-naiss').value
  };

  if(!profile.prenom||!profile.nom){
    E.toast('Les prénoms et le nom sont obligatoires.');
    return;
  }

  var btn=$('pf-save');
  if(btn)btn.disabled=true;

  apiRequest('/api/member/profile',{
    method:'PATCH',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(profile)
  }).then(function(result){
    ui.memberProfile=result.profile;
    E.toast('Profil enregistré avec succès.');
    render();
  }).catch(function(error){
    E.toast(error.message||'Erreur de connexion au serveur.');
    var b=$('pf-save');if(b)b.disabled=false;
  });
}

/* ---------- Événements ---------- */
function bind(){
  document.querySelectorAll('[data-go]').forEach(function(b){b.onclick=function(){go(b.dataset.go)}});
  document.querySelectorAll('[data-autre]').forEach(function(b){b.onclick=function(){go(b.dataset.autre)}});

  var q=$('mb-q');
  if(q)q.oninput=function(){
    ui.memberQuery=this.value;render();
    var e=$('mb-q');if(e){e.focus();e.setSelectionRange(e.value.length,e.value.length)}
  };

  var pf=$('pf-save');
  if(pf)pf.onclick=saveProfile;

  var loginForm=$('member-login-form');
  if(loginForm)loginForm.onsubmit=function(e){
    e.preventDefault();
    var submit=loginForm.querySelector('button[type="submit"]');
    var message=$('member-auth-message');
    submit.disabled=true;
    ui.memberAuthError='';
    apiRequest('/api/member/auth/login',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        username:$('member-username').value,
        password:$('member-password').value
      })
    }).then(function(result){
      return loadMemberData(result.member);
    }).then(function(){
      ui.memberAuthError='';
      E.toast('Connexion réussie.');
      render();
    }).catch(function(error){
      if(error.status===401){
        ui.member=null;
        ui.memberProfile=null;
        ui.memberRegistrations=[];
        ui.memberAuthError=error.message||'Session membre expirée. Reconnectez-vous.';
        render();
      }else if(ui.member){
        message.textContent=ui.memberLoadError||error.message||'Impossible de charger votre profil.';
        message.hidden=false;
        render();
      }else{
        ui.memberAuthError=error.message||'Identifiant ou mot de passe incorrect.';
        message.textContent=ui.memberAuthError;
        message.hidden=false;
        submit.disabled=false;
      }
    });
  };

  var memberLogout=$('member-logout');
  if(memberLogout)memberLogout.onclick=function(){
    memberLogout.disabled=true;
    apiRequest('/api/member/auth/logout',{method:'POST'}).then(function(){
      ui.member=null;
      ui.memberProfile=null;
      ui.memberRegistrations=[];
      ui.memberLoadError='';
      ui.memberAuthError='';
      E.toast('Déconnexion réussie.');
      render();
    }).catch(function(error){
      E.toast(error.message||'La déconnexion a échoué.');
      memberLogout.disabled=false;
    });
  };

  document.querySelectorAll('[data-inscrire]').forEach(function(b){b.onclick=function(){
    openRegistration(b.dataset.inscrire);
  }});
  document.querySelectorAll('[data-fav]').forEach(function(b){b.onclick=function(){
    var i=ui.mediaFavoris.indexOf(b.dataset.fav);if(i===-1)ui.mediaFavoris.push(b.dataset.fav);else ui.mediaFavoris.splice(i,1);render();
  }});
  var v1=$('vs-send');if(v1)v1.onclick=function(){var v=$('vs-priere').value.trim();if(!v)return E.toast('Écrivez votre demande');E.add('prayers',{contenu:v,confidentiel:$('vs-conf').checked,date:E.today()});E.toast('✅ Demande envoyée');render()};
  var v2=$('vs-pub');if(v2)v2.onclick=function(){var v=$('vs-temoignage').value.trim();if(!v)return E.toast('Écrivez votre témoignage');E.add('testimonies',{contenu:v,date:E.today()});E.toast('✅ Témoignage publié');render()};
  var v3=$('vs-past');if(v3)v3.onclick=function(){var v=$('vs-pastoral').value.trim();if(!v)return E.toast('Indiquez le motif');E.add('pastoral',{libelle:v,date:E.today(),confidentiel:true});E.toast('✅ Demande envoyée');render()};
  var aa=$('au-add');if(aa)aa.onclick=function(){var v=$('au-lib').value.trim();if(!v)return;E.add(ui.page,{libelle:v,date:E.today()});E.toast('✅ Ajouté');render()};
  document.querySelectorAll('[data-au-del]').forEach(function(b){b.onclick=function(){E.remove(ui.page,b.dataset.auDel);render()}});
}

/* ---------- Démarrage ---------- */
if(apiBase){
  apiRequest('/api/public/bootstrap').then(function(data){
    E.state.events=data.events||[];
    return apiRequest('/api/member/auth/me').then(function(session){return session.member||null}).catch(function(error){
      if(error.status!==401)throw error;
      ui.memberAuthError=error.message||'Session membre expirée. Reconnectez-vous.';
      return null;
    });
  }).then(function(member){
    return member?loadMemberData(member):null;
  }).then(function(){
    renderFoot();render();
  }).catch(function(error){
    if(error.status===401){
      ui.member=null;
      ui.memberProfile=null;
      ui.memberRegistrations=[];
      ui.memberLoadError='';
      ui.memberAuthError=error.message||'Session membre expirée. Reconnectez-vous.';
      renderFoot();
      render();
      return;
    }
    renderFoot();
    document.getElementById('body').innerHTML='<div class="card"><h2>Service indisponible</h2><p class="mu">'+esc(error.message||'Le serveur est injoignable. Réessayez plus tard.')+'</p></div>';
  });
}else{
  renderFoot();render();
}
})();