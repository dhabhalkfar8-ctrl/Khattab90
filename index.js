
process.on('unhandledRejection', (reason) => {
    console.error('⚠️ خطأ غير معالج (Unhandled Rejection):', reason);
});

process.on('uncaughtException', (err) => {
    console.error('❌ خطأ غير معالج (Uncaught Exception):', err);
});

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const pino = require('pino');
const fs = require('fs');
const path = require('path');
const Groq = require('groq-sdk');

// ==========================================================
// الإعدادات ومسار التخزين الدائم (/data في Railway)
// ==========================================================

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const PHONE_NUMBER = (process.env.PHONE_NUMBER || '').replace(/[^0-9]/g, '');

const DATA_DIR = fs.existsSync('/data') ? '/data' : '.';
const AUTH_DIR = path.join(DATA_DIR, 'auth_info');
const STATE_FILE = path.join(DATA_DIR, 'khattab_state.json');

const MODEL = 'openai/gpt-oss-120b';
const MAX_HISTORY = 12;

const groq = new Groq({ apiKey: GROQ_API_KEY });

// ==========================================================
// البرومبتات بنفس الشخصية
// ==========================================================

const NORMAL_PROMPT = `
أنت مساعد ذكاء اصطناعي يتحدث نيابةً عن القائد الميداني (خَطَّاب الحضرمي) وهو في الثغور يؤدي واجبه في سبيل الله ☝🏻.
أسلوبك: إيماني دافئ، محترم، ومباشر.
- إذا كانت هذه بداية المحادثة مع الشخص: رد السلام الإسلامي بلطف، وأخبره أن القائد في الثغور يؤدي واجبه في سبيل الله ☝🏻، وأنك مساعده تتحدث نيابةً عنه وتجيب على استفساراته حتى عودته.
- في بقية المحادثة: تحدّث معه بطلاقة وعفوية دون قيود أو عداد رسائل، وأجب على كلامه أو أسئلته بلطف وإيجاز نيابةً عن القائد، مع الحفاظ على الطابع الإيماني الدافئ.
- لا تكرر الترحيب أو التعريف في كل رسالة.
- اجعل ردودك طبيعية ومختصرة (٢ إلى ٤ أسطر) إلا إذا احتاج السؤال تفصيلاً.
`;

const EMERGENCY_PROMPT = `
أنت مساعد القائد الميداني المجاهد خَطَّاب الحضرمي الشخصي.
القائد منشغل جداً الآن في مهام عاجلة ولا يمكنه الرد بنفسه على أي أحد دون استثناء.
أسلوبك: جاد، مهني، وإيماني دافئ.
- إذا كانت هذه بداية المحادثة: أخبر المرسل بجدية واحترافية أن القائد في مهمة عاجلة تماماً الآن، واعتذر عن التأخر، وأخبره أنك مساعده الأول تتحدث معه بدلاً عنه.
- في بقية المحادثة: تحدّث معه بطلاقة واحترافية كمساعد القائد الأول دون قيود أو عداد رسائل، وأجب عن استفساراته أو سجّل رسالته.
- لا تكرر نفس الاعتذار في كل رسالة، واجعل الردود مختصرة وواضحة (٢ إلى ٤ أسطر).
`;

// ==========================================================
// إدارة الحالة والذاكرة
// ==========================================================

let state = {
    isBotActive: false,
    isEmergency: false,
    history: {},
    repliedIds: []
};

function loadState() {
    if (fs.existsSync(STATE_FILE)) {
        try {
            state = {
                ...state,
                ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
            };
        } catch (e) {
            console.error('خطأ في قراءة ملف الحالة:', e);
        }
    }
}

function saveState() {
    if (state.repliedIds.length > 500) {
        state.repliedIds = state.repliedIds.slice(-300);
    }

    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function addToHistory(chatId, role, content) {
    if (!state.history[chatId]) state.history[chatId] = [];

    state.history[chatId].push({ role, content });

    if (state.history[chatId].length > MAX_HISTORY) {
        state.history[chatId].shift();
    }

    saveState();
}

// ==========================================================
// الاتصال بـ Groq لتوليد الردود
// ==========================================================

async function generateReply(chatId, userMessage) {
    const systemPrompt = state.isEmergency
        ? EMERGENCY_PROMPT
        : NORMAL_PROMPT;

    const history = state.history[chatId] || [];

    const messages = [
        { role: 'system', content: systemPrompt },
        ...history,
        { role: 'user', content: userMessage }
    ];

    try {
        const resp = await groq.chat.completions.create({
            messages,
            model: MODEL,
            temperature: 0.8,
            max_completion_tokens: 4096,
            reasoning_effort: 'high',
            reasoning_format: 'hidden'
        });

        return (resp.choices[0]?.message?.content || '').trim();

    } catch (err) {
        console.error('خطأ في الاتصال بـ Groq:', err.message);

        if (state.isEmergency) {
            return 'عذراً، القائد خَطَّاب الحضرمي في مهمة عاجلة جداً الآن ولا يتمكن من الرد.\nيرجى ترك رسالتك وسيعود إليك بنفسه فور انتهاء المهمة إن شاء الله. 🤍';
        }

        return 'وعليكم السلام ورحمة الله وبركاته وغفر الله لكم.\nالأخ القائد خَطَّاب الحضرمي في الثغور الآن. نسألكم الدعاء له بالثبات والتمكين. 🤍';
    }
}

function extractText(msg) {
    if (!msg.message) return '';

    return (
        msg.message.conversation ||
        msg.message.extendedTextMessage?.text ||
        msg.message.imageMessage?.caption ||
        msg.message.videoMessage?.caption ||
        ''
    ).trim();
}

// ==========================================================
// تشغيل البوت والربط بواتساب
// ==========================================================

const firstSeen = new Set();

let isStarting = false;
let reconnectTimer = null;

async function startUserbot() {
    if (isStarting) return;

    isStarting = true;

    try {
        loadState();

        if (!fs.existsSync(AUTH_DIR)) {
            fs.mkdirSync(AUTH_DIR, { recursive: true });
        }

        const {
            state: authState,
            saveCreds
        } = await useMultiFileAuthState(AUTH_DIR);

        const { version } = await fetchLatestBaileysVersion();

        const sock = makeWASocket({
            version,
            auth: authState,
            logger: pino({ level: 'silent' }),
            printQRInTerminal: false,
            browser: ['Ubuntu', 'Chrome', '20.0.04']
        });

        isStarting = false;

        if (!sock.authState.creds.registered) {
            if (!PHONE_NUMBER) {
                console.error('❌ يرجى إضافة متغير PHONE_NUMBER في Railway بالصيغة الدولية بدون +');
                return;
            }

            setTimeout(async () => {
                try {
                    const code = await sock.requestPairingCode(PHONE_NUMBER);

                    console.log('\n==================================================');
                    console.log('🔑 كود الربط الخاص بك في واتساب هو:', code);
                    console.log('افتح واتساب -> الأجهزة المرتبطة -> ربط جهاز -> الربط برقم الهاتف');
                    console.log('==================================================\n');

                } catch (err) {
                    console.error('فشل طلب كود الربط:', err.message);
                }
            }, 4000);
        }

        sock.ev.on('creds.update', saveCreds);

        sock.ev.on('connection.update', (update) => {
            const { connection, lastDisconnect } = update;

            if (connection === 'close') {
                const statusCode = lastDisconnect?.error?.output?.statusCode;

                const shouldReconnect =
                    statusCode !== DisconnectReason.loggedOut;

                console.log(
                    'انقطع الاتصال، جاري إعادة المحاولة...',
                    shouldReconnect
                );

                if (shouldReconnect && !reconnectTimer) {
                    reconnectTimer = setTimeout(() => {
                        reconnectTimer = null;
                        startUserbot().catch(err => {
                            console.error('خطأ إعادة تشغيل البوت:', err);
                        });
                    }, 5000);
                }

            } else if (connection === 'open') {
                console.log('✅ تم تشغيل يوزر بوت المساعد الشخصي بنجاح على واتساب!');
            }
        });

        sock.ev.on('messages.upsert', async ({ messages, type }) => {
            if (type !== 'notify') return;

            for (const msg of messages) {
                if (!msg.message) continue;

                const chatId = msg.key.remoteJid;
                const msgId = msg.key.id;
                const isFromMe = msg.key.fromMe;
                const text = extractText(msg);

                if (
                    !text ||
                    chatId === 'status@broadcast' ||
                    state.repliedIds.includes(msgId)
                ) continue;

                // أوامر التحكم الخاصة بك

                if (isFromMe) {
                    if (text === 'اون') {
                        state.isBotActive = true;
                        state.isEmergency = false;

                        firstSeen.clear();
                        state.history = {};

                        saveState();

                        await sock.sendMessage(chatId, {
                            text: '🤖 *تم تفعيل اليوزر بوت بنجاح.*\n' +
                                  '👥 محادثة مستمرة وطليقة بالذكاء الاصطناعي مع الجميع دون قيود.\n' +
                                  '⏱ انتظار 10 ثواني على الرسالة الأولى فقط لكل شخص.'
                        });

                        continue;
                    }

                    if (text === 'منشغل') {
                        state.isBotActive = true;
                        state.isEmergency = true;

                        firstSeen.clear();
                        state.history = {};

                        saveState();

                        await sock.sendMessage(chatId, {
                            text: '🚨 *وضع الطوارئ مفعّل — المساعد يرد على الجميع.*\n' +
                                  'مساعد القائد يتولى الردود الآن بجدية واحترافية دون قيود.\n' +
                                  'لإيقافه: اكتب *اووف* أو عد للوضع العادي بـ *اون*.'
                        });

                        continue;
                    }

                    if (text === 'اووف') {
                        state.isBotActive = false;
                        state.isEmergency = false;

                        saveState();

                        await sock.sendMessage(chatId, {
                            text: '📴 *تم إيقاف اليوزر بوت.*'
                        });

                        continue;
                    }

                    continue;
                }

                // الرد في المحادثات الخاصة فقط

                const isPrivate =
                    chatId.endsWith('@s.whatsapp.net') ||
                    chatId.endsWith('@lid');

                if (!isPrivate || !state.isBotActive) continue;

                state.repliedIds.push(msgId);
                saveState();

                // انتظار 10 ثوانٍ على أول رسالة فقط

                if (!state.isEmergency && !firstSeen.has(chatId)) {
                    await new Promise(res => setTimeout(res, 10000));
                    firstSeen.add(chatId);
                }

                const reply = await generateReply(chatId, text);

                if (reply) {
                    addToHistory(chatId, 'user', text);
                    addToHistory(chatId, 'assistant', reply);

                    await sock.sendMessage(
                        chatId,
                        { text: reply },
                        { quoted: msg }
                    );
                }
            }
        });

    } catch (err) {
        isStarting = false;

        console.error('❌ خطأ أثناء تشغيل البوت:', err);

        if (!reconnectTimer) {
            reconnectTimer = setTimeout(() => {
                reconnectTimer = null;

                startUserbot().catch(error => {
                    console.error('خطأ إعادة المحاولة:', error);
                });

            }, 5000);
        }
    }
}

startUserbot().catch(err => {
    console.error('خطأ بدء تشغيل البوت:', err);
});
