import { $, api, el, linkify, poll, renderMessages, sendOnEnter, showNote } from './common.js';

const WORDS = {
  en: { placeholder: 'Type a message', send: 'Send', typing: 'Typing...', optedOut: 'You asked us to stop, so this chat is closed. We will not message you again.' },
  hinglish: { placeholder: 'Message likhein', send: 'Bhejein', typing: 'Typing...', optedOut: 'Aapne STOP kaha tha, isliye yeh chat band hai. Hum aapko dobara message nahi karenge.' },
  hi: { placeholder: 'संदेश लिखें', send: 'भेजें', typing: 'लिख रहे हैं...', optedOut: 'आपने संदेश बंद करने को कहा था, इसलिए यह चैट बंद है। हम आपको दोबारा संदेश नहीं भेजेंगे।' },
  ta: { placeholder: 'செய்தியை எழுதுங்கள்', send: 'அனுப்பு', typing: 'எழுதுகிறது...', optedOut: 'செய்திகளை நிறுத்தச் சொன்னீர்கள், அதனால் இந்த உரையாடல் மூடப்பட்டது. இனி உங்களுக்குச் செய்தி அனுப்ப மாட்டோம்.' },
};

const token = location.pathname.split('/').filter(Boolean).at(-1);
const url = `/api/chat/${token}`;
let chat = null; // last state from the server
let sending = false;
let sends = 0; // lets a slow poll notice that a send started after it

function render(next) {
  chat = next;
  const words = WORDS[chat.lang] ?? WORDS.en;
  document.title = `${chat.brand} delivery chat`;
  $('brand').textContent = chat.brand;
  $('shipment').textContent = [chat.item, `AWB ${chat.awb_masked}`].filter(Boolean).join(' · ');
  $('messages').lang = { hi: 'hi', ta: 'ta', hinglish: 'hi-Latn' }[chat.lang] ?? 'en';
  $('text').placeholder = words.placeholder;
  $('send').textContent = words.send;
  $('text').disabled = chat.opted_out;
  $('send').disabled = chat.opted_out || sending;
  $('closed').textContent = chat.opted_out ? words.optedOut : '';
  $('closed').hidden = !chat.opted_out;
  renderMessages($('messages'), chat.messages, 'customer');
  document.dispatchEvent(new CustomEvent('chat', { detail: chat })); // for voice.js
}

function showLoadError(err) {
  if (err.status === 404) {
    $('shipment').textContent = 'Chat not found';
    $('text').disabled = $('send').disabled = true;
    showNote($('note'), 'This chat link is not valid. Please open the link from your delivery message again.');
  } else {
    if (!chat) $('shipment').textContent = 'Not connected';
    showNote($('note'), 'Could not load new messages. Trying again...');
  }
}

let loadFailed = false;
async function refresh() {
  if (sending) return;
  const sendsBefore = sends;
  try {
    const next = await api(url);
    if (sends !== sendsBefore) return; // out of date
    render(next);
    if (loadFailed) showNote($('note'), '');
    loadFailed = false;
  } catch (err) {
    if (sends !== sendsBefore) return;
    loadFailed = true;
    showLoadError(err);
  }
}

// Shows the customer's message at once, before the server has answered.
function showDraft(text) {
  const bubble = el('div', { className: 'msg customer mine sending' }, el('div', { className: 'msg-text', dir: 'auto' }, ...linkify(text)));
  $('messages').append(bubble);
  $('messages').scrollTop = $('messages').scrollHeight;
  return bubble;
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('text').value.trim();
  if (!text || sending || !chat || chat.opted_out) return;

  sending = true;
  sends++;
  const known = new Set(chat.messages.map((m) => m.id));
  $('send').disabled = true;
  $('text').value = '';
  fitText();
  showNote($('note'), '');
  const bubble = showDraft(text);
  $('typing').textContent = (WORDS[chat.lang] ?? WORDS.en).typing;

  let next = null;
  let error = null;
  try {
    next = await api(`${url}/messages`, { body: { text, client_id: crypto.randomUUID() }, timeoutMs: 60000 });
  } catch (err) {
    error = err;
    // The message may have arrived even though the reply was lost. Look before asking to resend.
    next = await api(url).catch(() => null);
  }

  sending = false;
  bubble.remove();
  $('typing').textContent = '';
  $('send').disabled = false;
  if (next) render(next);
  const arrived = next?.messages.some((m) => m.from === 'customer' && !known.has(m.id));
  if (error && !arrived) {
    // Give the text back, along with anything typed while waiting.
    $('text').value = [text, $('text').value].filter(Boolean).join('\n');
    fitText();
    showNote($('note'), `Your message was not sent. ${error.message}`);
  }
});

function fitText() {
  $('text').style.height = 'auto';
  $('text').style.height = `${$('text').scrollHeight + 2}px`;
}
$('text').addEventListener('input', fitText);
sendOnEnter($('text'));

await refresh();
poll(refresh, 3000);
