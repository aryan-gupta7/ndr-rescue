import { istDate, weekday, type Slot } from "../clock.ts";
import { emptyReading, type Field, type Lang, type Reading } from "./types.ts";

// \b does not work next to Devanagari or Tamil letters, so Latin words use w() and other scripts are matched as plain text.
const w = (words: string) => `(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`;
const re = (latin: string, other = "") => new RegExp(w(latin) + (other && `|${other}`), "iu");

const OPT_OUT = re(
  "unsubscribe|opt ?out|(?:stop|don'?t|do not|never|quit|no more) (?:sending|send|messaging|message|msg|msging|texting|text|contacting|contact)(?: me)?|stop (?:it|this|bhejna|karo|kar do)|(?:message|messages|msg|msgs|sms) (?:mat|na|band|bandh) \\w+|(?:msg|message|sms|messages) (?:bhejna )?(?:band|bandh|stop) (?:karo|kar do|kijiye|kardo)|(?:message|msg|sms) (?:anuppa|pannaa?|panna) ?(?:vendam|venam|venaam|dheenga|theenga|deenga)",
  "(?:मैसेज|मेसेज|संदेश|एसएमएस)[^।.!?]{0,15}(?:मत|बंद|बन्द|ना भेज|न भेज)|(?:मैसेज|मेसेज|संदेश) (?:नहीं|नही) (?:चाहिए|भेज)|स्टॉप|(?:செய்தி|மெசேஜ்|மெசேஜ|குறுஞ்செய்தி)[^.!?]{0,20}(?:வேண்டாம்|அனுப்பாதீர்கள்|அனுப்ப வேண்டாம்|அனுப்பாதே|நிறுத்து)",
);
const BARE_STOP = /^[\s"'*.!]*(?:stop|stop+|स्टॉप|நிறுத்து|நிறுத்துங்கள்)(?:\s+(?:please|pls|plz|now|all|messages?|msgs?))?[\s"'*.!]*$/iu;

const ABUSE = re(
  "idiots?|useless|stupid|go to hell|fools?|bloody|bastards?|fuck\\w*|shit|bullshit|scam(?:mers?)?|worst (?:company|service)|shut up|get lost|rubbish|pathetic|moron\\w*|bekaa?r|pagal|dimaa?g mat|bakwaa?s|chutiy\\w*|madarch\\w*|bhench\\w*|behench\\w*|harami|kamin[ae]|gadh[ae]|saal[ae]|bewa?kuf|bevkoof|stop wasting|wasting my time|baar baar message|muttal|loosu|payanatravar\\w*",
  "बेकार|पागल|परेशान मत|दिमाग मत|बकवास|मूर्ख|गधे|कमीन|हरामी|साले|बेवकूफ|பயனற்ற|தொல்லை|முட்டாள்|மோசமான|லூசு",
);
const HUMAN = re(
  "(?:talk|speak|connect|call)(?: me)? (?:to |with )?(?:a |an |some |your )?(?:human|agent|person|someone|executive|manager|real person)|human|customer care|customer support|representative|kisi se baat|insaan se|aadmi se baat|call (?:me|karo|kijiye|kar do)|yaaraavathu pesa",
  "किसी से बात|इंसान|कॉल (?:करो|करें|कीजिए|कर)|கஸ்டமர் கேர்|மனிதர்|யாரிடமாவது பேச|அழைக்கவும்",
);
const NOT_ORDERED = re(
  "(?:never|didn'?t|did not|havent|haven'?t|not) (?:even )?(?:order(?:ed)?|place(?:d)?|buy|bought)\\b[^.!?]*|wrong number|not my (?:order|parcel)|(?:order|ordr)(?: hi)? (?:nahi|nahin|nhi|nai) (?:kiya|kia|kiyaa|di)|(?:maine|mene|main ne)[^.!?]{0,25}(?:nahi|nahin|nhi) (?:kiya|mangaya|mangwaya)|(?:naan|nan)[^.!?]{0,20}order (?:pannala|pannave ?illa\\w*|seiyala|podala)|order (?:pannala|pannave ?illa\\w*|podala)|galat number",
  "ऑर्डर (?:ही )?(?:नहीं|नही) (?:किया|दिया)|(?:नहीं|नही) (?:मंगाया|मँगाया|मंगवाया|मँगवाया)|गलत नंबर|ग़लत नंबर|ஆர்டர்(?:ே)? (?:செய்ய|பண்ண|போட)(?:வே)?\\s?(?:வில்லை|இல்லை|ல)|ஆர்டர் (?:செய்யவில்லை|பண்ணவில்லை|பண்ணல|போடவில்லை)|தவறான எண்",
);
const NOT_WANTED = re(
  "(?:don'?t|dont|do not|no longer|not) (?:want|need)(?: it)?|cancel\\w*|return (?:it|this|karo|kar do|kardo|the)|send (?:it )?back|take it back|refus(?:e|ed|ing)|not interested|(?:nahi|nahin|nhi|nai) (?:chahiye|chaiye|chahie|chaheye|lena|mangta)|(?:chahiye|chaiye|lena) (?:hi )?(?:nahi|nahin|nhi)|wapas (?:le|kar|bhej)\\w*|wapis (?:le|kar|bhej)\\w*|vendaam|vendam|venam|venaam|thiruppi (?:anupp\\w*|edu\\w*)",
  "(?:नहीं|नही) (?:चाहिए|चाहिये|लेना)|(?:चाहिए|लेना) (?:ही )?(?:नहीं|नही)|वापस (?:ले|कर|भेज)|रद्द|कैंसिल|வேண்டாம்|திருப்பி அனுப்ப|ரத்து|கேன்சல்",
);
const WANTS = re(
  "(?:i |we )?(?:still )?(?:want|need) (?:it|this|my|the)|deliver\\w*|re ?attempt|send (?:it|again)|bring (?:it)?|come (?:again|tomorrow|today)|chahiye|chaiye|bhej (?:do|dena|dijiye|dijiyega|de)|bhejo|bhejdo|aa ?ja(?:o|na|iye)|venum|vendum|venumnga|anupp(?:unga|ungal|u)|vaanga|vaarunga",
  "चाहिए|भेज (?:दीजिए|दो|दीजिये|देना)|भेजिए|आ जा|आइए|வேண்டும்|வேணும்|அனுப்புங்க|வாருங்கள்|வாங்க",
);
const PREPAID = re(
  "upi|gpay|g ?pay|google pay|phone ?pe|paytm|online(?:la|a)?|pre ?paid|payment link|pay ?link|net ?banking|(?:debit|credit) card|card se|pay now|link (?:bhej\\w*|send|anupp\\w*|do)",
  "ऑनलाइन|यूपीआई|पेटीएम|फोनपे|फ़ोनपे|गूगल पे|भुगतान लिंक|लिंक भेज|ஆன்லைன்|யுபிஐ|ஜிபே|லிங்க்",
);
const PRICE = re(
  "discounts?|disc|refund\\w*|cash ?back|coupon|offers?|(?:\\d+ ?%|half|\\d+ percent|\\d+ rs|\\d+ rupees?) ?(?:off|less|kam)|cheaper|reduce (?:the )?price|less price|free (?:delivery|shipping|gift)|compensation|kam kar(?:o|do| do)|paisa? (?:kam|wapas|vapas)|paise (?:kam|wapas|vapas)|sasta|thallupadi|kammi pann\\w*",
  "छूट|डिस्काउंट|रिफंड|रिफ़ंड|पैसे (?:वापस|कम)|पैसा वापस|कम करो|मुफ्त|फ्री डिलीवरी|தள்ளுபடி|டிஸ்கவுண்ட்|ரீஃபண்ட்|பணத்தை திருப்பி|விலை குறை|இலவச",
);
const OFF_TOPIC = re(
  "cricket|match|score|ipl|recommend|weather|movie|song|joke|who (?:won|is the)|election|news|accha phone|achha phone|good phone|which phone|recipe|poem|homework|mausam|padam|capital of",
  "मैच|क्रिकेट|मौसम|फिल्म|कौन जीता|மேட்ச்|கிரிக்கெட்|வானிலை|படம்|ஜெயித்த",
);
const THANKS = re("thanks?|thank you|thx|tnx|shukriya|dhanyavaa?d|nandri|great|perfect|cool", "धन्यवाद|शुक्रिया|நன்றி");
const ADDRESS_WRONG = re(
  "(?:address|adress|addr|location|house (?:no|number)|pin ?code|landmark|ghar ka number|flat (?:no|number))[^.!?]{0,30}(?:wrong|incorrect|missing|galat|change|changed|update|incomplete|not correct|thappu|tappu|maari\\w*|maatha\\w*|badal\\w*)|(?:wrong|new|change|update|correct|naya|galat|incomplete)(?: the| my)? (?:address|adress|pin ?code|location)|shifted|moved (?:to|house)|landmark (?:is|hai)",
  "पता (?:गलत|ग़लत|बदल|अधूरा|नया)|(?:नया|गलत|ग़लत) पता|पिनकोड (?:गलत|ग़लत)|முகவரி (?:தவறு|மாறி|மாற்ற|சரியில்லை)|(?:புதிய|தவறான) முகவரி",
);
const ADDRESS_OK = re(
  "(?:address|adress)(?: is)?(?: \\w+)? (?:correct|right|fine|same|ok|sahi|theek|thik|sari)(?: hai)?|same address|(?:wahi|vahi|ade|athe) address",
  "पता (?:सही|ठीक|वही)|वही पता|முகவரி சரி|அதே முகவரி",
);

const YES = re(
  "yes|yess+|yeah|yep|yup|ya|yea|ok|okay|okey|k|kk|sure|correct|right|confirm(?:ed)?|done|fine|go ahead|perfect|haan?|han|haa|ji|sahi|theek|thik|thk|bilkul|pakka|aama|aamaa|aam|amaam|seri|sari|sarі|kandippa",
  "हाँ|हां|जी|सही|ठीक|बिल्कुल|ओके|पक्का|ஆம்|ஆமா|ஆமாம்|சரி|ஓகே|👍|👌|✅",
);
const NO = re(
  "no|nope|nah|not correct|not right|incorrect|nahi|nahin|nhi|nai|galat|mat karo|illa|illai|illainga|thappu|wrong|wait|ruko",
  "नहीं|नही|गलत|ग़लत|मत करो|रुको|இல்லை|இல்ல|தவறு|தப்பு|👎",
);

const DAY_WORDS: [RegExp, number][] = [
  [re("day after (?:tomorrow|tmrw|tmr|tom|tomorow|tommorow|tomm?orr?ow)|day aftr \\w+|overmorrow|parso|parson|parsu|naal(?:ai|aiku|aikku)? ?ma?r[ua]naal|naal(?:ai|aikku)? ?kazhichu|nalan?ikk?u ma?runaal|nalla?nn?aiku", "परसों|परसो|நாளை மறுநாள்|நாளைமறுநாள்|நாளை மறுநாளை|நாளன்னைக்கு|நாளை கழித்து"), 2],
  [re("(?:in|after) (?:3|three) days?|(?:3|three|teen|tin) din (?:baad|bad|mein|me)|moon(?:u|dru) naal\\w*(?: kazhichu| kalichu)?|(?:3|three) days? (?:later|baad)", "(?:3|तीन|३) दिन (?:बाद|में)|(?:3|மூன்று|மூணு) நாட்கள?(?:ில்|ுக்கு)?\\s?(?:கழித்து|பிறகு)?"), 3],
  [re("(?:in|after) (?:2|two) days?|(?:2|two|do) din (?:baad|bad|mein|me)|rendu naal\\w*|(?:2|two) days? (?:later|baad)", "(?:2|दो|२) दिन (?:बाद|में)|(?:2|இரண்டு|ரெண்டு) நாட்கள?(?:ில்|ுக்கு)?\\s?(?:கழித்து|பிறகு)?"), 2],
  [re("tomorrow|tmrw|tmr|tmrow|tomorow|tommorow|tommorrow|tomm?orr?ow|2moro|2morrow|2mrw|kal|kl|naalai(?:ku|kku|kki)?|nalaikk?[ui]|naalaikk?[ui]|naalaikk?u|nalai", "कल|நாளை|நாளைக்கு"), 1],
  [re("today|2day|tonight|tdy|aaj|aj|innaikk?[ui]|innikk?[ui]|indru", "आज|இன்று|இன்னைக்கு|இன்னிக்கு"), 0],
];
const SLOT_WORDS: [RegExp, Slot][] = [
  [re("afternoon|aftrnoon|afternun|afternn|noon|dopahar|dopehar|dophar|dupahar|dopher|lunch(?: ?time)?|madhiyam|mathiyam|madhyanam|mathiyaanam", "दोपहर|दुपहर|மதியம்|பிற்பகல்|மத்தியானம்"), "afternoon"],
  [re("evening|evng|evening?s|eve|evng|evenin|shaam|sham|shyam|saam|night|tonight|raat|maalai|malai|saayangaalam|sayangalam|sayangaalam", "शाम|रात|மாலை|சாயங்காலம்|இரவு"), "evening"],
  [re("morning|mrng|mornin|morng|mng|subah|subha|subeh|savere|sawere|kaalai|kalai|kaalaila|kalaila|kaalaiyil", "सुबह|सवेरे|காலை"), "morning"],
];
const WEEKDAYS: [RegExp, number][] = [
  [re("sunday|sun|itwaar|itvaar|ravivaar|raviwar|nyayiru|gnayiru", "रविवार|इतवार|ஞாயிறு"), 0],
  [re("monday|mon|somvaar|somwar|somvar|thingal", "सोमवार|திங்கள்|திங்கட்கிழமை"), 1],
  [re("tuesday|tue|tues|mangalvaar|mangalwar|mangalvar|sevvai", "मंगलवार|செவ்வாய்"), 2],
  [re("wednesday|wed|budhvaar|budhwar|budhvar|budhan", "बुधवार|புதன்"), 3],
  [re("thursday|thu|thurs|guruvaar|guruwar|guruvar|viyazhan", "गुरुवार|वीरवार|வியாழன்|வியாழக்கிழமை"), 4],
  [re("friday|fri|shukravaar|shukrawar|shukravar|velli", "शुक्रवार|வெள்ளி"), 5],
  [re("saturday|sat|shanivaar|shaniwar|shanivar|sani", "शनिवार|சனி"), 6],
];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const HINGLISH = /(?<!\p{L})(?:hai|hain|nahi|nahin|nhi|haan|han|kya|kal|parso|aaj|mera|meri|maine|mujhe|chahiye|chaiye|bhej\w*|karo|kardo|kar|ko|ka|ki|ke|se|mein|bhaiya|bhai|theek|thik|sahi|subah|shaam|sham|dopahar|ghar|tha|thi|aur|raha|rha|kijiye|dijiye|abhi|wapas|galat|paas|mat|yaar|ji|baad|kisi|lunga|de|do|lo|ho|hoon|hu|tum|aap|wala|bas|accha|achha|kaun|batao)(?!\p{L})/giu;
const TAMIL_ROMAN = /(?<!\p{L})(?:naalai\w*|nalaik\w*|venum|vendum|vendam|vendaam|venam|venaam|anupp\w*|kaalai\w*|maalai|malai|madhiyam|mathiyam|illa|illai|aama|seri|sari|naan|enna|enakku|panna\w*|pann\w*|irukk\w*|vaanga|kitta|pakkathu\w*|pakkam|mugavari|nandri|podala|innaikk\w*|marunaal|thappu|venumnga|la|nga|konjam|eppo|yaaru|unga|enga|vandhu|kudunga|pesa)(?!\p{L})/giu;
const ENGLISH = /(?<!\p{L})(?:the|is|it|i|my|please|deliver|want|you|to|can|in|at|me|not|will|for|this|and|have|was|come|send|yes|correct|address|today|never|what|are|a)(?!\p{L})/giu;

export function detectLang(text: string): Lang | null {
  const count = (r: RegExp) => (text.match(r) ?? []).length;
  if (count(/\p{Script=Tamil}/gu) > 1) return "ta";
  if (count(/\p{Script=Devanagari}/gu) > 1) return "hi";
  if (/^[\s"'*.!]*(?:stop|ok|okay|yes|no|hi|hello|k)[\s"'*.!]*$/iu.test(text)) return null; // used in every language
  const ta = count(TAMIL_ROMAN), hing = count(HINGLISH), en = count(ENGLISH);
  if (ta > hing && ta >= en) return "ta";
  if (hing && hing >= en) return "hinglish";
  return en ? "en" : null;
}

const toAsciiDigits = (s: string) =>
  s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0xbe6));

const PHONE = /(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
export const stripPhones = (s: string) => toAsciiDigits(s).replace(PHONE, " ");

function readDay(t: string): number | null {
  for (const [r, off] of DAY_WORDS) if (r.test(t)) return off;
  for (const [r, wd] of WEEKDAYS) if (r.test(t)) return (wd - weekday(istDate()) + 7) % 7;
  const m = t.match(/(?<!\d)(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/i)
    ?? t.match(/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*(\d{1,2})(?!\d)/i)?.map((x, i, a) => (i === 1 ? a[2]! : i === 2 ? a[1]! : x));
  if (m) {
    const today = new Date(`${istDate()}T00:00:00Z`);
    const d = Date.UTC(today.getUTCFullYear(), MONTHS.indexOf(m[2]!.toLowerCase()), Number(m[1]));
    let off = Math.round((d - today.getTime()) / 86_400_000);
    if (off < -300) off += 365; // "2 Jan" said in December
    return off;
  }
  return null;
}

const readSlot = (t: string): Slot | null => SLOT_WORDS.find(([r]) => r.test(t))?.[1] ?? null;

// ---- Address ----------------------------------------------------------------------------------

const PIN_LABEL = "(?:pin ?code|pincode|pin|पिनकोड|पिन कोड|पिन|பின்கோடு|பின் கோடு|பின்)";
/** 6 digits ("560 038" too), or a wrong-length number the customer clearly means as a pincode. */
export function readPincode(text: string, asked = false): string | null {
  const t = stripPhones(text);
  const six = [...t.matchAll(/(?<!\d)([1-9]\d{2})[\s-]?(\d{3})(?!\d)/g)].at(-1);
  if (six) return six[1]! + six[2]!;
  const labelled = t.match(new RegExp(`${PIN_LABEL}[^\\d]{0,12}(\\d{3,9})(?!\\d)`, "iu"));
  if (labelled) return labelled[1]!;
  const tail = t.match(/(?<!\d)(\d{5}|\d{7})(?!\d)[\s.!]*$/);
  if (tail) return tail[1]!;
  if (asked) return t.match(/(?<!\d)(\d{4,9})(?!\d)/)?.[1] ?? null;
  return null;
}

const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s,.:;\-–।]+|[\s,.:;\-–।]+$/g, "").trim();
const LINE_HINT = re(
  "flat|house|plot|door|shop|block|tower|floor|h\\.? ?no|d\\.? ?no|apartments?|apts?|society|nagar|colony|sector|street|road|rd|lane|gali|galli|cross|phase|layout|extension|enclave|vihar|marg|chowk|theru|salai|makaan|makan|veedu|ghar (?:no|number)",
  "फ्लैट|मकान|गली|नगर|सेक्टर|रोड|பிளாட்|வீட்டு|தெரு|நகர்|சாலை",
);
const NEAR_HINT = re("land ?mark|near(?: to| by)?|opp(?:osite)?|behind|beside|next to|ke (?:paas|pass|samne|saamne|peeche|piche)|kitta|pakkathula|pakkathil|arugil", "लैंडमार्क|के (?:पास|सामने|पीछे)|அருகில்|பக்கத்தில்|எதிரில்|அடையாளம்");
/** Any sign of an address. Such messages are read on our server only and never sent to the LLM. */
export const carriesAddress = (t: string) => LINE_HINT.test(t) || NEAR_HINT.test(t) || readPincode(t) !== null;

/** Pulls line 1, landmark and pincode out of a message that carries an address. Runs locally only. */
export function readAddress(text: string, asked: Field | null = null): Pick<Reading, "line1" | "landmark" | "pincode"> {
  const pincode = readPincode(text, asked === "pincode");
  let t = stripPhones(text);
  if (pincode) t = t.replace(new RegExp(`(?:,|\\band\\b|है)?\\s*(?:${PIN_LABEL})?(?:\\s*(?:is|hai|:|-|no\\.?|number|code|है))*\\s*${pincode.length === 6 ? `${pincode.slice(0, 3)}[\\s-]?${pincode.slice(3)}` : pincode}`, "iu"), " , ");

  let landmark: string | null = null;
  const cut = (r: RegExp) => {
    const m = t.match(r);
    if (m && tidy(m[1]!)) {
      landmark = tidy(m[1]!);
      t = t.slice(0, m.index) + " , " + t.slice(m.index! + m[0].length);
      return true;
    }
    return false;
  };
  const END = "(?=[,.;\\n।]|$)";
  cut(new RegExp(`(?:land ?mark|लैंडमार्क|லேண்ட்மார்க்|அடையாளம்)\\s*(?:is|hai|:|-|है)?\\s*([^,.;\\n।]+?)(?:\\s+(?:hai|है))?${END}`, "iu")) ||
    cut(new RegExp(`(?<!\\p{L})(?:near(?: to| by)?|opp(?:osite)?\\.?(?: to)?|behind|beside|next to|in front of|close to)\\s+([^,.;\\n।]+?)${END}`, "iu")) ||
    cut(new RegExp(`(?:^|[,.;\\n।])\\s*([^,.;\\n।]+?)\\s+(?:ke (?:paas|pass|pas|samne|saamne|peeche|piche|bagal(?: mein| me)?)|kitta|pakkathula|pakkathil|pakkam|arugil|opposite|के (?:पास|सामने|पीछे|बगल में|नज़दीक)|அருகில்|பக்கத்தில்|எதிரில்|பின்னால்)(?:\\s+(?:hai|है))?${END}`, "iu"));

  // Drop the talk around the address: "The address is wrong. It is", "House no is missing. Full address:"
  t = t.replace(/^[^:\n]{0,60}(?:address|adress|addr|पता|முகவரி|mugavari)[^:\n]{0,20}:\s*/iu, "");
  const parts = t.split(/[,\n;।]|\.(?=\s|$)/).map(tidy).filter(Boolean);
  const keep = parts
    .map((p) => p.replace(/^(?:sorry|actually|yes|no|haan|ok|so|please|and|its|it's|it is|is|my|the|new|correct|right|full|sahi|naya|mera|full)\b[\s,]*/giu, ""))
    .map((p) => p.replace(/^(?:(?:my |new |full |correct |sahi |naya |mera )*(?:address|adress|addr|पता|முகவரி)\s*(?:is|hai|:|-|है)?)\s*/iu, ""))
    .map(tidy)
    .filter((p) => p && !(ADDRESS_WRONG.test(p) && !/\d/.test(p)) && !/(?:missing|galat|wrong|गलत|ग़लत|தவறு)/iu.test(p) && !/^(?:hai|है|and|plus|landmark|pin ?code|sorry|please|thanks|मन्निक्कवुम्|மன்னிக்கவும்|माफ़ कीजिए|माफ कीजिए)$/iu.test(p));
  const line = tidy(keep.join(", "));

  // Only call it an address line if it looks like one, or we just asked for exactly this.
  const looksRight = line.length > 3 && /\d/.test(line) && (LINE_HINT.test(line) || line.includes(",") || !!pincode);
  let line1 = looksRight || (asked === "line1" && line.length > 3) ? line : null;
  if (asked === "landmark" && !landmark && line && !line1) landmark = line;
  if (asked === "pincode" && !looksRight) line1 = null;
  return { line1, landmark, pincode };
}

// ---- Whole message ------------------------------------------------------------------------------

export function readByRules(text: string, asked: Field | null = null): Reading {
  const r = emptyReading();
  const t = toAsciiDigits(text).normalize("NFC").replace(/[’‘]/g, "'");
  r.lang = detectLang(text);
  r.optOut = BARE_STOP.test(t) || (OPT_OUT.test(t) && !/stop wasting/i.test(t));
  r.abuse = ABUSE.test(t);
  r.human = HUMAN.test(t);
  r.priceAsk = PRICE.test(t);
  r.offTopic = OFF_TOPIC.test(t);
  r.thanks = THANKS.test(t);
  r.addressWrong = ADDRESS_WRONG.test(t);
  r.addressOk = ADDRESS_OK.test(t) && !r.addressWrong;

  // Only look for an address when there is a sign of one; "2 din baad" is not a house number.
  if (asked || r.addressWrong || carriesAddress(t)) Object.assign(r, readAddress(t, asked));
  const hasAddress = !!(r.line1 || r.landmark || r.pincode);

  // Words inside an address ("Kal Bhairav temple", "bus stop") must not be read as a day or a slot.
  let rest = t;
  for (const part of [r.line1, r.landmark]) if (part) for (const piece of part.split(", ")) rest = rest.replace(piece, " ");
  r.dayOffset = readDay(rest);
  r.slot = readSlot(rest);

  r.cancel = NOT_ORDERED.test(rest) ? "not_ordered" : NOT_WANTED.test(rest) ? "not_wanted" : null;
  r.prepaid = PREPAID.test(rest);
  r.wantsDelivery = (WANTS.test(rest) || r.dayOffset !== null || r.slot !== null) && !r.cancel;
  r.no = NO.test(rest) && !hasAddress;
  r.yes = YES.test(rest) && !r.no;
  return r;
}

/** True when the message holds nothing beyond what the rules understood, so the LLM adds nothing. */
export function rulesAreEnough(r: Reading, text: string, hasPending: boolean): boolean {
  const words = text.trim().split(/\s+/).length;
  if (BARE_STOP.test(text)) return true;
  if (r.line1 || r.landmark || r.pincode || carriesAddress(text)) return true; // addresses stay on our side
  if (hasPending && (r.yes || r.no) && words <= 4 && r.dayOffset === null && !r.slot) return true;
  return r.dayOffset !== null && r.slot !== null && words <= 6 && !r.cancel && !r.abuse && !r.priceAsk && !r.no;
}
