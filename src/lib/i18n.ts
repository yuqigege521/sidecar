/* UI language: 中文 (default) and English.

   Chinese source text doubles as the dictionary key: t("老友") returns "老友"
   in Chinese and "Buddy" in English. `{0}`, `{1}`… are placeholder slots filled
   from the extra arguments of t(). Any string without an English entry falls
   back to the Chinese text, so a missing translation can never break the UI.

   Switching language stores the choice and reloads the page, so module-level
   strings (persona labels, the voice catalog, …) are evaluated again too. */

export type Lang = "zh" | "en";

import { getDesktopBridge } from "./desktop";

export const LANGUAGE_STORAGE_KEY = "sidecar_lang";

export const LANGUAGES: ReadonlyArray<{ id: Lang; label: string }> = [
  { id: "zh", label: "中文" },
  { id: "en", label: "English" },
];

/** Chinese source → English. `{0}`-style slots are filled in by t(). */
const EN: Record<string, string> = {
  "老友": "Buddy",
  "选择显示器": "Choose display",
  "{0}（主屏）": "{0} (main display)",
  "这个屏幕当前不可用，请选择另一台": "That display is unavailable; choose another one",
  "桌面版：选择要看的显示器，Ctrl+Shift+Space 抓取": "Choose a display; press Ctrl+Shift+Space to capture",
  "抓取当前选中的屏幕，不会弹选择框。": "Capture the selected display without opening a picker.",
  "已重新连上，继续听…": "Reconnected. Listening again…",
  "连接中断，{0} 秒后重连…": "Connection lost. Reconnecting in {0}s…",
  "连接暂时没成功，可以点击重新开始再试一次": "Could not reconnect. Tap start again to retry.",
  "点「让它看一眼」，或按 Ctrl+Shift+Space（托盘菜单也行）— 会抓当前选中的屏幕发给搭子": "Click Take a look or press Ctrl+Shift+Space (also in the tray) to send the selected display to your companion",
  "（听到一声附和，不会单独回复）": "(Heard an acknowledgement — no separate reply)",
  "停顿中…继续说，会把这几句一起发送": "Settling… keep speaking; these chunks will be sent together",
  "已听到 {0} 句 · 说完会稍等一下，继续说的内容会自动合并": "{0} heard · a short pause lets you add more before it replies",
  "陪你玩、什么都聊，好奇你在干嘛": "Plays along, talks about anything, curious what you're up to",
  "损友": "Roaster",
  "嘴替吐槽，损但不恶毒": "Says what you're thinking — teasing, never mean",
  "解说员": "Commentator",
  "实时解说你的操作": "Live commentary on what you do",
  "教练": "Coach",
  "先损一句，再给建议": "One jab, then real advice",
  "朋友": "friend",
  "静默": "Off",
  "很少": "Rare",
  "偶尔": "Sometimes",
  "话痨": "Chatty",
  "语音实时对话": "Live voice chat",
  "屏幕感知": "Screen awareness",
  "长期记忆": "Long-term memory",
  "主动找话题": "Starts topics",
  "联网搜索": "Web search",
  "Close friend — 看得见你屏幕的语音搭子": "Close friend — a voice companion that sees your screen",
  "Close friend": "Close friend",
  "（{0}）Close friend": "({0}) Close friend",
  "旁白": "companion",
  "这个小时看屏次数到上限了，先歇一会儿": "Hit the hourly screen-look limit — short break",
  "先选择要分享的屏幕 / 标签页": "Pick a screen or tab to share first",
  "抓帧失败": "Couldn't grab the frame",
  "没有拿到屏幕画面": "Couldn't get the screen image",
  "这个浏览器不支持屏幕共享，换 Chrome / Edge 试试": "This browser can't share a screen — try Chrome or Edge",
  "桌面版：直接抓主屏，无需选屏；全局热键 Ctrl+Shift+Space": "Desktop app: grabs the main screen directly, no picker. Hotkey Ctrl+Shift+Space",
  "共享后每几秒自动抓拍，让它知道你在看什么": "While sharing it grabs a frame every few seconds so it knows what you're looking at",
  "桌面版已就绪": "Desktop app ready",
  "还没有共享屏幕": "Screen not shared yet",
  "点「让它看一眼」，或按 Ctrl+Shift+Space（托盘菜单也行）— 会直接抓主屏发给搭子": "Hit “Take a look”, or press Ctrl+Shift+Space (tray menu works too) — grabs the main screen and sends it to your buddy",
  "点右上角「选择屏幕」，选整个屏幕、某个窗口或标签页；共享后会立刻抓第一帧": "Click “Share screen” up top and pick a screen, window or tab; the first frame goes out right away",
  "它正在看…": "Taking a look…",
  "让它看一眼": "Take a look",
  "自动抓拍频率": "Auto-capture rate",
  "继续看屏": "Resume watching",
  "暂停看屏": "Pause watching",
  "桌面版抓的是主屏，不会弹选择框。": "The desktop app grabs the main screen — no picker dialog.",
  "共享时浏览器顶部会显示提示。": "While sharing, the browser shows a notice at the top.",
  "桌面模式": "Desktop mode",
  "停止共享": "Stop sharing",
  "选择屏幕": "Share screen",
  "共享整个屏幕": "Share entire screen",
  "选择窗口": "Pick a window",
  "只想让它看某一个应用时选这个": "Choose this if you only want it to see one app",
  "整个屏幕": "Entire screen",
  "某个窗口": "A window",
  "浏览器标签页": "Browser tab",
  "某个应用": "An app",
  "由你选择的范围": "Your selected source",
  "这个浏览器不支持限定整屏，请在系统选择器中确认选的是「整个屏幕」": "This browser can't restrict the source to a monitor; make sure “Entire screen” is selected in its picker.",
  "优先选「共享整个屏幕」；只想看一个应用时再选「选择窗口」。共享后会立刻抓第一帧": "Prefer “Share entire screen”; pick a window only when you want it to see just that app. The first frame is sent right away.",
  "整屏包含所有可见窗口，也包括这个网页；切到游戏后它才会看到游戏，被挡住的画面读不到。": "Whole-screen capture includes all visible windows, this site included. Switch to the game for it to see that; it can't see through an overlapping window.",
  "浏览器没有报告实际范围；如果想看全部桌面，请确认系统选择器里选的是「整个屏幕」。": "The browser didn't report a source. For the whole desktop, make sure “Entire screen” is selected in its picker.",
  "当前共享的是「{0}」，看不到其它程序；想让它看桌面，请停止后选「共享整个屏幕」。": "You're sharing “{0}”, so it can't see other apps. Stop and choose “Share entire screen” to see the desktop.",
  "共享中": "Sharing",
  "已暂停看屏": "Watching paused",
  "这个小时看屏额度用完了，先歇一会儿": "Hourly screen-look budget is used up — taking a break",
  "画面没变，这次跳过": "Screen unchanged — skipped",
  "没有读到当前画面，这次先按文字回答": "I couldn't capture the current screen, so this reply will use your text alone.",
  "画面只在本机保留最近两帧，需要看时才上传": "The latest two frames stay on this device. They are uploaded only when a look is needed.",
  "只有真的需要看的截图才会上传；已上传的截图 24 小时后自动删除，也可以随时暂停或清空。": "Only screenshots needed for a look are uploaded. Uploaded screenshots are deleted after 24 hours. You can pause or clear your data at any time.",
  "截图只存在你自己的 Convex 部署里，24 小时后自动删除，也可以随时暂停或清空；": "Screenshots live only in your own Convex deployment and are deleted after 24 hours; pause or clear them anytime;",
  "自动": "Auto",
  "没听清你说了什么，再说一次？": "Didn't catch that — say it again?",
  "语音输入还没配置 ASSEMBLYAI_API_KEY，先用下面的输入框打字。": "Voice input isn't configured (no ASSEMBLYAI_API_KEY) — type below for now.",
  "说得太短啦，按住多说两句": "Too short — hold a bit longer",
  "正在听写…": "Transcribing…",
  "或者直接打字和它聊…": "Or just type to chat…",
  "按住说话 · 或打字": "Hold to talk · or type",
  "正在听你说…松开结束": "Listening… release to send",
  "按住说话（松开发送）": "Hold to talk (release to send)",
  "发送": "Send",
  "自然": "Natural",
  "低沉": "Low",
  "清亮": "Bright",
  "连珠炮": "Rapid-fire",
  "你好呀，是这样的声音，还可以吗？": "Hi there — this is how I sound. Works for you?",
  "浏览器语音": "Browser voice",
  "选择 AssemblyAI 声音": "Pick an AssemblyAI voice",
  "选择朗读声音": "Pick the speaking voice",
  "调整播放速度": "Adjust playback speed",
  "语速 / 音调": "Speed / pitch",
  "正在合成…": "Synthesizing…",
  "试听一句": "Preview",
  "声音": "Voice",
  "AssemblyAI 文本转语音": "AssemblyAI text-to-speech",
  "更多声音可以在 AssemblyAI 控制台的 Text to Speech 库里找到；告诉我想要的，我加进列表。": "More voices live in AssemblyAI's Text to Speech library — tell me which you want and I'll add it.",
  "这个浏览器还没报告可用声音，先点「试听一句」看看。": "This browser hasn't reported any voices yet — try “Preview”.",
  "风格": "Style",
  "朗读引擎": "Engine",
  "AssemblyAI 听写": "AssemblyAI",
  "由浏览器提供": "Provided by the browser",
  "自动（优先中文声音）": "Auto (prefers your language)",
  "浏览器声音": "Browser voice",
  "Hongbin · 普通话男声": "Hongbin · Mandarin male",
  "Hei-tung · 粤语女声": "Hei-tung · Cantonese female",
  "Selena · 英语女声（清亮）": "Selena · English female (bright)",
  "Charlotte · 英语女声（成熟）": "Charlotte · English female (mature)",
  "Montgomery · 英语男声（低沉）": "Montgomery · English male (deep)",
  "Wallace · 英语男声（高音）": "Wallace · English male (high)",
  "Arno · 英语男声（沙哑）": "Arno · English male (husky)",
  "Darla · 英语女声（温暖）": "Darla · English female (warm)",
  "点开看大图": "Click to enlarge",
  "放大这张屏幕截图": "Enlarge this screenshot",
  "当时的屏幕": "Screen at the time",
  "屏幕截图放大": "Screenshot zoom",
  "当时的屏幕（放大）": "Screen at the time (zoomed)",
  "关闭": "Close",
  "没找到说到这个词的点评": "No lines mention that word",
  "实时聊天": "Live chat",
  "聊天记录": "Chat history",
  "已静音": "Muted",
  "自动朗读": "Auto-read",
  "搜索这场里说过的词…": "Search words said in this session…",
  "没有匹配的话。": "No matching lines.",
  "说句话，或者把屏幕分享给它看 —— 它会开口的。": "Say something, or share your screen — it'll speak up.",
  "这一场没有留下什么话。": "Nothing was said in this session.",
  "正在重说…": "Re-answering…",
  "不满意？让它重说一遍": "Not happy? Have it say that again",
  "屏幕快照": "Screenshot",
  "它看出你在：{0} · 它看过的 {1} 张屏幕": "It can tell you're: {0} · {1} screens it has seen",
  "它看过的 {0} 张屏幕": "{0} screens it has seen",
  "开场": "Opener",
  "接话": "Reply",
  "出错了": "Something went wrong",
  "主动搭话": "Check-in",
  "这场小结": "Session recap",
  "提问": "Question",
  "提示": "Tip",
  "正在想怎么回你…": "Thinking of a reply…",
  "打分 {0}/10": "Score {0}/10",
  "打分 {0}": "Score {0}",
  "{0} 条点评": "{0} scored",
  "事件": "Event",
  "偏好": "Preference",
  "事实": "Fact",
  "手动记一条": "Add a memory",
  "手动让它记住一件事（比如：我对花生过敏）": "Have it remember something (e.g. I'm allergic to peanuts)",
  "记一条": "Remember",
  "修改这条记忆": "Edit this memory",
  "保存": "Save",
  "改一下这条": "Edit",
  "改一下这条记忆": "Edit this memory",
  "忘掉这条": "Forget",
  "忘掉这条记忆": "Forget this memory",
  "正在清空…": "Clearing…",
  "确定清空": "Confirm erase",
  "它记得的你": "What it remembers about you",
  "聊过的事会被记下来，可以随时删掉": "Things you talk about get remembered — delete any of them anytime",
  "还没有记忆。聊聊你自己，它会慢慢记住。": "No memories yet. Talk about yourself and it'll pick things up.",
  "改": "Edit",
  "取消": "Cancel",
  "截图 24 小时后自动删除；也可以一键清空所有对话、截图、记忆和话题": "Screenshots are deleted after 24 hours; you can also wipe every conversation, screenshot, memory and topic in one go",
  "清空我的全部数据": "Erase all my data",
  "这个浏览器拿不到麦克风，换 Chrome / Edge 试试": "This browser can't get the mic — try Chrome or Edge",
  "（听到的是我自己的声音，已忽略）": "(Heard my own voice — ignored)",
  "语音连接出错了，检查一下麦克风和网络再试": "Voice connection failed — check your mic and network and try again",
  "语音对话还没配置 ASSEMBLYAI_API_KEY": "Voice chat isn't configured (no ASSEMBLYAI_API_KEY)",
  "正在听": "Listening",
  "连接中": "Connecting",
  "未开启": "Off",
  "在听，说点什么吧…": "Listening — say something…",
  "正在连上耳朵…": "Warming up the ears…",
  "点下面的按钮，直接开口和它说话。": "Hit the button below and just talk to it.",
  "结束语音": "End voice",
  "开始语音对话": "Start voice chat",
  "语音对话": "Voice chat",
  "已听到 {0} 句 · 实时识别 AssemblyAI · 你一开口就会打断它 · 外放建议戴耳机": "Heard {0} lines · live AssemblyAI transcription · talking over it cuts it off · headphones recommended",
  "它看出你在：{0}": "It can tell you're: {0}",
  "对话标题": "Conversation title",
  "点一下改标题": "Click to rename",
  "切换人格": "Switch persona",
  "换个人格陪你聊": "Pick another persona",
  "直播中": "Live",
  "已结束": "Ended",
  "正在想话题…": "Thinking of a topic…",
  "正在收尾…": "Wrapping up…",
  "结束这场 · 出小结": "End session · get recap",
  "让它找个话题": "Find a topic",
  "这场已经结束了。下面是它看过的屏幕和留下的小结；想接着聊就回首页开一场新的。": "This session has ended. Below are the screens it saw and its recap; head home to start a new one.",
  "找不到这场会话。": "Session not found.",
  "回到首页": "Back to home",
  "← 返回": "← Back",
  "加载中…": "Loading…",
  "正在进入…": "Joining…",
  "语音开聊": "Voice chat",
  "主动搭话 · 开": "Check-ins · on",
  "主动搭话 · 关": "Check-ins · off",
  "主动搭话设置": "Check-in settings",
  "安静中": "Quiet · on",
  "安静中，点击设置搭话偏好": "Quiet mode — change check-in preferences",
  "只在你主动问时回应": "Only responds when you ask",
  "安静模式": "Quiet mode",
  "关闭安静模式，恢复主动陪聊": "Turn off quiet mode and resume companionship",
  "开启安静模式：只在你主动问时回应": "Turn on quiet mode — only respond when I ask",
  "让它安静一点": "Quiet down",
  "恢复主动陪聊": "Resume companionship",
  "安静时仍然可以主动问它，不会自动看屏评论、搭话或播报；直接请求仍会回应": "You can still ask directly. Automatic screen comments, check-ins, and spoken replies are paused.",
  "已开启安静模式：只在你主动问时回应": "Quiet mode is on. It'll only respond when you ask.",
  "已关闭安静模式，恢复主动陪聊": "Quiet mode is off. Proactive companionship is back.",
  "已打开主动搭话：你不说话时它也会来找你": "Check-ins on: it'll come find you when you're quiet",
  "已关闭主动搭话：它不会再主动开口": "Check-ins off: it won't speak up on its own",
  "开着": "On",
  "关着": "Off",
  "多久来找你一次": "How often it checks in",
  "常聊": "Often",
  "你不说话的时候": "When you're quiet",
  "安静时段": "Quiet hours",
  "已关闭安静时段：它什么时候都可能开口": "Quiet hours off: it may speak up at any time",
  "已开启": "On",
  "已关闭": "Off",
  "安静时段开始小时": "Quiet hours start hour",
  "安静时段结束小时": "Quiet hours end hour",
  "从": "From",
  "到": "To",
  "这段时间不主动开口（本地时间）": "No unprompted messages in this window (local time)",
  "主动搭话频率已设为「{0}」": "Check-in frequency set to “{0}”",
  "已打开安静时段：{0}:00–{1}:00 不主动开口": "Quiet hours on: no unprompted messages {0}:00–{1}:00",
  "安静时段改为 {0}:00–{1}:00": "Quiet hours set to {0}:00–{1}:00",
  "设置失败：{0}": "Couldn't save the setting: {0}",
  "在屏幕上指出来": "Point it out on screen",
  "改标题失败：{0}": "Couldn't rename: {0}",
  "切换人格失败：{0}": "Couldn't switch persona: {0}",
  "找话题失败：{0}": "Couldn't find a topic: {0}",
  "结束失败：{0}": "Couldn't end the session: {0}",
  "保存中…": "Saving…",
  "好，以后叫你「{0}」": "Got it — I'll call you “{0}” from now on",
  "改称呼失败：{0}": "Couldn't change the name: {0}",
  "怎么称呼你": "What should I call you",
  "怎么称呼你？": "What should I call you?",
  "点一下改称呼": "Click to change your name",
  "个人中心 · 用量": "Account · usage",
  "个人中心": "Account",
  "退出登录": "Sign out",
  "退出": "Sign out",
  "凌晨好": "Up late?",
  "上午好": "Good morning",
  "中午好": "Good midday",
  "下午好": "Good afternoon",
  "晚上好": "Good evening",
  "它刚说的话": "What it just said",
  "它刚主动来找你：": "It came to check in:",
  "它刚才说：": "It just said:",
  "新手引导": "Getting started",
  "三步开始": "Three steps",
  "① 挑一个下面的人格，点「开始聊天 →」": "① Pick a persona below, hit “Start chatting →”",
  "② 在聊天页点「开始语音对话」，或者按住说话、直接打字": "② In the chat, hit “Start voice chat”, or hold to talk, or just type",
  "③ 点「选择屏幕」让它看一眼你在干什么（截图 24 小时后自动删除）": "③ Hit “Share screen” to let it see what you're doing (screenshots are deleted after 24 hours)",
  "知道了": "Got it",
  "选择人格": "Pick a persona",
  "给这场对话起个名字（可选，比如“周末夜聊”）": "Name this conversation (optional, e.g. “weekend chat”)",
  "对话名字": "Conversation name",
  "打字聊天 →": "Type instead →",
  "最近的对话": "Recent conversations",
  "{0} 场": "{0}",
  "还没有对话，挑好人格点「开始聊天」就行。": "No conversations yet — pick a persona and hit “Start chatting”.",
  "这场对话已从列表删除，云端正在清理消息、截图和文件": "Conversation removed — its messages, screenshots and files are now being cleaned up",
  "删除失败：{0}": "Couldn't delete: {0}",
  "删掉这场对话": "Delete this conversation",
  "确认删": "Confirm delete",
  "删": "Delete",
  "进行中": "Live",
  "挑一个今天想陪你的人格。可以对着它说话，也可以打字；让它看一眼你的屏幕，它会记住你聊过的事，隔一会儿还会主动回来搭话。": "Pick who's hanging out with you today. Talk out loud or type; let it look at your screen; it remembers what you've talked about and checks back in later.",
  "回它一句 →": "Reply →",
  "你的屏幕旁，": "Right by your screen,",
  "有个声音在陪你。": "a voice keeps you company.",
  "一个用语音陪你聊天的搭子：看得见你的屏幕，记得你说过的事，隔一会儿还会主动回来找你搭话。": "A voice buddy that chats with you: it sees your screen, remembers what you told it, and checks back in every so often.",
  "你的搭子会记住你聊过的事；「它记得的你」面板里可以随时删掉任何一条。": "Your buddy remembers what you talk about; delete any of it in the “What it remembers” panel.",
  "演示：它平时怎么陪你": "Demo: how it hangs out with you",
  "Demo · 一个周五晚上的片段": "Demo · a Friday-night snippet",
  "它平时大概是这样陪你的": "What hanging out with it looks like",
  "再看一遍": "Replay",
  "在玩《英雄联盟》": "Playing League of Legends",
  "12 杀 3 死了，这波发育挺肥啊——刚才你为啥先交闪现去追他？": "12 kills, 3 deaths — nice farm. Why'd you burn Flash to chase him just now?",
  "怕他跑了哈哈，结果被反杀": "Didn't want him to get away haha… then I got killed instead",
  "下次留个位移再追，他敢回头你就赚了。": "Save a dash for the chase next time — if he turns on you, you win that.",
  "对了，你上次说下周要考科三——练得怎么样了？": "Oh right — you said your driving test is next week. How's practice going?",
  "有点紧张，周三就考了": "Pretty nervous, it's on Wednesday",
  "紧张正常。我刚帮你查了，周三上午考场人不算多，早点去。要不要我把灯光模拟的要点念给你听？": "Nerves are normal. I looked it up — Wednesday mornings aren't busy at the test centre, so go early. Want me to read out the light-simulation tips?",
  "联网": "Web",
  "喜欢玩《英雄联盟》": "Loves League of Legends",
  "下周三考驾照科目三": "Driving test (road) next Wednesday",
  "这些事都是聊天时自己记下的，也能让它忘掉": "It picked these up while you talked, and you can make it forget any of them",
  "看屏搭话、好奇发问、主动聊起你的事、联网查资料、记住你——都是它自己决定的；它说的话会用语音念出来，你也可以按住直接跟它说。": "Chiming in on your screen, asking curious questions, bringing up your own stuff, looking things up, remembering you — it decides all of that itself. Its lines are read aloud, and you can hold to talk back.",
  "时区未记录": "timezone unknown",
  "已通过 WorkOS 登录，数据跟着账号走。": "Signed in with WorkOS — your data follows the account.",
  "加入于 {0} · {1}": "Joined {0} · {1}",
  "设备模式：这台设备上的昵称登录。": "Device mode: nickname sign-in on this device.",
  "估算费用（模型 + 朗读）": "Est. cost (model + speech)",
  "模型 {0} · 朗读 {1}": "Model {0} · speech {1}",
  "最近 1 小时 {0} / {1} 次 · 估算 {2}": "Last hour {0} / {1} · est. {2}",
  "一小时里看屏幕的次数到上限（{0} 次）或估算费用到上限（{1}）后，自动抓拍会歇 5 分钟再继续。": "Once the hourly screen-look count ({0}) or its estimated cost ({1}) reaches the cap, auto-capture pauses for 5 minutes.",
  "语音朗读按真正合成（非缓存）的字数估算（每千字 ${0}），语音识别按每次流式会话或一键转写计次，联网搜索按调用次数计。": "Text-to-speech is estimated from characters actually synthesized (cache hits are free) at ${0} per 1,000 characters; speech-to-text counts each streaming session or push-to-talk transcription, web search counts calls.",
  "最近出错": "Recent errors",
  "这 7 天没有出错记录。": "No errors in the last 7 days.",
  "浏览器": "Browser",
  "服务器": "Server",
  "搜索所有对话里说过的话…": "Search everything said in your conversations…",
  "没找到说过这句话。": "Nothing said matches that.",
  "在找了…": "Searching…",
  "你：{0}": "You: {0}",
  "用量窗口": "Usage windows",
  "最近 1 小时": "Last hour",
  "今天": "Today",
  "近 7 天": "Last 7 days",
  "看屏额度": "Screen-look budget",
  "按类型统计": "By type",
  "近 7 天 · 按类型": "Last 7 days · by type",
  "最近的调用": "Recent calls",
  "最近发生的": "Latest activity",
  "模型费用（估算）": "Model cost (est.)",
  "模型调用": "Model calls",
  "输入 tokens": "Input tokens",
  "输出 tokens": "Output tokens",
  "次数": "Count",
  "字数": "Chars",
  "≈ 费用": "≈ Cost",
  "类型": "Type",
  "在读了…": "Reading…",
  "暂时读不到用量。": "Can't read usage right now.",
  "还没有记录。": "Nothing yet.",
  "还没有用量记录：聊一句、让它看一眼屏幕，这里就会有数。": "No usage yet — say something or let it take a look at your screen and numbers will show up here.",
  "一小时里看屏幕的次数到上限后，自动抓拍会歇 5 分钟再继续。": "Once the hourly screen-look limit is hit, auto-capture pauses for 5 minutes.",
  "语音朗读按真正合成（非缓存）的字数计，语音识别按每次流式会话或一键转写计，联网搜索按调用次数计，这些只统计次数。": "Text-to-speech counts characters actually synthesized (cache hits are free), speech-to-text counts each streaming session or push-to-talk transcription, web search counts calls — those are counted, not priced.",
  "明细最多保留 90 天；删掉对话不会删掉用量记录（它们不含聊天内容）。": "Details are kept for up to 90 days; deleting a conversation keeps usage rows (they hold no chat content).",
  "模型费用是估算：按 {0} 的输入 ${1}/M、缓存输入 ${2}/M、输出 ${3}/M 计算，实际以服务商账单为准。": "Model cost is an estimate: priced at {0} input ${1}/M, cached input ${2}/M, output ${3}/M — your provider's bill is the source of truth.",
  "最近 1 小时 {0} / {1} 次": "Last hour {0} / {1}",
  "{0} 次": "{0}",
  "入 {0} · ": "in {0} · ",
  "出 {0} · ": "out {0} · ",
  "{0} 字 · ": "{0} chars · ",
  "聊天回复": "Chat replies",
  "看屏幕": "Screen looks",
  "开场白": "Openers",
  "收尾小结": "Recaps",
  "语音朗读": "Text-to-speech",
  "语音识别": "Speech-to-text",
  "上传失败 ({0})": "Upload failed ({0})",
  "抓屏失败：{0}": "Screen capture failed: {0}",
  "没有拿到屏幕：{0}": "No screen captured: {0}",
  "发送失败：{0}": "Couldn't send: {0}",
  "语音识别失败：{0}": "Transcription failed: {0}",
  "麦克风打不开：{0}": "Couldn't open the mic: {0}",
  "重说失败：{0}": "Couldn't re-answer: {0}",
  "开启语音对话失败：{0}": "Couldn't start voice chat: {0}",
  "进入聊天失败：{0}": "Couldn't open the chat: {0}",
  "进入失败：{0}": "Couldn't get in: {0}",
  "{0}：{1}": "{0}: {1}",
  "我该怎么称呼你？": "What should I call you?",
  "进入我的搭子 →": "Meet my buddy →",
  "使用 WorkOS 登录 →": "Sign in with WorkOS →",
  "用邮箱验证码或 Google / GitHub 等账号登录；还没有账号会直接注册。登录后你的记忆跟着账号走，换设备也在。": "Sign in with an email code or Google / GitHub; new accounts are created on the fly. Your memories follow the account across devices.",
  "先不登录，试用一下（聊天与屏幕内容会交给云端 AI 处理）": "Try without an account (chat and screen content is processed by cloud AI)",
  "登录成功了，但还没把账号建好：{0}": "Signed in, but the account isn't ready yet: {0}",
  "重试": "Retry",
  "界面语言": "Interface language",
  "中文": "中文",
  "English": "English",
  "删掉这场对话（消息、截图、记录都会清掉）": "Delete this conversation (messages, screenshots, history all go)",
  "松手后它会带着最近的屏幕截图和记忆回你一句，并用语音念出来。": "When you let go it answers with your recent screenshots and memories in mind, and reads the answer aloud.",
};

export function loadLang(storage?: Pick<Storage, "getItem"> | null): Lang {
  try {
    const store =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    const raw = store?.getItem(LANGUAGE_STORAGE_KEY);
    return raw === "en" ? "en" : "zh";
  } catch {
    return "zh";
  }
}

export function languageFromTags(tags: readonly string[]): Lang {
  for (const tag of tags) {
    if (/^zh(?:$|[-_])/i.test(tag)) return "zh";
    if (/^en(?:$|[-_])/i.test(tag)) return "en";
  }
  // No usable tags means there is no preference to detect; preserve the
  // original Chinese fallback. A genuinely unsupported preference uses English.
  return tags.length === 0 ? "zh" : "en";
}

function environmentLanguages(): readonly string[] {
  try {
    const languages = getDesktopBridge()?.getSystemLanguages?.();
    if (languages && languages.length > 0) return languages;
  } catch {
    // The web fallback still works if the desktop bridge is unavailable.
  }
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

export function loadPreferredLang(
  storage?: Pick<Storage, "getItem"> | null,
  preferences?: readonly string[],
): Lang {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    const saved = store?.getItem(LANGUAGE_STORAGE_KEY);
    // Only a manual choice can override the current browser/system preference.
    if (saved === "en" || saved === "zh") return saved;
  } catch {
    // Storage being unavailable must not prevent detecting the environment.
  }
  return languageFromTags(preferences ?? environmentLanguages());
}

let current: Lang = loadPreferredLang();

export function getLang(): Lang {
  return current;
}

/** BCP-47 tag for Intl / toLocaleString / <html lang>. */
export function langTag(lang: Lang = current): string {
  return lang === "en" ? "en" : "zh-CN";
}

/** Nearest URL: a language switch reloads, so every t() call is re-evaluated. */
export function setLang(next: Lang): void {
  if (next === current) return;
  current = next;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    }
  } catch {
    // ignore storage failures
  }
  try {
    if (typeof document !== "undefined") {
      document.documentElement.lang = langTag(next);
    }
  } catch {
    // ignore
  }
  try {
    if (typeof window !== "undefined") window.location.reload();
  } catch {
    // ignore
  }
}

function fill(template: string, args: Array<string | number>): string {
  if (args.length === 0) return template;
  return template.replace(/\{(\d+)\}/g, (match, index) => {
    const value = args[Number(index)];
    return value === undefined ? match : String(value);
  });
}

/** Translate for an explicit language (pure; used by tests and t()). */
export function translate(
  lang: Lang,
  key: string,
  ...args: Array<string | number>
): string {
  const template = lang === "en" ? (EN[key] ?? key) : key;
  return fill(template, args);
}

/** Translate a UI string for the current language. */
export function t(key: string, ...args: Array<string | number>): string {
  return translate(current, key, ...args);
}

/**
 * Known server-side error phrases (the Convex functions answer in Chinese) →
 * English, so toasts in English mode do not leak Chinese server messages.
 */
const SERVER_ERRORS: Array<[RegExp, string]> = [
  [/^操作太频繁了，(\d+) 秒后再试$/, "Too fast — try again in $1s"],
  [/^找不到这场会话。?$/, "Session not found"],
  [/^这场已经结束了$/, "This session has ended"],
  [/^找不到这个用户$/, "User not found"],
  [/^这是另一个账号的数据$/, "That belongs to another account"],
  [/^不能动另一个账号的数据$/, "That belongs to another account"],
  [/^这是另一个账号的对话$/, "That conversation belongs to another account"],
  [/^不能动另一个账号的对话$/, "That conversation belongs to another account"],
  [/^先登录再让它找话题$/, "Sign in first so it can find a topic"],
  [/^还没有可以重答的话$/, "Nothing to re-answer yet"],
  [/^没有听到内容$/, "Nothing was heard"],
  [/^找不到这条记忆$/, "Memory not found"],
  [/^记忆不能为空$/, "A memory can't be empty"],
  [/^标题不能为空$/, "Title can't be empty"],
  [/^内容不能为空$/, "Content can't be empty"],
  [/^没有可朗读的文字$/, "Nothing to read aloud"],
  [/^找不到截图$/, "Screenshot not found"],
  [/^截图文件丢失$/, "The screenshot file is missing"],
  [/^缺少设备标识$/, "Missing device id"],
  [/^请先登录$/, "Please sign in first"],
  [/^称呼不能为空$/, "Name can't be empty"],
  [/^找不到这段录音$/, "Recording not found"],
  [/^这段录音是空的$/, "The recording is empty"],
  [/^AssemblyAI 没有返回 token$/, "AssemblyAI didn't return a token"],
  [/^AssemblyAI 转写失败：(.+)$/, "AssemblyAI transcription failed: $1"],
  [/^AssemblyAI 转写超时，再试一次吧$/, "AssemblyAI transcription timed out — try again"],
  [/^请先创建用户，再设置安静模式$/, "Create an account before changing quiet mode"],
  [/^未知错误$/, "unknown error"],
];

export function localizeServerError(
  message: string,
  lang: Lang = current,
): string {
  if (lang !== "en") return message;
  for (const [pattern, replacement] of SERVER_ERRORS) {
    if (pattern.test(message)) return message.replace(pattern, replacement);
  }
  return message;
}

// Keep <html lang> in step with the stored preference on first load.
try {
  if (typeof document !== "undefined") {
    document.documentElement.lang = langTag();
  }
} catch {
  // ignore
}
