// A voice call in the browser: it reads the agent's messages aloud and types what the customer says into the normal chat.
// So a spoken "yes" goes through the same rules, read-back and checks as a typed one.
//
// Speech to text is done by the browser, and Chrome sends the audio to Google. That is why the call
// asks for consent first, and stops listening whenever the next answer may be an address.
import { $ } from './common.js';

const WORDS = {
  en: { start: 'Talk instead', end: 'End call', speaking: 'Speaking...', listening: 'Listening. Please speak now.', waiting: 'One moment...', type: 'Please type your address. We keep addresses off the speech service.', silent: 'I did not hear anything. Tap here to speak.', denied: 'The microphone is off. Please type instead.', consent: 'Your browser turns your speech into text, and may send the audio to its maker (Google, for Chrome) to do so. Please do not say your address or phone number. Start talking?' },
  hinglish: { start: 'Bolkar baat karein', end: 'Call band karein', speaking: 'Bol rahe hain...', listening: 'Sun rahe hain. Ab boliye.', waiting: 'Ek minute...', type: 'Address type karke bhejein. Hum address ko speech service se door rakhte hain.', silent: 'Kuch sunai nahi diya. Bolne ke liye yahan tap karein.', denied: 'Microphone band hai. Type karke bhejein.', consent: 'Aapka browser aapki awaaz ko text mein badalta hai, aur iske liye audio apni company (Chrome mein Google) ko bhej sakta hai. Apna address ya phone number na bolein. Shuru karein?' },
  hi: { start: 'बोलकर बात करें', end: 'कॉल बंद करें', speaking: 'बोल रहे हैं...', listening: 'सुन रहे हैं। अब बोलिए।', waiting: 'एक मिनट...', type: 'पता टाइप करके भेजें। हम पते को स्पीच सर्विस से दूर रखते हैं।', silent: 'कुछ सुनाई नहीं दिया। बोलने के लिए यहाँ टैप करें।', denied: 'माइक्रोफ़ोन बंद है। टाइप करके भेजें।', consent: 'आपका ब्राउज़र आपकी आवाज़ को टेक्स्ट में बदलता है, और इसके लिए ऑडियो अपनी कंपनी (Chrome में Google) को भेज सकता है। अपना पता या फ़ोन नंबर न बोलें। शुरू करें?' },
  ta: { start: 'பேசித் தெரிவிக்க', end: 'அழைப்பை முடி', speaking: 'பேசுகிறது...', listening: 'கேட்கிறது. இப்போது பேசுங்கள்.', waiting: 'ஒரு நிமிடம்...', type: 'முகவரியைத் தட்டச்சு செய்து அனுப்புங்கள். முகவரிகளைப் பேச்சு சேவைக்கு அனுப்ப மாட்டோம்.', silent: 'எதுவும் கேட்கவில்லை. பேச இங்கே தட்டவும்.', denied: 'மைக்ரோஃபோன் அணைக்கப்பட்டுள்ளது. தட்டச்சு செய்யுங்கள்.', consent: 'உங்கள் உலாவி உங்கள் பேச்சை எழுத்தாக மாற்றுகிறது. அதற்காக ஒலியை அதன் நிறுவனத்துக்கு (Chrome என்றால் Google) அனுப்பலாம். முகவரி அல்லது தொலைபேசி எண்ணைச் சொல்ல வேண்டாம். தொடங்கலாமா?' },
};
const CODES = { en: 'en-IN', hinglish: 'hi-IN', hi: 'hi-IN', ta: 'ta-IN' };
const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;

let chat = null;
let onCall = false;
let spokenUpTo = 0; // id of the last message read aloud
let turn = 0; // goes up when a new step starts, so callbacks of an old one do nothing
let ear = null;

const words = () => WORDS[chat?.lang] ?? WORDS.en;
const status = (text) => { $('call-status').textContent = text; };

document.addEventListener('chat', ({ detail }) => {
  chat = detail;
  const usable = Recognition && window.speechSynthesis && !chat.opted_out;
  $('call-start').hidden = !usable || onCall;
  $('call-start').textContent = words().start;
  $('call-end').textContent = words().end;
  if (!onCall) return;
  const fresh = chat.messages.filter((m) => m.id > spokenUpTo && m.from !== 'customer');
  if (fresh.length) speak(fresh);
  else if (chat.opted_out) end();
});

function speak(messages) {
  spokenUpTo = Math.max(...messages.map((m) => m.id));
  const mine = ++turn;
  ear?.abort();
  speechSynthesis.cancel();
  status(words().speaking);
  const speech = new SpeechSynthesisUtterance(messages.map((m) => m.text).join(' ').replace(/https:\/\/\S+/g, ''));
  speech.lang = CODES[chat.lang] ?? 'en-IN';
  const voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-') === speech.lang);
  if (voice) speech.voice = voice;
  const next = () => { if (mine === turn && onCall) chat.opted_out ? end() : listen(); };
  speech.onend = next;
  speech.onerror = next; // no voice for this language: the text is on screen, so go on
  speechSynthesis.speak(speech);
}

function listen() {
  if (chat.type_only) {
    status(words().type);
    $('text').focus();
    return;
  }
  const mine = ++turn;
  ear?.abort();
  speechSynthesis.cancel();
  ear = new Recognition();
  ear.lang = CODES[chat.lang] ?? 'en-IN';
  ear.interimResults = true;
  let heard = '';
  let final = false;
  let denied = false;
  ear.onresult = (e) => {
    if (mine !== turn) return;
    heard = [...e.results].map((r) => r[0].transcript).join(' ').trim();
    final = [...e.results].every((r) => r.isFinal);
    status(heard);
  };
  ear.onerror = (e) => { denied = ['not-allowed', 'service-not-allowed'].includes(e.error); };
  ear.onend = () => {
    if (mine !== turn || !onCall) return;
    if (denied) { end(); status(words().denied); $('call').hidden = false; return; }
    if (!heard || !final) return status(words().silent);
    status(words().waiting);
    $('text').value = heard;
    $('form').requestSubmit(); // the reply comes back as a 'chat' event
  };
  status(words().listening);
  ear.start();
}

function end() {
  onCall = false;
  turn++;
  ear?.abort();
  speechSynthesis.cancel();
  $('call').hidden = true;
  $('call-start').hidden = !chat || chat.opted_out;
}

$('call-start').onclick = () => {
  if (!chat || !confirm(words().consent)) return;
  onCall = true;
  $('call').hidden = false;
  $('call-start').hidden = true;
  const last = chat.messages.filter((m) => m.from !== 'customer').at(-1);
  last ? speak([last]) : listen();
};
$('call-end').onclick = end;
// Tapping the status line interrupts the agent, or tries again after a silence.
$('call-status').onclick = () => { if (onCall) listen(); };
$('text').addEventListener('input', () => { if (onCall) { turn++; ear?.abort(); speechSynthesis.cancel(); status(''); } });
window.addEventListener('pagehide', end);
