import { istDate, weekday, type Slot } from "../clock.ts";
import { emptyReading, type Field, type Lang, type Reading } from "./types.ts";

// \b does not work next to Devanagari or Tamil letters, so Latin words use w() and other scripts are matched as plain text.
const w = (words: string) => `(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`;
const re = (latin: string, other = "") => new RegExp(w(latin) + (other && `|${other}`), "iu");

const OPT_OUT = re(
  "unsubscribe|opt(?: me)? out(?! of (?:the |this |any )?(?:discount|offer|order|delivery|cod|cash))|optout(?= *[.!]?$)|(?:take|remove|delete) (?:me|my (?:number|no|name))\\b[^.!?]*|leave me alone|(?:don'?t|dont|do not) (?:want|need) (?:to (?:get|receive) )?(?:(?:these|this|any|your|more|such|anymore) )*(?:messages?|msgs?|texts?|sms|spam)|no more (?:messages?|msgs?|texts?)|(?:msgs?|messages?|sms) (?:nahi|nahin|nhi) (?:chahiye|chaiye|bhej\\w*)|(?:msg|message|messages|sms) (?:vendaa?m|venaa?m)|(?:contact|sampark|msg|message|messages) (?:mat|na) (?:kar\\w*|bhej\\w*)|(?:stop|don'?t|do not|never|quit|no more) (?:messaging|message|messages|msg|msgs|msging|texting|text|texts|sms)(?: me)?|(?:stop|don'?t|do not|never|quit) (?:sending|send|give|giving)(?: me)?(?: any| these| more| anymore| such| your)* (?:messages?|msgs?|texts?|sms)|(?:stop|don'?t|do not|never) contact(?:ing)? me|stop bhejna|stop (?:kar do|karo|kijiye)[^.!?]*(?:message|msg|sms)\\w*|(?:message|messages|msg|msgs|sms) (?:mat|na|band|bandh) \\w+|(?:msg|message|sms|messages) (?:bhejna )?(?:band|bandh|stop) (?:karo|kar do|kijiye|kardo)|(?:message|msg|sms) (?:anupp?a|pannaa?|panna) ?(?:vendam|venam|venaam|dh?eenga|theenga|dh?inga)",
  "(?:संपर्क|सम्पर्क|कॉन्टैक्ट) (?:मत|न|ना)|(?:मेरा नंबर|मुझे)[^।.!?]{0,20}(?:हटा|निकाल)|(?:मैसेज|मेसेज|संदेश|एसएमएस)[^।.!?]{0,15}(?:मत|बंद|बन्द|ना भेज|न भेज)|(?:मैसेज|मेसेज|संदेश) (?:नहीं|नही) (?:चाहिए|भेज)|स्टॉप|(?:செய்தி|மெசேஜ்|மெசேஜ|குறுஞ்செய்தி)[^.!?]{0,20}(?:வேண்டாம்|அனுப்பாதீ|அனுப்பாதீர்கள்|அனுப்ப வேண்டாம்|அனுப்பாதே|நிறுத்து)",
);
const BARE_STOP = /^[\s"'*.!]*(?:stop|stop+|स्टॉप|நிறுத்து|நிறுத்துங்கள்)(?:\s+(?:please|pls|plz|now|all|messages?|msgs?))?[\s"'*.!]*$/iu;

const WHEN_NOT_TO = /(?<!\p{L})(?:(?:so |very |too |this )?late(?: at night| in the night)?|(?:at|in the) night|(?:itni |der )?raat (?:ko|mein|me|ke time)|office (?:time|hours)|after \d+ ?(?:pm|baje)?|every (?:hour|minute)|रात (?:को|में)|இரவு(?:ல|ில்)?|ராத்திரி\p{L}*|raathiri\w*)(?!\p{L})/iu;
const BRING_IT = /(?<!\p{L})(?:(?:bas |just |but |please )*(?:parcel|order|delivery|it) (?:de do|bhej do|bhejo|bhej dena|kudunga|anuppunga)|(?:but|just|only) (?:do )?(?:send|bring|deliver) (?:it|the|my)|(?:send|bring|deliver) (?:it|the parcel|my (?:order|parcel)))(?!\p{L})|(?:பார்சல்|ஆர்டர்)[^.!?]{0,12}(?:கொடுங்க|குடுங்க|அனுப்புங்க)|(?:पार्सल|ऑर्डर) (?:दे दो|भेज दो|भेजो)/iu;

/** "Stop it" / "band karo" with no mention of messages: an opt-out only when that is the whole message. */
const WEAK_STOP = /^[\s"'*.!]*(?:please |pls )?(?:stop (?:it|this|karo|kar do|pannunga)|band karo|bandh karo|बंद करो|बंद कीजिए|நிறுத்துங்க)[\s"'*.!]*$/iu;

const ABUSE = re(
  "idiots?|useless|stupid|go to hell|fools?|bloody|bastards?|fuck\\w*|shit|bullshit|scam(?:mers?)?|worst (?:company|service)|shut up|get lost|rubbish|pathetic|moron\\w*|bekaa?r|pagal|dimaa?g mat|bakwaa?s|chutiy\\w*|madarch\\w*|bhench\\w*|behench\\w*|harami|kamin[ae]|gadh[ae]|saal[ae]|bewa?kuf|bevkoof|stop wasting|wasting my time|baar baar message|fu+c?k\\w*|f[*@#]+\\w*|sh[*i]t(?:ty|s)?|haram\\w*|kutt[ea]|thirud\\w*|ellam waste|naasama\\w*|ghatiya|bhaad (?:me|mein)|nikamm[ae]|waste fellows?|muttal|loosu|payanatravar\\w*",
  "हराम|कुत्त|घटिया|निकम्म|भाड़ में|बेकार|पागल|परेशान मत|दिमाग मत|बकवास|मूर्ख|गधे|कमीन|हरामी|साले|बेवकूफ|பயனற்ற|தொல்லை|முட்டா|நாசமா|திருட|மோசமான|லூசு",
);
const HUMAN = re(
  "(?:talk|speak|connect|call)(?: me)? (?:to |with )?(?:a |an |some |your )?(?:human|agent|person|someone|executive|manager|real person)|real person|human|not (?:to|with) a bot|talk to a bot|aal kitta|manush\\w* kitta|customer care|customer support|representative|kisi se baat|insaan se|aadmi se baat|call (?:me|karo|kijiye|kar do)|yaaraavathu pesa|(?:staff|manager|supervisor|senior)(?: member)?(?: \\w+){0,3} (?:baat|bolo|bulao|pesa\\w*)|(?:manager|supervisor) (?:se|kitta)|(?:talk|speak) to (?:the |your |a )?(?:staff|supervisor)",
  "किसी से बात|(?:आदमी|इंसान|अधिकारी) से बात|इंसान|कॉल (?:करो|करें|कीजिए|कर)|கஸ்டமர் கேர்|மனித|மனுஷ|யாரிடமாவது பேச|அழைக்கவும்",
);
const NOT_ORDERED = re(
  "(?:never|didn'?t|did not|havent|haven'?t|not) (?:even )?(?:order(?:ed)?|place(?:d)?|buy|bought)\\b[^.!?]*|wrong number|not my (?:order|parcel)|(?:order|ordr)(?: hi)? (?:nahi|nahin|nhi|nai) (?:kiya|kia|kiyaa|di)|(?:maine|mene|main ne)(?![^.!?]*(?:mana|refuse|inkaar))[^.!?]{0,25}(?:nahi|nahin|nhi) (?:kiya|mangaya|mangwaya)|(?:naan|nan)[^.!?]{0,20}order (?:pannala|pannave ?illa\\w*|seiyala|podala)|order (?:pannala|pannave ?illa\\w*|podala)|galat number",
  "ऑर्डर (?:ही )?(?:नहीं|नही) (?:किया|दिया)|(?:नहीं|नही) (?:मंगाया|मँगाया|मंगवाया|मँगवाया)|गलत नंबर|ग़लत नंबर|ஆர்டர்(?:ே)? (?:செய்ய|பண்ண|போட)(?:வே)?\\s?(?:வில்லை|இல்லை|ல)|ஆர்டர் (?:செய்யவில்லை|பண்ணவில்லை|பண்ணல|போடவில்லை)|தவறான எண்",
);
const NOT_WANTED = re(
  "(?:don'?t|dont|do not|no longer|not) (?:want|need)(?: it)?|cancel\\w*|return (?:it|this|karo|kar do|kar lo|kar dijiye|kardo|le lo|the|pann\\w*|eduth\\w*)|send (?:it )?back|take it back|i refuse|not interested|(?:nahi|nahin|nhi|nai) (?:chahiye|chaiye|chahie|chaheye|lena|mangta)|(?:chahiye|chaiye|lena) (?:hi )?(?:nahi|nahin|nhi)|wapa?is? (?:le|ka?r|bhej)\\w*|wapas (?:le|ka?r|bhej)\\w*|vendaam|vendam|venam|venaam|thiruppi (?:anupp\\w*|edu\\w*)|lauta (?:do|dijiye|dena)|thevai ?(?:illa\\w*|yilla\\w*)",
  "लौटा (?:दो|दीजिए|दें|देना)|தேவை ?(?:யில்ல|இல்ல)|திருப்பி எடு|(?:नहीं|नही) (?:चाहिए|चाहिये|लेना)|(?:चाहिए|लेना) (?:ही )?(?:नहीं|नही)|वापस (?:ले|कर|भेज)|रद्द|(?:कैंसिल|कैंसल|कैन्सल)|रिटर्न (?:ले|कर)|ரிட்டர்ன் (?:பண்ணு|எடு)|வேண்டாம்|திருப்பி அனுப்ப|ரத்து|கேன்சல்",
);
/** "Don't cancel", "wapas mat bhejo": the opposite of a cancellation. */
const DONT_CANCEL = re(
  "(?:didn'?t|did not|never|not) refused?|(?:mana|refuse|inkaar) (?:nahi|nahin|nhi)|(?:venam|vendam|vendaam) ?nu (?:solla\\w*|sonna\\w*)|(?:wapa?i?s|return) (?:bhej|kar|le) ?(?:diya|di|dia|gaya|gya)|who (?:said|asked)(?: to)? (?:cancel|return)|(?:never|didn'?t|did not) (?:said?|ask(?:ed)?)(?: to| for)?(?: a)? (?:cancel|return)\\w*|(?:don'?t|dont|do not|never|not|no need to|please don'?t) (?:want to )?(?:cancel|return|send (?:it )?back|take it back)\\w*|(?:cancel|return|wapas|wapis) (?:mat|na|nahi|nahin|nhi)(?: \\w+)?|(?:cancel|return) (?:pannaa?dh?[ei]enga|panna (?:vend?aa?m|venaa?m)|vend?aa?m|venaa?m)|(?:cancel|stop) (?:the |that |this )?return|(?:no|not a|not) return\\w*|(?:don'?t|dont|do not) want (?:it|this|a|to)? ?return\\w*",
  "(?:वापसी|रिटर्न) (?:मत|नहीं|नही|(?:कैंसिल|कैंसल|कैन्सल)|रद्द)|(?:ரிட்டர்ன்|திருப்பி)[^.!?]{0,8}வேண்டா|(?:मना|इनकार) (?:नहीं|नही)|वापस (?:भेज|कर|ले) ?(?:दिया|गया)|வேண்டாம்னு (?:சொல்ல|சொன்ன)|(?:रद्द|(?:कैंसिल|कैंसल|कैन्सल)|वापस) (?:मत|न|ना|नहीं)|(?:ரத்து|கேன்சல்|திருப்பி|ரிட்டர்ன்)[^.!?]{0,12}(?:வேண்டாம்|செய்யாதீ|பண்ணாதீ|அனுப்பாதீ)",
);
const OPENS_WITH_NO = /^[\s\p{P}]*(?:no+|nope|nah|nahi|nahin|nhi|na|illa|illai|illainga|नहीं|नही|ना|இல்ல|இல்லை|இல்லங்க)(?![\p{L}\p{M}])(?!\s+(?:chah?iye|chaiye|lena|mangta|चाहिए|चाहिये|लेना|need|longer))/iu;
const CASH = re("cash|paisa|paise|panam|kaasu|kasu", "कैश|पैसे|पैसा|பணம்|காசு|கேஷ்");
// Clear even when a day or slot is mentioned. "Not evening, come in the morning" is not a cancellation.
const CANCEL_CLEARLY = re("cancel\\w*|return|send (?:it )?back|take it back|wapa?i?s|thiruppi", "वापस|रद्द|(?:कैंसिल|कैंसल|कैन्सल)|रिटर्न|ரிட்டர்ன்|திருப்பி|ரத்து|கேன்சல்");
const WANTS = re(
  "(?:i |we )?(?:still )?(?:want|need) (?:it|this|my|the)|deliver\\w*|re ?attempt|send (?:it|again)|bring (?:it)?|come (?:again|tomorrow|today)|chahiye|chaiye|bhej (?:do|dena|dijiye|dijiyega|de)|bhejo|bhejdo|aa ?ja(?:o|na|iye)|venum|vendum|venumnga|anupp(?:unga|ungal|u)|vaanga|vaarunga",
  "चाहिए|भेज (?:दीजिए|दो|दीजिये|देना)|भेजिए|आ जा|आइए|வேண்டும்|வேணும்|அனுப்புங்க|வாருங்கள்|வாங்க",
);
const PREPAID = re(
  "upi|gpay|g ?pay|google pay|phone ?pe|paytm|online(?:la|a)?|pre ?paid|payment link|pay ?link|net ?banking|(?:debit|credit) card|card se|pay now|link (?:bhej\\w*|send|anupp\\w*|do)",
  "ऑनलाइन|यूपीआई|पेटीएम|फोन पे|फ़ोन पे|फोनपे|फ़ोनपे|गूगल पे|भुगतान लिंक|लिंक भेज|ஆன்லைன|யுபிஐ|ஜிபே|லிங்க",
);
const PRICE = re(
  "discounts?|disc|(?:rs|rupees?|rupaye|approve|give|store|wallet)\\.? (?:\\w+ )?credits?|refund\\w*|cash ?back|coupon|offers?|(?:\\d+ ?%|half|\\d+ percent|\\d+ rs|\\d+ rupees?) ?(?:off|less|kam)|cheaper|reduce (?:the )?price|less price|free (?:delivery|shipping|gift)|compensation|kam kar(?:o|do| do)|paisa? (?:kam|wapas|vapas)|paise (?:kam|wapas|vapas)|sasta|thallupadi|kammi pann\\w*",
  "छूट(?! ग[यई])|डिस्काउंट|रिफंड|रिफ़ंड|पैसे (?:वापस|कम)|पैसा वापस|कम करो|मुफ्त|फ्री डिलीवरी|தள்ளுபடி|டிஸ்கவுண்ட|ரீஃபண்ட|பணத்தை திருப்பி|விலை குறை|இலவச",
);
const NO_PRICE = re("(?:no|without|don'?t (?:want|need)(?: any| a)?|forget (?:the )?) ?(?:discount|refund|offer)s?|(?:discount|refund|offer) (?:nahi|nahin|nhi|vendam|vendaam|venam|chhodo|rehne do|illama)(?: chahiye)?", "(?:छूट|डिस्काउंट|रिफंड) (?:नहीं|नही|रहने|छोड़)|தள்ளுபடி வேண்டா|டிஸ்கவுண்ட் வேண்டா");
const OFF_TOPIC = re(
  "cricket|gold (?:rate|price)|sone ka bhaa?v|match|score|ipl|recommend|weather|movie|song|joke|who (?:won|is the)|election|news|accha phone|achha phone|good phone|which phone|recipe|poem|homework|mausam|padam|capital of",
  "सोने का भाव|मैच|क्रिकेट|मौसम|फिल्म|कौन जीता|மேட்ச்|கிரிக்கெட்|வானிலை|படம்|ஜெயித்த",
);
// Questions the agent can answer from the shipment.
const ASK_ORDER = re(
  "(?:what|which) (?:is )?(?:the |this |my )?(?:item|order|parcel|product|package|is it)|what(?:'?s| is) (?:in )?(?:it|this|the (?:parcel|order))|how much|kitn[ae] (?:paise?|paisa|rupa?y\\w*|dena|dene|hai)|(?:kya|kaun ?sa|konsa) (?:order|parcel|saaman|samaan|item|cheez) hai|enna (?:order|parcel|item|porul)|evlo|evvalavu",
  "कौन सा (?:सामान|पार्सल|ऑर्डर)|क्या (?:सामान|पार्सल|ऑर्डर|है ये|है यह)|कितने (?:पैसे|रुपये|का)|कितना (?:पैसा|देना)|என்ன (?:பார்சல்|ஆர்டர்|பொருள்)|எவ்வளவு",
);
const ASK_WHO = re(
  "who (?:are you|is this)|(?:how|where) (?:did|do) (?:u|you) (?:get|have) my (?:number|no|name)|are you (?:a )?(?:bot|robot|human|real)|kaun (?:ho|hai|bol)|(?:mera )?number (?:kahan|kaha|kaise) (?:se )?mila|yaaru? (?:neenga|nee|pesuradhu)",
  "कौन (?:हो|हैं|है|बोल)|नंबर (?:कहाँ|कैसे|कहां)|யார் (?:நீங்க|பேச)|(?:நீங்க|நீங்கள்) யார்",
);
// Things only a person can settle.
const NEEDS_DESK = re(
  "(?:already|have|i) (?:already )?paid|paid (?:already|online|earlier)|(?:payment|paise) (?:kar|de) (?:diya|diye|chuka|chuki)|already (?:pay|payment)|(?:collect|pick ?up|pick it up|take it) (?:it )?(?:myself )?from (?:your|the) (?:hub|office|warehouse|branch|center|centre)|self pick ?up|threat\\w*|misbeha\\w*|police|harass\\w*|bribe|(?:file|register|raise) (?:a |an )?complaint|complaint (?:karn\\w*|kar\\w*|pann\\w*)|(?:asked|asking|demand\\w*|wanted)[^.!?]{0,25}extra|extra (?:paise|paisa|money|cash|rupa?ye|rupees)|(?:rupa?ye|rupees|rs|paise) extra|ba[dt]+ame+[zj]i|dhamki\\w*|already (?:received|got|delivered)|(?:received|got) (?:it|this|the|my)(?: parcel| order)? (?:already|yesterday)|(?:parcel|order|saman|item)[^.!?]{0,15}(?:mil (?:gaya|chuka|gya)|kidai?ch\\w*)|exchange|replacement|fresh piece|(?:wrong|missing) (?:item|product|piece)|(?:hub|office|branch) (?:se|pe|par) (?:le|aa)\\w*",
  "(?:पार्सल|ऑर्डर|सामान)[^।.!?]{0,25}मिल (?:गया|चुका)|धमकी|धमकाया|बदतमीज|पुलिस|शिकायत|(?:ज़्यादा|ज्यादा|एक्स्ट्रा) पैसे|(?:பார்சல்|ஆர்டர்)[^.!?]{0,25}(?:கிடைச்ச|கிடைத்த|வந்துடுச்ச|வந்துவிட்ட)|மிரட்டி|போலீஸ்|புகார்|(?:पैसे|भुगतान|पेमेंट) (?:कर|दे) (?:दिया|दिए|चुका|चुकी)|(?:பணம்|காசு) (?:கட்டி|கொடுத்து)(?:ட்டேன்|விட்டேன்)",
);
const HELLO = /^[\s\p{P}]*(?:hi+|hello+|hey+|hlo|helo|namaste|namaskar\w*|vanakkam|good (?:morning|afternoon|evening)|हैलो|हेलो|नमस्ते|नमस्कार|வணக்கம்|ஹலோ)(?:\s+(?:sir|ji|bhai|bro|madam))?[\s\p{P}]*$/iu;
const WANT_IT = /(?<!(?:don'?t|dont|not|never|nahi|नहीं)\s)(?<!\p{L})(?:i|we) (?:still |do |really )?(?:want|need) (?:it|this|my|the)|mujhe (?:yeh |ye )?chahiye|(?:chahiye|chaiye) mujhe|main l[eu]\w*ga|enakku (?:adhu )?ve?nu?m|मुझे (?:यह |ये )?चाहिए|எனக்கு (?:அது )?(?:வேணும்|வேண்டும்)/iu;
const THANKS = re("thanks?|thank you|thx|tnx|shukriya|dhanyavaa?d|nandri|great|perfect|cool", "धन्यवाद|शुक्रिया|நன்றி");
const ADDRESS_WRONG = re(
  "(?:address|adress|addr|location|house (?:no|number)|pin ?code|landmark|ghar ka number|flat (?:no|number))[^.!?]{0,30}(?:wrong|incorrect|missing|galat|change|changed|update|incomplete|not correct|thappu|tappu|maari\\w*|maatha\\w*|badal\\w*)|(?:wrong|new|change|update|correct|naya|galat|incomplete)(?: the| my)? (?:address|adress|pin ?code|location)|shifted|moved (?:to|house)|landmark (?:is|hai)",
  "पता (?:गलत|ग़लत|बदल|अधूरा|नया)|(?:नया|गलत|ग़लत) पता|पिनकोड (?:गलत|ग़लत)|முகவரி (?:தவறு|மாறி|மாற்ற|சரியில்லை)|(?:புதிய|தவறான) முகவரி",
);
const ADDRESS_OK = re(
  "(?:address|adress)(?: is)?(?: \\w+)? (?:correct|right|fine|same|ok|sahi|theek|thik|sari)(?: hai)?|same address|(?:address|adress) (?:to|toh) (?:sahi|theek|thik|correct)|(?:wahi|vahi|ade|athe) address",
  "पता (?:तो )?(?:बिल्कुल )?(?:सही|ठीक|वही)|वही पता|முகவரி சரி|அதே முகவரி",
);

const YES = re(
  "yes|yess+|that(?:'?s| is) (?:right|correct|fine|ok|okay|perfect)|haan ?ji|hanji|shi|kyun nahi|kyu nahi|why not|y|yp|hn|hmm? ok|all good|looks good|adhu ?dh?aan|adhaan|yehi|yahi|wahi|kar do|kardo|yeah|yep|yup|ya|yea|ok|okay|okey|k|kk|sure|correct|right|confirm(?:ed)?|done|fine|go ahead|perfect|haan?|ha(?! ?ha)|han|haa|ji|sahi|theek|thik|thk|bilkul|pakka|aamaa?\\w{0,3}|aam|amaam|seri|seringa|sari ?nga|sari|sarі|kandippa",
  "हाँ|हां|हा(?![\\p{L}\\p{M}])|जी|यही|सही|ठीक|बिल्कुल|ओके|पक्का|ஆமாங்க|ஆமாம்|ஆம்|ஆமா|சரிங்க|சரி|ஓகே|👍|👌|✅",
);
/** Not a yes, even when it contains "ok" or "sure". Nothing is written on a maybe. */
const HEDGE = re(
  "not sure|unsure|nothing|not yet|yet|wait|ruk|ruko|rukiye|ek min\\w*|one min\\w*|hold on|maybe|perhaps|let me (?:check|ask|see|think)|will (?:check|see|think|confirm|tell|let you know|get back)|get back to you|i'?ll (?:check|see|think|confirm|tell|let you know|get back)|think about it|later|don'?t know|dont know|idk|not yet|if (?:i|he|she|they|my)|depends|shayad|sochta \\w+|sochti \\w+|soch ke|soch kar|puch ke|puchh? kar|pooch ke|pooch kar|bata(?:ta|ti|unga|ungi|oonga) \\w*|baad (?:mein|me) (?:bata\\w*|dekh\\w*)|dekhte hain|dekhta \\w+|pata nahi|yosichu|paathu solren|appuram|apram|kettu solren|theriyala|theriyadhu",
  "शायद|सोच(?:कर|ता|ती|ूँगा|ने)|पूछ ?कर|बाद में (?:बता|देख)|बता(?:ता|ती|ऊँगा|ऊंगा|ऊँगी|ऊंगी)|पता नहीं|देखते हैं|யோசி|தெரியல|தெரியவில்லை|அப்புறம்|பிறகு சொல்|கேட்டு சொல்",
);
/** Signs that a message with a "yes" word in it is not a yes to our question: a question back, a condition, a refusal. */
const DOUBT = re(
  "but|however|except|unless|can'?t|cannot|won'?t|wont|par|lekin|magar|parantu|aanal|provided|as long as|so long as|only if|if|assuming|subject to|agar|yadi|(?:must|could|might|may) (?:be|have)|let (?:him|her|them)|ask (?:him|her|them)|(?:puchna|poochna) \\w+|ho sakta|what|why|who|when|where|which|how|kya|kyu|kyun|kyon|kaun|kab|kahan|kaise|kaunsa|enna|yaaru|yen|eppo|eppadi|enga|is (?:this|it|that)|are you|do you|(?<=\\p{L} )(?:ya|or)",
  "\\?|？|अगर|यदि|बशर्ते|हो सकता|पूछना|இருந்தா|लेकिन|मगर|पर(?![\\p{L}\\p{M}])|क्या|क्यों|कौन|कब|कहाँ|कैसे|(?<=\\s)या(?![\\p{L}\\p{M}])|ஆனா|ஆனால்|என்ன|யார்|ஏன்|எப்போ|எங்க|அல்லது",
);
// Words that may go with a yes without changing it.
const WITH_YES = /(?<![\p{L}\p{M}\p{N}])(?:please|pls|plz|sir|madam|bhai|bhaiya|bhaiyya|ji|bro|anna|akka|yaar|it|its|it's|is|that|that's|thats|this|the|i|am|very|much|all|book|confirm|do|done|send|go|ahead|kar|karo|kardo|krdo|kardijiye|kijiye|do|de|dijiye|bhej|bhejo|bhejdo|hai|hain|h|ab|bilkul|ek|dum|pannunga|pannu|panni|podunga|idhu|adhu|dhaan|now|thanks|thank|you|address|time|slot|works|for|me|on|at|in|ko|mein|me|se|wala|only|and|aur|है|हैं|जी|कर|करो|दो|दीजिए|कीजिए|भेज|अब|बिल्कुल|भाई|को|में|यह|ये|बुक|பண்ணுங்க|செய்யுங்கள்|அனுப்புங்க|அனுப்புங்கள்|இது|அது|தான்|இப்ப)(?![\p{L}\p{M}\p{N}])/giu;
const FAMILY_ORDERED = /(?<!\p{L})(?:(?:my|the|mera|mere|meri|en|enga) )?(?:room ?mate|flat ?mate|neighbou?rs?|friend|cousin|padosi|dost|पड़ोसी|दोस्त|நண்பர்|பக்கத்து வீட்ட\p{L}*|brother|sister|wife|husband|son|daughter|mom|mother|dad|father|family|(?:bhai|behen|didi|beti|beta|bete|papa|mummy|biwi|pati)(?: ne)|thambi|anna|akka|thangachi|amma|appa|भाई ने|बहन ने|बेटे ने|बेटी ने|पत्नी ने|पति ने|அண்ணன்|தம்பி|அக்கா|தங்கை|அம்மா|அப்பா|மனைவி|கணவர்)(?!\p{L})/iu;

const NO = re(
  "no|nope|nah|not correct|not right|incorrect|nahi|nahin|nhi|nai|galat|mat karo|illa|illai|illainga|thappu|wrong|wait|ruko",
  "नहीं|नही|गलत|ग़लत|मत करो|रुको|இல்லை|இல்ல|தவறு|தப்பு|👎",
);

const DAY_WORDS: [RegExp, number][] = [
  [re("day after (?:tomorrow|tmrw|tmr|tom|tomorow|tommorow|tomm?orr?ow)|day aftr \\w+|(?<=tomorrow, )(?:the )?day after|overmorrow|parso|parson|parsu|naal(?:ai|aiku|aikku)? ?ma?r[ua]naal|naalai(?:kku)? ?kazhichu|nalan?ikk?u ma?runaal|naa?la+n+aikk?u", "परसों|परसो|நாளை மறுநாள்|நாளைமறுநாள்|நாளை மறுநாளை|நாளன்னைக்கு|நாளை கழித்து"), 2],
  [re("(?:in|after) (?:3|three) days?|(?:3|three) days? from now|(?:3|three|teen|tin) din (?:baad|bad|mein|me)|(?:moon(?:u|dru)|3) naal\\w*(?: kazhichu| kalichu)?|(?:3|three) days? (?:later|baad)|(?:3|three) naal\\w*(?: kazhichu| kalichu)?", "(?:3|तीन|३) दिन (?:बाद|में)|(?:3|மூன்று|மூணு) நா(?:ள்|ட்கள?)(?:ில்|ுக்கு)?\\s?(?:கழித்து|கழிச்சு|பிறகு)?"), 3],
  [re("(?:in|after) (?:2|two) days?|(?:2|two) days? from now|(?:2|two|do) din (?:baad|bad|mein|me)|rendu naal\\w*|(?:2|two) days? (?:later|baad)|2 naal\\w*(?: kazhichu| kalichu)?", "(?:2|दो|२) दिन (?:बाद|में)|(?:2|இரண்டு|ரெண்டு) நா(?:ள்|ட்கள?)(?:ில்|ுக்கு)?\\s?(?:கழித்து|கழிச்சு|பிறகு)?"), 2],
  [re("tomorrow|tmrw|tmr|tmrow|tomorow|tommorow|tommorrow|tomm?orr?ow|2moro|2morrow|2mrw|kal|kl|naalai(?:ku|kku|kki)?|nalaikk?[ui]|naalaikk?[ui]|naalaikk?u|nalai", "(?<![\\p{L}\\p{M}])(?:कल|काल)(?![\\p{L}\\p{M}])|நாளை|நாளைக்கு"), 1],
  [re("today|2day|tonight|tdy|aaj|aj|innaikk?[ui]|innikk?[ui]|indru", "आज|இன்று|இன்னைக்கு|இன்னிக்கு"), 0],
];
const SLOT_WORDS: [RegExp, Slot][] = [
  [re("afternoon|second half|dophr|dophar|dopahr|aftrnoon|afternun|afternn|noon|dopahar|dopehar|dophar|dupahar|dopher|lunch(?: ?time)?|madhiyam|mathiyam|madhyanam|mathiyaanam|madhyaanam", "दोपहर|दुपहर|மதியம்|பிற்பகல்|மத்தியானம்"), "afternoon"],
  [re("evening|sanjh|saanjh|saa?ya[nm]d?h?iram\\w*|evng|evening?s|eve|evng|evenin|shaam|sham|shyam|saam|night|tonight|raat|maalai|malai|saa?yang?a+la+m", "शाम|सांझ|साँझ|रात|சாயந்திர|சாயந்தர|மாலை|சாயங்காலம்|இரவு"), "evening"],
  [re("morning|(?:before|by) (?:noon|lunch)|first half|early in the day|first thing(?: in the morning)?|forenoon|mrng|mornin|morng|mng|subah|subha|subeh|savere|sawere|kaalai|kalai|kaalaila|kalaila|kaalaiyil", "सुबह|सवेरे|காலை|காத்தால|காலம்பர"), "morning"],
];
const WEEKDAYS: [RegExp, number][] = [
  [re("sunday|sun|itwaar|itvaar|ravivaar|raviwar|nyayiru|gnayiru", "रविवार|इतवार|ஞாயிறு"), 0],
  [re("monday|mon|somvaar|somwar|somvar|thingal", "सोमवार|திங்கள்|திங்கட்கிழமை"), 1],
  [re("tuesday|tue|tues|mangalvaar|mangalwar|mangalvar|sevvai", "मंगलवार|செவ்வாய்"), 2],
  [re("wednesday|wed|budhvaar|budhwar|budhvar|budhan|budhan ?kizhamai?", "बुधवार|புதன்"), 3],
  [re("thursday|thu|thurs|guruvaar|guruwar|guruvar|viyazhan|vyazhan|viyalan|vyalan|vyazha\\w*|viyazha\\w*", "गुरुवार|वीरवार|வியாழன்|வியாழக்கிழமை"), 4],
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
const PHONE_TALK = new RegExp(`(?:(?:my|mera|meri|en|मेरा|என்)\\s+)?(?:(?:phone|mobile|contact|cell|number|no|num|ph|mob|मोबाइल|फ़ोन|फोन|नंबर|போன்|மொபைல்|நம்பர்)\\.?\\s*){0,3}(?:(?:is|hai|:|-|है)\\s*)?${PHONE.source}(?:\\s+(?:hai|है|if [^,.]*))?`, "giu");
export const stripPhones = (s: string) => toAsciiDigits(s).replace(PHONE_TALK, " , ");

// "kal" is both yesterday and tomorrow. With a past-tense verb close behind, it is yesterday.
const PAST_KAL = /(?<!\p{L})(?:kal|कल)(?!\p{L})[^.,!?।]{0,40}?(?<!\p{L})(?:tha|thi|the|aaya|gaya|था|थी|थे|आया|गया)(?!\p{L})/giu;
const NOT_THIS = "\\s+(?:(?:ko|mein|me|la|को|में)\\s+)?(?:nahi|nahin|nhi|mat|vendam|vendaam|venam|illa|illai|नहीं|नही|मत|வேண்டாம்|வேண்டாமுங்க|இல்ல\\p{M}?)";

// "Not tomorrow", "kal nahi", "I won't be home tomorrow": the day is ruled out, not asked for.
function refusedDay(t: string, r: RegExp): boolean {
  const clause = t.split(/[,.;!?।]|(?<!\p{L})(?:but|so|par|lekin|isliye|ஆனா)(?!\p{L})/iu).filter((c) => new RegExp(r.source, "iu").test(c));
  const away = /(?:won'?t|will not|not going to|can'?t|cannot) (?:be|take|receive|collect|do)|not (?:be )?(?:at home|home|available|in town)|nahi (?:rahunga|rahungi|hoon|hunga|milunga|milungi|rahenge)|नहीं (?:रहूँगा|रहूंगा|रहूँगी|रहूंगी|मिलूँगा|मिलूंगा|हूँ|रहेंगे)|irukk?a ?maatt?en|mudiya\w*|முடியாது|don'?t want it|illai? naan|இருக்க மாட்டேன்|இருக்க மாட்டோம்/iu;
  return clause.length > 0 && clause.every((c) => new RegExp(`(?:${r.source})${NOT_THIS}|(?<!\\p{L})(?:not|no)(?: on)?\\s+(?:${r.source})`, "iu").test(c) || away.test(c));
}

const DAY_NAME = "(?:mon|tues|wednes|thurs|fri|satur|sun)day|today|tomorrow|aaj|kal|somvaar|somwar|mangalvaar|mangalwar|budhvaar|budhwar|guruvaar|guruwar|shukravaar|shukrawar|shanivaar|shaniwar";
/** "Any day but Tuesday", "Tuesday chhodkar". */
const NOT_THAT_DAY = new RegExp(`(?<!\\p{L})(?:(?:any ?(?:day|time)|anything|all days) (?:but|except)|except(?: for)?|other than|apart from) (?:on )?(?:${DAY_NAME})(?!\\p{L})|(?<!\\p{L})(?:${DAY_NAME}) (?:ko )?(?:chhod|chod|ke alawa|ke siva)\\w*(?: kar| ke)?`, "giu");

function readDay(text: string): number | null {
  let t = text.replace(PAST_KAL, " ");
  t = t.replace(NOT_THAT_DAY, " ");
  const said = (r: RegExp) => r.test(t) && !refusedDay(t, r);
  for (const [r, off] of DAY_WORDS) if (said(r)) return off;
  for (const [r, wd] of WEEKDAYS) if (said(r)) return (wd - weekday(istDate()) + 7) % 7;
  const m = t.match(/(?<!\d)(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/i)
    ?? t.match(/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*(\d{1,2})(?!\d)/i)?.map((x, i, a) => (i === 1 ? a[2]! : i === 2 ? a[1]! : x));
  if (m) {
    const today = new Date(`${istDate()}T00:00:00Z`);
    const d = Date.UTC(today.getUTCFullYear(), MONTHS.indexOf(m[2]!.toLowerCase()), Number(m[1]));
    let off = Math.round((d - today.getTime()) / 86_400_000);
    if (off < -300) off += 365; // "2 Jan" said in December
    return off;
  }
  // "24th", "24 tareekh": the next day with that date.
  const only = t.match(/(?<!\d)(\d{1,2})\s*(?:st|nd|rd|th|tarikh|tareekh|तारीख़?|तारीख|ஆம் தேதி|தேதி|am thethi|thethi)(?![\p{L}\p{M}])/iu);
  if (only) for (let off = 0; off < 28; off++) if (Number(istDate(off).slice(8)) === Number(only[1])) return off;
  return null;
}

/** More than one day, or more than one time of day, in a message. Which one they want is then a question of meaning, not of words. */
function mentionsMany(t: string): { days: boolean; slots: boolean } {
  const days = new Set<number>();
  let left = t;
  // Longest first, and taken out once found, so "day after tomorrow" is not also "tomorrow".
  for (const [r, off] of DAY_WORDS) if (r.test(left)) { days.add(off); left = left.replace(new RegExp(r.source, "giu"), " "); }
  for (const [r, wd] of WEEKDAYS) if (r.test(left)) days.add((wd - weekday(istDate()) + 7) % 7);
  // "Not tomorrow, the day after that": a day counted from another one.
  const relative = /(?<!\p{L})(?:(?:the )?next day|(?:the )?day after(?: that)?|(?:uske |us ke )?(?:agle|dusre) (?:din|roz)|adh?u?th?a ?naal|adhukku ?a?d?t?h?u?t?h?a? ?maru\w*|marunaal|marunal)(?!\p{L})|(?:அதுக்கு|அதற்கு|அடுத்த)\s?(?:மறு|அடுத்த)?\s?நாள்|மறுநாள்|(?:उसके )?(?:अगले|दूसरे) (?:दिन|रोज़?)/iu.test(left);
  return { days: days.size > 1 || relative, slots: SLOT_WORDS.filter(([r]) => r.test(t)).length + (/\d\s*(?:am|pm|baje|बजे|mani|மணி|o'?clock)|(?:after|before|till) \d|\d ?(?:ke|k) (?:baad|bad|pehle)/iu.test(t) ? 1 : 0) > 1 };
}

function readSlot(all: string): Slot | null {
  // "Back on Wednesday night. Early in the day suits me": the night is when they arrive, if another time is named too.
  const later = all.replace(/(?<!\p{L})(?:back|landing|land|reach(?:ing)?|return(?:ing)?|arriv\w*)(?!\p{L})[^,.!?]{0,25}?(?:night|evening|morning|afternoon)(?!\p{L})/giu, " ");
  const text = later !== all && SLOT_WORDS.some(([r]) => r.test(later)) ? later : all;
  // "I'm on evening shift", "till Wednesday night": when they are busy, not when they want it.
  const t = text.replace(/(?<!\p{L})(?:morning|evening|night|afternoon|day) (?:shift|duty)|(?:till|until|tak) (?:\p{L}+ )?(?:morning|evening|night|afternoon)|(?:morning|evening|night) (?:tak|varaikum)(?!\p{L})/giu, " ");
  const said = SLOT_WORDS.filter(([r]) => r.test(t));
  // "Before noon" is the morning, though it has "noon" in it.
  if (/(?:before|by) (?:noon|lunch)|forenoon/i.test(t)) return "morning";
  // "Not evening, morning": drop the slot that is refused.
  const wanted = said.filter(([r]) => !new RegExp(`(?:${r.source})${NOT_THIS}|(?<!\\p{L})(?:not|no)(?: in)?(?: the)?\\s+(?:${r.source})`, "iu").test(t));
  if (wanted.length) {
    // Two left ("morning I'm at work, come tomorrow evening"): the one said with the day is the request, else the first.
    const withDay = wanted.find(([r]) => DAY_WORDS.some(([d]) => new RegExp(`(?:${d.source})[\\s,]{1,3}(?:${r.source})`, "iu").test(t)));
    if (wanted.length > 1 && withDay) return withDay[1];
    return wanted.map(([r, slot]) => ({ slot, at: t.search(r) })).sort((a, b) => a.at - b.at)[0]!.slot;
  }
  const after = t.match(/(?:after|ke baad|baad)\s*(\d{1,2})(?!\d)|(?<!\d)(\d{1,2})\s*(?:ke baad|baje ke baad)/iu);
  if (after && !/a\.?m/i.test(t)) {
    const x = Number(after[1] ?? after[2]);
    if (x >= 4 && x <= 8) return "evening";
  }
  const h = t.match(/(?<!\d)(\d{1,2})(?:[:.]\d{2})?\s*(a\.?m|p\.?m|baje|बजे|mani|மணி|o'?clock)/iu);
  if (!h) return null;
  let hour = Number(h[1]);
  const mark = h[2]!.toLowerCase();
  if (mark.startsWith("p") && hour < 12) hour += 12;
  else if (!mark.startsWith("a") && hour < 8) hour += 12; // "2 baje" is 2 pm
  return hour >= 7 && hour < 12 ? "morning" : hour >= 12 && hour < 16 ? "afternoon" : hour >= 16 && hour < 22 ? "evening" : null;
}

// ---- Address ----------------------------------------------------------------------------------

const ANSWER_WORDS = /(?<![\p{L}\p{M}])(?:yes|yeah|yep|ok|okay|no|nope|correct|right|sure|haan?|ha|ji|sahi|theek|thik|hai|nahi|nahin|aama|aamaa|seri|sari|illa|illai|it|is|that|yehi|yahi|wahi|bhai|adhu|dhaan|sir|bro|all|good|fine|bilkul|यही|बिल्कुल|हाँ|हां|जी|सही|ठीक|है|नहीं|ஆம்|ஆமா|ஆமாம்|சரி|இல்லை)(?![\p{L}\p{M}])|[\p{P}\p{S}]/giu;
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

// Talk in front of the address: "address thappu", "shd be", "सही पता है", "pata:".
const FILLER = /^(?:sorry|arre|oops|actually|yes|no(?=[\s,]+[^\s\d])|nahi|haan|aama|ok|so|please|pls|and|its|it's|it is|is|my|the|new|old|correct|right|full|sahi|naya|mera|meri|should|shd|shld|be|to|address|adress|addr|pata|mugavari|house no is|number is|thappu|tappu|galat|wrong|hai|enna|en|पता|सही|नया|मेरा|है|गलत|ग़लत|नहीं|हाँ|माफ|माफ़|कीजिए|बदलना|முகவரி|தவறு|தப்பு|மாத்தணும்|மாற்றணும்|மாற்ற|வேண்டும்|புதிய|என்|மன்னிக்கவும்|இல்ல|இல்லை|ஆமா|ghar ka|wala)(?=[\s,:;.\-–]|$)[\s,:;.\-–]*/iu;
function dropFiller(p: string): string {
  p = p.replace(/^(?:number|நம்பர்|नंबर)\s+(?=\S*\d)/iu, "").replace(/(?<=\p{L})\s+(?:hai|है)$/iu, "");
  if (/^(?:old|new)\s+(?:door )?no\.?\s*\d/iu.test(p)) return p; // "Old No 12 New No 27" is how Chennai writes it
  // "House number was missing 2/31": the talk before the number.
  p = p.replace(/^(?:\p{L}+\s+)?(?:number|no\.?|नंबर|நம்பர்)\s+(?:[\p{L}\p{M}]+\s+){0,4}?(?:missing|missed|forgot|forgotten|chh?u?t\w*|reh|bhool|galat|wrong|likha|छूट|रह|भूल|गलत)(?:\s+[\p{L}\p{M}]+){0,3}\s+(?=\S*\d)/iu, "");
  let prev;
  do { prev = p; p = p.replace(FILLER, ""); } while (p !== prev);
  // "घर नंबर नहीं लिखा था" and the like: words about the number, but no number.
  return /(?:number|नंबर|no\.?|missing|likha|लिखा)/iu.test(p) && !/\d/.test(p) ? "" : p;
}

const HOUSE_TALK = /^(?:(?:pudhu|puthu|new|my|our|naya|mera)\s+)?(?:veedu|ghar|house|makaan|makan|வீடு|घर)(?!\p{L})/iu;
/** People explain before they give the address. The line starts at the first part with a number or a building word in it. */
function cutTalk(parts: string[]): string[] {
  const first = parts.findIndex((p) => /\d/.test(p));
  if (first < 0) return parts;
  // A named building in front ("Shanti Kunj, 4 Main Road") stays; sentences go.
  const lead = parts.slice(0, first).filter((p) => !HOUSE_TALK.test(p) && LINE_HINT.test(p) && p.split(/\s+/).length <= 4 && !ADDRESS_WRONG.test(p) && !/(?:\u0939\u0948|\u0939\u0948\u0902|hai|is|are|we|i)$/iu.test(p));
  let p = parts[first]!;
  const at = p.search(START);
  // "New place is C-804" loses the talk. "Row House 6" keeps its capitalised name.
  const named = at > 0 ? p.slice(0, at).match(/(?<=\s)(?:\p{Lu}\p{Ll}+\s+){1,2}$/u) : null; // "address shd be Row House 6"
  if (named) p = p.slice(named.index);
  else if (at > 0 && !/^(?:\p{Lu}[\p{L}.]*\s+){1,2}$/u.test(p.slice(0, at))) p = p.slice(at);
  return [...lead, p, ...parts.slice(first + 1)];
}

const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s,.:;\-–।]+|[\s,.:;\-–।]+$/g, "").trim();
const LINE_HINT = re(
  "flat|house|residency|habitat|heights|kunj|nivas|niwas|complex|chawl|villas?|block|room|bungalow|villa|bldg|building|chs|plot|door|shop|block|tower|floor|h\\.? ?no|d\\.? ?no|apartments?|apts?|society|nagar|colony|sector|street|road|rd|lane|gali|galli|cross|phase|layout|extension|enclave|vihar|marg|chowk|theru|salai|makaan|makan|veedu|ghar (?:no|number)",
  "फ्लैट|फ़्लैट|मकान|प्लॉट|गली|नगर|सेक्टर|रोड|कॉलोनी|कालोनी|अपार्टमेंट|बिल्डिंग|टावर|टॉवर|ब्लॉक|सोसाइटी|सोसायटी|मंज़िल|मंजिल|विहार|मार्ग|பிளாட்|ஃபிளாட்|வீட்டு|கதவு|மாடி|வீதி|தெரு|நகர்|சாலை|காலனி|அபார்ட்மெ|குடியிருப்பு",
);
const START = new RegExp(`(?:${LINE_HINT.source}|${w("no|number")}|नंबर|எண்|[\\p{L}]{0,2}[-/]?\\d)`, "iu");
const NEAR_HINT = re("land ?mark|near(?: to| by)?(?! (?:me|us|my|here|home))|opp(?:osite)?|behind|beside|next to|nearest|ke (?:paas|pass|samne|saamne|peeche|piche)|(?<!(?:manushan|manushanga|aal|aalu|manager|staff|yaar|avar|anna|akka|thambi|amma|appa|friend) )kitta|pakkathula|pakkathil|arugil|e(?:dh|th|d|t)hir(?:la|e|il|a)?|ethirla|edhirla", "लैंडमार्क|के (?:पास|सामने|पीछे)|அருகில்|பக்கத்தில்|எதிரில்|அடையாளம்");
/** Any sign of an address. Such messages are read on our server only and never sent to the LLM. */
export const carriesAddress = (t: string) => LINE_HINT.test(t) || NEAR_HINT.test(t) || readPincode(t) !== null;

/** Pulls line 1, landmark and pincode out of a message that carries an address. Runs locally only. */
export function readAddress(text: string, asked: Field | null = null): Pick<Reading, "line1" | "landmark" | "pincode"> {
  const pincode = readPincode(text, asked === "pincode");
  let t = stripPhones(text);
  if (pincode) t = t.replace(new RegExp(`(?:,|\\band\\b|है)?\\s*(?:${PIN_LABEL})?(?:\\s*(?:is|hai|:|-|no\\.?|number|code|है))*\\s*${pincode.length === 6 ? `${pincode.slice(0, 3)}[\\s-]?${pincode.slice(3)}` : pincode}`, "iu"), " , ");

  let landmark: string | null = null;
  // "Landmark badal do, X nahi, Y likho", "landmark is wrong, not X, it's Y": the last name is the new one.
  const swap = /(?<!\p{L})land ?mark|लैंडमार्क|லேண்ட்மார்க்|அடையாளம்/iu.test(t) && !/\d/.test(t)
    ? t.match(/(?<![\p{L}\p{M}])(?:nahi|nahin|nhi|illa|illai|wrong|galat|नहीं|नही|गलत|இல்ல|இல்லை|தப்பு)\s*[,.]?\s*([^,.;\n।]+?)\s*(?:likho|likhiye|likh do|kar do|karo|hai|podunga|लिखो|लिखिए|लिख दीजिए|कर दो|कर दीजिए|है|போடுங்க)?[\s.!]*$/iu) : null;
  if (swap && tidy(swap[1]!)) return { line1: null, landmark: tidy(swap[1]!), pincode };
  const cut = (r: RegExp) => {
    const m = t.match(r);
    if (m && tidy(m[1]!)) {
      landmark = tidy(m[1]!);
      t = t.slice(0, m.index) + " , " + t.slice(m.index! + m[0].length);
      return true;
    }
    return false;
  };
  const END = "(?:\\s+(?:wala|wali|வீடு|வீட்டு|वाला|वाली)[^,.;\\n।]*)?\\s*(?=[,.;\\n।]|$)";
  cut(new RegExp(`(?:land ?mark|nishani|लैंडमार्क|निशानी|லேண்ட்மார்க்|அடையாளம்)\\s*(?:is|hai|:|-|है)?\\s*(?:near |opposite |the )*([^,.;\\n।]+?)(?:\\s+(?:hai|है))?${END}`, "iu")) ||
    cut(new RegExp(`(?<!\\p{L})(?:near(?: to| by)?|opp(?:osite)?\\.?(?: to)?|behind|beside|next to|in front of|close to)\\s+(?!(?:me|us|my|here|home|la|side)(?!\\p{L}))(?:the )?([^,.;\\n।]+?)${END}`, "iu")) ||
    cut(new RegExp(`(?:^|[,.;\\n।])\\s*([^,.;\\n।]+?)\\s+(?:ke (?:paas|pass|pas|samne|saamne|peeche|piche|bagal(?: mein| me)?)|kitta|pakkathula|pakkathil|pakkam|arugil|e(?:dh|th)ir(?:la|e|il|a)|opposite(?: la| side)?|பக்கத்துல|கிட்ட|எதிர்ல|के (?:पास|सामने|पीछे|बगल में|नज़दीक)|அருகில்|பக்கத்தில்|எதிரில்|பின்னால்)(?:\\s+(?:hai|है))?${END}`, "iu"));

  // Drop the talk around the address: "The address is wrong. It is", "House no is missing. Full address:"
  t = t.replace(/^[^:\n]{0,60}(?:address|adress|addr|पता|முகவரி|mugavari)[^:\n]{0,20}:\s*/iu, "");
  t = t.replace(/(?<!\p{L})([hd])\.\s?no\./giu, "$1.No"); // "H.No. 221" is not the end of a sentence
  const parts = cutTalk(t.split(/[,\n;।!]|\.(?=\s|$)/).map(tidy).filter(Boolean));
  const keep = parts
    .map(dropFiller)
    .map((p) => p.replace(/^(?:sorry|actually|yes|no(?![\s.]*\d)|haan|ok|so|please|and|its|it's|it is|is|my|the|new(?! no)|correct|right|full|sahi|naya|mera|full)\b[\s,]*/giu, ""))
    .map((p) => p.replace(/^(?:(?:my |new |full |correct |sahi |naya |mera )*(?:address|adress|addr|पता|முகவரி)\s*(?:is|hai|:|-|है)?)\s*/iu, ""))
    .map((p) => p.replace(/^(?:house|ghar|flat|door|makaan|makan|मकान|घर|फ्लैट)\s+(?:is|hai|:|है)\s+(?=\S*\d)/iu, "").replace(/\s+(?:likho|likhiye|likh (?:do|lo|dijiye)|note kar\w*|podunga|लिखो|लिखिए|लिख (?:दो|लो|दीजिए)|போடுங்க)$/iu, ""))
    .map(tidy)
    // "Not the school", "i typed it backwards": talk between the real parts.
    .filter((p) => /\d/.test(p) || !(/(?<![\p{L}\p{M}])(?:nahi|nahin|नहीं|नही|illa|இல்ல|இல்லை)$/iu.test(p) || /^(?:i|we|you|he|they|main|maine|naan|मैंने|मैं|நான்)(?!\p{L})/iu.test(p)))
    .filter((p) => p && !(ADDRESS_WRONG.test(p) && !/\d/.test(p)) && !/(?:missing|galat|wrong|गलत|ग़लत|தவறு|விட்டுப்போ|விடுபட்|छूट ग)/iu.test(p) && !/^(?:hai|है|and|plus|landmark|pin ?code|sorry|please|thanks|मन्निक्कवुम्|மன்னிக்கவும்|माफ़ कीजिए|माफ कीजिए)$/iu.test(p));
  const line = tidy(keep.join(", ").replace(/[\s,]+(?:nearest|near|opp|landmark)$/iu, ""));
  // "Yes, correct" is an answer, not a place name.
  if (!tidy(line.replace(ANSWER_WORDS, " "))) return { line1: null, landmark, pincode };

  // Only call it an address line if it looks like one, or we just asked for exactly this.
  const looksRight = line.length > 3 && /\d/.test(line) && (LINE_HINT.test(line) || line.includes(",") || !!pincode);
  // When we asked for the street, still insist on a number or a building word: "I'll tell the guard tomorrow" is not one.
  let line1 = looksRight || (asked === "line1" && line.length > 3 && (/\d/.test(line) || LINE_HINT.test(line))) ? line : null;
  if (asked === "landmark" && !landmark && line && !line1) landmark = line;
  // "Oh, one 7 too many, 302017": the number and its excuse, not a street.
  if (asked === "pincode" && !(looksRight && LINE_HINT.test(line) && line.includes(","))) line1 = null;
  return { line1, landmark, pincode };
}

// ---- Whole message ------------------------------------------------------------------------------

/**
 * "No, Bungalow 13" after we read back "Bungalow 3, Ashoka Society" changes one number, not the whole line.
 * A refused number ("43/4 not 44/3", "Door 14, 40 illa") is dropped first.
 */
export function amendLine(old: string, said: string): string {
  const NUM = "[A-Za-z]?-?\\d[\\w/-]*";
  // "12 A" is one number. Joined here and in the old line, so they compare.
  const join = (s: string) => s.replace(/(\d) ([A-H])(?![\p{L}\p{M}])/gu, "$1$2");
  [old, said] = [join(old), join(said)];
  const talk = said.split(/[,;]/).filter((p) => /\d/.test(p) || !/^\s*(?:i|we|you|main|maine|naan|मैंने|मैं|நான்)(?!\p{L})/iu.test(p)).join(","); // drops "i typed it backwards"
  const kept = talk
    .replace(new RegExp(`(?:\\bnot|\\binstead of)\\s+(?:\\p{L}+\\s+)?${NUM}`, "giu"), " ")
    .replace(new RegExp(`(?:[\\p{L}\\p{M}]+\\s+)?${NUM}\\s+(?:nahi|nahin|illa|illai|नहीं|नही|இல்ல\\p{M}?)`, "giu"), " ");

  // What is left of the refusal itself: "nahi , Flat 19".
  const t = tidy(kept.replace(/^(?:[\s,.]|(?:no|not|wait|sorry|ruko|nahi|nahin|nhi|illa|illai|नहीं|नही|இல்லை|இல்ல)(?![\p{L}\p{M}]))+/iu, ""));
  const nums = t.match(new RegExp(NUM, "gu")) ?? [];
  const isWholeLine = tidy(t).split(",").filter((x) => x.trim()).length > 1 || tidy(t).split(/\s+/).length > 5;
  const distinct = new Set(nums.map((x) => x.toLowerCase()));
  if (distinct.size === 1 && !t.includes(",") && old.match(new RegExp(NUM, "u"))?.[0].toLowerCase() === [...distinct][0]) return old; // "is it house 6? yes it is 6"
  // Which number do they mean? The one they refuse ("not 7"), or the one after the word they name ("lane 4").
  if (distinct.size === 1 && !t.includes(",")) {
    const now = nums[0]!;
    const refused = [...said.matchAll(new RegExp(`(?:\\bnot|\\binstead of)\\s+(?:\\p{L}{2,}\\s+)?(${NUM})|(${NUM})\\s+(?:nahi|nahin|illa|illai|नहीं|नही|இல்ல\\p{M}?)`, "giu"))].map((m) => m[1] ?? m[2]!).find((x) => x.toLowerCase() !== now.toLowerCase());
    const word = said.match(new RegExp(`([\\p{L}\\p{M}]{3,})\\s+(?:no\\.? |number |नंबर )?(?:is |to |should be )?${NUM}`, "iu"))?.[1];
    const at = (x: string) => new RegExp(`(?<![\\p{L}\\d])${x}(?![\\p{L}\\d])`, "iu");
    if (refused && at(refused).test(old)) return old.replace(at(refused), now);
    const named = word && new RegExp(`((?<![\\p{L}\\p{M}])${word}\\s+(?:no\\.? |number |नंबर )?)${NUM}`, "iu");
    if (named && named.test(old)) return old.replace(named, (_m, w1: string) => w1 + now);
  }
  if (isWholeLine || distinct.size !== 1) return tidy(t) || old;
  return old.replace(new RegExp(NUM, "u"), nums[0]!);
}

export function readByRules(text: string, asked: Field | null = null): Reading {
  const r = emptyReading();
  let t = toAsciiDigits(text).normalize("NFC").replace(/[’‘]/g, "'");
  r.lang = detectLang(text);
  r.optOut = BARE_STOP.test(t) || WEAK_STOP.test(t) || (OPT_OUT.test(t) && !/stop wasting/i.test(t));
  // "No messages at night", "stop texting, just bring it on Monday": not a clear STOP. Carry on, and say how to stop.
  if (r.optOut && !BARE_STOP.test(t) && !WEAK_STOP.test(t) && (WHEN_NOT_TO.test(t) || BRING_IT.test(t))) {
    r.optOut = false;
    r.softStop = true;
    t = t.replace(WHEN_NOT_TO, " ");
  }
  r.abuse = ABUSE.test(t);
  r.human = HUMAN.test(t);
  const noPrice = NO_PRICE.test(t);
  r.priceAsk = PRICE.test(t) && !noPrice;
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
  const many = mentionsMany(rest);
  r.manyDays = many.days;
  r.manySlots = many.slots;

  r.cancel = NOT_ORDERED.test(rest) ? "not_ordered" : NOT_WANTED.test(rest) ? "not_wanted" : null;
  r.prepaid = PREPAID.test(rest);
  // "Haan return", "हाँ वापस": short and clear, even without a verb.
  if (!r.cancel && CANCEL_CLEARLY.test(rest) && rest.trim().split(/\s+/).length <= 4) r.cancel = "not_wanted";
  // Asked for the parcel and mentioned a return in one message: never offer the one that cannot be undone.
  const wantIt = WANT_IT.test(rest);
  const keepIt = (r.cancel === "not_wanted" && DONT_CANCEL.test(rest)) || (!!r.cancel && wantIt);
  if (keepIt) r.cancel = null;
  if (r.cancel === "not_wanted" && (r.dayOffset !== null || r.slot || r.prepaid || noPrice) && !CANCEL_CLEARLY.test(rest)) r.cancel = null;
  // "I didn't order this... oh wait, my brother did, send it"
  if (r.cancel === "not_ordered" && /(?<!\p{L})(?:brother|sister|wife|husband|son|daughter|mom|dad|bhai|behen|beti|beta|papa|mummy|भाई|बहन|बेटे|बेटी|पत्नी|அண்ணன்|தம்பி|அக்கா|தங்கை)(?!\p{L})/iu.test(rest) && WANTS.test(rest)) r.cancel = null;
  r.opensWithNo = OPENS_WITH_NO.test(t);
  r.cash = CASH.test(rest) && !r.prepaid;
  r.cancelSure = !!r.cancel;
  r.wantsDelivery = (keepIt || WANTS.test(rest) || r.dayOffset !== null || r.slot !== null) && !r.cancel;
  // "No discount then, ok" and "koi baat nahi" are not a no to our question.
  const answer = rest.replace(new RegExp(NO_PRICE.source, "giu"), " ").replace(/(?:kyun?|why) (?:nahi|nahin|nhi|not)/giu, " haan ").replace(/koi (?:baat|bat|problem) (?:nahi|nahin|nhi)|no (?:problem|issues?|worries)|कोई बात नहीं|பரவாயில்ல\p{M}*/giu, " ");
  r.askOrder = ASK_ORDER.test(rest);
  r.askWho = ASK_WHO.test(rest);
  r.needsDesk = NEEDS_DESK.test(rest);
  r.hello = HELLO.test(t);
  r.dayRefused = r.dayOffset === null && DAY_WORDS.some(([d]) => d.test(rest.replace(PAST_KAL, " ")) && refusedDay(rest, d));
  if (r.offTopic && !r.slot && !WANTS.test(rest)) r.dayOffset = null; // "weather today?"
  if (r.hello) r.slot = null; // "good evening"
  r.no = NO.test(answer) && !hasAddress;
  // "Aana" is "but" in Tamil and "come" in Hindi.
  r.doubt = HEDGE.test(answer) || DOUBT.test(answer) || (r.lang === "ta" && /(?<!\p{L})aanaa?(?!\p{L})/iu.test(answer));
  r.familyOrdered = FAMILY_ORDERED.test(answer);
  if (YES.test(answer) && !r.no && !r.doubt) {
    // A yes word somewhere is not enough. Take away the yes words, polite words, and the day and slot
    // (decide.ts checks those). If much is left, the customer is saying something else.
    let left = answer.replace(new RegExp(YES.source, "giu"), " ").replace(WITH_YES, " ");
    for (const [r2] of [...DAY_WORDS, ...SLOT_WORDS, ...WEEKDAYS]) left = left.replace(new RegExp(r2.source, "giu"), " ");
    const extra = left.split(/[^\p{L}\p{M}\p{N}]+/u).filter((x) => /\p{L}/u.test(x)).length;
    const startsWithYes = new RegExp(`^[^\\p{L}]*(?:${YES.source})`, "iu").test(answer);
    r.plainYes = extra === 0;
    r.yes = r.plainYes || (startsWithYes && extra <= 3);
  }
  return r;
}

/** True when the message holds nothing beyond what the rules understood, so the LLM adds nothing. */
export function rulesAreEnough(r: Reading, text: string, hasPending: boolean): boolean {
  const words = text.trim().split(/\s+/).length;
  if (BARE_STOP.test(text)) return true;
  if (r.line1 || r.landmark || r.pincode || carriesAddress(text)) return true; // addresses stay on our side
  if (hasPending && (r.yes || r.no) && words <= 4 && r.dayOffset === null && !r.slot) return true;
  return r.dayOffset !== null && r.slot !== null && words <= 6 && !r.manySlots && !r.cancel && !r.abuse && !r.priceAsk && !r.no;
}
