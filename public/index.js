import { $, api, el, LANGS, REASONS, showNote, whileBusy } from './common.js';

const options = (map) => Object.entries(map).map(([value, label]) => el('option', { value }, label));
$('reason').append(...options(REASONS));
$('language').append(...options(LANGS));

try {
  $('demo-form').hidden = !(await api('/api/config')).demo;
} catch (err) {
  showNote($('page-note'), `Could not check whether the demo is on. ${err.message}`);
}

$('demo-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  whileBusy($('create'), async () => {
    // Open the tab now: browsers block pop-ups opened after a wait.
    const tab = window.open('', '_blank');
    if (tab) {
      tab.opener = null;
      tab.document.body.textContent = 'Creating a test delivery. The chat will open here.';
    }
    showNote($('demo-note'), 'Creating the test delivery...', 'info');
    try {
      const { awb, chat_url } = await api('/api/demo/ndr', { body, timeoutMs: 60000 });
      const url = new URL(chat_url, location.origin).href;
      if (tab) tab.location.href = url;
      showNote($('demo-note'), `Created shipment ${awb}. `, 'info');
      $('demo-note').append(el('a', { href: url, target: '_blank', rel: 'noopener' }, 'Open the chat'));
    } catch (err) {
      tab?.close();
      showNote($('demo-note'), err.message);
    }
  });
});
