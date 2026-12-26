import { offsetOf, type Slot } from "../clock.ts";
import type { Lang } from "./types.ts";

// Every sentence the agent can say. Nothing here promises money, a discount or an exact hour.

type Vars = Record<string, string>;
type Text = Record<Lang, string>;

const T = {
  open_CUSTOMER_NOT_REACHABLE: {
    en: "Hi, this is the {brand} delivery assistant. Our courier tried to deliver your {item} but could not reach you. When should we come again? Tell me the day and morning, afternoon or evening.",
    hi: "नमस्ते, मैं {brand} का डिलीवरी असिस्टेंट हूँ। हमारा कूरियर आपका {item} देने आया था, पर आपसे संपर्क नहीं हो पाया। हम दोबारा कब आएँ? दिन बताइए, और सुबह, दोपहर या शाम।",
    hinglish: "Hi, main {brand} ka delivery assistant hoon. Hamara courier aapka {item} dene aaya tha, par aapse contact nahi ho paya. Dobara kab aayein? Din bataiye, aur subah, dopahar ya shaam.",
    ta: "வணக்கம், நான் {brand} டெலிவரி உதவியாளர். உங்கள் {item} கொடுக்க எங்கள் கூரியர் வந்தார், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. மீண்டும் எப்போது வரலாம்? நாள் சொல்லுங்கள், காலை, மதியம் அல்லது மாலை என்றும் சொல்லுங்கள்.",
  },
  open_FUTURE_DELIVERY_REQUESTED: {
    en: "Hi, this is the {brand} delivery assistant. You asked our courier to bring your {item} later. Which day suits you, and morning, afternoon or evening?",
    hi: "नमस्ते, मैं {brand} का डिलीवरी असिस्टेंट हूँ। आपने हमारे कूरियर से आपका {item} बाद में लाने को कहा था। कौन सा दिन ठीक रहेगा, और सुबह, दोपहर या शाम?",
    hinglish: "Hi, main {brand} ka delivery assistant hoon. Aapne courier se aapka {item} baad mein laane ko kaha tha. Kaun sa din theek rahega, aur subah, dopahar ya shaam?",
    ta: "வணக்கம், நான் {brand} டெலிவரி உதவியாளர். உங்கள் {item} பிறகு கொண்டு வரச் சொன்னீர்கள். எந்த நாள் வசதி, காலை, மதியம் அல்லது மாலை?",
  },
  open_ADDRESS_ISSUE: {
    en: "Hi, this is the {brand} delivery assistant. Our courier could not find your address to deliver your {item}. Please send your house number and street, a nearby landmark, and the 6-digit pincode.",
    hi: "नमस्ते, मैं {brand} का डिलीवरी असिस्टेंट हूँ। आपका {item} देने के लिए हमारे कूरियर को आपका पता नहीं मिला। कृपया मकान नंबर और गली, पास का कोई लैंडमार्क, और 6 अंकों का पिनकोड भेजिए।",
    hinglish: "Hi, main {brand} ka delivery assistant hoon. Aapka {item} dene ke liye courier ko aapka address nahi mila. Please ghar ka number aur gali, paas ka landmark, aur 6 digit ka pincode bhejiye.",
    ta: "வணக்கம், நான் {brand} டெலிவரி உதவியாளர். உங்கள் {item} கொடுக்க எங்கள் கூரியரால் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. வீட்டு எண், தெரு, அருகில் உள்ள அடையாளம், 6 இலக்க பின்கோடு அனுப்புங்கள்.",
  },
  open_COD_NOT_READY: {
    en: "Hi, this is the {brand} delivery assistant. Your {item} could not be delivered because the cash was not ready. Would you like to pay online instead, or have us come again on another day for cash?",
    hi: "नमस्ते, मैं {brand} का डिलीवरी असिस्टेंट हूँ। कैश तैयार न होने से आपका {item} नहीं दिया जा सका। क्या आप ऑनलाइन भुगतान करना चाहेंगे, या हम कैश के लिए किसी और दिन आएँ?",
    hinglish: "Hi, main {brand} ka delivery assistant hoon. Cash ready nahi tha, isliye aapka {item} deliver nahi ho paya. Aap online pay karna chahenge, ya hum cash ke liye kisi aur din aayein?",
    ta: "வணக்கம், நான் {brand} டெலிவரி உதவியாளர். பணம் தயாராக இல்லாததால் உங்கள் {item} கொடுக்க முடியவில்லை. ஆன்லைனில் செலுத்த விரும்புகிறீர்களா, அல்லது வேறொரு நாள் பணம் வாங்க வரலாமா?",
  },
  open_CASH_ONLY: {
    en: "Hi, this is the {brand} delivery assistant. Your {item} could not be delivered because the cash was not ready. When should we come again? Tell me the day and morning, afternoon or evening.",
    hi: "नमस्ते, मैं {brand} का डिलीवरी असिस्टेंट हूँ। कैश तैयार न होने से आपका {item} नहीं दिया जा सका। हम दोबारा कब आएँ? दिन बताइए, और सुबह, दोपहर या शाम।",
    hinglish: "Hi, main {brand} ka delivery assistant hoon. Cash ready nahi tha, isliye aapka {item} deliver nahi ho paya. Dobara kab aayein? Din bataiye, aur subah, dopahar ya shaam.",
    ta: "வணக்கம், நான் {brand} டெலிவரி உதவியாளர். பணம் தயாராக இல்லாததால் உங்கள் {item} கொடுக்க முடியவில்லை. மீண்டும் எப்போது வரலாம்? நாள் சொல்லுங்கள், காலை, மதியம் அல்லது மாலை என்றும் சொல்லுங்கள்.",
  },
  prepaid_off: {
    en: "I can't switch this order to online payment. It is cash on delivery.",
    hi: "इस ऑर्डर को ऑनलाइन भुगतान में नहीं बदला जा सकता। यह कैश ऑन डिलीवरी है।",
    hinglish: "Yeh order online payment mein nahi badal sakta. Yeh cash on delivery hai.",
    ta: "இந்த ஆர்டரை ஆன்லைன் கட்டணமாக மாற்ற முடியாது. இது கேஷ் ஆன் டெலிவரி.",
  },
  open_CUSTOMER_REFUSED: {
    en: "Hi, this is the {brand} delivery assistant. Our courier says your {item} was not accepted. Do you still want it delivered, or should we return it?",
    hi: "नमस्ते, मैं {brand} का डिलीवरी असिस्टेंट हूँ। हमारे कूरियर के अनुसार आपका {item} स्वीकार नहीं किया गया। क्या आप इसे मँगवाना चाहते हैं, या हम इसे वापस भेज दें?",
    hinglish: "Hi, main {brand} ka delivery assistant hoon. Courier ke hisaab se aapka {item} accept nahi hua. Aapko yeh chahiye, ya hum ise wapas bhej dein?",
    ta: "வணக்கம், நான் {brand} டெலிவரி உதவியாளர். உங்கள் {item} ஏற்றுக்கொள்ளப்படவில்லை என்று கூரியர் சொல்கிறார். உங்களுக்கு அது வேண்டுமா, அல்லது திருப்பி அனுப்பலாமா?",
  },
  stop_line: {
    en: "Reply STOP to get no more messages.",
    hi: "मैसेज बंद करने के लिए STOP लिखें।",
    hinglish: "Messages band karne ke liye STOP likhein.",
    ta: "செய்திகளை நிறுத்த STOP என்று அனுப்புங்கள்.",
  },
  reminder: {
    en: "A quick reminder about your {brand} {item}. Tell me what works for you and I will arrange it. If I don't hear from you, our team will look into it.",
    hi: "आपके {brand} {item} के बारे में याद दिला रहे हैं। जो ठीक लगे बताइए, मैं व्यवस्था कर दूँगा। जवाब न मिलने पर हमारी टीम इसे देखेगी।",
    hinglish: "Aapke {brand} {item} ke baare mein ek reminder. Jo theek lage bataiye, main arrange kar dunga. Reply nahi mila toh hamari team ise dekhegi.",
    ta: "உங்கள் {brand} {item} பற்றிய நினைவூட்டல். உங்களுக்கு எது வசதி என்று சொல்லுங்கள், ஏற்பாடு செய்கிறேன். பதில் இல்லையென்றால் எங்கள் குழு பார்த்துக்கொள்ளும்.",
  },
  ask_when: {
    en: "Which day should we deliver, and morning, afternoon or evening? We can come on {days}.",
    hi: "हम किस दिन आएँ, और सुबह, दोपहर या शाम? हम इन दिनों आ सकते हैं: {days}।",
    hinglish: "Kis din deliver karein, aur subah, dopahar ya shaam? Hum in dino aa sakte hain: {days}.",
    ta: "எந்த நாள் வரலாம், காலை, மதியம் அல்லது மாலை? நாங்கள் வரக்கூடிய நாட்கள்: {days}.",
  },
  ask_slot: {
    en: "{day}, noted. Morning, afternoon or evening?",
    hi: "{day}, ठीक है। सुबह, दोपहर या शाम?",
    hinglish: "{day}, theek hai. Subah, dopahar ya shaam?",
    ta: "{day}, சரி. காலை, மதியம் அல்லது மாலை?",
  },
  bad_sunday: {
    en: "We don't deliver on Sundays.",
    hi: "हम रविवार को डिलीवरी नहीं करते।",
    hinglish: "Hum Sunday ko delivery nahi karte.",
    ta: "ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.",
  },
  bad_too_far: {
    en: "I can only book up to 3 days ahead.",
    hi: "मैं सिर्फ़ अगले 3 दिनों तक की बुकिंग कर सकता हूँ।",
    hinglish: "Main sirf agle 3 din tak ki booking kar sakta hoon.",
    ta: "அடுத்த 3 நாட்களுக்குள் மட்டுமே பதிவு செய்ய முடியும்.",
  },
  bad_past: {
    en: "That day has already passed.",
    hi: "वह दिन निकल चुका है।",
    hinglish: "Woh din nikal chuka hai.",
    ta: "அந்த நாள் கடந்துவிட்டது.",
  },
  bad_slot_over: {
    en: "It is too late for that slot today.",
    hi: "आज के लिए वह समय निकल चुका है।",
    hinglish: "Aaj ke liye woh time nikal chuka hai.",
    ta: "இன்று அந்த நேரம் கடந்துவிட்டது.",
  },
  confirm_reattempt: {
    en: "Shall I book delivery for {day}, {slot}? Please reply yes to confirm.",
    hi: "क्या मैं {day}, {slot} की डिलीवरी बुक कर दूँ? पक्का करने के लिए हाँ लिखें।",
    hinglish: "Kya main {day}, {slot} ki delivery book kar doon? Confirm karne ke liye haan likhein.",
    ta: "{day}, {slot} டெலிவரி பதிவு செய்யட்டுமா? உறுதி செய்ய ஆம் என்று அனுப்புங்கள்.",
  },
  done_reattempt: {
    en: "Done. Your delivery is booked for {day}, {slot}. Please keep your phone reachable.",
    hi: "हो गया। आपकी डिलीवरी {day}, {slot} के लिए बुक है। कृपया अपना फ़ोन चालू रखें।",
    hinglish: "Ho gaya. Aapki delivery {day}, {slot} ke liye book hai. Please apna phone on rakhein.",
    ta: "முடிந்தது. உங்கள் டெலிவரி {day}, {slot} பதிவாகியுள்ளது. உங்கள் போனை இயக்கத்தில் வைத்திருங்கள்.",
  },
  ask_line1: {
    en: "Please send your house or flat number and street.",
    hi: "कृपया अपना मकान या फ्लैट नंबर और गली भेजिए।",
    hinglish: "Please apna ghar ya flat number aur gali bhejiye.",
    ta: "உங்கள் வீடு அல்லது பிளாட் எண், தெரு அனுப்புங்கள்.",
  },
  ask_landmark: {
    en: "What is a well-known place near you, so the courier can find it?",
    hi: "आपके पास कोई जानी-पहचानी जगह बताइए, ताकि कूरियर आसानी से पहुँच सके।",
    hinglish: "Aapke paas koi jaani-pehchani jagah bataiye, taaki courier aasani se pahunche.",
    ta: "கூரியர் எளிதாகக் கண்டுபிடிக்க, அருகில் உள்ள பிரபலமான இடம் எது?",
  },
  ask_pincode: {
    en: "What is your 6-digit pincode?",
    hi: "आपका 6 अंकों का पिनकोड क्या है?",
    hinglish: "Aapka 6 digit ka pincode kya hai?",
    ta: "உங்கள் 6 இலக்க பின்கோடு என்ன?",
  },
  pin_format: {
    en: "{pincode} is not a valid pincode. A pincode has 6 digits. Please check and send it again.",
    hi: "{pincode} सही पिनकोड नहीं है। पिनकोड में 6 अंक होते हैं। कृपया देखकर दोबारा भेजिए।",
    hinglish: "{pincode} sahi pincode nahi hai. Pincode mein 6 digit hote hain. Please check karke dobara bhejiye.",
    ta: "{pincode} சரியான பின்கோடு இல்லை. பின்கோடில் 6 இலக்கங்கள் இருக்கும். சரிபார்த்து மீண்டும் அனுப்புங்கள்.",
  },
  pin_not_served: {
    en: "We don't deliver to pincode {pincode}. Please check the number. If it is right, reply AGENT and our team will help.",
    hi: "हम पिनकोड {pincode} पर डिलीवरी नहीं करते। कृपया नंबर देख लीजिए। अगर सही है तो AGENT लिखें, हमारी टीम मदद करेगी।",
    hinglish: "Hum pincode {pincode} par delivery nahi karte. Please number check kijiye. Agar sahi hai toh AGENT likhein, hamari team madad karegi.",
    ta: "பின்கோடு {pincode}-க்கு நாங்கள் டெலிவரி செய்வதில்லை. எண்ணைச் சரிபார்க்கவும். சரியாக இருந்தால் AGENT என்று அனுப்புங்கள், எங்கள் குழு உதவும்.",
  },
  confirm_address: {
    en: "Please check the address:\n{line1}\nLandmark: {landmark}\n{city} {pincode}\nIs this correct?",
    hi: "कृपया पता देख लीजिए:\n{line1}\nलैंडमार्क: {landmark}\n{city} {pincode}\nक्या यह सही है?",
    hinglish: "Please address check kijiye:\n{line1}\nLandmark: {landmark}\n{city} {pincode}\nKya yeh sahi hai?",
    ta: "முகவரியைச் சரிபார்க்கவும்:\n{line1}\nஅடையாளம்: {landmark}\n{city} {pincode}\nஇது சரியா?",
  },
  what_to_change: {
    en: "No problem, nothing has been changed yet. What should I correct?",
    hi: "कोई बात नहीं, अभी कुछ बदला नहीं गया है। मैं क्या ठीक करूँ?",
    hinglish: "Koi baat nahi, abhi kuch change nahi hua hai. Main kya theek karoon?",
    ta: "பரவாயில்லை, இன்னும் எதுவும் மாற்றப்படவில்லை. எதைத் திருத்த வேண்டும்?",
  },
  done_address: {
    en: "Thanks, your address is updated.",
    hi: "धन्यवाद, आपका पता अपडेट हो गया है।",
    hinglish: "Thanks, aapka address update ho gaya hai.",
    ta: "நன்றி, உங்கள் முகவரி புதுப்பிக்கப்பட்டது.",
  },
  confirm_prepaid: {
    en: "Shall I switch this order from cash to online payment and send you the payment link? Please reply yes to confirm.",
    hi: "क्या मैं इस ऑर्डर को कैश से ऑनलाइन भुगतान में बदलकर आपको पेमेंट लिंक भेज दूँ? पक्का करने के लिए हाँ लिखें।",
    hinglish: "Kya main is order ko cash se online payment mein badal kar payment link bhej doon? Confirm karne ke liye haan likhein.",
    ta: "இந்த ஆர்டரை ஆன்லைன் கட்டணமாக மாற்றி, கட்டண லிங்க் அனுப்பட்டுமா? உறுதி செய்ய ஆம் என்று அனுப்புங்கள்.",
  },
  done_prepaid: {
    en: "Your order is switched to online payment. Pay here: {link}",
    hi: "आपका ऑर्डर ऑनलाइन भुगतान में बदल गया है। यहाँ भुगतान करें: {link}",
    hinglish: "Aapka order online payment mein badal gaya hai. Yahan pay karein: {link}",
    ta: "உங்கள் ஆர்டர் ஆன்லைன் கட்டணமாக மாற்றப்பட்டது. இங்கே செலுத்துங்கள்: {link}",
  },
  confirm_rto_not_wanted: {
    en: "Understood. Shall I cancel the delivery and return this order? Please reply yes to confirm.",
    hi: "समझ गया। क्या मैं डिलीवरी रद्द करके यह ऑर्डर वापस भेज दूँ? पक्का करने के लिए हाँ लिखें।",
    hinglish: "Samajh gaya. Kya main delivery cancel karke yeh order wapas bhej doon? Confirm karne ke liye haan likhein.",
    ta: "புரிந்தது. டெலிவரியை ரத்து செய்து இந்த ஆர்டரைத் திருப்பி அனுப்பட்டுமா? உறுதி செய்ய ஆம் என்று அனுப்புங்கள்.",
  },
  confirm_rto_not_ordered: {
    en: "Sorry for the trouble. Sometimes a family member places the order. If nobody at home ordered it, shall I return it? Please reply yes to confirm.",
    hi: "असुविधा के लिए खेद है। कभी-कभी घर का कोई सदस्य ऑर्डर कर देता है। अगर घर में किसी ने ऑर्डर नहीं किया, तो क्या मैं इसे वापस भेज दूँ? पक्का करने के लिए हाँ लिखें।",
    hinglish: "Pareshani ke liye sorry. Kabhi kabhi ghar mein koi aur order kar deta hai. Agar kisi ne order nahi kiya, toh kya main ise wapas bhej doon? Confirm karne ke liye haan likhein.",
    ta: "சிரமத்திற்கு மன்னிக்கவும். சில நேரங்களில் வீட்டில் வேறு யாராவது ஆர்டர் செய்திருக்கலாம். யாரும் ஆர்டர் செய்யவில்லை என்றால், திருப்பி அனுப்பட்டுமா? உறுதி செய்ய ஆம் என்று அனுப்புங்கள்.",
  },
  done_rto: {
    en: "Done. The delivery is cancelled and the order will go back to {brand}. You don't need to do anything else.",
    hi: "हो गया। डिलीवरी रद्द है और ऑर्डर {brand} को वापस जाएगा। आपको और कुछ नहीं करना है।",
    hinglish: "Ho gaya. Delivery cancel hai aur order {brand} ko wapas jayega. Aapko aur kuch nahi karna hai.",
    ta: "முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது, ஆர்டர் {brand}-க்குத் திரும்பும். நீங்கள் வேறு எதுவும் செய்ய வேண்டியதில்லை.",
  },
  no_price_promise: {
    en: "I can't offer any discount or refund. I can deliver the order again or return it.",
    hi: "मैं कोई छूट या रिफंड नहीं दे सकता। मैं ऑर्डर दोबारा डिलीवर करवा सकता हूँ या वापस भेज सकता हूँ।",
    hinglish: "Main koi discount ya refund nahi de sakta. Main order dobara deliver karwa sakta hoon ya wapas bhej sakta hoon.",
    ta: "தள்ளுபடி அல்லது பணம் திருப்பித் தர என்னால் முடியாது. ஆர்டரை மீண்டும் டெலிவரி செய்யவோ, திருப்பி அனுப்பவோ முடியும்.",
  },
  which_one: {
    en: "Should we deliver it again, or return it?",
    hi: "हम इसे दोबारा डिलीवर करें, या वापस भेज दें?",
    hinglish: "Hum ise dobara deliver karein, ya wapas bhej dein?",
    ta: "மீண்டும் டெலிவரி செய்யலாமா, அல்லது திருப்பி அனுப்பலாமா?",
  },
  online_or_cash: {
    en: "Would you like to pay online, or have us come again for cash?",
    hi: "आप ऑनलाइन भुगतान करेंगे, या हम कैश के लिए दोबारा आएँ?",
    hinglish: "Aap online pay karenge, ya hum cash ke liye dobara aayein?",
    ta: "ஆன்லைனில் செலுத்துகிறீர்களா, அல்லது பணம் வாங்க மீண்டும் வரலாமா?",
  },
  about_item: {
    en: "It is your {item} from {brand}.",
    hi: "यह {brand} से आपका {item} है।",
    hinglish: "Yeh {brand} se aapka {item} hai.",
    ta: "இது {brand} இலிருந்து உங்கள் {item}.",
  },
  about_amount: {
    en: "₹{amount} is due on delivery.",
    hi: "डिलीवरी पर ₹{amount} देने हैं।",
    hinglish: "Delivery par ₹{amount} dene hain.",
    ta: "டெலிவரியின் போது ₹{amount} செலுத்த வேண்டும்.",
  },
  about_me: {
    en: "I'm the automated delivery assistant for {brand}. Your number came with the order.",
    hi: "मैं {brand} का ऑटोमेटेड डिलीवरी असिस्टेंट हूँ। आपका नंबर ऑर्डर के साथ मिला था।",
    hinglish: "Main {brand} ka automated delivery assistant hoon. Aapka number order ke saath mila tha.",
    ta: "நான் {brand} இன் தானியங்கி டெலிவரி உதவியாளர். உங்கள் எண் ஆர்டருடன் வந்தது.",
  },
  off_topic: {
    en: "I can only help with this delivery.",
    hi: "मैं सिर्फ़ इस डिलीवरी में मदद कर सकता हूँ।",
    hinglish: "Main sirf is delivery mein madad kar sakta hoon.",
    ta: "இந்த டெலிவரி பற்றி மட்டுமே என்னால் உதவ முடியும்.",
  },
  unclear: {
    en: "Sorry, I didn't get that.",
    hi: "माफ़ कीजिए, मैं समझ नहीं पाया।",
    hinglish: "Sorry, main samajh nahi paya.",
    ta: "மன்னிக்கவும், எனக்குப் புரியவில்லை.",
  },
  abuse_close: {
    en: "I'm sorry for the trouble. I'll stop here. If you want help with this delivery, reply AGENT and our support team will take it up.",
    hi: "असुविधा के लिए खेद है। मैं यहीं रुकता हूँ। इस डिलीवरी में मदद चाहिए तो AGENT लिखें, हमारी सपोर्ट टीम देखेगी।",
    hinglish: "Pareshani ke liye sorry. Main yahin rukta hoon. Is delivery mein madad chahiye toh AGENT likhein, hamari support team dekhegi.",
    ta: "சிரமத்திற்கு மன்னிக்கவும். இத்துடன் நிறுத்துகிறேன். இந்த டெலிவரிக்கு உதவி வேண்டுமென்றால் AGENT என்று அனுப்புங்கள், எங்கள் குழு பார்த்துக்கொள்ளும்.",
  },
  opted_out: {
    en: "You won't get any more messages from us about this. Thank you.",
    hi: "अब आपको इस बारे में हमारी ओर से कोई मैसेज नहीं आएगा। धन्यवाद।",
    hinglish: "Ab aapko is baare mein hamari taraf se koi message nahi aayega. Dhanyavaad.",
    ta: "இனி இது பற்றி எங்களிடமிருந்து செய்திகள் வராது. நன்றி.",
  },
  how_to_stop: {
    en: "If you want no more messages from us, reply STOP.",
    hi: "अगर आप हमारे मैसेज बिल्कुल नहीं चाहते, तो STOP लिखें।",
    hinglish: "Agar aap hamare messages bilkul nahi chahte, toh STOP likhein.",
    ta: "எங்கள் செய்திகளே வேண்டாம் என்றால் STOP என்று அனுப்புங்கள்.",
  },
  handover: {
    en: "I'm passing this to our support team. They will reply to you here.",
    hi: "मैं यह हमारी सपोर्ट टीम को दे रहा हूँ। वे आपको यहीं जवाब देंगे।",
    hinglish: "Main yeh hamari support team ko de raha hoon. Woh aapko yahin reply karenge.",
    ta: "இதை எங்கள் உதவிக் குழுவிடம் ஒப்படைக்கிறேன். அவர்கள் இங்கேயே பதில் அளிப்பார்கள்.",
  },
  already_booked: {
    en: "Your delivery is already booked for {day}, {slot}.",
    hi: "आपकी डिलीवरी पहले से {day}, {slot} के लिए बुक है।",
    hinglish: "Aapki delivery pehle se {day}, {slot} ke liye book hai.",
    ta: "உங்கள் டெலிவரி ஏற்கனவே {day}, {slot} பதிவாகியுள்ளது.",
  },
  write_delayed: {
    en: "I have noted this, but our delivery system is slow right now, so it is not confirmed yet. I will message you here once it is.",
    hi: "मैंने यह नोट कर लिया है, पर हमारा डिलीवरी सिस्टम अभी धीमा है, इसलिए यह अभी पक्का नहीं है। पक्का होते ही यहीं मैसेज करूँगा।",
    hinglish: "Maine note kar liya hai, par hamara delivery system abhi slow hai, isliye yeh abhi confirm nahi hai. Confirm hote hi yahin message karunga.",
    ta: "இதைக் குறித்துக்கொண்டேன், ஆனால் எங்கள் டெலிவரி அமைப்பு இப்போது மெதுவாக உள்ளது, எனவே இன்னும் உறுதியாகவில்லை. உறுதியானதும் இங்கேயே தெரிவிக்கிறேன்.",
  },
  welcome: {
    en: "You're welcome.",
    hi: "धन्यवाद।",
    hinglish: "Dhanyavaad.",
    ta: "நன்றி.",
  },
} satisfies Record<string, Text>;

export type Key = keyof typeof T;
export const has = (k: string): k is Key => k in T;

export function say(key: Key, lang: Lang, vars: Vars = {}): string {
  return T[key][lang].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");
}

const SLOT_NAMES: Record<Slot, Text> = {
  morning: { en: "morning", hi: "सुबह", hinglish: "subah", ta: "காலை" },
  afternoon: { en: "afternoon", hi: "दोपहर", hinglish: "dopahar", ta: "மதியம்" },
  evening: { en: "evening", hi: "शाम", hinglish: "shaam", ta: "மாலை" },
};
export const slotName = (s: Slot, lang: Lang) => SLOT_NAMES[s][lang];

const NEAR: Record<Lang, string[]> = {
  en: ["today", "tomorrow"],
  hi: ["आज", "कल"],
  hinglish: ["aaj", "kal"],
  ta: ["இன்று", "நாளை"],
};
const LOCALE: Record<Lang, string> = { en: "en-GB", hi: "hi-IN-u-nu-latn", hinglish: "en-GB", ta: "ta-IN-u-nu-latn" };

/** "tomorrow (Thursday 24 December)". The date is always spelled out so "kal" cannot be misread. */
export function dayName(date: string, lang: Lang): string {
  const full = new Intl.DateTimeFormat(LOCALE[lang], { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`)).replace(",", "");
  const near = NEAR[lang][offsetOf(date)];
  return near ? `${near} (${full})` : full;
}
