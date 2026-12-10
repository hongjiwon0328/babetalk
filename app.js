/* ==========================================================================
   app.js — 화면 동작 (채팅 · 편지 · 설정 · 설치 마법사)
   - 데이터는 전부 Core.readJSON / Core.modifyJSON 으로만 읽고 씀 (core.js)
   - 화면에 그리는 글자는 전부 esc() 로 이스케이프
   - 콘솔에 대화 내용 · 토큰 · 열쇠를 찍지 않음
   ========================================================================== */
(function () {
    'use strict';

    var CHAT = 'data/chat.json', CONFIG = 'data/config.json';
    var DEF = {
        ai_name: '', user_name: '', timezone: 'Asia/Seoul',
        think: { chat: 'high', letter: 'high' },
        temperature: 0.95, max_bubbles: 4, one_sentence: false,
        max_chat_replies_per_day: 60, max_letter_replies: 5,
        memory_every: 40, memory_chars: 600, history: 30, history_days: 3
    };
    var PH = {
        'prompt.character': '성격·관계·말투·배경 등 캐릭터 설정을 통째로 붙여 넣으세요.',
        'prompt.user': '(선택) {ai}이(가) 알아야 할 {user}에 대한 정보',
        'prompt.examples': '(선택) 말투 예시',
        'prompt.rules': '(선택) 절대 하면 안 되는 것',
        'prompt.chat': '비우면: 짧은 말풍선 1~3개. 메신저처럼 자연스럽게.',
        'prompt.letter': '비우면: 손편지. 500~900자. 오늘 나눈 이야기를 떠올리며.',
        'prompt.reply': '비우면: 짧은 추신. 2~5문장.',
        'prompt.photo': '비우면: 아주 가끔, 어울릴 때만 (사진: 설명) 카드를 보냄. 아예 안 보내게 하려면 "사진은 보내지 마."',
        'models.main': '예) 모델 이름을 한 줄에 하나씩',
        'models.light': '예) 모델 이름을 한 줄에 하나씩'
    };
    var OOC_RE = /\*\s*OOC\s*[:：][\s\S]*?\*/gi;
    var PHOTO_RE = /^\(\s*사진\s*[:：]\s*([^()]+?)\s*\)$/;
    var URL_RE = /https?:\/\/[^\s<>"'`]+/g;
    var WEEK = '일월화수목금토';
    var IS_PC = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    var store = emptyStore(), cfg = {};
    var tab = 'chat';

    // ---------------------------------------------------------------- 작은 도구
    function $(s, r) { return (r || document).querySelector(s); }
    function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
    function emptyStore() { return { chat: [], letters: {}, memory: { summary: '', upto: '' } }; }
    function fixStore(d) {
        d = d && typeof d === 'object' ? d : emptyStore();
        if (!Array.isArray(d.chat)) d.chat = [];
        if (!d.letters || typeof d.letters !== 'object') d.letters = {};
        if (!d.memory || typeof d.memory !== 'object') d.memory = { summary: '', upto: '' };
        return d;
    }
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function rich(s) {                    // 이스케이프 + 링크
        s = String(s == null ? '' : s);
        var out = '', last = 0, m;
        URL_RE.lastIndex = 0;
        while ((m = URL_RE.exec(s))) {
            var u = m[0].replace(/[)\].,!?…~:;]+$/, '');
            if (!u) continue;
            out += esc(s.slice(last, m.index)) + '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(u) + '</a>';
            last = m.index + u.length;
            URL_RE.lastIndex = last;
        }
        return out + esc(s.slice(last));
    }
    function stripOOC(s) { return String(s || '').replace(OOC_RE, ' ').replace(/[ \t]{2,}/g, ' ').trim(); }
    function clip(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; }
    function get(o, path) { return path.split('.').reduce(function (a, k) { return a == null ? undefined : a[k]; }, o); }
    function setPath(o, path, v) {
        var ks = path.split('.'), last = ks.pop();
        ks.forEach(function (k) { if (!o[k] || typeof o[k] !== 'object') o[k] = {}; o = o[k]; });
        o[last] = v;
    }
    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

    // 시각 (ai.py 와 같은 글자 모양)
    function stamp(d) {
        d = d || new Date();
        var p = function (n) { return String(Math.abs(n)).padStart(2, '0'); }, o = -d.getTimezoneOffset();
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
            + (o >= 0 ? '+' : '-') + p(Math.trunc(o / 60)) + ':' + p(o % 60);
    }
    function uid(pre) { return pre + Date.now().toString(16) + Math.random().toString(16).slice(2, 6); }
    function ymd(d) { return stamp(d).slice(0, 10); }
    function letterDay() { return ymd(new Date(Date.now() - 5 * 3600 * 1000)); }   // 새벽 5시 전은 어제
    function hm(at) {
        var h = +String(at).slice(11, 13), m = String(at).slice(14, 16);
        if (isNaN(h)) return '';
        return (h < 12 ? '오전 ' : '오후 ') + ((h % 12) || 12) + ':' + m;
    }
    function dayLabel(day) {
        var y = +day.slice(0, 4), mo = +day.slice(5, 7), d = +day.slice(8, 10);
        if (!y || !mo || !d) return day;
        return y + '년 ' + mo + '월 ' + d + '일 ' + WEEK[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()] + '요일';
    }
    function shortDate(at) { return String(at).slice(0, 10).replace(/-/g, '.') + ' ' + hm(at); }
    function aiName() { return cfg.ai_name || 'AI'; }
    function userName() { return cfg.user_name || '나'; }

    // ---------------------------------------------------------------- 토스트 · 시트 · 모달
    var toastTimer = null;
    function toast(msg, ms) {
        var t = $('#toast');
        t.textContent = msg;
        t.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { t.classList.remove('show'); }, ms || 2000);
    }
    var layerClose = null;
    function openLayer(html, center) {
        var L = $('#layer');
        L.innerHTML = html;
        L.className = 'layer' + (center ? ' center' : '');
        return new Promise(function (resolve) {
            function close(v) {
                L.className = 'layer hidden'; L.innerHTML = '';
                L.removeEventListener('click', onBg);
                layerClose = null;
                resolve(v);
            }
            function onBg(e) { if (e.target === L) close(null); }
            L.addEventListener('click', onBg);
            layerClose = close;
        });
    }
    function closeLayer(v) { if (layerClose) layerClose(v); }
    function menu(items) {                 // items: [{k, label, danger}]
        var p = openLayer('<div class="sheet menu">' + items.map(function (it) {
            return '<button data-k="' + esc(it.k) + '"' + (it.danger ? ' class="danger"' : '') + '>' + esc(it.label) + '</button>';
        }).join('') + '<button data-k="">취소</button></div>');
        $$('#layer .menu button').forEach(function (b) { b.onclick = function () { closeLayer(b.dataset.k || null); }; });
        return p;
    }
    function confirmBox(msg, ok, danger) {
        var p = openLayer('<div class="dialog"><p>' + esc(msg) + '</p><div class="actions"><button data-v="0">취소</button>'
            + '<button data-v="1" class="' + (danger ? 'danger' : 'primary') + '">' + esc(ok || '확인') + '</button></div></div>', true);
        $$('#layer .dialog button').forEach(function (b) { b.onclick = function () { closeLayer(b.dataset.v === '1'); }; });
        return p.then(function (v) { return !!v; });
    }
    function editBox(title, value) {
        var p = openLayer('<div class="dialog"><p>' + esc(title) + '</p><textarea id="edit-text"></textarea>'
            + '<div class="actions"><button data-v="0">취소</button><button data-v="1" class="primary">저장</button></div></div>', true);
        var ta = $('#edit-text');
        ta.value = value || '';
        setTimeout(function () { ta.focus(); }, 50);
        $$('#layer .dialog button').forEach(function (b) {
            b.onclick = function () { closeLayer(b.dataset.v === '1' ? ta.value : null); };
        });
        return p;
    }
    function copyText(s) {
        var done = function () { toast('복사했어요'); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(s).then(done, function () { fallbackCopy(s); done(); });
        } else { fallbackCopy(s); done(); }
    }
    function fallbackCopy(s) {
        var ta = document.createElement('textarea');
        ta.value = s; ta.setAttribute('readonly', ''); ta.className = 'offscreen';
        document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); } catch (e) { /* 조용히 */ }
        document.body.removeChild(ta);
    }

    // ---------------------------------------------------------------- 에러
    function errMsg(e) {
        if (!e) return '문제가 생겼어요.';
        if (e.code === 'notoken') return 'GitHub 토큰을 먼저 넣어 주세요.';
        if (e.code === 'nokey') return '이 기기에 열쇠가 없어요. 열쇠를 넣어 주세요.';
        if (e.code === 'badkey') return '열쇠가 맞지 않아요.';
        if (e.status === 401 || e.status === 403 || e.status === 404) return '토큰 권한(Contents·Actions 읽기/쓰기)을 확인해 주세요.';
        if (e.name === 'TypeError') return '인터넷 연결을 확인해 주세요.';
        return e.message || '문제가 생겼어요.';
    }
    function handleErr(e) {
        toast(errMsg(e), 3000);
        if (e && (e.code === 'notoken' || e.code === 'nokey' || e.code === 'badkey')) showSetup();
    }

    // ---------------------------------------------------------------- 프사
    var avatarURL = '';
    function avatarHTML() {
        return avatarURL ? '<img src="' + esc(avatarURL) + '" alt="">' : esc((aiName() || 'A').slice(0, 1));
    }
    async function loadAvatar() {
        avatarURL = '';
        if (cfg.ai_photo) {
            try { avatarURL = await Core.imageURL(cfg.ai_photo); } catch (e) { avatarURL = ''; }
        }
        paintAvatars();
    }
    function paintAvatars() {
        $('#chat-avatar').innerHTML = avatarHTML();
        $('#chat-name').textContent = aiName();
        var b = $('#ai-photo-btn');
        if (pendingPhoto) b.innerHTML = '<img src="' + esc(pendingPhoto.url) + '" alt="">';
        else b.innerHTML = avatarHTML();
        $$('#msgs .avatar').forEach(function (el) { el.innerHTML = avatarHTML(); });
    }

    // ================================================================ 채팅
    var shown = 200, running = false, again = false, failed = false;
    var kickTimer = null, kickSeq = 0, inflight = new Set(), localPending = {};

    function setStore(d) {
        d = fixStore(d);
        Object.keys(localPending).forEach(function (id) {
            if (!d.chat.some(function (x) { return x.id === id; })) d.chat.push(localPending[id]);
        });
        d.chat.sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
        store = d;
    }
    function findMsg(id) { return store.chat.find(function (x) { return x.id === id; }); }
    function oocOnly(r) { return r.from === 'me' && !r.img && !stripOOC(r.text); }

    function nearBottom() { var m = $('#msgs'); return m.scrollHeight - m.scrollTop - m.clientHeight < 120; }
    function toBottom() { var m = $('#msgs'); m.scrollTop = m.scrollHeight; }

    function renderChat(stick) {
        var box = $('#msgs');
        var wasBottom = stick === true || (stick !== 'keep-top' && stick !== false && nearBottom());
        var list = store.chat, start = Math.max(0, list.length - shown), h = '';
        var answered = store.answered_upto || '';
        var lastMe = null;
        for (var j = list.length - 1; j >= 0; j--) {
            if (list[j].from === 'me' && !oocOnly(list[j])) { lastMe = list[j]; break; }
        }
        var showRetry = failed && !running && lastMe && lastMe.at > answered;
        if (start > 0) h += '<div class="more">위로 올리면 이전 대화가 더 보여요</div>';
        if (!list.length) h += '<div class="day"><span>첫 메시지를 보내 보세요</span></div>';
        for (var i = start; i < list.length; i++) {
            var r = list[i], p = list[i - 1], n = list[i + 1];
            var day = String(r.at).slice(0, 10), mine = r.from === 'me';
            if (!p || String(p.at).slice(0, 10) !== day) h += '<div class="day"><span>' + esc(dayLabel(day)) + '</span></div>';
            if (oocOnly(r)) {
                h += '<div class="row me"><span class="ooc-chip msg" data-id="' + esc(r.id) + '">OOC</span></div>';
                continue;
            }
            var text = stripOOC(r.text);
            var pv = p && !oocOnly(p) ? p : null;
            var first = !pv || pv.from !== r.from || String(pv.at).slice(0, 10) !== day;
            var nv = n && !oocOnly(n) ? n : null;
            var showTime = !(nv && nv.from === r.from && String(nv.at).slice(0, 16) === String(r.at).slice(0, 16));
            var body;
            if (r.img) {
                body = '<div class="pic ' + (r.land ? 'land' : 'port') + '"><img data-src="' + esc(r.img) + '" alt="보낸 사진"></div>';
                if (text) body += '<div class="bubble">' + rich(text) + '</div>';
            } else if (!mine && PHOTO_RE.test(text)) {
                body = '<div class="pic card port"><span class="cam">📷</span><span class="cap">' + esc(text.match(PHOTO_RE)[1]) + '</span></div>';
            } else {
                body = '<div class="bubble">' + rich(text) + '</div>';
            }
            if (r.fav) body += '<span class="fav">♥</span>';
            var meta = '<div class="meta">' + (showRetry && r === lastMe ? '<button class="retry" aria-label="다시 요청">↻</button>' : '')
                + (showTime ? '<span class="time">' + esc(hm(r.at)) + '</span>' : '') + '</div>';
            h += '<div class="row ' + (mine ? 'me' : 'ai') + (first ? ' first' : '') + '">';
            if (!mine) h += '<div class="av-slot">' + (first ? '<span class="avatar">' + avatarHTML() + '</span>' : '') + '</div>';
            h += '<div class="col">' + (!mine && first ? '<div class="name">' + esc(aiName()) + '</div>' : '')
                + '<div class="line"><div class="msg" data-id="' + esc(r.id) + '">' + body + '</div>' + meta + '</div></div></div>';
        }
        if (running) {
            h += '<div class="row ai first"><div class="av-slot"><span class="avatar">' + avatarHTML() + '</span></div>'
                + '<div class="col"><div class="name">' + esc(aiName()) + '</div><div class="typing"><i></i><i></i><i></i></div></div></div>';
        }
        var prevH = box.scrollHeight, prevTop = box.scrollTop;
        box.innerHTML = h;
        loadImages(box);
        if (wasBottom) toBottom();
        else if (stick === 'keep-top') box.scrollTop = box.scrollHeight - prevH + prevTop;
    }
    function loadImages(root) {
        $$('img[data-src]', root).forEach(function (img) {
            var p = img.getAttribute('data-src');
            Core.imageURL(p).then(function (u) {
                if (u) { img.src = u; if (nearBottom()) toBottom(); }
            }).catch(function () { /* 사진을 못 읽어도 대화는 계속 */ });
        });
    }

    // 보내기
    function track(pr) { inflight.add(pr); pr.then(function () { inflight.delete(pr); }, function () { inflight.delete(pr); }); return pr; }

    async function sendMessage(m, restoreText) {
        localPending[m.id] = m;
        store.chat.push(m);
        renderChat(true);
        var job = track(Core.modifyJSON(CHAT, emptyStore(), function (d) {
            fixStore(d);
            if (!d.chat.some(function (x) { return x.id === m.id; })) d.chat.push(m);
        }, '메시지'));
        try {
            var next = await job;
            delete localPending[m.id];
            setStore(next);
        } catch (e) {
            delete localPending[m.id];
            store.chat = store.chat.filter(function (x) { return x.id !== m.id; });
            renderChat();
            if (restoreText != null) { var inp = $('#input'); inp.value = restoreText + (inp.value ? '\n' + inp.value : ''); grow(inp); }
            handleErr(e);
            return false;
        }
        renderChat();
        if (oocOnly(m)) { toast('다음 답부터 반영돼요'); return true; }
        schedule();
        return true;
    }
    function sendText() {
        var inp = $('#input'), text = inp.value.replace(/\s+$/, '');
        if (!text.trim()) return;
        inp.value = ''; grow(inp);
        sendMessage({ id: uid('m'), from: 'me', text: text, at: stamp() }, text);
    }
    async function sendPhoto(file) {
        if (!file) return;
        toast('사진 올리는 중…', 4000);
        var up;
        try { up = await track(Core.uploadImage(file, 'chat')); }
        catch (e) { handleErr(e); return; }
        sendMessage({ id: uid('m'), from: 'me', text: '', img: up.path, land: !!up.land, at: stamp() }, null);
    }
    function schedule() {                  // 마지막으로 보낸 뒤 4초
        clearTimeout(kickTimer);
        var seq = ++kickSeq;
        kickTimer = setTimeout(function () { kick(seq); }, 4000);
    }
    async function kick(seq) {
        await Promise.allSettled(Array.from(inflight));
        if (seq !== kickSeq) return;      // 그 사이 또 보냈으면 다음 타이머가 처리
        runChat();
    }
    async function runChat() {
        if (running) { again = true; return; }
        running = true; failed = false;
        renderChat(true);
        var old = store.updated_at, aiBefore = countAI(), res;
        try { res = await Core.runAI('chat'); }
        catch (e) { res = 'error'; handleErr(e); }
        if (res === 'success') {
            try { setStore(await Core.reloadUntilChanged(CHAT, emptyStore(), old)); }
            catch (e) { handleErr(e); }
            if (countAI() === aiBefore && !again) toast('답장이 오지 않았어요. 오늘 답장 한도에 닿았는지 확인해 주세요.', 3000);
        } else {
            failed = true;
            if (res !== 'error') toast('답장을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 3500);
        }
        running = false;
        renderChat(true);
        if (tab === 'settings') fillMemory();
        if (again) { again = false; runChat(); }
    }
    function countAI() { return store.chat.filter(function (x) { return x.from === 'ai'; }).length; }

    async function reloadChat(quiet) {
        try {
            var r = await Core.readJSON(CHAT, emptyStore());
            setStore(r.data);
            renderChat();
            if (tab === 'letters') renderLetters();
            if (tab === 'settings') fillMemory();
            if (!quiet) toast('새로 고쳤어요');
        } catch (e) { handleErr(e); }
    }

    // 말풍선 고치기 (그 id 만)
    async function changeMsg(id, fn, msg) {
        var r = findMsg(id);
        if (r) fn(r);
        renderChat();
        try {
            setStore(await track(Core.modifyJSON(CHAT, emptyStore(), function (d) {
                fixStore(d);
                d.chat.forEach(function (x) { if (x.id === id) fn(x); });
            }, msg)));
            renderChat();
        } catch (e) { handleErr(e); reloadChat(true); }
    }
    async function deleteMsg(id) {
        if (!(await confirmBox('이 말풍선을 지울까요?', '삭제', true))) return;
        store.chat = store.chat.filter(function (x) { return x.id !== id; });
        renderChat();
        try {
            setStore(await track(Core.modifyJSON(CHAT, emptyStore(), function (d) {
                fixStore(d);
                d.chat = d.chat.filter(function (x) { return x.id !== id; });
            }, '삭제')));
            renderChat();
        } catch (e) { handleErr(e); reloadChat(true); }
    }
    async function msgMenu(id) {
        var r = findMsg(id);
        if (!r) return;
        var k = await menu([
            { k: 'fav', label: r.fav ? '♡ 하트 빼기' : '♥ 하트' },
            { k: 'edit', label: '수정' },
            { k: 'copy', label: '복사' },
            { k: 'del', label: '삭제', danger: true }
        ]);
        if (k === 'fav') changeMsg(id, function (x) { if (x.fav) delete x.fav; else x.fav = true; }, '하트');
        else if (k === 'edit') editMsg(id);
        else if (k === 'copy') copyText(stripOOC(r.text) || r.text || '');
        else if (k === 'del') deleteMsg(id);
    }
    async function editMsg(id) {
        var r = findMsg(id);
        if (!r) return;
        var v = await editBox('말풍선 수정', r.text || '');
        if (v == null || v === r.text) return;
        changeMsg(id, function (x) { x.text = v; }, '수정');
    }

    // 꾹 누르기 (폰 500ms · PC 오른쪽 클릭)
    function longPress(root, selector, onLong) {
        var t = null, sx = 0, sy = 0, fired = false, lastAt = 0;
        function fire(el) {
            if (Date.now() - lastAt < 700) return;
            lastAt = Date.now();
            if (navigator.vibrate) { try { navigator.vibrate(10); } catch (e) { /* 무시 */ } }
            onLong(el);
        }
        root.addEventListener('pointerdown', function (e) {
            var el = e.target.closest(selector);
            if (!el || e.button > 0) return;
            fired = false; sx = e.clientX; sy = e.clientY;
            clearTimeout(t);
            t = setTimeout(function () { fired = true; fire(el); }, 500);
        });
        root.addEventListener('pointermove', function (e) {
            if (t && (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10)) { clearTimeout(t); t = null; }
        });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
            root.addEventListener(ev, function () { clearTimeout(t); t = null; });
        });
        root.addEventListener('contextmenu', function (e) {
            var el = e.target.closest(selector);
            if (!el) return;
            e.preventDefault();
            clearTimeout(t); t = null;
            fire(el);
        });
        root.addEventListener('click', function (e) {
            if (fired) { e.preventDefault(); e.stopPropagation(); fired = false; }
        }, true);
    }

    // 하트 모아 보기 · 검색
    function hitHTML(r) {
        return '<button class="hit" data-id="' + esc(r.id) + '"><small>' + esc(shortDate(r.at)) + ' · '
            + esc(r.from === 'ai' ? aiName() : userName()) + '</small><span>'
            + esc(r.img ? '(사진)' : clip(stripOOC(r.text) || r.text, 80)) + '</span></button>';
    }
    function bindHits() {
        $$('#layer .hit').forEach(function (b) { b.onclick = function () { closeLayer(null); jumpTo(b.dataset.id); }; });
    }
    function showFavs() {
        var favs = store.chat.filter(function (x) { return x.fav; }).slice().reverse();
        openLayer('<div class="sheet"><div class="sheet-head"><h3>♥ 하트 모아 보기</h3><button class="icon" id="sheet-x">✕</button></div>'
            + '<div class="sheet-body">' + (favs.length ? favs.map(hitHTML).join('') : '<p class="empty">하트한 말풍선이 없어요.<br>말풍선을 꾹 눌러 하트를 눌러 보세요.</p>') + '</div></div>');
        $('#sheet-x').onclick = function () { closeLayer(null); };
        bindHits();
    }
    function showSearch() {
        openLayer('<div class="sheet"><div class="sheet-head"><input id="q" type="search" placeholder="대화 검색" autocomplete="off"><button class="icon" id="sheet-x">✕</button></div>'
            + '<div class="sheet-body" id="q-res"></div></div>');
        var q = $('#q');
        $('#sheet-x').onclick = function () { closeLayer(null); };
        q.addEventListener('input', function () {
            var s = q.value.trim().toLowerCase(), res = $('#q-res');
            if (!s) { res.innerHTML = ''; return; }
            var hits = store.chat.filter(function (x) { return stripOOC(x.text).toLowerCase().indexOf(s) >= 0; }).slice().reverse().slice(0, 200);
            res.innerHTML = hits.length ? hits.map(hitHTML).join('') : '<p class="empty">찾는 말이 없어요.</p>';
            bindHits();
        });
        setTimeout(function () { q.focus(); }, 50);
    }
    function jumpTo(id) {
        var idx = store.chat.findIndex(function (x) { return x.id === id; });
        if (idx < 0) return;
        if (store.chat.length - idx > shown) shown = store.chat.length - idx + 20;
        renderChat(false);
        var el = $('#msgs .msg[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
        if (!el) return;
        var row = el.closest('.row');
        row.scrollIntoView({ block: 'center' });
        row.classList.add('flash');
        setTimeout(function () { row.classList.remove('flash'); }, 1700);
    }
    function viewImage(src) {
        if (!src) return;
        var v = document.createElement('div');
        v.className = 'viewer';
        var img = document.createElement('img');
        img.src = src; img.alt = '';
        v.appendChild(img);
        v.onclick = function () { document.body.removeChild(v); };
        document.body.appendChild(v);
    }

    function bindChat() {
        var msgs = $('#msgs'), inp = $('#input');
        $('#btn-send').addEventListener('click', function () { sendText(); inp.focus(); });
        inp.addEventListener('keydown', function (e) {
            if (IS_PC && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendText(); }
        });
        inp.addEventListener('input', function () { grow(inp); });
        inp.addEventListener('focus', function () { if (!IS_PC) $('#main').classList.add('typing-mode'); setTimeout(toBottom, 250); });
        inp.addEventListener('blur', function () { $('#main').classList.remove('typing-mode'); });
        $('#btn-photo').addEventListener('click', function () { $('#photo-file').click(); });
        $('#photo-file').addEventListener('change', function (e) { var f = e.target.files[0]; e.target.value = ''; sendPhoto(f); });
        $('#btn-search').addEventListener('click', showSearch);
        $('#btn-favs').addEventListener('click', showFavs);
        $('#btn-reload').addEventListener('click', function () { reloadChat(false); });
        longPress(msgs, '.msg', function (el) { msgMenu(el.dataset.id); });
        var lastTap = { id: '', at: 0 };
        msgs.addEventListener('click', function (e) {
            if (e.target.closest('.retry')) { runChat(); return; }
            var chip = e.target.closest('.ooc-chip');
            if (chip) {                    // OOC 칩: 두 번 누르면 원문 수정
                var now = Date.now();
                if (lastTap.id === chip.dataset.id && now - lastTap.at < 400) { lastTap.id = ''; editMsg(chip.dataset.id); }
                else { lastTap = { id: chip.dataset.id, at: now }; toast('두 번 누르면 OOC 내용을 볼 수 있어요', 1500); }
                return;
            }
            var img = e.target.closest('.pic img');
            if (img && img.src) viewImage(img.src);
        });
        msgs.addEventListener('scroll', function () {
            if (msgs.scrollTop < 40 && store.chat.length > shown) { shown += 200; renderChat('keep-top'); }
        });
    }
    function grow(ta) {
        ta.style.height = 'auto';
        if (!ta.scrollHeight) { ta.style.height = ''; return; }     // 숨겨진 탭에서는 나중에 다시
        ta.style.height = Math.min(ta.scrollHeight + 2, ta.classList.contains('grow') ? 600 : 130) + 'px';
    }

    // ================================================================ 편지
    var letterOpen = null, letterBusy = {};

    function aiReplies(L) { return (L.replies || []).filter(function (r) { return r.from === 'ai'; }).length; }
    function renderLetters() {
        $('#letter-back').classList.toggle('hidden', !letterOpen);
        if (letterOpen && store.letters[letterOpen]) return renderLetterView(letterOpen);
        letterOpen = null;
        $('#letter-back').classList.add('hidden');
        $('#letters-title').textContent = '편지';
        var today = letterDay(), keys = Object.keys(store.letters).sort().reverse(), h = '';
        if (letterBusy[today] === 'letter') h += '<div class="writing">편지 쓰는 중… (1~2분 걸려요)</div>';
        else if (!store.letters[today]) h += '<button class="primary wide" id="get-letter">✉️ 오늘 편지 받기</button>';
        if (!keys.length) h += '<p class="empty">아직 받은 편지가 없어요.</p>';
        keys.forEach(function (k) {
            var L = store.letters[k] || {}, n = (L.replies || []).length;
            h += '<button class="letter-item" data-date="' + esc(k) + '"><span class="ld">' + esc(dayLabel(k)) + '</span>'
                + '<span class="lp">' + esc(clip(L.body, 70)) + '</span>'
                + (letterBusy[k] ? '<span class="lc">' + (letterBusy[k] === 'reply' ? '답글 쓰는 중…' : '다시 쓰는 중…') + '</span>'
                    : n ? '<span class="lc">답장 ' + n + '개</span>' : '') + '</button>';
        });
        var box = $('#letters-body');
        box.innerHTML = h;
        var g = $('#get-letter');
        if (g) g.onclick = function () { writeLetter(today, false); };
    }
    function renderLetterView(date) {
        var L = store.letters[date];
        $('#letters-title').textContent = dayLabel(date);
        $('#letter-back').classList.remove('hidden');
        var reps = L.replies || [], h = '';
        h += '<div class="paper" id="paper"><span class="pdate">' + esc(dayLabel(date)) + '</span>' + rich(L.body) + '</div>';
        h += '<div class="thread">' + reps.map(function (r) {
            return '<div class="reply ' + (r.from === 'me' ? 'me' : 'ai') + '">' + rich(r.text) + '<small>' + esc(hm(r.at)) + '</small></div>';
        }).join('') + '</div>';
        if (letterBusy[date] === 'reply') h += '<div class="note">답글 쓰는 중…</div>';
        else if (letterBusy[date] === 'letter') h += '<div class="note">편지 다시 쓰는 중…</div>';
        else if (aiReplies(L) >= (+cfg.max_letter_replies || DEF.max_letter_replies)) h += '<div class="note">이 편지에는 더 답글이 달리지 않아요.</div>';
        else h += '<div class="reply-box"><textarea id="reply-text" rows="1" placeholder="편지에 답장 쓰기"></textarea><button class="primary" id="reply-send">보내기</button></div>';
        var box = $('#letters-body');
        box.innerHTML = h;
        var ta = $('#reply-text');
        if (ta) {
            ta.addEventListener('input', function () { grow(ta); });
            $('#reply-send').onclick = function () { sendLetterReply(date, ta.value); };
        }
    }
    async function writeLetter(date, force) {
        if (letterBusy[date]) return;
        letterBusy[date] = 'letter';
        renderLetters();
        var old = store.updated_at, res;
        try { res = await Core.runAI('letter', force ? { date: date, force: 'true' } : {}); }
        catch (e) { res = 'error'; handleErr(e); }
        if (res === 'success') {
            try { setStore(await Core.reloadUntilChanged(CHAT, emptyStore(), old)); } catch (e) { handleErr(e); }
        } else if (res !== 'error') toast('편지를 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 3500);
        delete letterBusy[date];
        renderLetters();
    }
    async function sendLetterReply(date, text) {
        text = String(text || '').replace(/\s+$/, '');
        if (!text.trim() || letterBusy[date]) return;
        var item = { id: uid('r'), from: 'me', text: text, at: stamp() };
        var L = store.letters[date];
        L.replies = (L.replies || []).concat([item]);
        letterBusy[date] = 'reply';
        renderLetters();
        try {
            setStore(await track(Core.modifyJSON(CHAT, emptyStore(), function (d) {
                fixStore(d);
                var x = d.letters[date];
                if (!x) return;
                x.replies = x.replies || [];
                if (!x.replies.some(function (r) { return r.id === item.id; })) x.replies.push(item);
            }, '편지 답장')));
        } catch (e) {
            delete letterBusy[date];
            L.replies = L.replies.filter(function (r) { return r.id !== item.id; });
            renderLetters();
            var ta = $('#reply-text'); if (ta) ta.value = text;
            handleErr(e);
            return;
        }
        var old = store.updated_at, res;
        try { res = await Core.runAI('reply', { date: date }); }
        catch (e) { res = 'error'; handleErr(e); }
        if (res === 'success') {
            try { setStore(await Core.reloadUntilChanged(CHAT, emptyStore(), old)); } catch (e) { handleErr(e); }
        } else if (res !== 'error') toast('답글을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 3500);
        delete letterBusy[date];
        renderLetters();
    }
    async function letterMenu(date) {
        var L = store.letters[date];
        if (!L) return;
        var k = await menu([{ k: 'redo', label: '다시 쓰기' }, { k: 'copy', label: '복사' }, { k: 'del', label: '삭제', danger: true }]);
        if (k === 'redo') {
            if (await confirmBox(dayLabel(date) + ' 편지를 새로 다시 쓸까요?\n지금 편지와 답장은 사라져요.', '다시 쓰기')) writeLetter(date, true);
        } else if (k === 'copy') copyText(L.body || '');
        else if (k === 'del') {
            if (!(await confirmBox(dayLabel(date) + ' 편지를 지울까요?', '삭제', true))) return;
            delete store.letters[date];
            letterOpen = null;
            renderLetters();
            try {
                setStore(await track(Core.modifyJSON(CHAT, emptyStore(), function (d) { fixStore(d); delete d.letters[date]; }, '편지 삭제')));
            } catch (e) { handleErr(e); reloadChat(true); }
            renderLetters();
        }
    }
    function bindLetters() {
        var box = $('#letters-body');
        box.addEventListener('click', function (e) {
            var it = e.target.closest('.letter-item');
            if (it) { letterOpen = it.dataset.date; renderLetters(); box.scrollTop = 0; }
        });
        longPress(box, '.letter-item, #paper', function (el) {
            letterMenu(el.dataset.date || letterOpen);
        });
        $('#letter-back').onclick = function () { letterOpen = null; renderLetters(); };
    }

    // ================================================================ 설정
    var orig = {}, pendingPhoto = null;

    function fieldVal(el) {
        var t = el.dataset.type;
        if (t === 'bool') return !!el.checked;
        if (t === 'lines') return el.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
        if (t === 'num') { if (el.value === '') return ''; var n = Number(el.value); return isNaN(n) ? '' : n; }
        return el.value;
    }
    function fillSettings() {
        $$('#settings [data-k]').forEach(function (el) {
            var k = el.dataset.k, v = get(cfg, k), t = el.dataset.type;
            if (v === undefined || v === null || v === '') v = get(DEF, k);
            if (t === 'bool') el.checked = !!v;
            else if (t === 'lines') el.value = Array.isArray(v) ? v.join('\n') : (v || '');
            else el.value = v == null ? '' : v;
            if (PH[k]) el.placeholder = PH[k];
            orig[k] = JSON.stringify(fieldVal(el));
            if (el.tagName === 'TEXTAREA') { grow(el); count(el); }
        });
        pendingPhoto = null;
        paintAvatars();
        dirty();
        fillMemory();
        fillDevice();
    }
    function count(el) {
        var c = el.parentNode.querySelector('.count');
        if (c) c.textContent = el.value.length.toLocaleString() + '자';
    }
    function changedKeys() {
        return $$('#settings [data-k]').filter(function (el) { return JSON.stringify(fieldVal(el)) !== orig[el.dataset.k]; });
    }
    function dirty() {
        var any = changedKeys().length > 0 || !!pendingPhoto;
        $('#savebar').classList.toggle('hidden', !any);
        return any;
    }
    async function saveSettings() {
        var els = changedKeys(), photo = pendingPhoto;
        if (!els.length && !photo) return;
        var btn = $('#cfg-save');
        btn.disabled = true;
        try {
            var next = await track(Core.modifyJSON(CONFIG, {}, function (d) {
                d = d && typeof d === 'object' ? d : {};
                if (!d.timezone) d.timezone = 'Asia/Seoul';
                els.forEach(function (el) { setPath(d, el.dataset.k, fieldVal(el)); });
                if (photo) d.ai_photo = photo.path;
                return d;
            }, '설정'));
            cfg = next || {};
            fillSettings();
            loadAvatar();
            renderChat();
            toast('저장했어요');
        } catch (e) { handleErr(e); }
        btn.disabled = false;
    }
    async function pickAIPhoto(file) {
        if (!file) return;
        toast('사진 올리는 중…', 4000);
        try {
            pendingPhoto = await track(Core.uploadImage(file, 'profile'));
            paintAvatars();
            dirty();
            toast('아래 저장을 눌러야 바뀌어요');
        } catch (e) { handleErr(e); }
    }

    // 기억
    function fillMemory() {
        var m = store.memory || {}, ta = $('#memory');
        if (document.activeElement !== ta) { ta.value = m.summary || ''; grow(ta); }
        var upto = m.upto || '', n = store.chat.filter(function (r) { return r.at > upto && !oocOnly(r); }).length;
        var every = +cfg.memory_every || DEF.memory_every;
        $('#memory-next').textContent = '다음 정리까지 메시지 ' + Math.max(0, every - n) + '개' + (m.edited ? ' · 직접 고친 기억' : '');
        var log = (store.memory_log || []).slice().reverse();
        $('#memory-log').innerHTML = log.length ? log.map(function (x) {
            return '<div class="logitem"><small>' + esc(shortDate(x.at || x.upto || '')) + '</small><div>' + esc(x.summary) + '</div></div>';
        }).join('') : '<p class="hint">아직 없어요.</p>';
    }
    async function saveMemory() {
        var v = $('#memory').value;
        try {
            setStore(await track(Core.modifyJSON(CHAT, emptyStore(), function (d) {
                fixStore(d);
                d.memory = Object.assign({}, d.memory, { summary: v, edited: true, at: stamp() });
            }, '기억 수정')));
            fillMemory();
            toast('기억을 저장했어요');
        } catch (e) { handleErr(e); }
    }
    var memBusy = false;
    async function redoMemory() {
        if (memBusy) return;
        memBusy = true;
        var b = $('#memory-redo');
        b.disabled = true; b.textContent = '정리하는 중…';
        var old = store.updated_at, res;
        try { res = await Core.runAI('memory'); } catch (e) { res = 'error'; handleErr(e); }
        if (res === 'success') {
            try { setStore(await Core.reloadUntilChanged(CHAT, emptyStore(), old)); toast('기억을 다시 정리했어요'); } catch (e) { handleErr(e); }
        } else if (res !== 'error') toast('정리를 못 했어요. GitHub → Actions → ai 기록을 확인해 주세요', 3500);
        b.disabled = false; b.textContent = '지금 다시 정리';
        memBusy = false;
        fillMemory();
    }

    // 보관함
    async function loadArchive() {
        var box = $('#archive-list');
        box.innerHTML = '<span class="hint">불러오는 중…</span>';
        try {
            var res = await Core.api('/contents/data/archive?ref=main', { raw: true });
            if (res.status === 404) { box.innerHTML = '<span class="hint">아직 보관된 달이 없어요.</span>'; return; }
            if (!res.ok) throw Object.assign(new Error('GitHub ' + res.status), { status: res.status });
            var files = (await res.json()) || [];
            var months = files.map(function (f) { var m = /^chat-(\d{4}-\d{2})\.json$/.exec(f.name || ''); return m && m[1]; })
                .filter(Boolean).sort().reverse();
            box.innerHTML = months.length ? months.map(function (m) {
                return '<button data-m="' + esc(m) + '">' + esc(m.replace('-', '년 ') + '월') + '</button>';
            }).join('') : '<span class="hint">아직 보관된 달이 없어요.</span>';
            $$('button[data-m]', box).forEach(function (b) { b.onclick = function () { openMonth(b.dataset.m); }; });
        } catch (e) { box.innerHTML = ''; handleErr(e); }
    }
    async function openMonth(m) {
        toast('불러오는 중…');
        try {
            var r = await Core.readJSON('data/archive/chat-' + m + '.json', { chat: [] });
            var rows = (r.data && r.data.chat) || [];
            openLayer('<div class="sheet"><div class="sheet-head"><h3>' + esc(m.replace('-', '년 ') + '월') + ' 대화 (읽기 전용)</h3><button class="icon" id="sheet-x">✕</button></div>'
                + '<div class="sheet-body">' + (rows.length ? rows.map(function (x) {
                    return '<div class="arch-row"><small>' + esc(shortDate(x.at)) + '</small><strong>' + esc(x.from === 'ai' ? aiName() : userName()) + '</strong>'
                        + '<div>' + esc(x.img ? '(사진)' : (stripOOC(x.text) || (x.text ? 'OOC' : ''))) + '</div></div>';
                }).join('') : '<p class="empty">비어 있어요.</p>') + '</div></div>');
            $('#sheet-x').onclick = function () { closeLayer(null); };
        } catch (e) { handleErr(e); }
    }

    // 이 기기
    var keyShown = false;
    function fillDevice() {
        $('#repo-name').textContent = Core.repo();
        $('#actions-link').href = 'https://github.com/' + Core.repo() + '/actions';
        keyShown = false;
        $('#key-view').textContent = '••••••••••••';
        $('#key-show').textContent = '보기';
    }
    async function changeToken() {
        var inp = $('#token-new'), v = inp.value.trim(), old = Core.token();
        if (!v) { toast('새 토큰을 먼저 입력해 주세요'); return; }
        Core.token(v);
        try { await Core.api(''); inp.value = ''; toast('토큰을 바꿨어요'); }
        catch (e) { Core.token(old); toast(errMsg(e), 3000); }
    }
    async function clearToken() {
        if (!(await confirmBox('이 기기에서 GitHub 토큰을 지울까요?\n다시 쓰려면 토큰을 새로 넣어야 해요.', '지우기', true))) return;
        Core.token('');
        showSetup();
    }
    async function changeKey() {
        var inp = $('#key-new'), v = inp.value.replace(/\s+/g, ''), old = Core.keyText();
        if (!v) { toast('새 열쇠를 먼저 입력해 주세요'); return; }
        if (!(await confirmBox('이 기기의 열쇠를 바꿀까요?\n저장소의 VAULT_KEY와 같은 열쇠여야 대화를 열 수 있어요.', '바꾸기'))) return;
        Core.keyText(v);
        try { await Core.readJSON(CONFIG, {}); inp.value = ''; toast('열쇠를 바꿨어요'); fillDevice(); start(false); }
        catch (e) { Core.keyText(old); toast(errMsg(e), 3000); }
    }

    function bindSettings() {
        var s = $('#settings');
        s.addEventListener('input', function (e) {
            var el = e.target;
            if (el.tagName === 'TEXTAREA') { grow(el); count(el); }
            if (el.dataset && el.dataset.k) dirty();
        });
        s.addEventListener('change', function (e) { if (e.target.dataset && e.target.dataset.k) dirty(); });
        $('#cfg-save').onclick = saveSettings;
        $('#cfg-revert').onclick = function () { fillSettings(); toast('되돌렸어요'); };
        $('#ai-photo-btn').onclick = function () { $('#ai-photo-file').click(); };
        $('#ai-photo-file').addEventListener('change', function (e) { var f = e.target.files[0]; e.target.value = ''; pickAIPhoto(f); });
        $('#memory-save').onclick = saveMemory;
        $('#memory-redo').onclick = redoMemory;
        $('#memory').addEventListener('input', function (e) { grow(e.target); });
        $('#archive-load').onclick = loadArchive;
        $('#token-change').onclick = changeToken;
        $('#token-clear').onclick = clearToken;
        $('#key-show').onclick = function () {
            keyShown = !keyShown;
            $('#key-view').textContent = keyShown ? (Core.keyText() || '(없음)') : '••••••••••••';
            $('#key-show').textContent = keyShown ? '가리기' : '보기';
        };
        $('#key-copy').onclick = function () { if (Core.keyText()) copyText(Core.keyText()); };
        $('#key-change').onclick = changeKey;
    }

    // ================================================================ 탭
    function showTab(name) {
        if (tab === 'settings' && name !== 'settings' && dirty()) toast('설정에 저장 안 한 내용이 있어요', 2500);
        tab = name;
        ['chat', 'letters', 'settings'].forEach(function (t) { $('#tab-' + t).classList.toggle('hidden', t !== name); });
        $$('#tabbar button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === name); });
        if (name === 'chat') renderChat(true);
        if (name === 'letters') renderLetters();
        if (name === 'settings') { fillMemory(); $$('#settings textarea').forEach(grow); }
    }

    // ================================================================ 설치 마법사
    function showSetup() {
        $('#main').classList.add('hidden');
        $('#setup').classList.remove('hidden');
        closeLayer(null);
        if (!Core.token()) setupToken();
        else setupKey();
    }
    function setupToken() {
        $('#setup-body').innerHTML =
            '<h1>babetalk 설치</h1><p class="step-no">1 / 2 · GitHub 토큰</p>'
            + '<p>이 기기에서 저장소(' + esc(Core.repo()) + ')를 읽고 쓰려면 GitHub 토큰이 필요해요.</p>'
            + '<ol><li>GitHub 프사 → Settings → Developer settings → Personal access tokens → <b>Fine-grained tokens</b> → Generate new token</li>'
            + '<li>Repository access: <b>Only select repositories</b> → 이 저장소만</li>'
            + '<li>Repository permissions: <b>Contents</b>·<b>Actions</b> 둘 다 Read and write</li>'
            + '<li>Generate → 나온 토큰을 복사해서 아래에 붙여 넣기</li></ol>'
            + '<input id="tok" type="password" placeholder="github_pat_..." autocomplete="off" autocapitalize="off" spellcheck="false">'
            + '<div class="err" id="tok-err"></div>'
            + '<div class="actions"><button class="primary" id="tok-ok">확인</button></div>'
            + '<p class="hint">토큰은 이 기기 브라우저에만 저장돼요. 다른 사람에게 보여 주거나 채팅에 붙여 넣지 마세요.</p>';
        $('#tok-ok').onclick = async function () {
            var v = $('#tok').value.trim(), err = $('#tok-err'), b = this;
            if (!v) { err.textContent = '토큰을 붙여 넣어 주세요.'; return; }
            b.disabled = true; err.textContent = '확인하는 중…';
            Core.token(v);
            try { await Core.api(''); setupKey(); }
            catch (e) {
                Core.token('');
                err.textContent = (e.status === 401 ? '토큰이 맞지 않아요. ' : '') + errMsg(e);
                b.disabled = false;
            }
        };
    }
    async function setupKey() {
        var box = $('#setup-body');
        box.innerHTML = '<h1>babetalk 설치</h1><p class="step-no">2 / 2 · 열쇠</p><p>저장소를 확인하는 중…</p>';
        var exists;
        try {
            var res = await Core.api('/contents/data/config.json?ref=main', { raw: true });
            if (res.status === 404) exists = false;
            else if (res.ok) exists = true;
            else throw Object.assign(new Error('GitHub ' + res.status), { status: res.status });
        } catch (e) {
            box.innerHTML = '<h1>babetalk 설치</h1><p class="err">' + esc(errMsg(e)) + '</p>'
                + '<div class="actions"><button id="re-tok">토큰 다시 넣기</button><button class="primary" id="re-try">다시 시도</button></div>';
            $('#re-tok').onclick = function () { Core.token(''); setupToken(); };
            $('#re-try').onclick = setupKey;
            return;
        }
        if (exists) {
            box.innerHTML = '<h1>babetalk 설치</h1><p class="step-no">2 / 2 · 열쇠 붙여 넣기</p>'
                + '<p>이미 쓰고 있는 앱이에요. 처음 만들 때 따로 보관해 둔 <b>열쇠</b>를 붙여 넣어 주세요.</p>'
                + '<input id="key-in" type="password" placeholder="열쇠" autocomplete="off" autocapitalize="off" spellcheck="false">'
                + '<div class="err" id="key-err"></div><div class="actions"><button class="primary" id="key-ok">확인</button></div>';
            $('#key-ok').onclick = async function () {
                var v = $('#key-in').value.replace(/\s+/g, ''), err = $('#key-err'), b = this;
                if (!v) { err.textContent = '열쇠를 붙여 넣어 주세요.'; return; }
                b.disabled = true; err.textContent = '확인하는 중…';
                Core.keyText(v);
                try { await Core.readJSON(CONFIG, {}); start(false); }
                catch (e) { Core.keyText(''); err.textContent = errMsg(e); b.disabled = false; }
            };
            return;
        }
        var k = Core.newKey();
        box.innerHTML = '<h1>babetalk 설치</h1><p class="step-no">2 / 2 · 새 열쇠 만들기</p>'
            + '<p>대화·설정·사진을 잠그는 열쇠를 새로 만들었어요.</p>'
            + '<code class="keybox" id="newkey">' + esc(k) + '</code>'
            + '<div class="actions"><button id="key-cp">열쇠 복사</button></div>'
            + '<h2>이 열쇠로 할 일 두 가지</h2>'
            + '<ol><li>저장소 <b>Settings → Secrets and variables → Actions → New repository secret</b><br>Name: <code>VAULT_KEY</code> · Secret: 이 열쇠 → Add secret</li>'
            + '<li>메모장 등 안전한 곳에 <b>따로 보관</b> (다른 기기에서 열 때도 필요해요)</li></ol>'
            + '<p class="warn">⚠️ 열쇠를 잃어버리면 대화를 다시 열 수 없어요. 그리고 다른 사람에게 보여 주거나 채팅에 붙여 넣지 마세요.</p>'
            + '<label class="switch"><input type="checkbox" id="key-done"><span>Secret에 넣고 따로 보관했어요</span></label>'
            + '<div class="actions"><button class="primary" id="key-next" disabled>완료</button></div>';
        $('#key-cp').onclick = function () { copyText(k); };
        $('#key-done').onchange = function () { $('#key-next').disabled = !this.checked; };
        $('#key-next').onclick = function () { Core.keyText(k); start(true); };
    }

    // ================================================================ 시작
    var started = false;
    async function start(firstTime) {
        $('#setup').classList.add('hidden');
        $('#main').classList.remove('hidden');
        if (!started) { bindChat(); bindLetters(); bindSettings(); bindTabs(); started = true; }
        $('#msgs').innerHTML = '<div class="day"><span>불러오는 중…</span></div>';
        try {
            var both = await Promise.all([Core.readJSON(CONFIG, {}), Core.readJSON(CHAT, emptyStore())]);
            cfg = both[0].data || {};
            setStore(both[1].data);
        } catch (e) { handleErr(e); return; }
        fillSettings();
        loadAvatar();
        renderChat(true);
        var hasModel = ((get(cfg, 'models.light') || []).length + (get(cfg, 'models.main') || []).length) > 0;
        if (firstTime || !cfg.ai_name || !hasModel) {
            showTab('settings');
            $('#settings').scrollTop = 0;
            toast('먼저 이름·프롬프트·모델을 채우고 저장해 주세요', 3500);
        } else showTab('chat');
    }
    function bindTabs() {
        $$('#tabbar button').forEach(function (b) { b.onclick = function () { showTab(b.dataset.tab); }; });
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible' && !$('#main').classList.contains('hidden') && !running && !inflight.size) reloadChat(true);
        });
    }

    // 키보드가 올라와도 입력창이 보이게 (iOS)
    function fitViewport() {
        var vv = window.visualViewport;
        if (!vv) return;
        var set = function () {
            document.documentElement.style.setProperty('--app-h', vv.height + 'px');
            window.scrollTo(0, 0);
        };
        vv.addEventListener('resize', set);
        vv.addEventListener('scroll', set);
        set();
    }

    fitViewport();
    if (!Core.token() || !Core.keyText()) showSetup();
    else start(false);
})();
