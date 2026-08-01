'use strict';

const API_ROOT = String(window.API_ROOT || '/music').replace(/\/$/, '');
const QR_LOGIN_SOURCE_LABELS = {
    netease: '网易云音乐',
    qq: 'QQ音乐',
    qq_wx: 'QQ微信',
    kugou: '酷狗音乐',
    soda: '汽水音乐',
    bilibili: 'Bilibili'
};
const QR_LOGIN_COOKIE_SOURCES = {
    qq_wx: 'qq'
};
const QR_LOGIN_POLL_INTERVAL_MS = {
    soda: 2000
};
const RESULT_VALIDATION_CONCURRENCY = 4;

let qrLoginState = {
    source: '',
    key: '',
    baseKey: '',
    pollTimer: 0,
    pollBusy: false,
    smsBusy: false,
    sms: {
        encryptUID: '',
        verifyParams: '',
        codeSent: false,
        mode: '',
        upSMSMobile: '',
        upSMSContent: ''
    }
};
let downloadConfirmResolver = null;
let settingsSnapshot = {};
let cookieSnapshot = {};

function setModal(id, open) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.style.display = open ? 'flex' : 'none';
    modal.setAttribute('aria-hidden', open ? 'false' : 'true');
}

function setStatus(id, message, type = '') {
    const element = document.getElementById(id);
    if (!element) return;
    element.textContent = message || '';
    element.className = type ? 'inline-status ' + type : 'inline-status';
}

function showToast(title, message = '', type = '') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = ('toast ' + type).trim();
    const titleElement = document.createElement('strong');
    titleElement.textContent = title;
    const messageElement = document.createElement('span');
    messageElement.textContent = message;
    toast.append(titleElement, messageElement);
    container.appendChild(toast);
    window.setTimeout(() => toast.remove(), 5000);
}

function updateSourceSummary() {
    const inputs = Array.from(document.querySelectorAll('.source-checkbox'));
    const selectedInputs = inputs.filter(input => input.checked);
    const selected = selectedInputs.length;
    const summary = document.getElementById('source-summary');
    const preview = document.getElementById('source-preview');
    const status = document.getElementById('source-status');
    if (summary) summary.textContent = selected + ' 个';
    if (preview) {
        const names = selectedInputs
            .map(input => input.closest('.source-chip')?.querySelector('.source-chip-copy strong')?.textContent?.trim())
            .filter(Boolean);
        const visibleNames = names.slice(0, 3).join(' / ');
        preview.textContent = selected === 0
            ? '尚未选择'
            : visibleNames + (selected > 3 ? ' / +' + (selected - 3) : '');
    }
    if (status) status.textContent = selected > 0 ? selected + ' 个音源已启用' : '请选择音源';
}

function toggleSourceSelector(force) {
    const selector = document.getElementById('source-selector');
    const toggle = document.getElementById('source-toggle');
    if (!selector) return;
    const collapsed = typeof force === 'boolean'
        ? !force
        : !selector.classList.contains('is-collapsed');
    selector.classList.toggle('is-collapsed', collapsed);
    if (toggle) toggle.setAttribute('aria-expanded', String(!collapsed));
}

function focusSearch() {
    const input = document.getElementById('search-keyword');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    window.setTimeout(() => input?.focus(), 120);
}

function goToPage(page) {
    const target = new URL(window.location.href);
    target.searchParams.set('page', String(Math.max(1, Number(page) || 1)));
    window.location.href = target.toString();
}

function bindSearchForm() {
    const form = document.getElementById('search-form');
    const input = document.getElementById('search-keyword');
    if (!form || !input) return;
    form.addEventListener('submit', event => {
        const keyword = input.value.trim();
        const selected = document.querySelectorAll('.source-checkbox:checked').length;
        if (!keyword) {
            event.preventDefault();
            showToast('请输入歌曲名', '也可以直接粘贴平台链接', 'error');
            input.focus();
            return;
        }
        if (!selected) {
            event.preventDefault();
            showToast('请选择搜索来源', '至少启用一个音源', 'error');
            return;
        }
        const status = document.getElementById('source-status');
        if (status) status.textContent = '正在搜索...';
    });
}

function parseSizeToBytes(value) {
    const text = String(value || '').trim().toLowerCase().replace(',', '');
    if (!text) return 0;
    const match = text.match(/([\d.]+)\s*(kb|kib|mb|mib|gb|gib|b)?/);
    if (!match) return Number(text) || 0;
    const amount = Number(match[1]);
    if (!Number.isFinite(amount)) return 0;
    const unit = match[2] || 'b';
    const multipliers = {
        b: 1,
        kb: 1000,
        kib: 1024,
        mb: 1000 ** 2,
        mib: 1024 ** 2,
        gb: 1000 ** 3,
        gib: 1024 ** 3
    };
    return amount * (multipliers[unit] || 1);
}

function showDownloadConfirm(sizeLabel) {
    const message = document.getElementById('download-confirm-message');
    if (message) message.textContent = '该文件约 ' + sizeLabel + '，保存到本地可能需要较长时间。';
    setModal('downloadConfirmModal', true);
    return new Promise(resolve => {
        downloadConfirmResolver = resolve;
        window.setTimeout(() => document.querySelector('#downloadConfirmModal .primary-button')?.focus(), 0);
    });
}

function closeDownloadConfirm(confirmed) {
    setModal('downloadConfirmModal', false);
    if (!downloadConfirmResolver) return;
    const resolve = downloadConfirmResolver;
    downloadConfirmResolver = null;
    resolve(Boolean(confirmed));
}

function formatSize(bytes) {
    if (bytes >= 1024 ** 3) return (bytes / (1024 ** 3)).toFixed(1) + ' GB';
    return (bytes / (1024 ** 2)).toFixed(1) + ' MB';
}

async function requestLocalDownload(link) {
    const target = new URL(link.href, window.location.href);
    target.searchParams.set('save_local', '1');
    const response = await fetch(target.toString(), {
        method: 'POST',
        headers: {
            Accept: 'application/json',
            'X-Requested-With': 'XMLHttpRequest'
        }
    });
    const raw = await response.text();
    let data = null;
    try {
        data = raw ? JSON.parse(raw) : null;
    } catch (_) {
        data = null;
    }
    if (!response.ok || !data || data.error) {
        throw new Error((data && data.error) || raw || '下载失败');
    }
    return data;
}

async function handleDownloadClick(link) {
    if (!link || link.dataset.busy === 'true' || link.dataset.validationState === 'checking') return;
    const sizeBytes = parseSizeToBytes(link.closest('.song-row')?.dataset.size || '');
    if (sizeBytes >= 50 * 1024 * 1024) {
        const confirmed = await showDownloadConfirm(formatSize(sizeBytes));
        if (!confirmed) return;
    }

    const originalText = link.textContent;
    link.dataset.busy = 'true';
    link.classList.add('is-busy');
    link.textContent = '保存中...';
    try {
        const data = await requestLocalDownload(link);
        link.classList.remove('is-busy');
        link.classList.add('is-saved');
        link.textContent = '已保存';
        showToast('下载完成', data.path || '文件已保存到本地目录', data.warning ? 'error' : 'success');
        window.setTimeout(() => {
            link.classList.remove('is-saved');
            link.dataset.busy = 'false';
            link.textContent = originalText;
        }, 2200);
    } catch (error) {
        link.classList.remove('is-busy');
        link.dataset.busy = 'false';
        link.textContent = originalText;
        showToast('下载失败', error.message || '请检查 Cookie 和网络连接', 'error');
    }
}

function bindDownloadLinks() {
    document.addEventListener('click', event => {
        const link = event.target.closest('[data-download-link]');
        if (!link) return;
        event.preventDefault();
        void handleDownloadClick(link);
    });
}

function syncSearchResultSummary() {
    const panel = document.querySelector('.result-panel');
    if (!panel) return;

    const count = panel.querySelectorAll('.song-row').length;
    const title = panel.querySelector('#result-title');
    const range = panel.querySelector('.result-range');
    const tableHeader = panel.querySelector('.song-table-header');
    const existingEmpty = panel.querySelector('.validation-empty-state');

    if (title) title.textContent = count ? '找到 ' + count + ' 首可下载歌曲' : '没有找到可下载的歌曲';
    if (range) {
        range.hidden = count === 0;
        if (count) range.textContent = count + ' 首可下载';
    }
    if (tableHeader) tableHeader.hidden = count === 0;

    if (count > 0) {
        existingEmpty?.remove();
        return;
    }
    if (existingEmpty) return;

    const empty = document.createElement('section');
    empty.className = 'empty-state validation-empty-state';
    empty.setAttribute('aria-live', 'polite');
    const titleElement = document.createElement('h2');
    titleElement.textContent = '没有找到可下载的歌曲';
    const copy = document.createElement('p');
    copy.textContent = '请更换关键词或搜索来源。';
    empty.append(titleElement, copy);
    panel.querySelector('.song-list')?.insertAdjacentElement('afterend', empty);
}

async function validateSongRow(row) {
    const link = row.querySelector('[data-download-link]');
    if (!link) return false;

    const source = String(row.dataset.source || '').trim();
    const downloadTarget = new URL(link.href, window.location.href);
    const id = String(downloadTarget.searchParams.get('id') || '').trim();
    if (!source || !id) return false;

    link.dataset.validationState = 'checking';
    link.classList.add('is-validating');
    link.setAttribute('aria-busy', 'true');

    try {
        const params = new URLSearchParams({ id, source });
        const extra = downloadTarget.searchParams.get('extra');
        if (extra) params.set('extra', extra);
        const response = await fetch(API_ROOT + '/inspect?' + params.toString(), {
            headers: { Accept: 'application/json' }
        });
        const data = await response.json().catch(() => null);
        if (response.ok && data && data.valid === true) {
            link.dataset.validationState = 'valid';
            link.classList.remove('is-validating');
            link.removeAttribute('aria-busy');
            return true;
        }
    } catch (_) {
        // A result that cannot be verified must not remain downloadable.
    }

    link.dataset.validationState = 'invalid';
    return false;
}

async function validateSearchResults() {
    const rows = Array.from(document.querySelectorAll('.result-panel .song-row'));
    if (!rows.length) return;

    let nextIndex = 0;
    let removed = false;
    const worker = async () => {
        while (nextIndex < rows.length) {
            const row = rows[nextIndex];
            nextIndex += 1;
            if (await validateSongRow(row)) continue;
            row.remove();
            removed = true;
        }
    };

    const workerCount = Math.min(RESULT_VALIDATION_CONCURRENCY, rows.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    if (removed) syncSearchResultSummary();
}

async function openSystemConfig() {
    setModal('cookieModal', true);
    setStatus('config-status', '正在读取设置...');
    try {
        const [cookiesResponse, settingsResponse] = await Promise.all([
            fetch(API_ROOT + '/cookies', { headers: { Accept: 'application/json' } }),
            fetch(API_ROOT + '/settings', { headers: { Accept: 'application/json' } })
        ]);
        const cookies = await cookiesResponse.json().catch(() => null);
        const settings = await settingsResponse.json().catch(() => null);
        if (!cookiesResponse.ok || !settingsResponse.ok || !cookies || !settings) {
            throw new Error('读取设置失败');
        }
        settingsSnapshot = settings;
        cookieSnapshot = { ...cookies };
        const dir = document.getElementById('setting-download-dir');
        const template = document.getElementById('setting-download-filename-template');
        if (dir) dir.value = settings.downloadDir || '';
        if (template) template.value = settings.downloadFilenameTemplate || '';
        document.querySelectorAll('[data-cookie-input]').forEach(input => {
            const source = input.dataset.cookieInput;
            const hasSavedCookie = Boolean(String(cookieSnapshot[source] || '').trim());
            input.dataset.emptyPlaceholder ||= input.placeholder;
            input.value = '';
            input.placeholder = hasSavedCookie
                ? '已保存，粘贴新 Cookie 可替换'
                : input.dataset.emptyPlaceholder;
            const clearButton = document.getElementById('cookie-clear-' + source);
            if (clearButton) {
                clearButton.hidden = !hasSavedCookie;
                clearButton.disabled = !hasSavedCookie;
            }
        });
        const count = Object.values(cookies).filter(value => String(value || '').trim()).length;
        setStatus('cookie-status', count ? count + ' 个 Cookie 已保存' : '尚未配置 Cookie', count ? 'success' : '');
        setStatus('config-status', '设置已加载', 'success');
    } catch (error) {
        setStatus('config-status', error.message || '读取设置失败', 'error');
        showToast('设置加载失败', error.message || '请稍后重试', 'error');
    }
}

function closeSystemConfig() {
    setModal('cookieModal', false);
}

function clearSavedCookie(source) {
    const input = document.getElementById('cookie-' + source);
    const clearButton = document.getElementById('cookie-clear-' + source);
    cookieSnapshot[source] = '';
    if (input) {
        input.value = '';
        input.placeholder = input.dataset.emptyPlaceholder || '粘贴 ' + source + ' Cookie';
        input.focus();
    }
    if (clearButton) {
        clearButton.hidden = true;
        clearButton.disabled = true;
    }
    setStatus('cookie-status', 'Cookie 变更将在保存后生效');
}

async function saveCookies() {
    const cookiePayload = {};
    document.querySelectorAll('[data-cookie-input]').forEach(input => {
        const source = input.dataset.cookieInput;
        cookiePayload[source] = input.value.trim() || String(cookieSnapshot[source] || '');
    });
    const nextSettings = {
        ...settingsSnapshot,
        downloadDir: document.getElementById('setting-download-dir')?.value.trim() || 'data/downloads',
        downloadFilenameTemplate: document.getElementById('setting-download-filename-template')?.value.trim() || '{name} - {artist}'
    };
    setStatus('config-status', '正在保存...');
    try {
        const [cookiesResponse, settingsResponse] = await Promise.all([
            fetch(API_ROOT + '/cookies', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify(cookiePayload)
            }),
            fetch(API_ROOT + '/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify(nextSettings)
            })
        ]);
        if (!cookiesResponse.ok || !settingsResponse.ok) throw new Error('保存设置失败');
        settingsSnapshot = await settingsResponse.json().catch(() => nextSettings);
        cookieSnapshot = cookiePayload;
        setStatus('config-status', '已保存', 'success');
        showToast('设置已保存', 'Cookie 和下载目录已更新', 'success');
        window.setTimeout(closeSystemConfig, 600);
    } catch (error) {
        setStatus('config-status', error.message || '保存设置失败', 'error');
        showToast('保存失败', error.message || '请稍后重试', 'error');
    }
}

function qrLoginSourceLabel(source) {
    return QR_LOGIN_SOURCE_LABELS[source] || source;
}

function qrLoginCookieSource(source) {
    return QR_LOGIN_COOKIE_SOURCES[source] || source;
}

function clearQRLoginPoll() {
    if (qrLoginState.pollTimer) {
        window.clearInterval(qrLoginState.pollTimer);
        qrLoginState.pollTimer = 0;
    }
    qrLoginState.pollBusy = false;
}

function setQRLoginStatus(message, type = '') {
    const element = document.getElementById('qrLoginStatus');
    if (!element) return;
    element.textContent = message || '';
    element.className = ('qr-status ' + type).trim();
}

function setQRLoginLoading(show, message = '正在生成二维码...') {
    const element = document.getElementById('qrLoginLoading');
    if (!element) return;
    element.textContent = message;
    element.style.display = show ? 'block' : 'none';
}

function resetQRLoginSMSView() {
    const panel = document.getElementById('qrLoginSMSPanel');
    const input = document.getElementById('qrLoginSMSCode');
    const sendButton = document.getElementById('qrLoginSendSMSBtn');
    const validateButton = document.getElementById('qrLoginValidateSMSBtn');
    if (panel) panel.style.display = 'none';
    if (input) input.value = '';
    if (sendButton) {
        sendButton.disabled = false;
        sendButton.textContent = '发送验证码';
    }
    if (validateButton) {
        validateButton.disabled = false;
        validateButton.style.display = '';
        validateButton.textContent = '确认登录';
    }
}

function resetQRLoginView(source) {
    const title = document.getElementById('qrLoginTitle');
    const canvas = document.getElementById('qrLoginCanvas');
    const image = document.getElementById('qrLoginImage');
    if (title) title.textContent = qrLoginSourceLabel(source) + '扫码登录';
    if (canvas) canvas.style.display = 'none';
    if (image) {
        image.style.display = 'none';
        image.removeAttribute('src');
    }
    setQRLoginLoading(true);
    setQRLoginStatus(source === 'qq_wx' ? '请使用微信扫码登录' : '请使用对应音乐 App 扫码登录');
    resetQRLoginSMSView();
}

function closeQRLoginModal() {
    clearQRLoginPoll();
    resetQRLoginSMSView();
    setModal('qrLoginModal', false);
}

function restartQRLogin() {
    if (qrLoginState.source) startQRLogin(qrLoginState.source);
}

async function startQRLogin(source) {
    source = String(source || '').trim();
    if (!QR_LOGIN_SOURCE_LABELS[source]) {
        showToast('扫码登录不可用', '当前音源暂不支持扫码登录', 'error');
        return;
    }
    clearQRLoginPoll();
    qrLoginState = {
        source,
        key: '',
        baseKey: '',
        pollTimer: 0,
        pollBusy: false,
        smsBusy: false,
        sms: {
            encryptUID: '',
            verifyParams: '',
            codeSent: false,
            mode: '',
            upSMSMobile: '',
            upSMSContent: ''
        }
    };
    setModal('qrLoginModal', true);
    resetQRLoginView(source);
    try {
        const response = await fetch(API_ROOT + '/qr_login/' + encodeURIComponent(source), { method: 'POST' });
        const session = await response.json().catch(() => null);
        if (!response.ok || !session) {
            throw new Error((session && session.error) || '二维码创建失败');
        }
        qrLoginState.key = String(session.key || '');
        qrLoginState.baseKey = qrLoginState.key;
        if (!qrLoginState.key) throw new Error('二维码登录会话为空');
        renderQRLoginSession(session);
        setQRLoginStatus(source === 'qq_wx' ? '二维码已生成，请打开微信扫码' : '二维码已生成，请打开 App 扫码');
        pollQRLogin();
        qrLoginState.pollTimer = window.setInterval(
            pollQRLogin,
            QR_LOGIN_POLL_INTERVAL_MS[source] || 2200
        );
    } catch (error) {
        setQRLoginLoading(false);
        setQRLoginStatus(error.message || '二维码创建失败', 'error');
    }
}

function renderQRLoginSession(session) {
    const canvas = document.getElementById('qrLoginCanvas');
    const image = document.getElementById('qrLoginImage');
    const imageURL = String(session.image_url || session.imageURL || '').trim();
    const loginURL = String(session.url || session.URL || '').trim();
    if (imageURL && image) {
        image.src = imageURL;
        image.style.display = 'block';
        if (canvas) canvas.style.display = 'none';
        setQRLoginLoading(false);
        return;
    }
    if (!loginURL || !canvas) throw new Error('二维码内容为空');
    drawQRCodeToCanvas(loginURL, canvas);
    canvas.style.display = 'block';
    if (image) image.style.display = 'none';
    setQRLoginLoading(false);
}

function cookieFromQRLoginResult(result) {
    const direct = String(result?.cookie || '').trim();
    if (direct) return direct;
    const cookies = result?.cookies;
    if (!cookies || typeof cookies !== 'object') return '';
    return Object.keys(cookies)
        .filter(key => String(key || '').trim() && String(cookies[key] || '').trim())
        .sort()
        .map(key => key + '=' + cookies[key])
        .join('; ');
}

function handleQRLoginSuccess(result) {
    clearQRLoginPoll();
    const cookie = cookieFromQRLoginResult(result);
    const source = qrLoginCookieSource(qrLoginState.source);
    const input = document.getElementById('cookie-' + source);
    if (input && cookie) input.value = cookie;
    setQRLoginStatus(cookie ? '登录成功，Cookie 已保存' : '登录成功，但服务端没有返回 Cookie', cookie ? 'success' : 'error');
    if (cookie) {
        setStatus('cookie-status', qrLoginSourceLabel(source) + ' Cookie 已更新', 'success');
        showToast('扫码登录成功', qrLoginSourceLabel(source) + ' Cookie 已保存', 'success');
        window.setTimeout(closeQRLoginModal, 900);
    }
}

function qrLoginResultExtra(result) {
    const extra = result?.extra || result?.Extra || {};
    return extra && typeof extra === 'object' ? extra : {};
}

function qrLoginExtraFlag(extra, key) {
    return String(extra?.[key] || '').toLowerCase() === 'true';
}

function sodaSMSActionKey(action, code = '') {
    const token = String(qrLoginState.baseKey || qrLoginState.key || '').trim();
    const encryptUID = String(qrLoginState.sms.encryptUID || '').trim();
    const verifyParams = String(qrLoginState.sms.verifyParams || '').trim();
    if (!token || !encryptUID) return '';
    const parts = [token, action, encryptUID, verifyParams];
    if (action === 'validate') parts.push(code);
    return parts.join('|');
}

async function fetchQRLoginCheck(source, key) {
    const response = await fetch(API_ROOT + '/qr_login/' + encodeURIComponent(source) + '?key=' + encodeURIComponent(key));
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error((data && data.error) || '登录状态检查失败');
    return data;
}

function showSodaSMSLogin(result) {
    clearQRLoginPoll();
    const extra = qrLoginResultExtra(result);
    const panel = document.getElementById('qrLoginSMSPanel');
    const input = document.getElementById('qrLoginSMSCode');
    const sendButton = document.getElementById('qrLoginSendSMSBtn');
    const validateButton = document.getElementById('qrLoginValidateSMSBtn');
    qrLoginState.sms = {
        encryptUID: String(extra.encrypt_uid || qrLoginState.sms.encryptUID || ''),
        verifyParams: String(extra.verify_params || qrLoginState.sms.verifyParams || ''),
        codeSent: qrLoginExtraFlag(extra, 'need_sms_code') || qrLoginState.sms.codeSent,
        mode: String(extra.sms_mode || '').toLowerCase() === 'up' ? 'up' : qrLoginState.sms.mode,
        upSMSMobile: String(extra.up_sms_mobile || qrLoginState.sms.upSMSMobile || ''),
        upSMSContent: String(extra.up_sms_content || qrLoginState.sms.upSMSContent || '')
    };
    if (panel) panel.style.display = 'block';
    if (sendButton) {
        sendButton.disabled = false;
        sendButton.textContent = qrLoginState.sms.mode === 'up' ? '我已发送' : '发送验证码';
    }
    if (validateButton) validateButton.disabled = false;
    if (qrLoginState.sms.mode === 'up') {
        if (input) input.style.display = 'none';
        if (validateButton) validateButton.style.display = 'none';
        setQRLoginStatus('请发送短信 ' + (qrLoginState.sms.upSMSContent || '指定内容') + ' 到 ' + (qrLoginState.sms.upSMSMobile || '指定号码'), 'warning');
        return;
    }
    if (input) input.style.display = '';
    setQRLoginStatus(qrLoginState.sms.codeSent ? '验证码已发送，请输入后确认' : '扫码成功，请点击发送验证码', 'warning');
}

async function sendSodaSMSCode() {
    if (qrLoginState.source !== 'soda' || qrLoginState.smsBusy) return;
    const action = qrLoginState.sms.mode === 'up' ? 'up_sms' : 'send_code';
    const key = sodaSMSActionKey(action);
    if (!key) {
        setQRLoginStatus('缺少短信验证参数，请刷新二维码重试', 'error');
        return;
    }
    qrLoginState.smsBusy = true;
    const button = document.getElementById('qrLoginSendSMSBtn');
    if (button) {
        button.disabled = true;
        button.textContent = '处理中...';
    }
    try {
        const result = await fetchQRLoginCheck('soda', key);
        if (result?.status === 'success') {
            handleQRLoginSuccess(result);
            return;
        }
        if (result?.status === 'failed') {
            setQRLoginStatus(result.message || '短信验证失败', 'error');
            return;
        }
        qrLoginState.sms.codeSent = true;
        showSodaSMSLogin(result);
    } catch (error) {
        setQRLoginStatus(error.message || '短信验证失败', 'error');
    } finally {
        qrLoginState.smsBusy = false;
        if (button) button.disabled = false;
    }
}

async function validateSodaSMSCode() {
    if (qrLoginState.source !== 'soda' || qrLoginState.smsBusy) return;
    const input = document.getElementById('qrLoginSMSCode');
    const code = String(input?.value || '').trim();
    if (!code) {
        setQRLoginStatus('请输入验证码', 'warning');
        input?.focus();
        return;
    }
    const key = sodaSMSActionKey('validate', code);
    if (!key) {
        setQRLoginStatus('缺少短信验证参数，请刷新二维码重试', 'error');
        return;
    }
    qrLoginState.smsBusy = true;
    const button = document.getElementById('qrLoginValidateSMSBtn');
    if (button) {
        button.disabled = true;
        button.textContent = '验证中...';
    }
    try {
        const result = await fetchQRLoginCheck('soda', key);
        if (result?.status === 'success') {
            handleQRLoginSuccess(result);
            return;
        }
        setQRLoginStatus(result?.message || '验证码错误，请重试', result?.status === 'failed' ? 'error' : 'warning');
    } catch (error) {
        setQRLoginStatus(error.message || '验证码验证失败', 'error');
    } finally {
        qrLoginState.smsBusy = false;
        if (button) {
            button.disabled = false;
            button.textContent = '确认登录';
        }
    }
}

async function pollQRLogin() {
    if (!qrLoginState.source || !qrLoginState.key || qrLoginState.pollBusy) return;
    qrLoginState.pollBusy = true;
    try {
        const result = await fetchQRLoginCheck(qrLoginState.source, qrLoginState.key);
        if (!result) return;
        const status = String(result.status || '');
        const message = String(result.message || '').trim();
        if (status === 'success') {
            handleQRLoginSuccess(result);
        } else if (status === 'scanned') {
            const extra = qrLoginResultExtra(result);
            if (qrLoginState.source === 'soda' && qrLoginExtraFlag(extra, 'need_sms')) {
                showSodaSMSLogin(result);
            } else {
                setQRLoginStatus(message || '已扫码，请在手机上确认', 'warning');
            }
        } else if (status === 'waiting') {
            setQRLoginStatus(message || '等待扫码中');
        } else if (status === 'expired') {
            clearQRLoginPoll();
            setQRLoginStatus(message || '二维码已过期，请刷新', 'warning');
        } else {
            clearQRLoginPoll();
            setQRLoginStatus(message || '登录失败，请刷新重试', 'error');
        }
    } catch (error) {
        clearQRLoginPoll();
        setQRLoginStatus(error.message || '登录状态检查失败', 'error');
    } finally {
        qrLoginState.pollBusy = false;
    }
}

function qrUtf8Bytes(text) {
    if (window.TextEncoder) return Array.from(new TextEncoder().encode(text));
    return Array.from(unescape(encodeURIComponent(text)), value => value.charCodeAt(0));
}

function qrAppendBits(bits, value, length) {
    for (let index = length - 1; index >= 0; index -= 1) {
        bits.push(((value >>> index) & 1) !== 0);
    }
}

const QR_VERSION_SPECS = [
    null,
    { data: 19, ecc: 7, blocks: 1, align: [] },
    { data: 34, ecc: 10, blocks: 1, align: [6, 18] },
    { data: 55, ecc: 15, blocks: 1, align: [6, 22] },
    { data: 80, ecc: 20, blocks: 1, align: [6, 26] },
    { data: 108, ecc: 26, blocks: 1, align: [6, 30] },
    { data: 136, ecc: 18, blocks: 2, align: [6, 34] }
];

function qrPickVersion(byteLength) {
    for (let version = 1; version < QR_VERSION_SPECS.length; version += 1) {
        if (byteLength <= Math.floor((QR_VERSION_SPECS[version].data * 8 - 12) / 8)) return version;
    }
    throw new Error('二维码内容过长，请刷新重试');
}

function qrGfMul(x, y) {
    let result = 0;
    for (let index = 7; index >= 0; index -= 1) {
        result = ((result << 1) ^ ((result >>> 7) * 0x11D)) & 0xFF;
        if (((y >>> index) & 1) !== 0) result ^= x;
    }
    return result;
}

function qrRsGenerator(degree) {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let root = 1;
    for (let index = 0; index < degree; index += 1) {
        for (let offset = 0; offset < degree; offset += 1) {
            result[offset] = qrGfMul(result[offset], root);
            if (offset + 1 < degree) result[offset] ^= result[offset + 1];
        }
        root = qrGfMul(root, 2);
    }
    return result;
}

function qrRsRemainder(data, generator) {
    const result = new Array(generator.length).fill(0);
    data.forEach(value => {
        const factor = value ^ result.shift();
        result.push(0);
        for (let index = 0; index < result.length; index += 1) {
            result[index] ^= qrGfMul(generator[index], factor);
        }
    });
    return result;
}

function qrCodewords(text) {
    const bytes = qrUtf8Bytes(text);
    const version = qrPickVersion(bytes.length);
    const spec = QR_VERSION_SPECS[version];
    const bits = [];
    qrAppendBits(bits, 0x4, 4);
    qrAppendBits(bits, bytes.length, 8);
    bytes.forEach(value => qrAppendBits(bits, value, 8));
    const maxBits = spec.data * 8;
    if (bits.length > maxBits) throw new Error('二维码内容过长');
    for (let index = 0, count = Math.min(4, maxBits - bits.length); index < count; index += 1) bits.push(false);
    while (bits.length % 8 !== 0) bits.push(false);

    const data = [];
    for (let index = 0; index < bits.length; index += 8) {
        let value = 0;
        for (let offset = 0; offset < 8; offset += 1) value = (value << 1) | (bits[index + offset] ? 1 : 0);
        data.push(value);
    }
    for (let pad = 0xEC; data.length < spec.data; pad ^= 0xFD) data.push(pad);

    const generator = qrRsGenerator(spec.ecc);
    const blockLength = spec.data / spec.blocks;
    const blocks = [];
    for (let index = 0; index < spec.blocks; index += 1) {
        const block = data.slice(index * blockLength, (index + 1) * blockLength);
        blocks.push({ data: block, ecc: qrRsRemainder(block, generator) });
    }

    const result = [];
    for (let index = 0; index < blockLength; index += 1) blocks.forEach(block => result.push(block.data[index]));
    for (let index = 0; index < spec.ecc; index += 1) blocks.forEach(block => result.push(block.ecc[index]));
    return { version, codewords: result };
}

function qrSetModule(qr, x, y, dark, fixed = false) {
    if (x < 0 || y < 0 || x >= qr.size || y >= qr.size) return;
    qr.modules[y][x] = Boolean(dark);
    if (fixed) qr.fixed[y][x] = true;
}

function qrAddFinder(qr, centerX, centerY) {
    for (let y = -4; y <= 4; y += 1) {
        for (let x = -4; x <= 4; x += 1) {
            const distance = Math.max(Math.abs(x), Math.abs(y));
            qrSetModule(qr, centerX + x, centerY + y, distance !== 2 && distance !== 4, true);
        }
    }
}

function qrAddAlignment(qr, centerX, centerY) {
    for (let y = -2; y <= 2; y += 1) {
        for (let x = -2; x <= 2; x += 1) {
            const distance = Math.max(Math.abs(x), Math.abs(y));
            qrSetModule(qr, centerX + x, centerY + y, distance === 0 || distance === 2, true);
        }
    }
}

function qrFormatBits(mask) {
    const data = (1 << 3) | mask;
    let bits = data << 10;
    for (let index = 14; index >= 10; index -= 1) {
        if (((bits >>> index) & 1) !== 0) bits ^= 0x537 << (index - 10);
    }
    return ((data << 10) | (bits & 0x3FF)) ^ 0x5412;
}

function qrPlaceFormat(qr, mask) {
    const bits = qrFormatBits(mask);
    const size = qr.size;
    for (let index = 0; index <= 5; index += 1) qrSetModule(qr, 8, index, ((bits >>> index) & 1) !== 0, true);
    qrSetModule(qr, 8, 7, ((bits >>> 6) & 1) !== 0, true);
    qrSetModule(qr, 8, 8, ((bits >>> 7) & 1) !== 0, true);
    qrSetModule(qr, 7, 8, ((bits >>> 8) & 1) !== 0, true);
    for (let index = 9; index < 15; index += 1) qrSetModule(qr, 14 - index, 8, ((bits >>> index) & 1) !== 0, true);
    for (let index = 0; index < 8; index += 1) qrSetModule(qr, size - 1 - index, 8, ((bits >>> index) & 1) !== 0, true);
    for (let index = 8; index < 15; index += 1) qrSetModule(qr, 8, size - 15 + index, ((bits >>> index) & 1) !== 0, true);
    qrSetModule(qr, 8, size - 8, true, true);
}

function qrBuildMatrix(text) {
    const result = qrCodewords(text);
    const size = 17 + result.version * 4;
    const qr = {
        size,
        modules: Array.from({ length: size }, () => new Array(size).fill(false)),
        fixed: Array.from({ length: size }, () => new Array(size).fill(false))
    };
    qrAddFinder(qr, 3, 3);
    qrAddFinder(qr, size - 4, 3);
    qrAddFinder(qr, 3, size - 4);
    for (let index = 8; index < size - 8; index += 1) {
        qrSetModule(qr, index, 6, index % 2 === 0, true);
        qrSetModule(qr, 6, index, index % 2 === 0, true);
    }
    QR_VERSION_SPECS[result.version].align.forEach(y => {
        QR_VERSION_SPECS[result.version].align.forEach(x => {
            if (!qr.fixed[y][x]) qrAddAlignment(qr, x, y);
        });
    });
    for (let index = 0; index < 9; index += 1) {
        if (index !== 6) {
            qrSetModule(qr, 8, index, false, true);
            qrSetModule(qr, index, 8, false, true);
        }
    }
    for (let index = 0; index < 8; index += 1) qrSetModule(qr, size - 1 - index, 8, false, true);
    for (let index = 0; index < 7; index += 1) qrSetModule(qr, 8, size - 1 - index, false, true);
    qrSetModule(qr, 8, size - 8, true, true);

    const bits = [];
    result.codewords.forEach(value => qrAppendBits(bits, value, 8));
    let bitIndex = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right -= 1;
        for (let vertical = 0; vertical < size; vertical += 1) {
            const y = upward ? size - 1 - vertical : vertical;
            for (let offset = 0; offset < 2; offset += 1) {
                const x = right - offset;
                if (qr.fixed[y][x]) continue;
                let dark = bitIndex < bits.length ? bits[bitIndex] : false;
                bitIndex += 1;
                if ((x + y) % 2 === 0) dark = !dark;
                qrSetModule(qr, x, y, dark);
            }
        }
        upward = !upward;
    }
    qrPlaceFormat(qr, 0);
    return qr;
}

function drawQRCodeToCanvas(text, canvas) {
    const qr = qrBuildMatrix(text);
    const logicalSize = 260;
    const devicePixelRatio = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = logicalSize * devicePixelRatio;
    canvas.height = logicalSize * devicePixelRatio;
    canvas.style.width = logicalSize + 'px';
    canvas.style.height = logicalSize + 'px';
    const context = canvas.getContext('2d');
    context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, logicalSize, logicalSize);
    const border = 4;
    const scale = Math.max(1, Math.floor(logicalSize / (qr.size + border * 2)));
    const offset = Math.floor((logicalSize - (qr.size + border * 2) * scale) / 2) + border * scale;
    context.fillStyle = '#18221e';
    for (let y = 0; y < qr.size; y += 1) {
        for (let x = 0; x < qr.size; x += 1) {
            if (qr.modules[y][x]) context.fillRect(offset + x * scale, offset + y * scale, scale, scale);
        }
    }
}

function bindModalDismiss() {
    document.querySelectorAll('.modal-overlay').forEach(modal => {
        modal.addEventListener('click', event => {
            if (event.target !== modal) return;
            if (modal.id === 'cookieModal') closeSystemConfig();
            if (modal.id === 'qrLoginModal') closeQRLoginModal();
            if (modal.id === 'downloadConfirmModal') closeDownloadConfirm(false);
        });
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        closeSystemConfig();
        closeQRLoginModal();
        closeDownloadConfirm(false);
    });
}

document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.source-checkbox').forEach(input => {
        input.addEventListener('change', updateSourceSummary);
    });
    bindSearchForm();
    bindDownloadLinks();
    bindModalDismiss();
    updateSourceSummary();
    void validateSearchResults();
});

Object.assign(window, {
    closeDownloadConfirm,
    closeQRLoginModal,
    closeSystemConfig,
    clearSavedCookie,
    focusSearch,
    goToPage,
    handleDownloadClick,
    openCookieModal: openSystemConfig,
    openSystemConfig,
    restartQRLogin,
    saveCookies,
    sendSodaSMSCode,
    startQRLogin,
    toggleSourceSelector,
    validateSodaSMSCode
});
