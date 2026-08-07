// Confirms any form submit where the submitter (or the form itself) carries
// a data-confirm message. Needed because our CSP has no 'unsafe-inline', so
// inline onsubmit="" handlers never run.
document.addEventListener('submit', function (event) {
  var form = event.target;
  var message = form.getAttribute('data-confirm');
  if (message && !window.confirm(message)) {
    event.preventDefault();
  }
});
