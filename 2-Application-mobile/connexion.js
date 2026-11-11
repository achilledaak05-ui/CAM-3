(function(){
'use strict';
var $=function(id){return document.getElementById(id)};
var apiBase=/^https?:$/.test(location.protocol)?location.origin:'';
var message=$('auth-message');

function showMessage(text){
  message.textContent=text;
  message.hidden=!text;
}

function request(path,body){
  return fetch(apiBase+path,{
    method:'POST',
    credentials:'same-origin',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(body)
  }).then(function(response){
    return response.text().then(function(text){
      var data={};
      if(text){
        try{data=JSON.parse(text)}
        catch(error){throw new Error('Réponse serveur invalide.')}
      }
      if(!response.ok){
        var failure=new Error(data.message||'La demande serveur a échoué.');
        failure.status=response.status;
        throw failure;
      }
      return data;
    });
  });
}

function setBusy(form,busy){
  var button=form.querySelector('button[type="submit"]');
  if(button)button.disabled=busy;
}

$('show-register').onclick=function(){
  showMessage('');
  $('login-panel').hidden=true;
  $('register-panel').hidden=false;
  $('register-first-name').focus();
};

$('show-login').onclick=function(){
  showMessage('');
  $('register-panel').hidden=true;
  $('login-panel').hidden=false;
  $('login-username').focus();
};

$('login-form').onsubmit=function(event){
  event.preventDefault();
  var form=event.currentTarget;
  setBusy(form,true);
  showMessage('');
  request('/api/member/auth/login',{
    username:$('login-username').value,
    password:$('login-password').value
  }).then(function(){
    window.location.replace('index.html');
  }).catch(function(error){
    showMessage(error.message||'Identifiant ou mot de passe incorrect.');
    setBusy(form,false);
  });
};

$('register-form').onsubmit=function(event){
  event.preventDefault();
  var form=event.currentTarget;
  var password=$('register-password').value;
  if(password!==$('register-password-confirm').value){
    showMessage('Les deux mots de passe ne correspondent pas.');
    $('register-password-confirm').focus();
    return;
  }
  setBusy(form,true);
  showMessage('');
  request('/api/member/auth/register',{
    username:$('register-username').value,
    prenom:$('register-first-name').value,
    nom:$('register-last-name').value,
    tel:$('register-phone').value,
    email:$('register-email').value,
    password:password
  }).then(function(){
    window.location.replace('index.html');
  }).catch(function(error){
    showMessage(error.message||'La création du compte a échoué.');
    setBusy(form,false);
  });
};

if(!apiBase){
  showMessage('Ouvrez cette page depuis le serveur CAM. La connexion nécessite une connexion sécurisée à l’API.');
  return;
}

fetch(apiBase+'/api/member/auth/me',{credentials:'same-origin'}).then(function(response){
  if(!response.ok)throw new Error('Impossible de vérifier la session. Réessayez.');
  return response.json();
}).then(function(data){
  if(data.member)window.location.replace('index.html');
}).catch(function(error){
  showMessage(error.message||'Le serveur est injoignable. Réessayez plus tard.');
});
})();
