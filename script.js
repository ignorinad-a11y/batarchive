
/* =========================================
   WAYNE ARCHIVE
   BATCAVE CENTRAL DATABASE
   FIXED JAVASCRIPT
========================================= */

"use strict";
const pb = new PocketBase("https://batarchive-wggjny.db.enzonic.com");
// Отключаем автоматическую отмену одинаковых параллельных запросов PocketBase.
// Панели сайта могут одновременно читать одну коллекцию.
pb.autoCancellation(false);

/* =========================================
   01. HELPERS AND STORAGE
========================================= */

const $ = (id) => document.getElementById(id);

const NOTIFICATIONS_KEY = "wayne_notifications_v1";
let notificationItems = [];
let notificationLoadPromise = null;

function readNotifications() {
    return Array.isArray(notificationItems) ? notificationItems : [];
}
let waNotificationKnownIds = null;
let waAudioContext = null;
function unlockWayneAudio() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!waAudioContext) waAudioContext = new AudioCtx();
        if (waAudioContext.state === "suspended") waAudioContext.resume();
    } catch (_) {}
}
function playWayneNotificationSound() {
    try {
        unlockWayneAudio();
        if (!waAudioContext) return;
        const now = waAudioContext.currentTime;
        const oscillator = waAudioContext.createOscillator();
        const gain = waAudioContext.createGain();
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(880, now);
        oscillator.frequency.setValueAtTime(1174, now + 0.09);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.12, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
        oscillator.connect(gain); gain.connect(waAudioContext.destination);
        oscillator.start(now); oscillator.stop(now + 0.25);
    } catch (_) {}
}
function notificationFromCloud(row) {
    return {
        id: row.id,
        title: row.title || "УВЕДОМЛЕНИЕ",
        message: row.message || "",
        date: row.created ? new Date(row.created).toLocaleString("ru-RU") : "",
        read: !!row.read,
        createdBy: row.createdBy || "",
        type: row.type || "system",
        link: row.link || ""
    };
}
function writeNotifications(items) {
    notificationItems = Array.isArray(items) ? items.slice(0,100) : [];
    try { localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(notificationItems)); } catch (_) {}
    renderNotifications();
}
async function loadNotifications() {
    if (!pb?.authStore?.isValid || !currentAuthRecord?.id) {
        writeNotifications([]);
        return [];
    }
    if (notificationLoadPromise) return notificationLoadPromise;
    notificationLoadPromise = (async () => {
        const rows = await pb.collection("notifications").getFullList({
            filter: `recipient = "${currentAuthRecord.id}"`,
            sort: "-created"
        });
        const items = rows.map(notificationFromCloud);
        if (waNotificationKnownIds) {
            const incoming = items.filter(item => !waNotificationKnownIds.has(item.id) && !item.read && item.createdBy !== currentAuthRecord.id);
            if (incoming.length) playWayneNotificationSound();
        }
        waNotificationKnownIds = new Set(items.map(item => item.id));
        writeNotifications(items);
        return items;
    })();
    try { return await notificationLoadPromise; }
    finally { notificationLoadPromise = null; }
}
async function addNotification(title, message, options = {}) {
    if (!pb?.authStore?.isValid || !currentAuthRecord?.id) return null;
    try {
        const saved = await pb.collection("notifications").create({
            recipient: currentAuthRecord.id,
            createdBy: currentAuthRecord.id,
            title: String(title || "УВЕДОМЛЕНИЕ"),
            message: String(message || ""),
            read: false,
            type: String(options.type || "system"),
            link: String(options.link || "")
        });
        writeNotifications([notificationFromCloud(saved), ...readNotifications()].slice(0,100));
        return saved;
    } catch (error) {
        console.error("PocketBase: не удалось создать уведомление", error);
        return null;
    }
}
async function addNotificationForUser(recipientId, title, message, options = {}) {
    if (!pb?.authStore?.isValid || !recipientId) return null;
    try {
        return await pb.collection("notifications").create({
            recipient: recipientId,
            createdBy: currentAuthRecord?.id || "",
            title: String(title || "УВЕДОМЛЕНИЕ"),
            message: String(message || ""),
            read: false,
            type: String(options.type || "system"),
            link: String(options.link || "")
        });
    } catch (error) {
        console.warn("Не удалось создать уведомление получателю", recipientId, error);
        return null;
    }
}
async function markNotificationRead(id) {
    const item = readNotifications().find(row => row.id === id);
    if (!item || item.read) return;
    try {
        const saved = await pb.collection("notifications").update(id, {read:true});
        writeNotifications(readNotifications().map(row => row.id === id ? notificationFromCloud(saved) : row));
    } catch (error) {
        console.error("PocketBase: не удалось отметить уведомление", error);
        alert("Не удалось обновить уведомление в PocketBase. Проверьте Update API Rule.");
    }
}
async function clearAllNotifications() {
    if (!pb?.authStore?.isValid || !currentAuthRecord?.id) {
        alert("Сначала войдите в систему.");
        return;
    }
    const localRows = readNotifications().slice();
    if (!localRows.length) return;
    if (!await showStyledConfirm("ОЧИСТИТЬ УВЕДОМЛЕНИЯ", "Удалить все ваши уведомления? Это действие нельзя отменить.", "ОЧИСТИТЬ ВСЁ")) return;

    try {
        // Always query PocketBase for the authoritative recipient-owned records.
        // Do not trust a potentially stale local cache when deleting.
        const serverRows = await pb.collection("notifications").getFullList({
            filter: `recipient = "${currentAuthRecord.id}"`,
            fields: "id,recipient"
        });
        for (const row of serverRows) {
            await pb.collection("notifications").delete(row.id);
        }
        waNotificationKnownIds = new Set();
        writeNotifications([]);
        // Verify server-side emptiness after deletion.
        const remaining = await pb.collection("notifications").getFullList({
            filter: `recipient = "${currentAuthRecord.id}"`,
            fields: "id"
        });
        if (remaining.length) {
            await loadNotifications();
            alert(`Удалены не все уведомления: осталось ${remaining.length}. Проверьте Delete API Rule коллекции notifications.`);
            return;
        }
    } catch (error) {
        console.error("Не удалось полностью очистить уведомления в PocketBase:", error, error?.data);
        await loadNotifications().catch(() => {});
        const details = error?.data?.message || error?.response?.message || error?.message || "Неизвестная ошибка";
        alert(`PocketBase не позволил полностью очистить уведомления.\\n\\nПодробности: ${details}\\nКод: ${error?.status || error?.response?.status || "неизвестен"}\\n\\nПроверьте Delete API Rule и recipient у проблемной записи.`);
    }
}
window.addWayneNotification = addNotification;
function renderNotifications() {
    const host = $("notification-list") || $("notifications-list") || $("notification-items");
    const badge = $("notification-count") || $("notification-badge");
    const items = readNotifications();
    const unread = items.filter(item => !item.read).length;
    if (badge) {
        badge.textContent = unread > 99 ? "99+" : String(unread);
        badge.hidden = unread === 0;
        badge.setAttribute("aria-label", `Непрочитанных уведомлений: ${unread}`);
    }
    if (!host) return;
    host.innerHTML = items.length ? items.slice(0,30).map(item => `
        <article class="notification-item ${item.read ? "is-read" : "is-unread"}">
            <div class="notification-copy">
                <b>${escapeHTML(item.title || "УВЕДОМЛЕНИЕ")}</b>
                <p>${escapeHTML(item.message || item.text || "")}</p>
                <small>${escapeHTML(item.date || "")}</small>
            </div>
            ${item.read ? '<span class="notification-read-state">ПРОЧИТАНО</span>' : `<button type="button" data-notification-read="${escapeHTML(item.id || "")}">ПРОЧИТАНО</button>`}
        </article>`).join("") : '<p class="notification-empty">Новых уведомлений нет.</p>';
}

const STORAGE = {
    archives: "wayne_archives_v2",
    operations: "wayne_operations_v2",
    notes: "wayne_notes_v1",
    evidence: "wayne_evidence_v2",
    secrets: "wayne_secrets_v2",
    medical: "wayne_medical_v2",
    alerts: "wayne_alerts_v2",
    locations: "wayne_locations_v2",
    activity: "wayne_activity_v2",
    investigations: "wayne_investigations_v1",
    policeWave: "wayne_police_wave_v1",
    patrols: "wayne_patrols_v1",
    lab: "wayne_lab_v1"
};

const USERS = []; // populated only from authenticated PocketBase users

let currentUser = null;
let pendingDelete = null;
let editingRecord = null;
let activeCollection = null;

const state = {
    archives: load("archives", []),

    operations: load("operations", []),
    notes: load("notes", []),

    evidence: load("evidence", []),

    secrets: load("secrets", [
        {
            id: "secret-1",
            title: "Резервный протокол",
            category: "OMEGA",
            author: "Брюс Уэйн",
            text: "Резервный план действий Бэт-семьи."
        }
    ]),

    medical: load("medical", []),
    alerts: load("alerts", []),
    locations: load("locations", {}),
    activity: load("activity", []),
    investigations: load("investigations", []),
    policeWave: load("policeWave", []),
    patrols: load("patrols", []),
    lab: load("lab", [])
};
// Удаляем только встроенные демонстрационные записи из старого localStorage.
// Пользовательские записи и их содержимое сохраняются.
const DEMO_IDS = {
    archives: new Set(["archive-1", ...Array.from({length:16}, (_,i)=>`wa-case-${String(i+1).padStart(3,"0")}`)]),
    investigations: new Set(Array.from({length:20}, (_,i)=>`wa-investigation-${String(i+1).padStart(3,"0")}`)),
    policeWave: new Set(["dispatch-1","dispatch-2", ...Array.from({length:10}, (_,i)=>`dispatch-v13-${String(i+3).padStart(2,"0")}`)])
};
for (const key of ["archives","operations","evidence","investigations","policeWave"]) {
    if (!Array.isArray(state[key])) state[key] = [];
    if (DEMO_IDS[key]) state[key] = state[key].filter(record => !DEMO_IDS[key].has(String(record.id || "")) &&
        !(key === "investigations" && record.author === "WAYNE ARCHIVE // INITIAL CASEBOARD") &&
        !(key === "policeWave" && record.author === "GCPD DISPATCH"));
    localStorage.setItem(STORAGE[key], JSON.stringify(state[key]));
}



function load(key, fallback) {
    try {
        const value = localStorage.getItem(STORAGE[key]);
        return value ? JSON.parse(value) : fallback;
    } catch (error) {
        console.error("Storage error:", error);
        return fallback;
    }
}

// Local cache + queued PocketBase synchronization.
// Cloud reads never trigger writes; user mutations are synchronized in the background.
let cloudLoadInProgress = false;
const cloudSyncQueues = new Map();
const cloudSyncRunning = new Set();
const cloudSyncBaseline = new Map();
function cloudRecordKey(record) { return String(record?.id || ""); }
function cloudSnapshot(record) {
    try { return JSON.stringify(record); } catch (_) { return ""; }
}

function save(key) {
    localStorage.setItem(STORAGE[key], JSON.stringify(state[key]));
    if (!cloudLoadInProgress && pb?.authStore?.isValid && currentAuthRecord?.id && PB_COLLECTIONS[key]) {
        queueCloudSync(key);
    }
}

function queueCloudSync(key) {
    cloudSyncQueues.set(key, true);
    if (!cloudSyncRunning.has(key)) {
        syncCollectionToCloud(key).catch(error => {
            console.error(`PocketBase: синхронизация ${key} не удалась`, error);
            const message = error?.data?.message || error?.message || "Неизвестная ошибка";
            if (!window.__wayneCloudSyncErrorShown) {
                window.__wayneCloudSyncErrorShown = true;
                alert(`Не удалось синхронизировать раздел «${key}» с общей базой. Изменения сохранены в этом браузере, но пока не видны другим пользователям.\\n\\n${message}`);
            }
        });
    }
}

async function syncCollectionToCloud(key) {
    if (cloudSyncRunning.has(key)) return;
    cloudSyncRunning.add(key);
    try {
        while (cloudSyncQueues.get(key)) {
            cloudSyncQueues.delete(key);
            if (!pb?.authStore?.isValid || !currentAuthRecord?.id) break;
            const source = state[key];
            const records = key === "locations"
                ? Object.values(source || {})
                : (Array.isArray(source) ? source.slice() : []);
            const baseline = cloudSyncBaseline.get(key) || new Map();
            for (const record of records) {
                if (!record || typeof record !== "object") continue;
                const recordKey = cloudRecordKey(record);
                const snapshot = cloudSnapshot(record);
                if (recordKey && baseline.get(recordKey) === snapshot) continue;
                // Records already loaded from PocketBase retain their server ID.
                const serverId = /^[a-z0-9]{15}$/.test(String(record.id || "")) ? record.id : null;
                const saved = await saveCloudRecord(key, record, serverId);
                if (!serverId && saved?.id) {
                    // Replace the temporary browser ID with PocketBase's permanent ID.
                    if (key === "locations") {
                        const entry = Object.entries(state.locations || {}).find(([, value]) => value === record);
                        if (entry) state.locations[entry[0]] = {...saved};
                    } else {
                        const index = state[key].findIndex(item => item === record || item.id === record.id);
                        if (index >= 0) state[key][index] = saved;
                    }
                    localStorage.setItem(STORAGE[key], JSON.stringify(state[key]));
                }
                const finalRecord = key === "locations"
                    ? Object.values(state.locations || {}).find(item => item.id === saved.id)
                    : state[key].find(item => item.id === saved.id);
                if (finalRecord?.id) baseline.set(cloudRecordKey(finalRecord), cloudSnapshot(finalRecord));
            }
            cloudSyncBaseline.set(key, baseline);
        }
    } finally {
        cloudSyncRunning.delete(key);
        if (cloudSyncQueues.get(key)) queueCloudSync(key);
    }
}


const PB_COLLECTIONS = {
    archives:"archives", operations:"operations", notes:"notes", evidence:"evidence",
    secrets:"secrets", medical:"medical", alerts:"alerts", investigations:"investigations",
    policeWave:"policeWave", patrols:"patrols", lab:"lab", activity:"activity", locations:"locations"
};
const CLOUD_COLLECTION_KEYS = Object.keys(PB_COLLECTIONS);
function canAccessSecrets() {
    return isAdmin() || currentAuthRecord?.accessLevel === "secret_access";
}
function canAccessMedical() {
    return isAdmin() || currentAuthRecord?.accessLevel === "medical_access";
}
function isDemoSeedRecord(key, record) {
    const id = String(record?.id || "");
    if (key === "archives") return DEMO_IDS.archives.has(id);
    if (key === "investigations") return DEMO_IDS.investigations.has(id) || record?.author === "WAYNE ARCHIVE // INITIAL CASEBOARD";
    if (key === "policeWave") return DEMO_IDS.policeWave.has(id) || record?.author === "GCPD DISPATCH";
    return false;
}
function normalizeCloudRecord(collection, raw) {
    const item = {...raw, id:raw.id};
    if (collection === "archives") item.author = raw.authorName || raw.expand?.author?.name || raw.author || "";
    return item;
}
function cloudPayload(collection, record) {
    const payload = {...record};
    delete payload.id; delete payload.collectionId; delete payload.collectionName;
    delete payload.expand; delete payload.created; delete payload.updated;
    if (collection === "archives") {
        payload.authorName = record.author || currentUser;
        payload.author = record.authorId || currentAuthRecord?.id;
    }
    if (collection === "locations") {
        payload.user = currentAuthRecord?.id || record.user || record.userId || "";
        payload.userId = currentAuthRecord?.id || record.userId || record.user || "";
    }
    return payload;
}
async function loadCloudCollections() {
    if (!pb?.authStore?.isValid) throw new Error("Нет активной сессии PocketBase.");
    cloudLoadInProgress = true;
    const failed = [];
    for (const key of CLOUD_COLLECTION_KEYS) {
        if (key === "secrets" && !canAccessSecrets()) { state.secrets=[]; continue; }
        if (key === "medical" && !canAccessMedical()) { state.medical=[]; continue; }
        try {
            const rows = await pb.collection(PB_COLLECTIONS[key]).getFullList({sort:"-created"});
            if (key === "locations") {
                state.locations = {};
                rows.forEach(row => { state.locations[row.user] = normalizeCloudRecord(key,row); });
            } else {
                state[key] = rows.map(row => normalizeCloudRecord(key,row)).filter(row => !isDemoSeedRecord(key,row));
            }
            save(key);
            const loadedRecords = key === "locations"
                ? Object.values(state.locations || {})
                : state[key];
            cloudSyncBaseline.set(key, new Map(loadedRecords.map(item => [cloudRecordKey(item), cloudSnapshot(item)])));
        } catch (error) {
            console.error(`PocketBase: загрузка ${key} не удалась`, error);
            failed.push(key);
            if (key === "locations") state.locations = {};
            else state[key] = [];
        }
    }
    cloudLoadInProgress = false;
    try {
        await loadNotifications();
    } catch (error) {
        console.error("PocketBase: загрузка notifications не удалась", error);
        setTimeout(() => alert("Не удалось загрузить уведомления. Проверьте коллекцию notifications и её List/View API Rules."), 0);
    }
    if (failed.length) {
        console.warn("Не загружены коллекции PocketBase:", failed.join(", "));
        setTimeout(() => alert("ВНИМАНИЕ: не удалось загрузить разделы: " + failed.join(", ") + ". Проверьте, что коллекции созданы и их List/View API Rules разрешают доступ текущему пользователю."), 0);
    }
}
async function saveCloudRecord(collection, record, existingId = null) {
    if (!pb?.authStore?.isValid || !currentAuthRecord?.id) throw new Error("Сессия истекла. Войдите заново.");
    if (!PB_COLLECTIONS[collection]) throw new Error(`Коллекция ${collection} не подключена.`);
    const payload = cloudPayload(collection, record);
    payload.authorId = payload.authorId || currentAuthRecord.id;
    payload.createdById = payload.createdById || currentAuthRecord.id;
    payload.author = collection === "archives" ? (payload.author || currentAuthRecord.id) : (payload.author || currentUser);
    payload.createdBy = payload.createdBy || currentUser;
    payload.updatedBy = currentUser;
    if (collection === "activity") payload.userId = currentAuthRecord.id;
    const saved = existingId
        ? await pb.collection(PB_COLLECTIONS[collection]).update(existingId, payload)
        : await pb.collection(PB_COLLECTIONS[collection]).create(payload);
    const normalized = normalizeCloudRecord(collection, saved);
    // Auto-link records by explicit archive/case identifiers (e.g. BR-OBS-001).
    // Link creation is best-effort and must never fail the underlying record save.
    try { await waAutoLinkSavedRecord(collection, normalized); }
    catch (linkError) { console.warn("WAYNE ARCHIVE: не удалось автоматически обновить связи", linkError); }
    return normalized;
}
async function deleteCloudRecord(collection, id) {
    if (!pb?.authStore?.isValid) throw new Error("Нет активной сессии PocketBase.");
    await pb.collection(PB_COLLECTIONS[collection]).delete(id);
}

function makeId() {
    return (
        Date.now().toString(36) +
        Math.random().toString(36).slice(2, 8)
    );
}

function today() {
    return new Date().toLocaleDateString("ru-RU");
}

function timestamp() {
    return new Date().toLocaleString("ru-RU");
}

function escapeHTML(value) {
    return String(value ?? "").replace(
        /[&<>"']/g,
        char => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        })[char]
    );
}

let currentUserRole = null;
let currentAuthRecord = null;

function isAdmin() {
    return currentUserRole === "admin";
}

// Записи доступны всем участникам для просмотра; изменять и удалять их
// может автор или BATMAN. Для старых записей без ID автора используем имя.
function recordOwnerId(record) {
    return record?.createdById || record?.authorId || "";
}
function canManageRecord(record) {
    if (!currentUser) return false;
    if (isAdmin()) return true;
    const ownerId = recordOwnerId(record);
    if (ownerId && currentAuthRecord?.id) return ownerId === currentAuthRecord.id;
    return (record?.createdBy || record?.author || record?.updatedBy) === currentUser;
}

function logActivity(message) {
    const entry = {id:makeId(), user:currentUser || "SYSTEM", userId:currentAuthRecord?.id || "", message, date:timestamp()};
    state.activity.unshift(entry); state.activity=state.activity.slice(0,300); save("activity");
    addNotification("СИСТЕМНОЕ СОБЫТИЕ", message, {type:"activity"});
    if (pb?.authStore?.isValid && currentAuthRecord?.id) {
        saveCloudRecord("activity", entry).then(saved => {
            state.activity = [saved, ...state.activity.filter(x=>x.id!==saved.id)].slice(0,300);
            renderActivity();
        }).catch(error=>console.warn("Не удалось записать журнал аудита:",error));
    }
    if (typeof renderActivity === "function") renderActivity();
    const recent=$("recent-activity");
    if(recent) recent.innerHTML=state.activity.slice(0,5).map(item=>`<article class="recent-activity-row"><span class="recent-activity-icon" aria-hidden="true">▤</span><div><b>${escapeHTML(item.message||"Системное событие")}</b><small>${escapeHTML(item.user||"SYSTEM")} · ${escapeHTML(item.date||"")}</small></div></article>`).join("");
}




/* =========================================
   SHARED FOLDERS — ARCHIVES / EVIDENCE / SECRETS / LAB
   Requires PocketBase collections: archive_folders, archive_folder_items.
========================================= */
const FOLDER_SECTIONS = {
    archives: {label:"Архивные файлы", host:"archive-list"},
    evidence: {label:"Доказательства", host:"evidence-list"},
    secrets: {label:"Секретные файлы", host:"secret-list"},
    lab: {label:"Техническая лаборатория", host:"lab-list"}
};
let sharedFolders = [];
let sharedFolderItems = [];
const folderView = {archives:"", evidence:"", secrets:"", lab:""};

function normalizeFolderSection(value) {
    const key = String(value || "").trim().toLowerCase();
    const aliases = {
        archive:"archives", archives:"archives", "архив":"archives", "архивные файлы":"archives",
        evidence:"evidence", "доказательства":"evidence",
        secret:"secrets", secrets:"secrets", "секретные файлы":"secrets",
        lab:"lab", laboratory:"lab", "technical-lab":"lab", "техническая лаборатория":"lab"
    };
    return aliases[key] || key;
}
function folderNameFor(id) {
    return sharedFolders.find(f => f.id === id)?.name || "";
}
function folderItemFor(section, recordId) {
    const normalizedSection = normalizeFolderSection(section);
    const normalizedId = String(recordId ?? "").trim();
    const exact = sharedFolderItems.find(x =>
        normalizeFolderSection(x.section) === normalizedSection &&
        String(x.recordId ?? "").trim() === normalizedId
    );
    if (exact) return exact;
    // Compatibility fallback for assignments created by earlier builds where
    // section could be blank/mislabelled. A record ID is unique in PocketBase.
    const candidates = sharedFolderItems.filter(x => String(x.recordId ?? "").trim() === normalizedId);
    return candidates.length === 1 ? candidates[0] : null;
}
function folderToolbarHTML(section) {
    const folders = sharedFolders.filter(f => normalizeFolderSection(f.section) === section);
    const selected = folderView[section] || "";
    const records = Array.isArray(state[section]) ? state[section] : [];
    const countIn = folderId => records.filter(record => folderItemFor(section, record.id)?.folderId === folderId).length;
    const unfiledCount = records.filter(record => !folderItemFor(section, record.id)?.folderId).length;
    const currentFolder = folders.find(folder => folder.id === selected);
    return `<section class="wa-folder-browser" id="wa-folder-toolbar-${section}">
      <div class="wa-folder-browser-head">
        <div class="wa-folder-browser-title"><span class="wa-folder-icon">▰</span><div><b>ПАПКИ</b><small>ОБЩАЯ СТРУКТУРА · ВИДНА ВСЕЙ КОМАНДЕ</small></div></div>
        <button type="button" class="primary-button wa-folder-create" data-folder-create="${section}">＋ СОЗДАТЬ ПАПКУ</button>
      </div>
      <div class="wa-folder-breadcrumb">
        <button type="button" data-folder-open="${section}:" class="${!selected ? "is-current" : ""}">Все записи <b>${records.length}</b></button>
        <span>›</span>
        ${currentFolder ? `<span class="wa-folder-current-name">▰ ${escapeHTML(currentFolder.name)}</span>` : selected==="__none__" ? `<span class="wa-folder-current-name">Без папки</span>` : `<span class="wa-folder-current-name">Общий список</span>`}
        ${selected ? `<button type="button" class="wa-folder-back" data-folder-open="${section}:">← КО ВСЕМ ЗАПИСЯМ</button>` : ""}
      </div>
      <div class="wa-folder-grid">
        ${folders.map(folder => `<article class="wa-folder-tile ${selected===folder.id?"is-selected":""}">
          <button type="button" class="wa-folder-tile-open" data-folder-open="${section}:${escapeHTML(folder.id)}">
            <span class="wa-folder-tile-icon">▰</span><span class="wa-folder-tile-copy"><b>${escapeHTML(folder.name)}</b><small>${countIn(folder.id)} ${countIn(folder.id)===1?"запись":"записей"}</small></span><span class="wa-folder-tile-arrow">›</span>
          </button>
          <div class="wa-folder-tile-actions">
            <button type="button" data-folder-rename="${escapeHTML(folder.id)}">Переименовать</button>
            ${isAdmin()?`<button type="button" class="wa-folder-delete" data-folder-delete="${escapeHTML(folder.id)}">Удалить</button>`:""}
          </div>
        </article>`).join("")}
        <button type="button" class="wa-folder-unfiled ${selected==="__none__"?"is-selected":""}" data-folder-open="${section}:__none__">
          <span>▤</span><b>Без папки</b><small>${unfiledCount} ${unfiledCount===1?"запись":"записей"}</small>
        </button>
        ${!folders.length?`<div class="wa-folder-empty">Папок пока нет. Создай первую, чтобы упорядочить материалы.</div>`:""}
      </div>
    </section>`;
}
function folderItemControl(section, record) {
    const folders = sharedFolders.filter(f => normalizeFolderSection(f.section) === section);
    const current = folderItemFor(section, record.id)?.folderId || "";
    return `<div class="wa-folder-move"><select aria-label="Папка для записи" data-folder-target="${section}" data-record-id="${escapeHTML(record.id)}">
      <option value="">Без папки</option>${folders.map(f=>`<option value="${escapeHTML(f.id)}" ${current===f.id?"selected":""}>${escapeHTML(f.name)}</option>`).join("")}
    </select><button type="button" data-folder-move="${section}" data-record-id="${escapeHTML(record.id)}">ПЕРЕМЕСТИТЬ</button></div>`;
}
function folderFilteredRecords(section, records) {
    const selected = folderView[section] || "";
    if (!selected) return records;
    if (selected === "__none__") return records.filter(r => !folderItemFor(section,r.id)?.folderId);
    return records.filter(r => folderItemFor(section,r.id)?.folderId === selected);
}
async function loadSharedFolders() {
    if (!pb?.authStore?.isValid) return;
    try {
        const [folders, items] = await Promise.all([
            pb.collection("archive_folders").getFullList({sort:"section,name"}),
            pb.collection("archive_folder_items").getFullList({sort:"created"})
        ]);
        // Replace caches only after both requests succeeded; a transient network
        // error must not make an already loaded folder tree disappear.
        sharedFolders = folders.map(folder => ({...folder, section:normalizeFolderSection(folder.section)}));
        sharedFolderItems = items.map(item => ({...item, section:normalizeFolderSection(item.section)}));

        // Repair older assignment rows whose section was omitted or stored under
        // a legacy label. Determine the section by matching the record ID against
        // the four source collections, then persist the corrected value.
        for (const item of sharedFolderItems) {
            const matches = Object.keys(FOLDER_SECTIONS).filter(section =>
                (Array.isArray(state[section]) ? state[section] : []).some(record =>
                    String(record.id) === String(item.recordId)
                )
            );
            if (matches.length === 1 && item.section !== matches[0]) {
                item.section = matches[0];
                try {
                    const saved = await pb.collection("archive_folder_items").update(item.id, {section:matches[0]});
                    Object.assign(item, saved, {section:matches[0]});
                } catch (repairError) {
                    console.warn("Не удалось автоматически исправить раздел привязки папки", item.id, repairError);
                }
            }
        }
        renderAllFolderSections();
    } catch (error) {
        console.error("Не удалось загрузить общие папки", error);
        alert("Не удалось загрузить общие папки. Проверьте коллекции archive_folders и archive_folder_items и их API Rules в PocketBase.");
    }
}
function renderAllFolderSections() {
    if (typeof renderArchives==="function") renderArchives();
    if (typeof renderEvidence==="function") renderEvidence();
    if (typeof renderSecrets==="function") renderSecrets();
    if (typeof renderLab==="function") renderLab();
}
async function createSharedFolder(section) {
    if (!FOLDER_SECTIONS[section] || !currentAuthRecord?.id) return;
    const name = prompt("Название новой папки:");
    if (!name || !name.trim()) return;
    try {
        const folder = await pb.collection("archive_folders").create({
            section, name:name.trim(), createdById:currentAuthRecord.id, createdBy:currentUser || ""
        });
        sharedFolders.push(folder);
        folderView[section] = folder.id;
        renderAllFolderSections();
    } catch(error) {
        console.error("Не удалось создать папку",error);
        alert("Не удалось создать папку. Проверьте Create API Rule и поля archive_folders.\n"+(error?.data?.message||error?.message||""));
    }
}
async function renameSharedFolder(id) {
    const folder=sharedFolders.find(f=>f.id===id); if(!folder)return;
    const name=prompt("Новое название папки:",folder.name||"");
    if(!name || !name.trim() || name.trim()===folder.name)return;
    try {
        const saved=await pb.collection("archive_folders").update(id,{name:name.trim()});
        sharedFolders=sharedFolders.map(f=>f.id===id?saved:f); renderAllFolderSections();
    } catch(error) {
        console.error("Не удалось переименовать папку",error);
        alert("Не удалось переименовать папку. Проверьте Update API Rule.\n"+(error?.data?.message||error?.message||""));
    }
}
async function deleteSharedFolder(id) {
    if(!isAdmin()){alert("Удалять папки может только пользователь с ролью admin.");return;}
    const folder=sharedFolders.find(f=>f.id===id);if(!folder)return;
    const count=sharedFolderItems.filter(x=>x.folderId===id && normalizeFolderSection(x.section)===normalizeFolderSection(folder.section)).length;
    if(count){alert(`В папке ещё ${count} записей. Сначала переместите их в другие папки или уберите из папки.`);return;}
    if(!confirm(`Удалить папку «${folder.name}»? Записи раздела не будут удалены.`))return;
    try {
        await pb.collection("archive_folders").delete(id);
        sharedFolders=sharedFolders.filter(f=>f.id!==id); if(folderView[folder.section]===id)folderView[folder.section]="";
        renderAllFolderSections();
    } catch(error) {
        console.error("Не удалось удалить папку",error);
        alert("Не удалось удалить папку. Удаление разрешено только admin.\n"+(error?.data?.message||error?.message||""));
    }
}
async function saveFolderAssignment(section, recordId, folderId) {
    section = normalizeFolderSection(section);
    const recordKey = String(recordId ?? "").trim();
    const matches = sharedFolderItems.filter(x => String(x.recordId ?? "").trim() === recordKey &&
        (normalizeFolderSection(x.section) === section || !FOLDER_SECTIONS[normalizeFolderSection(x.section)]));
    const existing = matches[0] || null;

    // Keep exactly one folder mapping per record. This also cleans duplicate
    // rows left behind by earlier versions of the folder feature.
    for (const duplicate of matches.slice(1)) {
        await pb.collection("archive_folder_items").delete(duplicate.id);
        sharedFolderItems = sharedFolderItems.filter(x => x.id !== duplicate.id);
    }

    if (existing && !folderId) {
        await pb.collection("archive_folder_items").delete(existing.id);
        sharedFolderItems = sharedFolderItems.filter(x => x.id !== existing.id);
    } else if (existing) {
        const saved = await pb.collection("archive_folder_items").update(existing.id,{section,folderId});
        sharedFolderItems = sharedFolderItems.map(x => x.id === existing.id ? {...saved,section} : x);
    } else if (folderId) {
        const saved = await pb.collection("archive_folder_items").create({
            section, recordId:recordKey, folderId, createdById:currentAuthRecord.id
        });
        sharedFolderItems.push({...saved,section});
    }
}
async function moveRecordToFolder(section, recordId, folderId) {
    if(!FOLDER_SECTIONS[section] || !currentAuthRecord?.id)return;
    const record=(state[section]||[]).find(r=>String(r.id)===String(recordId));
    if(!record)return;
    try {
        await saveFolderAssignment(section,recordId,folderId);
        renderAllFolderSections();
    } catch(error) {
        console.error("Не удалось переместить запись",error);
        alert("Не удалось переместить запись. Проверьте Create/Update/Delete API Rules коллекции archive_folder_items.\\n"+(error?.data?.message||error?.message||""));
    }
}
function renderFolderToolbar(section, host) {
    if(!host)return;
    const old=document.getElementById(`wa-folder-toolbar-${section}`);
    const html=folderToolbarHTML(section);
    if(old) old.outerHTML=html;
    else host.insertAdjacentHTML("beforebegin",html);
}
document.addEventListener("change",event=>{
    const filter=event.target.closest("[data-folder-filter]");
    if(filter){folderView[filter.dataset.folderFilter]=filter.value;renderAllFolderSections();}
});
document.addEventListener("click",event=>{
    const open=event.target.closest("[data-folder-open]");
    if(open){
        const [section, folderId] = open.dataset.folderOpen.split(":");
        if(FOLDER_SECTIONS[section]){
            folderView[section] = folderId || "";
            renderAllFolderSections();
        }
        return;
    }
    const create=event.target.closest("[data-folder-create]");
    if(create){createSharedFolder(create.dataset.folderCreate);return;}
    const rename=event.target.closest("[data-folder-rename]");
    if(rename){renameSharedFolder(rename.dataset.folderRename);return;}
    const del=event.target.closest("[data-folder-delete]");
    if(del){deleteSharedFolder(del.dataset.folderDelete);return;}
    const move=event.target.closest("[data-folder-move]");
    if(move){
        const selector=document.querySelector(`[data-folder-target="${move.dataset.folderMove}"][data-record-id="${CSS.escape(move.dataset.recordId)}"]`);
        moveRecordToFolder(move.dataset.folderMove,move.dataset.recordId,selector?.value||"");
    }
});

/* =========================================
   02. AUTHORIZATION
========================================= */

function showSystemNotice(message, type = "warning") {
    let notice = $("wa-system-notice");
    if (!notice) {
        notice = document.createElement("div");
        notice.id = "wa-system-notice";
        notice.className = "wa-system-notice";
        notice.setAttribute("role", "status");
        notice.setAttribute("aria-live", "polite");
        document.body.prepend(notice);
    }
    notice.className = `wa-system-notice is-${type}`;
    notice.textContent = String(message || "");
    notice.hidden = false;
}

async function login(event) {
    event.preventDefault();
    const identity = $("login-user")?.value.trim() || "";
    const password = $("login-password")?.value || "";
    const errorBox = $("login-error");
    const submitButton = $("login-form")?.querySelector('button[type="submit"]');
    let authenticated = false;

    if (!pb) {
        if (errorBox) {
            errorBox.textContent = "Не удалось загрузить библиотеку авторизации. Обновите страницу.";
            errorBox.hidden = false;
        }
        return;
    }

    if (submitButton) {
        submitButton.disabled = true;
        submitButton.setAttribute("aria-busy", "true");
    }

    try {
        const auth = await pb.collection("users").authWithPassword(identity, password);
        authenticated = true;
        currentAuthRecord = auth.record;
        currentUserRole = auth.record.role || "member";
        currentUser = auth.record.name || auth.record.username || identity;

        if (errorBox) {
            errorBox.hidden = true;
            errorBox.textContent = "";
        }
        $("login-screen").style.display = "none";
        $("current-user").textContent = String(currentUser).toUpperCase();
        $("access-level").textContent = isAdmin() ? "ADMINISTRATOR" : (currentAuthRecord?.accessLevel || "OPERATIVE").toUpperCase();
        if ($("admin-users-button")) $("admin-users-button").hidden = !isAdmin();

        logActivity("Выполнен вход в систему");
        await loadCloudCollections();
        await loadExpansionCollections();
        await loadRegisteredUsers();
        startPresenceTracking();

        // Re-key legacy location rows by PocketBase user ID (existing client behavior).
        let locationKeysMigrated = false;
        for (const user of registeredUsers) {
            if (!state.locations[user.id]) {
                const legacyKey = [user.username, user.name, user.email].find(value => value && state.locations[value]);
                if (legacyKey) {
                    const oldLocation = state.locations[legacyKey];
                    state.locations[user.id] = {...oldLocation, user:user.id, userId:user.id};
                    locationKeysMigrated = true;
                }
            }
        }
        if (locationKeysMigrated) {
            localStorage.setItem(STORAGE.locations, JSON.stringify(state.locations));
            queueCloudSync("locations");
        }

        await loadSharedFolders();
        await loadCharacterProfiles();
        await setupCharacterProfilesRealtime();
        startNotificationRefresh();
        refreshAll();
    } catch (error) {
        console.error("Ошибка после попытки входа:", error);
        if (authenticated || pb?.authStore?.isValid) {
            // Authentication succeeded: do not show a false password error or sign the user out.
            $("login-screen").style.display = "none";
            showSystemNotice("Вход выполнен, но не все разделы удалось инициализировать. Обновите страницу или проверьте соединение.", "warning");
            refreshAll();
        } else {
            if (errorBox) {
                errorBox.textContent = "ДОСТУП НЕ ПРЕДОСТАВЛЕН. ПРОВЕРЬТЕ ПОЗЫВНОЙ И ПАРОЛЬ.";
                errorBox.hidden = false;
            }
            $("login-password").value = "";
            $("login-password").focus();
        }
    } finally {
        if (submitButton) {
            submitButton.disabled = false;
            submitButton.removeAttribute("aria-busy");
        }
    }
}

function logout() {
    stopPresenceTracking();
    if (pb) pb.authStore.clear();
    currentUser = null; currentUserRole = null; currentAuthRecord = null;
    if (waNotificationRefreshTimer) clearInterval(waNotificationRefreshTimer);
    notificationItems = [];
    renderNotifications();
    $("login-screen").style.display = "flex";
    $("login-user").value = ""; $("login-password").value = "";
    if ($("login-error")) $("login-error").hidden = true;
    $("current-user").textContent = "GUEST";
    $("access-level").textContent = "GUEST";
    if ($("admin-users-button")) $("admin-users-button").hidden = true;
}

$("login-form").addEventListener("submit", login);
$("logout-button").addEventListener("click", logout);

// Создание аккаунтов доступно только пользователю с серверной ролью admin.
const adminUsersButton = $("admin-users-button");
if (adminUsersButton) adminUsersButton.addEventListener("click", () => {
    if (!isAdmin()) return;
    $("admin-users-modal").hidden = false;
});
if ($("admin-users-close")) $("admin-users-close").addEventListener("click", () => { $("admin-users-modal").hidden = true; });
if ($("admin-create-user-form")) $("admin-create-user-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const err = $("admin-create-user-error"), ok = $("admin-create-user-success");
    err.hidden = true; ok.hidden = true;
    if (!isAdmin() || !pb || !pb.authStore.isValid) { err.textContent = "Требуются действующая сессия администратора."; err.hidden = false; return; }
    const username = $("new-user-name").value.trim();
    const name = $("new-user-display").value.trim();
    const password = $("new-user-password").value;
    const passwordConfirm = $("new-user-password-confirm").value;
    if (password !== passwordConfirm) { err.textContent = "Пароли не совпадают."; err.hidden = false; return; }
    try {
        await pb.collection("users").create({ username, name, password, passwordConfirm, role: "member" });
        ok.textContent = `Учётная запись ${username} создана с ролью member.`; ok.hidden = false;
        $("admin-create-user-form").reset();
        logActivity(`Администратор создал учётную запись ${username}`);
    } catch (error) {
        err.textContent = error?.data?.data?.username?.message || error?.data?.data?.password?.message || error?.message || "Не удалось создать учётную запись.";
        err.hidden = false;
    }
});

// Восстанавливаем ранее подтверждённую сессию PocketBase.
(async function restorePocketBaseSession() {
    if (!pb || !pb.authStore.isValid) return;
    try {
        const record = await pb.collection("users").authRefresh();
        currentAuthRecord = record.record;
        currentUserRole = record.record.role || "member";
        currentUser = record.record.name || record.record.username;
        await loadCloudCollections();
        await loadExpansionCollections();
        await loadRegisteredUsers();
        startPresenceTracking();
        await loadSharedFolders();
        await loadCharacterProfiles();
        await setupCharacterProfilesRealtime();
        startNotificationRefresh();
        $("login-screen").style.display = "none";
        $("current-user").textContent = String(currentUser).toUpperCase();
        $("access-level").textContent = isAdmin() ? "ADMINISTRATOR" : (currentAuthRecord?.accessLevel || "OPERATIVE").toUpperCase();
        if ($("admin-users-button")) $("admin-users-button").hidden = !isAdmin();
        refreshAll();
    } catch (_) { pb.authStore.clear(); }
})();


/* =========================================
   03. CLOCK
========================================= */

function updateClock() {
    const clock = $("system-clock");
    if (clock) clock.textContent = new Date().toLocaleTimeString("ru-RU");
}

updateClock();

setInterval(updateClock, 1000);


/* =========================================
   04. NAVIGATION
========================================= */

function openTab(tabName) {

    document.querySelectorAll(".tab-content")
        .forEach(section => {
            section.classList.remove("active");
        });

    document.querySelectorAll(".nav-button")
        .forEach(button => {
            button.classList.remove("active");
        });

    const section = $(tabName);

    if (!section) return;

    section.classList.add("active");
    if (tabName === "map") {
        requestAnimationFrame(() => window.dispatchEvent(new Event("wa-gotham-map-visible")));
    }

    const button = document.querySelector(
        `.nav-button[data-tab="${tabName}"]`
    );

    if (button) {
        button.classList.add("active");
    }

    if (pb?.authStore?.isValid && currentAuthRecord?.id) sendPresenceHeartbeat(false);
    if (tabName === "dashboard") renderDashboard();
    if (tabName === "archives") renderArchives();
    if (tabName === "operations") renderOperations();
    if (tabName === "notes") renderNotes();
    if (tabName === "evidence") renderEvidence();
    if (tabName === "secret") renderSecrets();
    if (tabName === "medical") renderMedical();
    if (tabName === "alerts") renderAlerts();
    if (tabName === "activity") renderActivity();
    if (tabName === "cameras") renderGothamCameras();
    if (tabName === "investigations") { renderInvestigations(); renderCaseNetwork(); }
    if (tabName === "police") renderPoliceWave();
    if (tabName === "patrols") renderPatrols();
    if (tabName === "lab") renderLab();
    if (tabName === "contacts") renderContactDirectory();
    if (tabName === "character-profiles") loadCharacterProfiles();
    if (tabName === "detective-mode") {
        if (pb?.authStore?.isValid) {
            loadCharacterProfiles().then(() => window.WARefreshDetectiveLibrary?.());
        } else {
            window.WARefreshDetectiveLibrary?.();
        }
    }
    if (tabName === "profiles") renderAllProfiles();
    if (tabName === "batcom") $("chat-launcher")?.click();
    if (tabName === "record-links") renderRecordLinks();
    if (tabName === "garage") renderGarage();
    if (tabName === "diagnostics") renderDiagnostics();

}

document.querySelectorAll(".nav-button")
    .forEach(button => {

        button.addEventListener("click", () => {
            openTab(button.dataset.tab);
        });

    });


/* =========================================
   05. UNIVERSAL MODAL
========================================= */

function closeEditor() {

    $("editor-modal").classList.remove("show");

    $("editor-fields").innerHTML = "";

    editingRecord = null;

    activeCollection = null;

}

function closeDeleteModal() {

    $("delete-modal").classList.remove("show");

    pendingDelete = null;

}

$("close-modal").addEventListener("click", closeEditor);

$("cancel-modal").addEventListener("click", closeEditor);

$("cancel-delete").addEventListener(
    "click",
    closeDeleteModal
);

function fieldHTML(label, name, value = "", type = "text") {

    if (type === "textarea") {
        return `
            <div class="editor-field">
                <label for="field-${name}">
                    ${escapeHTML(label)}
                </label>

                <textarea
                    id="field-${name}"
                    name="${name}"
                    required
                >${escapeHTML(value)}</textarea>
            </div>
        `;
    }

    if (type === "select") {

        const optionList = value.options.slice();
        if (typeof value.current === "string" && value.current && !optionList.includes(value.current)) optionList.unshift(value.current);
        const options = optionList
            .map(option => `
                <option value="${escapeHTML(option)}">
                    ${escapeHTML(option)}
                </option>
            `).join("");

        return `
            <div class="editor-field">
                <label for="field-${name}">
                    ${escapeHTML(label)}
                </label>

                <select
                    id="field-${name}"
                    name="${name}"
                    required
                >
                    ${options}
                </select>
            </div>
        `;
    }

    return `
        <div class="editor-field">
            <label for="field-${name}">
                ${escapeHTML(label)}
            </label>

            <input
                id="field-${name}"
                name="${name}"
                type="${type}"
                value="${escapeHTML(value)}"
                required
            >
        </div>
    `;
}

function openEditor(collection, record = null) {

    if (!currentUser) return;
    if (record && !canManageRecord(record)) {
        alert("Изменять эту запись может только её автор или BATMAN.");
        return;
    }

    activeCollection = collection;

    editingRecord = record;

    const fields = $("editor-fields");

    fields.innerHTML = "";

    const configs = {

        archives: [
            ["Название", "title"],
            ["Категория", "category"],
            ["Статус дела", "status"],
            ["Теги (через запятую)", "tags"],
            ["Дополнительные лица (без ссылки на профиль)", "additionalCharacters", "textarea"],
            ["Связанные документы / ID", "relatedDocuments", "textarea"],
            ["Текст документа", "text", "textarea"]
        ],

        operations: [
            ["Название миссии", "title"],
            ["Ответственный командир", "lead"],
            ["Участники миссии (имена через запятую)", "team"],
            ["Дополнительные лица (без ссылки на профиль)", "additionalCharacters", "textarea"],
            ["Распределение ролей (имя: роль)", "roles", "textarea"],
            ["Район проведения", "area"],
            ["Маршрут / контрольные точки", "route", "textarea"],
            ["Дата начала", "operationDate", "date"],
            ["Крайний срок / дата завершения", "deadline", "date"],
            ["Время сбора", "startTime"],
            ["Плановое время завершения", "endTime"],
            ["Приоритет", "priority"],
            ["Статус миссии", "status"],
            ["Главная цель", "objective", "textarea"],
            ["Задачи и сроки (задача | дата | ответственный)", "tasks", "textarea"],
            ["План действий / этапы", "plan", "textarea"],
            ["Снаряжение и ресурсы", "equipment", "textarea"],
            ["Связанные дела, персонажи и улики", "relations", "textarea"],
            ["Отчёт после выполнения", "report", "textarea"],
            ["Результат / достигнутые цели", "outcome", "textarea"],
            ["Выводы и рекомендации", "lessons", "textarea"],
            ["Оперативные заметки", "description", "textarea"]
        ],

        notes: [
            ["Название заметки", "title"],
            ["Текст", "text", "textarea"]
        ],

        evidence: [
            ["Название улики", "title"], ["Категория", "category"], ["Статус", "status"],
            ["Связанная операция", "operationTitle"], ["ID операции", "operationId"], ["Связанное дело / ID", "case"],
            ["Персонажи", "relatedCharacters", "textarea"], ["Дополнительные лица (без ссылки на профиль)", "additionalCharacters", "textarea"], ["Подозреваемые", "suspects", "textarea"],
            ["Место обнаружения", "location"], ["Дата / период", "foundDate"], ["Комиксная основа", "comicReference"],
            ["Ссылка на изображение (URL)", "imageUrl"], ["Описание", "description", "textarea"],
            ["Экспертизы / результаты", "examinations", "textarea"], ["Цепочка хранения", "custodyChain", "textarea"]
        ],

        secrets: [
            ["Название файла", "title"],
            ["Уровень доступа", "level"],
            ["Содержание", "text", "textarea"]
        ],

        medical: [
            ["Имя участника", "person"],
            ["Известные заболевания", "illnesses", "textarea"],
            ["Анамнез (для противников)", "anamnesis", "textarea"],
            ["Тактика (для противников)", "tactics", "textarea"],
            ["Сильные стороны", "strengths", "textarea"],
            ["Слабые стороны", "weaknesses", "textarea"],
            ["История травм (дата | травма | лечение)", "injuryHistory", "textarea"],
            ["Осмотры (дата | специалист | заключение)", "examinations", "textarea"],
            ["Восстановление / реабилитация", "recovery", "textarea"],
            ["Ограничения и допуск к нагрузкам", "restrictions", "textarea"]
        ],

        alerts: [
            ["Заголовок", "title"], ["Уровень угрозы", "level"], ["Описание", "description", "textarea"]
        ],
        investigations: [
            ["Название расследования","title"],["Статус","status"],["Приоритет","priority"],["Район / место","area"],
            ["Ответственный","lead"],["Срок следующего действия","dueDate","date"],
            ["Связанные лица / улики / архивы","links","textarea"],["Персонажи (имена через запятую)","relatedCharacters","textarea"],["Дополнительные лица (без ссылки на профиль)","additionalCharacters","textarea"],["ID связанных дел","relatedCases","textarea"],["ID связанных улик","relatedEvidence","textarea"],["Рабочая гипотеза","hypothesis","textarea"],
            ["Следующий шаг","nextStep","textarea"],["Хронология / заметки","caseNotes","textarea"]
        ],
        policeWave: [
            ["Сообщение диспетчерской","title"],["Уровень угрозы","level"],["Район","area"],["Дополнительные лица (без ссылки на профиль)","additionalCharacters","textarea"],["Описание / радиопереговоры","description","textarea"]
        ],
        patrols: [
            ["Название патруля","title"],["Участники","members"],["Дополнительные лица (без ссылки на профиль)","additionalCharacters","textarea"],["Район / маршрут","route"],
            ["Время выхода","startTime"],["Время возвращения","endTime"],["Статус","status"],["Отчёт","report","textarea"]
        ],
        lab: [
            ["Название разработки","title"],["Ответственный специалист","owner"],["Категория / статус","status"],
            ["Версия / прототип","version"],["Описание и характеристики","description","textarea"],["Испытания / повреждения","testNotes","textarea"]
        ]
    };

    const labels = configs[collection];

    if (!labels) return;

    labels.forEach(([label, name, type]) => {

        const currentValue = record?.[name] || "";

        let html;

        if (type === "textarea") {

            html = fieldHTML(
                label,
                name,
                currentValue,
                "textarea"
            );

        } else if (["lead","area","members","route","owner","person"].includes(name)) {
            const optionsByName = {
                lead: USERS,
                owner: ["Люк Фокс","Люциус Фокс","Тим Дрейк","Барбара Гордон","Брюс Уэйн"],
                person: [...new Set([...allHeroes(),...allVillains()].map(p=>p.name))],
                area: ["Олд-Готэм","Ист-Энд","Блэкгейт","Норт-Энд","Чайна-таун","Парк-Роу","Трикорнер","Файнэшл-дистрикт","Робинсон-парк","Даунтаун","Готэм-Хайтс","Криминальная аллея","Нарроуз","Готэмская гавань"],
                members: USERS,
                route: ["Олд-Готэм → Ист-Энд","Блэкгейт → Готэмская гавань","Норт-Энд → Чайна-таун","Парк-Роу → Даунтаун","Трикорнер → Робинсон-парк","Патруль по периметру"]
            };
            const options = optionsByName[name] || [];
            html = fieldHTML(label,name,{options:["— выберите —",...options],current:currentValue},"select");
        } else if (collection === "evidence" && name === "category") {
            html = fieldHTML(label,name,{options:["УЛИКА С МЕСТА ПРЕСТУПЛЕНИЯ","ОРУДИЕ / ЭКИПИРОВКА","ДОКУМЕНТ","ХИМИЧЕСКИЙ ОБРАЗЕЦ","ЦИФРОВОЕ ДОКАЗАТЕЛЬСТВО","АРТЕФАКТ"],current:currentValue || "УЛИКА С МЕСТА ПРЕСТУПЛЕНИЯ"},"select");
        } else if (collection === "evidence" && name === "status") {
            html = fieldHTML(label,name,{options:["НОВАЯ","НА ЭКСПЕРТИЗЕ","ПОДТВЕРЖДЕНА","АРХИВИРОВАНА","СПОРНАЯ","УТРАЧЕНА"],current:currentValue || "НА ЭКСПЕРТИЗЕ"},"select");
        } else if (name === "status") {

            html = fieldHTML(
                label,
                name,
                {
                    options: [
                         "НОВОЕ","ПЛАНИРУЕТСЯ","ГОТОВА","ВЫПОЛНЯЕТСЯ","ПРИОСТАНОВЛЕНА","ОЖИДАЕТ","НАЗНАЧЕНО","В РАБОТЕ","НА МЕСТЕ","ОЖИДАЕТ ОТЧЁТА","ПРИОСТАНОВЛЕНО","ЗАВЕРШЕНА","ЗАВЕРШЕНО","ЗАКРЫТО","Стабильно","Наблюдение","Осмотр"
                    ],
                    current: currentValue || (activeCollection === "archives" ? "ОТКРЫТО" : "ПЛАНИРУЕТСЯ")
                },
                "select"
            );

        } else if (name === "level") {

            html = fieldHTML(
                label,
                name,
                {
                    options: [
                        "НИЗКИЙ",
                        "СРЕДНИЙ",
                        "ВЫСОКИЙ",
                        "КРИТИЧЕСКИЙ",
                        "OMEGA"
                    ]
                },
                "select"
            );

        } else if (name === "priority") {
            html = fieldHTML(label,name,{options:["СРЕДНИЙ","НИЗКИЙ","ВЫСОКИЙ","КРИТИЧЕСКИЙ"],current:currentValue || "СРЕДНИЙ"},"select");
        } else if (name === "category") {

            html = fieldHTML(
                label,
                name,
                {
                    options: [
                        "Операция",
                        "Расследование",
                        "Личное наблюдение",
                        "Технологии",
                        "Протокол",
                        "Прочее"
                    ]
                },
                "select"
            );

        } else {

            html = fieldHTML(
                label,
                name,
                currentValue
            );

        }

        fields.insertAdjacentHTML("beforeend", html);

        if (record && (name === "status" || name === "level" || name === "category")) {
            const select = fields.querySelector(
                `[name="${name}"]`
            );
            if (select) select.value = currentValue;
        }

    });

    if (FOLDER_SECTIONS[collection]) {
        const folderField=document.createElement("div");
        folderField.className="editor-field";
        const selectedFolder=folderItemFor(collection,record?.id)?.folderId || "";
        folderField.innerHTML=`<label for="record-folder-select">ПАПКА</label><select id="record-folder-select" name="__folderId"><option value="">Без папки</option>${sharedFolders.filter(f=>normalizeFolderSection(f.section)===collection).map(f=>`<option value="${escapeHTML(f.id)}" ${selectedFolder===f.id?"selected":""}>${escapeHTML(f.name)}</option>`).join("")}</select><small>Папки видны всем участникам команды.</small>`;
        fields.appendChild(folderField);
    }

    if (collection === "archives") {
        const people = [...allHeroes(), ...allVillains()];
        const picker = document.createElement("div");
        picker.className = "editor-field archive-people-picker";
        picker.innerHTML = `<label for="archive-people-search">ДЕЙСТВУЮЩИЕ ЛИЦА ИЗ БАЗЫ</label><input id="archive-people-search" type="search" placeholder="Найти персонажа..."><small>Выберите существующие профили. Для остальных используйте поле «Дополнительные лица» — они будут указаны без ссылки на профиль.</small><div class="archive-people-options">${people.map(person => `<label><input type="checkbox" name="characters" value="${escapeHTML(person.name)}" ${(record?.characters || []).includes(person.name) ? "checked" : ""}> ${escapeHTML(person.name)}</label>`).join("")}</div>`;
        fields.appendChild(picker);
        picker.querySelector("#archive-people-search").addEventListener("input", e => {
            picker.querySelectorAll(".archive-people-options label").forEach(label => label.hidden = !label.textContent.toLowerCase().includes(e.target.value.toLowerCase()));
        });
    }

    const attachmentPanel = document.createElement("div");
    attachmentPanel.className = "editor-field attachment-field";
    attachmentPanel.innerHTML = `
        <label for="record-images">ФОТОГРАФИИ / ВИЗУАЛЬНЫЕ МАТЕРИАЛЫ</label>
        <input id="record-images" type="file" accept="image/*" multiple>
        <small>До 4 новых изображений на запись. Фото будут уменьшены для экономии места.</small>
        <div class="attachment-preview" id="attachment-preview"></div>
    `;
    fields.appendChild(attachmentPanel);
    renderAttachmentPreview(record?.attachments || []);

    $("modal-title").textContent = record
        ? "РЕДАКТИРОВАНИЕ ЗАПИСИ"
        : "СОЗДАНИЕ ЗАПИСИ";

    $("editor-modal").classList.add("show");

}

/* =========================================
   READ-ONLY RECORD VIEWER
   Viewing is deliberately separate from editing.
========================================= */
let activeViewRecord = null;
const WA_VIEW_FIELD_LABELS = {
  title:"Название",name:"Название",category:"Категория",status:"Статус",priority:"Приоритет",
  area:"Район / место",location:"Место",lead:"Ответственный",owner:"Ответственный",
  dueDate:"Срок следующего действия",nextStep:"Следующий шаг",objective:"Цель",description:"Описание",
  text:"Содержание",links:"Связанные лица / улики / архивы",relatedDocuments:"Связанные документы",
  relatedCharacters:"Персонажи",additionalCharacters:"Дополнительные лица",relatedCases:"Связанные дела",
  relatedEvidence:"Связанные улики",suspects:"Подозреваемые",hypothesis:"Рабочая гипотеза",
  caseNotes:"Хронология / заметки",operationTitle:"Операция",operationId:"ID операции",case:"Связанное дело",
  foundDate:"Дата обнаружения",comicReference:"Комиксная основа",examinations:"Экспертизы / результаты",
  custodyChain:"Цепочка хранения",team:"Команда",members:"Участники",roles:"Распределение ролей",
  route:"Маршрут",operationDate:"Дата начала",deadline:"Крайний срок",startTime:"Время начала",
  endTime:"Время завершения",tasks:"Задачи и сроки",plan:"План действий",equipment:"Снаряжение и ресурсы",
  relations:"Связанные материалы",report:"Отчёт",outcome:"Результат",lessons:"Выводы и рекомендации",
  level:"Уровень угрозы",person:"Персонаж",illnesses:"Известные заболевания",anamnesis:"Анамнез",
  tactics:"Тактика",strengths:"Сильные стороны",weaknesses:"Слабые стороны",injuryHistory:"История травм",
  recovery:"Восстановление",restrictions:"Ограничения",version:"Версия",testNotes:"Испытания",
  tags:"Теги",date:"Дата",author:"Автор",createdBy:"Создал",updatedBy:"Последнее изменение",
  name:"Название",type:"Тип",specs_json:"Технические характеристики",caption:"Описание камеры",
  district:"Район",x:"Координата X",y:"Координата Y",phone:"Телефон",email:"Электронная почта",
  role:"Роль",accessLevel:"Уровень доступа",last_seen:"Последняя активность",page:"Текущий раздел"
};
const WA_VIEW_HIDDEN_FIELDS = new Set([
  "id","collectionId","collectionName","expand","created","updated","createdById","authorId",
  "historyEntries","attachments","imageUrl","files_json","session_key","password",
  "token","refreshToken","avatarData","__proto__"
]);
function waViewValue(value){
  if(value===null||value===undefined||value==="")return "";
  if(Array.isArray(value))return value.map(item=>typeof item==="object"?JSON.stringify(item):String(item)).join(" · ");
  if(typeof value==="object")return Object.entries(value).map(([k,v])=>`${k}: ${v}`).join(" · ");
  return String(value);
}
function openRecordViewer(collection,record,options={}){
  if(!record)return;
  if(collection==="secrets"&&!canAccessSecrets())return;
  if(collection==="medical"&&!canAccessMedical())return;
  activeViewRecord={collection,record};
  const title=record.title||record.name||record.person||record.alias||record.caption||record.id||"ЗАПИСЬ АРХИВА";
  const meta=WA_LINKABLE[collection];
  const kicker=meta?.label?`WAYNE ARCHIVE // ${meta.label.toUpperCase()}`:"WAYNE ARCHIVE // RECORD VIEW";
  const content=$("record-view-content");
  if(!content)return;
  const fields=Object.entries(record).filter(([key,value])=>
    !WA_VIEW_HIDDEN_FIELDS.has(key)&&value!==null&&value!==undefined&&value!==""&&
    !(typeof value==="object"&&!Array.isArray(value)&&!Object.keys(value).length)
  );
  const heroImage=record.imageUrl||record.image||"";
  const attachmentImages=Array.isArray(record.attachments)?record.attachments.filter(x=>typeof x==="string"&&x.startsWith("data:image/")):[];
  const fieldMarkup=fields.map(([key,value])=>{
    const label=WA_VIEW_FIELD_LABELS[key]||key.replace(/([A-Z])/g," $1").replace(/^./,c=>c.toUpperCase());
    const text=waViewValue(value);
    if(!text)return "";
    return `<article class="wa-view-field"><small>${escapeHTML(label)}</small><p>${escapeHTML(text)}</p></article>`;
  }).join("");
  const related=(waRecordLinks||[]).filter(link=>
    (link.source_collection===collection&&link.source_id===record.id)||
    (link.target_collection===collection&&link.target_id===record.id)
  ).filter(link=>{
    const other=link.source_collection===collection&&link.source_id===record.id
      ?{key:link.target_collection,id:link.target_id}:{key:link.source_collection,id:link.source_id};
    return (other.key!=="secrets"||canAccessSecrets())&&(other.key!=="medical"||canAccessMedical());
  }).map(link=>{
    const source=link.source_collection===collection&&link.source_id===record.id;
    const key=source?link.target_collection:link.source_collection;
    const id=source?link.target_id:link.source_id;
    const target=waResolveLinkedRecord(key,id);
    return `<button type="button" class="wa-view-related" data-view-related="${escapeHTML(key)}" data-view-related-id="${escapeHTML(id)}"><small>${escapeHTML(WA_LINKABLE[key]?.label||key)}</small><b>${escapeHTML(target?waRecordTitle(target):`Запись недоступна · ${id}`)}</b><span>ПРОСМОТР ↗</span></button>`;
  }).join("");
  content.innerHTML=`
    <div class="wa-view-record-topline"><span>${escapeHTML(collection.toUpperCase())}</span><span>${escapeHTML(record.id||"LOCAL RECORD")}</span></div>
    <h1 class="wa-view-record-name">${escapeHTML(title)}</h1>
    ${(record.status||record.priority||record.level)?`<div class="wa-view-badges">${record.status?`<span>${escapeHTML(record.status)}</span>`:""}${record.priority?`<span>${escapeHTML(record.priority)} ПРИОРИТЕТ</span>`:""}${record.level?`<span>${escapeHTML(record.level)} УРОВЕНЬ</span>`:""}</div>`:""}
    ${heroImage?`<img class="wa-view-hero-image" src="${escapeHTML(heroImage)}" alt="${escapeHTML(title)}">`:""}
    <div class="wa-view-fields">${fieldMarkup||'<p class="muted">Дополнительная информация отсутствует.</p>'}</div>
    ${attachmentImages.length?`<section class="wa-view-section"><h3>ВЛОЖЕННЫЕ МАТЕРИАЛЫ</h3><div class="wa-view-attachments">${attachmentImages.map((src,i)=>`<img src="${src}" alt="Вложение ${i+1}" loading="lazy">`).join("")}</div></section>`:""}
    ${related?`<section class="wa-view-section"><h3>СВЯЗАННЫЕ ДОКУМЕНТЫ / ДЕЛА · АВТОСВЯЗИ ПО ID</h3><div class="wa-view-related-grid">${related}</div></section>`:""}
    ${Array.isArray(record.history)&&record.history.length?`<details class="wa-view-history"><summary>ИСТОРИЯ ЗАПИСИ (${record.history.length})</summary><ol>${record.history.map(item=>`<li>${escapeHTML(item)}</li>`).join("")}</ol></details>`:""}
    <div class="wa-view-record-footer"><span>РЕЖИМ ТОЛЬКО ДЛЯ ЧТЕНИЯ</span><span>WAYNE ARCHIVE // BATCAVE CENTRAL DATABASE</span></div>`;
  $("record-view-kicker").textContent=kicker;
  $("record-view-title").textContent="ИНФОРМАЦИОННОЕ ДОСЬЕ";
  const edit=$("record-view-edit");
  const canEdit=!!PB_COLLECTIONS[collection]&&canManageRecord(record);
  edit.hidden=!canEdit;
  edit.textContent="РЕДАКТИРОВАТЬ";
  $("record-view-modal").classList.add("show");
  $("record-view-modal").setAttribute("aria-hidden","false");
  document.body.classList.add("wa-view-open");
  $("record-view-close")?.focus();
}
function closeRecordViewer(){
  const modal=$("record-view-modal");if(!modal)return;
  modal.classList.remove("show");modal.setAttribute("aria-hidden","true");
  document.body.classList.remove("wa-view-open");
  activeViewRecord=null;
}


/* =========================================
   06. SAVE FORM
========================================= */

function renderAttachmentPreview(images = []) {
    const preview = $("attachment-preview");
    if (!preview) return;
    preview.innerHTML = images.length
        ? images.map((src, index) => `
            <div class="attachment-thumb">
                <img src="${src}" alt="Прикреплённое изображение ${index + 1}">
                <span>СОХРАНЕНО</span>
            </div>
        `).join("")
        : '<span class="attachment-empty">Нет прикреплённых изображений</span>';
}

function compressImage(file) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => {
            image.onload = () => {
                const scale = Math.min(1, 900 / Math.max(image.width, image.height));
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, Math.round(image.width * scale));
                canvas.height = Math.max(1, Math.round(image.height * scale));
                canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL("image/jpeg", 0.68));
            };
            image.onerror = reject;
            image.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

$("editor-form").addEventListener("submit", async function(event) {
    event.preventDefault();
    if (!activeCollection) return;
    const submitButton = this.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    submitButton.textContent = "СОХРАНЕНИЕ...";
    try {
        const formData = new FormData(this);
        const data = Object.fromEntries(formData.entries());
        const collection = activeCollection;
        const selectedFolderId = data.__folderId || "";
        delete data.__folderId;
        if (collection === "archives") data.characters = formData.getAll("characters");
        const existing = editingRecord;
        const selectedFiles = Array.from($("record-images")?.files || []).slice(0, 4);
        const newImages = await Promise.all(selectedFiles.map(compressImage));
        const attachments = [...(existing?.attachments || []), ...newImages].slice(0, 8);
        let record;
        const historyStamp = timestamp();
        if (existing) {
            if (!canManageRecord(existing)) throw new Error("Недостаточно прав для изменения записи.");
            const changedFields = Object.keys(data).filter(key => String(existing[key] ?? "") !== String(data[key] ?? ""));
            record = {
                ...existing, ...data, attachments,
                author: existing.author || existing.createdBy || currentUser,
                updatedBy: currentUser,
                history: [...(existing.history || []), `Изменено: ${currentUser} · ${historyStamp}`],
                historyEntries: [...(existing.historyEntries || []), {at: historyStamp, by: currentUser, action: "ИЗМЕНЕНИЕ", changes: changedFields.map(key => ({field:key, from:String(existing[key] ?? ""), to:String(data[key] ?? "")}))}]
            };
        } else {
            record = {
                id: makeId(), ...data, attachments, author: currentUser,
                date: data.date || today(),
                history: [`Создано: ${currentUser} · ${historyStamp}`],
                historyEntries: [{at: historyStamp, by: currentUser, action: "СОЗДАНИЕ", changes: []}],
                createdBy: currentUser, createdById: currentAuthRecord?.id || "",
                authorId: currentAuthRecord?.id || "", updatedBy: currentUser
            };
        }
        if (collection === "notes") {
            record.author = currentUser;
            record.authorId = existing?.authorId || currentAuthRecord?.id;
            record.createdById = existing?.createdById || currentAuthRecord?.id;
            record.createdBy = existing?.createdBy || currentUser;
        }
        if (collection === "evidence") { record.author = currentUser; record.date = today(); }
        if (collection === "archives") {
            record.author = existing
                ? (existing.author || existing.createdBy || currentUser)
                : currentUser;
        }
        if (collection === "investigations") { record.status = record.status || "НОВОЕ"; record.priority = record.priority || "СРЕДНИЙ"; }
        if (collection === "operations") { record.status = record.status || "ПЛАНИРУЕТСЯ"; record.priority = record.priority || "СРЕДНИЙ"; }
        if (["investigations","policeWave","patrols","lab"].includes(collection)) {
            record.author = existing?.author || currentUser;
            record.date = existing?.date || timestamp();
            record.updatedAt = timestamp();
        }
        // Сначала подтверждаем запись на сервере. Локальный список обновляется
        // только после успешного ответа PocketBase — иначе пользователь не теряет данные.
        const existingCloudId = existing && /^[a-z0-9]{15}$/.test(String(existing.id || "")) ? existing.id : null;
        const savedRecord = await saveCloudRecord(collection, record, existingCloudId);
        if (FOLDER_SECTIONS[collection]) await saveFolderAssignment(collection, savedRecord.id, selectedFolderId);
        if (existing) {
            const index = state[collection].findIndex(item => item.id === existing.id);
            if (index !== -1) state[collection][index] = savedRecord;
            else state[collection].unshift(savedRecord);
        } else {
            state[collection].unshift(savedRecord);
        }
        save(collection);
        logActivity(existing
            ? "Изменена запись: " + (record.title || record.person)
            : "Создана запись: " + (record.title || record.person));
        closeEditor();
        refreshCollection(collection);
    } catch (error) {
        console.error("Attachment save error:", error);
        alert("Не удалось сохранить запись в общей базе PocketBase. Проверьте API Rules, названия коллекций и поля. Запись не была отмечена как сохранённая.\n\n" + (error?.data?.message || error?.message || "Неизвестная ошибка"));
    } finally {
        submitButton.disabled = false;
        submitButton.textContent = "СОХРАНИТЬ";
    }
});


/* =========================================
   07. DELETE SYSTEM
========================================= */

function askDelete(collection, id) {
    const record = state[collection].find(
        item => item.id === id
    );

    if (!record) return;
    if (!canManageRecord(record)) {
        alert("Удалить эту запись может только её автор или BATMAN.");
        return;
    }

    pendingDelete = {
        collection,
        id,
        record
    };

    $("delete-modal").classList.add("show");

}

$("confirm-delete").addEventListener(
    "click",
    async function() {

        if (!pendingDelete) return;

        const { collection, id, record } = pendingDelete;
        if (!canManageRecord(record)) {
            alert("Удалить эту запись может только её автор или BATMAN.");
            closeDeleteModal();
            return;
        }

        if (
            collection === "notes" &&
            record.author !== currentUser
        ) {
            alert("Вы можете удалять только собственные заметки.");
            closeDeleteModal();
            return;
        }

        if (!Array.isArray(record.historyEntries)) record.historyEntries = [];
        record.historyEntries.push({at: timestamp(), by: currentUser, action: "УДАЛЕНИЕ", changes: []});
        state.auditTrail = JSON.parse(localStorage.getItem("wayne_audit_trail_v1") || "[]");
        state.auditTrail.unshift({collection, recordId:id, title:record.title || record.person || "Запись", at:timestamp(), by:currentUser, action:"УДАЛЕНИЕ"});
        localStorage.setItem("wayne_audit_trail_v1", JSON.stringify(state.auditTrail.slice(0,1000)));
        try {
            await deleteCloudRecord(collection, id);
        } catch (error) {
            alert("Не удалось удалить запись из PocketBase. Проверьте права удаления.\n" + (error?.message || ""));
            return;
        }
        if (FOLDER_SECTIONS[collection]) {
            try { await saveFolderAssignment(collection,id,""); } catch(folderError) { console.warn("Не удалось очистить привязку папки удалённой записи",folderError); }
        }
        state[collection] = state[collection].filter(item => item.id !== id);
        save(collection);

        logActivity(
            "Удалена запись: " +
            (record.title || record.person || "Документ")
        );

        closeDeleteModal();

        refreshCollection(collection);

    }
);


/* =========================================
   08. UNIVERSAL CARD
========================================= */

function createCard(
    title,
    tag,
    description,
    meta,
    collection,
    record,
    canEdit = true,
    canDelete = true
) {

    const actions = [];

    // Показываем управление только автору записи и BATMAN.
    // Это не только скрывает недоступные действия, но и совпадает
    // с проверкой canManageRecord() в обработчиках.
    const mayManage = canManageRecord(record);

    if (canEdit && mayManage) {
        actions.push(`
            <button
                type="button"
                data-action="edit"
                data-collection="${collection}"
                data-id="${record.id}"
            >
                РЕДАКТИРОВАТЬ
            </button>
        `);
    }

    if (canDelete && mayManage) {
        actions.push(`
            <button
                type="button"
                class="danger-button"
                data-action="delete"
                data-collection="${collection}"
                data-id="${record.id}"
            >
                УДАЛИТЬ
            </button>
        `);
    }

    actions.push(`<button type="button" data-action="history" data-collection="${collection}" data-id="${record.id}">ИСТОРИЯ</button>`);

    return `
        <article class="data-card wa-clickable-record" data-record-card="${escapeHTML(collection)}" data-record-id="${escapeHTML(record.id)}" tabindex="0" role="button" aria-label="Открыть карточку: ${escapeHTML(title)}">

            <h3>${escapeHTML(title)}</h3>

            <span class="tag">
                ${escapeHTML(tag)}
            </span>

            <p>${escapeHTML(description)}</p>

            ${(record.attachments || []).length ? `
                <div class="record-gallery">
                    ${(record.attachments || []).map((src, index) => `
                        <button type="button" class="record-photo-button" data-photo="${src}" aria-label="Открыть фотографию ${index + 1}">
                            <img src="${src}" alt="Вложение ${index + 1}" loading="lazy">
                        </button>
                    `).join("")}
                </div>
            ` : ""}

            <small>
                ${escapeHTML(meta || "")}
            </small>

            <div class="data-card-actions">
                ${actions.join("")}
            </div>

        </article>
    `;

}


/* =========================================
   09. COLLECTION ACTIONS
========================================= */

document.addEventListener("click", function(event) {

    const button = event.target.closest("[data-action]");

    if (!button) return;

    const collection = button.dataset.collection;

    const id = button.dataset.id;

    const record = state[collection]?.find(
        item => item.id === id
    );

    if (!record) return;

    if (button.dataset.action === "view") {
        openRecordViewer(collection, record);
        return;
    }

    if (collection === "archives") {
        alert("АРХИВНЫЙ ФАЙЛ ДОСТУПЕН ТОЛЬКО ДЛЯ ЧТЕНИЯ. Используйте ДОПОЛНЕНИЕ-XX.");
        return;
    }

    if (button.dataset.action === "edit") {

        if (
            collection === "notes" &&
            record.author !== currentUser
        ) return;

        if (collection === "medical" && !canAccessMedical()) return;

        openEditor(collection, record);

    }

    if (button.dataset.action === "delete") {

        askDelete(collection, id);

    }

});


/* =========================================
   10. ARCHIVES
========================================= */

function characterProfileByName(name) {
    const key = String(name || "").trim().toLocaleLowerCase("ru");
    if (!key) return null;
    return characterProfiles.find(person =>
        String(person.name || "").trim().toLocaleLowerCase("ru") === key
    ) || null;
}
function linkedCharacterName(name) {
    const person = characterProfileByName(name);
    if (!person) return escapeHTML(name || "");
    return `<button type="button" class="archive-person-link" data-person-profile-id="${escapeHTML(person.id)}">${escapeHTML(name)}</button>`;
}
function linkedArchiveText(text) {
    // Ссылка создаётся только для точного имени из поля «ИМЯ» коллекции
    // character_profiles. Псевдонимы, склонённые формы и старые списки
    // героев/противников намеренно не используются.
    const source = escapeHTML(text || "");
    const profiles = characterProfiles
        .filter(person => String(person.name || "").trim())
        .map(person => ({id:String(person.id), name:String(person.name).trim()}));
    const byName = new Map(profiles.map(person => [person.name.toLocaleLowerCase("ru"), person]));
    const terms = [...new Set(profiles.map(person => person.name))]
        .sort((a,b) => b.length-a.length);
    if (!terms.length) return source.replace(/\\n|\n/g, "<br>");
    const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matcher = new RegExp(
        `(^|[^\\p{L}\\p{N}])(${terms.map(escapeRegExp).join("|")})(?=$|[^\\p{L}\\p{N}])`,
        "giu"
    );
    const linked = source.replace(matcher, (fullMatch, prefix, matchedName) => {
        const person = byName.get(matchedName.toLocaleLowerCase("ru"));
        if (!person) return fullMatch;
        return `${prefix}<button type="button" class="archive-person-link" data-person-profile-id="${escapeHTML(person.id)}">${matchedName}</button>`;
    });
    return linked.replace(/\\n|\n/g, "<br>");
}
function renderArchives() {
    const host=$("archive-list"); if(!host)return;
    renderFolderToolbar("archives",host);
    const query = ($("archive-search")?.value || "").toLowerCase();
    const filtered = folderFilteredRecords("archives",state.archives).filter(record =>
        `${record.title || ""}${record.category || ""}${record.author || ""}${record.status || ""}${record.text || ""}`.toLowerCase().includes(query)
    );
    $("archive-list").innerHTML = filtered.map(record => {
        const addenda = Array.isArray(record.addenda) ? record.addenda : [];
        const comments = Array.isArray(record.comments) ? record.comments : [];
        const photos = (record.attachments || []).map((src, index) =>
            `<button type="button" class="record-photo-button" data-photo="${src}" aria-label="Открыть фотографию ${index + 1}"><img src="${src}" alt="Вложение ${index + 1}" loading="lazy"></button>`
        ).join("");
        return `<article class="data-card archive-record wa-clickable-record" data-archive-id="${escapeHTML(record.id)}" data-record-card="archives" data-record-id="${escapeHTML(record.id)}" tabindex="0" role="button" aria-label="Открыть архивный файл: ${escapeHTML(record.title||"Без названия")}">
            <div class="archive-record-top"><span class="tag">${escapeHTML(record.category || "ARCHIVE")}</span><span class="archive-status status-${String(record.status || "НЕ УКАЗАН").toLowerCase().replace(/[^а-яёa-z0-9]+/g,"-")}">${escapeHTML(record.status || "СТАТУС НЕ УКАЗАН")}</span><small>CASE FILE // ${escapeHTML(record.date || "")}</small></div>
            <h3>${escapeHTML(record.title || "Без названия")}</h3>
            ${(record.tags||"").trim()?`<p class="wa-meta-line"><b>ТЕГИ:</b> ${escapeHTML(record.tags)}</p>`:""}
            ${(record.relatedDocuments||"").trim()?`<p class="wa-meta-line"><b>СВЯЗАННЫЕ ДОКУМЕНТЫ:</b> ${escapeHTML(record.relatedDocuments)}</p>`:""}
            ${(record.additionalCharacters||"").trim()?`<div class="archive-cast archive-unlinked-cast"><small>ДОПОЛНИТЕЛЬНЫЕ ЛИЦА · БЕЗ ПРОФИЛЕЙ</small><p>${escapeHTML(record.additionalCharacters)}</p></div>`:""}
            <p class="archive-document-text">${linkedArchiveText(record.text || "")}</p>
            ${(record.characters || []).length ? `<div class="archive-cast"><small>ДЕЙСТВУЮЩИЕ ЛИЦА</small><p>${record.characters.map(name => linkedCharacterName(name)).join(" · ")}</p></div>` : ""}
            ${photos ? `<div class="record-gallery">${photos}</div>` : ""}
            <small class="archive-byline">СОЗДАНО: ${escapeHTML(record.author || record.createdBy || "UNKNOWN")} · ${escapeHTML(record.date || "")}</small>
            <div class="archive-addenda"><h4>ДОПОЛНЕНИЯ К ДОСЬЕ</h4>
                ${addenda.map((item, i) => `<div class="addendum-entry"><b>ДОПОЛНЕНИЕ-${String(i+1).padStart(2,"0")}</b><p>${linkedArchiveText(item.text)}</p><small>ВНЕСЕНО: ${escapeHTML(item.author)} · ${escapeHTML(item.date)}</small></div>`).join("") || `<small class="muted">Дополнений пока нет.</small>`}
                ${currentUser && (record.author || record.createdBy) === currentUser ? `<button type="button" class="archive-addendum-button" data-archive-addendum="${escapeHTML(record.id)}">＋ ДОБАВИТЬ ДОПОЛНЕНИЕ</button>` : ""}
            </div>
            <div class="data-card-actions"><button type="button" data-action="view" data-collection="archives" data-id="${escapeHTML(record.id)}">ОТКРЫТЬ КАРТОЧКУ</button>${canManageRecord(record) ? `<button type="button" data-archive-edit="${escapeHTML(record.id)}">РЕДАКТИРОВАТЬ ДЕЛО / СТАТУС</button>` : ""}</div>
            ${folderItemControl("archives",record)}
            <div class="archive-comments"><h4>ОБСУЖДЕНИЕ / КОММЕНТАРИИ (${comments.length})</h4>
                ${comments.map(item => `<div class="archive-comment"><b>${escapeHTML(item.author)}</b><p>${linkedArchiveText(item.text)}</p><small>${escapeHTML(item.date)}</small></div>`).join("") || `<small class="muted">Комментариев пока нет.</small>`}
                <form class="archive-comment-form" data-archive-comment="${escapeHTML(record.id)}"><textarea name="comment" rows="2" maxlength="700" required placeholder="Оставить комментарий от текущего пользователя..."></textarea><button type="submit">ОТПРАВИТЬ</button></form>
            </div>
        </article>`;
    }).join("") || "<p>Архивных файлов не найдено.</p>";
    $("archive-count").textContent = state.archives.length;
}

$("archive-search").addEventListener(
    "input",
    renderArchives
);

$("add-archive").addEventListener(
    "click",
    () => openEditor("archives")
);


/* =========================================
   11. OPERATIONS
========================================= */

function renderOperations() {
    const host = $("operations-list");
    if (!host) return;
    const query = ($("operations-planner-search")?.value || "").trim().toLocaleLowerCase("ru");
    const statusFilter = $("operations-planner-status")?.value || "";
    const all = state.operations || [];
    const active = all.filter(r => !["ЗАВЕРШЕНА","ЗАВЕРШЕНО","ЗАКРЫТО"].includes(String(r.status || "").toUpperCase()));
    const overdue = active.filter(r => r.deadline && r.deadline < new Date().toISOString().slice(0,10));
    const completed = all.filter(r => ["ЗАВЕРШЕНА","ЗАВЕРШЕНО","ЗАКРЫТО"].includes(String(r.status || "").toUpperCase()));
    const overview = $("operations-planner-overview");
    if (overview) overview.innerHTML = `
        <article><small>ВСЕГО МИССИЙ</small><strong>${all.length}</strong></article>
        <article><small>АКТИВНЫЕ</small><strong>${active.length}</strong></article>
        <article><small>ПРОСРОЧЕНЫ</small><strong>${overdue.length}</strong></article>
        <article><small>ЗАВЕРШЕНЫ</small><strong>${completed.length}</strong></article>`;
    const filtered = all.filter(r => {
        const haystack = [r.title,r.lead,r.team,r.area,r.route,r.objective,r.equipment,r.status].join(" ").toLocaleLowerCase("ru");
        return (!query || haystack.includes(query)) && (!statusFilter || r.status === statusFilter);
    });
    host.innerHTML = filtered.map(r => {
        const isDone = ["ЗАВЕРШЕНА","ЗАВЕРШЕНО","ЗАКРЫТО"].includes(String(r.status || "").toUpperCase());
        const isLate = !isDone && r.deadline && r.deadline < new Date().toISOString().slice(0,10);
        const members = String(r.team || "").split(",").map(x=>x.trim()).filter(Boolean);
        const short = (v, fallback="Не указано") => escapeHTML(v || fallback);
        return `<article class="data-card mission-card wa-clickable-record ${isLate ? "mission-overdue" : ""}" data-record-card="operations" data-record-id="${escapeHTML(r.id)}" tabindex="0" role="button" aria-label="Открыть операцию: ${escapeHTML(r.title||"")}">
            <div class="mission-card-top"><span class="tag">${short(r.priority,"СРЕДНИЙ")}</span><span class="mission-status ${isDone?"mission-done":""}">${short(r.status,"ПЛАНИРУЕТСЯ")}</span></div>
            <h3>${short(r.title,"Без названия")}</h3>
            <p class="mission-objective"><b>ЦЕЛЬ:</b> ${short(r.objective,r.description || "Цель не внесена")}</p>
            <div class="mission-meta-grid">
                <div><small>КОМАНДИР</small><b>${short(r.lead)}</b></div>
                <div><small>РАЙОН</small><b>${short(r.area)}</b></div>
                <div><small>ДАТА НАЧАЛА</small><b>${short(r.operationDate)}</b></div>
                <div><small>ДЕДЛАЙН</small><b class="${isLate?"late-text":""}">${short(r.deadline || r.endTime, "Не задан")}${isLate?" · ПРОСРОЧЕНО":""}</b></div>
            </div>
            <p><b>УЧАСТНИКИ (${members.length}):</b> ${short(r.team)}</p>
            ${(r.additionalCharacters||"").trim()?`<p class="wa-meta-line"><b>ДОПОЛНИТЕЛЬНЫЕ ЛИЦА · БЕЗ ПРОФИЛЕЙ:</b> ${short(r.additionalCharacters)}</p>`:""}
            <p><b>МАРШРУТ:</b> ${short(r.route || r.area)}</p>
            <p><b>СНАРЯЖЕНИЕ:</b> ${short(r.equipment)}</p>
            <p><b>ЗАДАЧИ:</b> ${short(r.tasks)}</p>
            <p><b>ОТЧЁТ:</b> ${short(r.report, "Ожидает итогового отчёта")}</p>
            <div class="data-card-actions">
                <button type="button" data-action="view" data-collection="operations" data-id="${escapeHTML(r.id)}">ОТКРЫТЬ КАРТОЧКУ</button><button type="button" data-action="edit" data-collection="operations" data-id="${escapeHTML(r.id)}">РЕДАКТИРОВАТЬ</button>
                <button type="button" data-action="history" data-collection="operations" data-id="${escapeHTML(r.id)}">ИСТОРИЯ</button>
                ${!isDone ? `<button type="button" data-mission-complete="${escapeHTML(r.id)}">ЗАВЕРШИТЬ МИССИЮ</button>` : ""}
                <button type="button" class="danger-button" data-action="delete" data-collection="operations" data-id="${escapeHTML(r.id)}">УДАЛИТЬ</button>
            </div>
        </article>`;
    }).join("") || `<p class="lane-empty">Миссии по заданным условиям не найдены.</p>`;
    const count = $("operation-count");
    if (count) count.textContent = active.length;
}

$("add-operation").addEventListener(
    "click",
    () => openEditor("operations")
);


/* =========================================
   12. PERSONAL NOTES
========================================= */

function renderNotes() {

    const mine = state.notes.filter(
        item => isAdmin() || (recordOwnerId(item) && currentAuthRecord?.id
            ? recordOwnerId(item) === currentAuthRecord.id
            : item.author === currentUser)
    );

    $("notes-list").innerHTML = mine.map(record => {

        return createCard(
            record.title,
            "PRIVATE",
            record.text,
            record.date,
            "notes",
            record
        );

    }).join("") || "<p>Личных заметок пока нет.</p>";

}

$("add-note").addEventListener(
    "click",
    () => openEditor("notes")
);


/* =========================================
   13. EVIDENCE
========================================= */

function renderEvidence() {
    const host = $("evidence-list"); if (!host) return;
    renderFolderToolbar("evidence",host);
    const records = folderFilteredRecords("evidence",state.evidence || []);
    const query = ($("evidence-search")?.value || "").trim().toLocaleLowerCase("ru");
    const category = $("evidence-category-filter")?.value || "";
    const filtered = records.filter(r => (!category || r.category === category) && (!query || [r.title,r.operationTitle,r.case,r.relatedCharacters,r.suspects,r.location,r.description,r.comicReference,r.status].join(" ").toLocaleLowerCase("ru").includes(query)));
    const overview = `<div class="evidence-overview"><article><small>ВСЕГО МАТЕРИАЛОВ</small><b>${records.length}</b></article><article><small>НА ЭКСПЕРТИЗЕ</small><b>${records.filter(r=>r.status==="НА ЭКСПЕРТИЗЕ").length}</b></article><article><small>ПОДТВЕРЖДЕНО</small><b>${records.filter(r=>r.status==="ПОДТВЕРЖДЕНА").length}</b></article><article><small>АРХИВИРОВАНО</small><b>${records.filter(r=>r.status==="АРХИВИРОВАНА").length}</b></article></div>`;
    host.innerHTML = overview + filtered.map(r => `<article class="data-card evidence-card wa-clickable-record" data-record-card="evidence" data-record-id="${escapeHTML(r.id)}" tabindex="0" role="button" aria-label="Открыть улику: ${escapeHTML(r.title||"")}"><div class="evidence-card-art">${r.imageUrl ? `<img class="evidence-art" src="${escapeHTML(r.imageUrl)}" alt="${escapeHTML(r.title)}" loading="lazy">` : `<div class="evidence-placeholder"><span>WAYNE ARCHIVE</span><b>EVIDENCE</b><small>${escapeHTML(r.id||"WA-EVD")}</small></div>`}</div><div class="evidence-card-body"><div class="evidence-topline"><span class="tag">${escapeHTML(r.category||"ДОКАЗАТЕЛЬСТВО")}</span><span class="evidence-status">${escapeHTML(r.status||"НОВАЯ")}</span></div><small>${escapeHTML(r.id||"")}</small><h3>${escapeHTML(r.title||"Без названия")}</h3><p>${escapeHTML(r.description||"")}</p><p><b>ОПЕРАЦИЯ:</b> ${escapeHTML(r.operationTitle||r.operationId||"Не привязана")}</p><p><b>ДЕЛО:</b> ${escapeHTML(r.case||"Не указано")} · <b>МЕСТО:</b> ${escapeHTML(r.location||"Не указано")}</p><p><b>ПОДОЗРЕВАЕМЫЕ:</b> ${escapeHTML(r.suspects||"Не установлены")}</p><small class="evidence-reference">КОМИКСНАЯ ОСНОВА: ${escapeHTML(r.comicReference||"Не указана")}</small><details class="evidence-details"><summary>ЭКСПЕРТИЗА И ЦЕПОЧКА ХРАНЕНИЯ</summary><p>${escapeHTML(r.examinations||"Экспертиза не внесена")}</p><p>${escapeHTML(r.custodyChain||"Цепочка хранения не внесена")}</p></details><div class="data-card-actions"><button type="button" data-action="view" data-collection="evidence" data-id="${escapeHTML(r.id)}">ОТКРЫТЬ КАРТОЧКУ</button><button type="button" data-action="edit" data-collection="evidence" data-id="${escapeHTML(r.id)}">РЕДАКТИРОВАТЬ</button><button type="button" data-action="history" data-collection="evidence" data-id="${escapeHTML(r.id)}">ИСТОРИЯ</button><button type="button" class="danger-button" data-action="delete" data-collection="evidence" data-id="${escapeHTML(r.id)}">УДАЛИТЬ</button></div>${folderItemControl("evidence",r)}</div></article>`).join("") || "<p>Материалы не найдены.</p>";
}


$("add-evidence").addEventListener(
    "click",
    () => openEditor("evidence")
);
$("evidence-search")?.addEventListener("input", renderEvidence);
$("evidence-category-filter")?.addEventListener("change", renderEvidence);


/* =========================================
   14. SECRET FILES
========================================= */

function canAccessSecrets() {

    return isAdmin() || currentAuthRecord?.accessLevel === "secret_access";

}

function renderSecrets() {

    if (!canAccessSecrets()) {

        $("secret-list").innerHTML = `
            <p class="restricted-message">
                ACCESS DENIED.
                <br>
                ДОСТУП К СЕКРЕТНЫМ ФАЙЛАМ ЗАПРЕЩЁН.
            </p>
        `;

        return;

    }

    const host=$("secret-list");
    renderFolderToolbar("secrets",host);
    host.innerHTML = folderFilteredRecords("secrets",state.secrets).map(record =>
        `<div class="wa-folder-record">${createCard(record.title,record.level,record.text,record.author,"secrets",record)}${folderItemControl("secrets",record)}</div>`
    ).join("") || "<p>В этой папке пока нет файлов.</p>";

}

$("add-secret").addEventListener(
    "click",
    () => {

        if (!canAccessSecrets()) {
            alert("Доступ запрещён.");
            return;
        }

        openEditor("secrets");

    }
);


/* =========================================
   15. MEDICAL RECORDS
========================================= */

function ensureAllRosterMedicalCards(){ /* disabled: no automatic character-derived records */ }
function renderMedical() {
    if (!canAccessMedical()) { $("medical-list").innerHTML = '<p class="restricted-message">ACCESS DENIED. ДОСТУП К МЕДИЦИНСКИМ ДАННЫМ ОГРАНИЧЕН.</p>'; return; }
    ensureAllRosterMedicalCards();
    const records = state.medical;
    $("medical-list").innerHTML = records.map(record => `
      <details class="medical-dossier" data-record-card="medical" data-record-id="${escapeHTML(record.id)}">
        <summary><strong>${escapeHTML(record.person)}</strong><span>${escapeHTML(record.status || "МЕДКАРТА")}</span><b>＋</b></summary>
        <div class="medical-dossier-body">
          ${record.kind === "villain" ? `<div><small>АНАМНЕЗ</small><p>${escapeHTML(record.anamnesis || "Нет подтверждённых данных; требуется осмотр")}</p></div>` : ""}
          <div><small>ИЗВЕСТНЫЕ ЗАБОЛЕВАНИЯ / СОСТОЯНИЯ</small><p>${escapeHTML(record.illnesses || "Не выявлено по имеющимся записям")}</p></div>
          ${record.kind === "villain" ? `<div><small>ТАКТИКА / ОСОБЕННОСТИ ПОВЕДЕНИЯ</small><p>${escapeHTML(record.tactics || "Не установлено")}</p></div>` : ""}
          <div><small>СИЛЬНЫЕ СТОРОНЫ</small><p>${escapeHTML(record.strengths || "Требуется дополнительное наблюдение")}</p></div>
          <div><small>СЛАБЫЕ СТОРОНЫ</small><p>${escapeHTML(record.weaknesses || "Ограничения уточняются после осмотра")}</p></div>
          <div><small>ИСТОРИЯ ТРАВМ</small><p>${escapeHTML(record.injuryHistory || "Записи отсутствуют")}</p></div>
          <div><small>ОСМОТРЫ</small><p>${escapeHTML(record.examinations || "Записи отсутствуют")}</p></div>
          <div><small>ВОССТАНОВЛЕНИЕ</small><p>${escapeHTML(record.recovery || "Не указано")}</p></div>
          <div><small>ОГРАНИЧЕНИЯ / ДОПУСК</small><p>${escapeHTML(record.restrictions || "Не указаны; требуется индивидуальная оценка")}</p></div>
          <button type="button" data-action="view" data-collection="medical" data-id="${escapeHTML(record.id)}">ОТКРЫТЬ КАРТОЧКУ</button><button type="button" class="primary-button" data-medical-edit="${escapeHTML(record.id)}">РЕДАКТИРОВАТЬ КАРТУ</button>
          <small class="medical-disclaimer">${escapeHTML(record.sourceNote || "Заметка Брюса Уэйна · предварительная оценка, не заменяет медицинский осмотр.")}</small>
        </div>
      </details>`).join("") || "<p>Медицинских карт пока нет.</p>";
}



$("add-medical").addEventListener(
    "click",
    () => {

        if (!canAccessMedical()) {
            alert("Недостаточно прав.");
            return;
        }

        openEditor("medical");

    }
);


/* =========================================
   16. ALERTS
========================================= */

function renderAlerts() {

    $("alerts-list").innerHTML =
        state.alerts.map(record => {

            return createCard(
                record.title,
                record.level,
                record.description,
                `Автор: ${record.author} · ${record.date}`,
                "alerts",
                record
            );

        }).join("") || "<p>Предупреждений нет.</p>";

}

$("add-alert").addEventListener(
    "click",
    () => openEditor("alerts")
);


/* =========================================
   17. ACTIVITY LOG
========================================= */

function renderActivity() {
    const host = $("activity-list");
    if (!host) return;
    host.innerHTML = state.activity.map(record => `
        <article class="activity-log-row">
            <span class="activity-log-icon" aria-hidden="true">▤</span>
            <div class="activity-log-copy">
                <b>${escapeHTML(record.message || "Системное событие")}</b>
                <small>${escapeHTML(record.user || "SYSTEM")}</small>
            </div>
            <time>${escapeHTML(record.date || "")}</time>
        </article>
    `).join("") || '<p class="empty-state">Журнал пока пуст.</p>';
    const recent = $("recent-activity");
    if (recent) recent.innerHTML = state.activity.slice(0, 5).map(record => `
        <article class="recent-activity-row">
            <span class="recent-activity-icon" aria-hidden="true">▤</span>
            <div><b>${escapeHTML(record.message || "Системное событие")}</b><small>${escapeHTML(record.user || "SYSTEM")} · ${escapeHTML(record.date || "")}</small></div>
        </article>
    `).join("") || '<p class="empty-state">Ожидание активности системы...</p>';
}


/* =========================================
   18. TRACKING
========================================= */

/* =========================================
   20. DASHBOARD
========================================= */

function formatPresenceAge(timestamp) {
    const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (seconds < 60) return "только что";
    if (seconds < 3600) return `${Math.floor(seconds / 60)} мин. назад`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)} ч. назад`;
    return `${Math.floor(seconds / 86400)} дн. назад`;
}

function renderDashboard() {
    const operations = state.operations || [];
    const isDone = item => ["ЗАВЕРШЕНА", "ЗАВЕРШЕНО", "ЗАКРЫТО"].includes(String(item.status || "").toUpperCase());
    const active = operations.filter(item => !isDone(item));
    const todayISO = new Date().toISOString().slice(0, 10);
    const overdue = active.filter(item => item.deadline && item.deadline < todayISO);
    if ($("archive-count")) $("archive-count").textContent = state.archives.length;
    if ($("operation-count")) $("operation-count").textContent = active.length;
    if ($("dash-active-count")) $("dash-active-count").textContent = active.length;
    if ($("dash-overdue-count")) $("dash-overdue-count").textContent = overdue.length;
    const missionHost = $("dashboard-active-missions");
    if (missionHost) {
        missionHost.innerHTML = active.slice(0, 3).map((item, index) => {
            const late = item.deadline && item.deadline < todayISO;
            const status = String(item.status || "ПЛАНИРУЕТСЯ");
            const statusClass = /заверш|закрыт/i.test(status) ? "done" : /анализ|ожида/i.test(status) ? "review" : "progress";
            return `<article class="dashboard-mission-row ${late ? "is-late" : ""}" data-dashboard-tab="operations" tabindex="0" role="button" aria-label="Открыть операции: ${escapeHTML(item.title || "без названия")}">
                <span class="mission-thumb mission-thumb-${index + 1}" aria-hidden="true"></span>
                <div class="dashboard-mission-copy"><b>${escapeHTML(item.title || "МИССИЯ БЕЗ НАЗВАНИЯ")}</b><small>${escapeHTML(item.area || "РАЙОН НЕ УКАЗАН")} · ${escapeHTML(item.lead || "КОМАНДИР НЕ НАЗНАЧЕН")}</small><i class="mission-progress"><em style="width:${statusClass === "done" ? 100 : statusClass === "review" ? 42 : 52}%"></em></i></div>
                <span class="dashboard-mission-status ${statusClass}">${escapeHTML(status)}</span>
            </article>`;
        }).join("") || `<p class="empty-state">Активных операций пока нет. Создайте новую операцию в центре управления.</p>`;
    }
    const teamHost = $("dashboard-online-team");
    const team = Array.isArray(registeredUsers) ? [...registeredUsers] : [];
    const presenceByUser = new Map();
    const now = Date.now();
    for (const record of (presenceRecords || [])) {
        const seen = new Date(record.last_seen || 0).getTime();
        const active = record.page !== "__offline__" && Number.isFinite(seen) && (now - seen) <= PRESENCE_ONLINE_WINDOW_MS;
        const prior = presenceByUser.get(record.user);
        if (active && (!prior || new Date(record.last_seen) > new Date(prior.last_seen))) presenceByUser.set(record.user, record);
        else if (!prior) presenceByUser.set(record.user, record);
    }
    const presencePageLabel = page => ({
        dashboard:"Обзор системы", archives:"Архивные файлы", evidence:"Доказательства",
        secrets:"Секретные файлы", operations:"Операции", investigations:"Расследования",
        map:"Карта Готэма", cameras:"Камеры Готэма", contacts:"Контакты",
        activity:"Журнал активности", notes:"Личные заметки", medical:"Медицинский архив",
        alerts:"Предупреждения", profiles:"Профили", "character-profiles":"Досье персонажей"
    }[page] || "В сети");
    const getPresence = member => {
        const record = presenceByUser.get(member?.id);
        const seen = record ? new Date(record.last_seen).getTime() : 0;
        const online = !!record && record.page !== "__offline__" && Number.isFinite(seen) && (now - seen) <= PRESENCE_ONLINE_WINDOW_MS;
        return {online, record, seen};
    };
    team.sort((a,b) => Number(getPresence(b).online)-Number(getPresence(a).online) || getPresence(b).seen-getPresence(a).seen || userLabel(a).localeCompare(userLabel(b),"ru"));
    const onlineCount = team.filter(member => getPresence(member).online).length;
    if ($("dash-team-count")) $("dash-team-count").textContent = `${onlineCount}/${team.length}`;
    if (teamHost) {
        teamHost.innerHTML = team.map((member, index) => {
            const label = userLabel(member);
            const initials = String(label || "WA").trim().split(/\\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase();
            const presence = getPresence(member);
            const detail = presence.online
                ? `В сети · ${escapeHTML(presencePageLabel(presence.record.page))}`
                : presence.seen ? `Был(а) ${formatPresenceAge(presence.seen)}` : "Не в сети · ещё не входил(а)";
            return `<article class="dashboard-team-row" data-dashboard-tab="contacts" tabindex="0" role="button" aria-label="Открыть контакты: ${escapeHTML(label)}"><span class="team-avatar-fallback">${escapeHTML(initials)}</span><div><b>${escapeHTML(label)}</b><small><i class="team-dot ${presence.online ? "online" : ""}"></i>${detail}</small></div></article>`;
        }).join("") || `<p class="team-empty">Зарегистрированные профили не найдены.</p>`;
    }
}



document.addEventListener("click", event => {
    const shortcut = event.target.closest("[data-dashboard-tab]");
    if (shortcut) openTab(shortcut.dataset.dashboardTab);
});
document.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " ") && event.target.matches('[role="button"][data-dashboard-tab]:not(button)')) {
        event.preventDefault();
        openTab(event.target.dataset.dashboardTab);
    }
});

/* =========================================
   21. EQUIPMENT
========================================= */

const equipment = [
    { title: "Бэт-костюм", category: "ARMOR", description: "Модульная броня с защитой от порезов, ударов и баллистических повреждений. Композитные пластины сохраняют подвижность." },
    { title: "Броня Найтвинга", category: "ARMOR", description: "Лёгкий усиленный костюм для акробатики, скрытного передвижения и ближнего боя." },
    { title: "Костюм Красного Колпака", category: "ARMOR", description: "Защитная экипировка с усиленными вставками и шлемом с HUD-интерфейсом." },
    { title: "Бэтаранги", category: "GADGET", description: "Метательные устройства разных форм: стандартные, светошумовые, магнитные и тросовые." },
    { title: "Крюк-кошка", category: "GADGET", description: "Компактная пусковая система для подъёма на высоту и перемещения между зданиями." },
    { title: "Дымовые гранаты", category: "GADGET", description: "Создают плотную завесу для отхода, укрытия гражданских или смены позиции." },
    { title: "ЭМИ-заряд", category: "GADGET", description: "Кратковременно выводит из строя электронные устройства и системы наблюдения." },
    { title: "Гель-взрывчатка", category: "GADGET", description: "Специальный гель для контролируемого разрушения преград и создания проходов." },
    { title: "Ультразвуковой излучатель", category: "GADGET", description: "Устройство для отпугивания или привлечения летучих мышей, а также акустической дезориентации." },
    { title: "Детективный сканер", category: "FORENSICS", description: "Анализирует следы, волокна, отпечатки и химические остатки на месте преступления." },
    { title: "Набор криминалиста", category: "FORENSICS", description: "Контейнеры для образцов, реагенты, пинцеты, перчатки и инструменты фиксации улик." },
    { title: "Линзы с режимами зрения", category: "OPTICS", description: "Переключение между тепловым, ночным, электромагнитным и аналитическим режимами." },
    { title: "Коммуникатор Бэт-семьи", category: "COMMS", description: "Защищённая связь с каналами команды, аварийными маяками и резервными частотами." },
    { title: "Мини-дрон-разведчик", category: "SURVEILLANCE", description: "Бесшумный аппарат для наблюдения за объектами и передачи видео в реальном времени." },
    { title: "Трекер-маяк", category: "SURVEILLANCE", description: "Компактный маяк для маркировки транспорта, предметов или зон наблюдения." },
    { title: "Посох Робина", category: "WEAPON", description: "Складной боевой посох с модульными секциями и нескользящими рукоятями." },
    { title: "Электрошоковые диски", category: "NON-LETHAL", description: "Нелетальные устройства временного обездвиживания, используемые в полевых операциях." },
    { title: "Тросовый пускатель", category: "GADGET", description: "Устройство для фиксации троса, страховки и быстрого перемещения по вертикали." },
    { title: "Бэтмобиль", category: "VEHICLE", description: "Бронированный высокомобильный транспорт с навигацией, диагностикой и защищённым каналом связи." },
    { title: "Бэтцикл", category: "VEHICLE", description: "Манёвренный транспорт для узких улиц и скоростного преследования." },
    { title: "Бэткрыло", category: "VEHICLE", description: "Воздушная платформа для наблюдения, транспортировки и эвакуации." },
    { title: "Медицинский полевой комплект", category: "MEDICAL", description: "Аптечка, гемостатические материалы, перевязочные средства и диагностические датчики." },
    { title: "Защитные наручи", category: "ARMOR", description: "Усиленные наручи для блокирования ударов и защиты предплечий." },
    { title: "Маскировочный плащ", category: "STEALTH", description: "Ткань с малозаметным покрытием для скрытного перемещения в тёмных зонах." }
];

function renderEquipment() {
    $("equipment-list").innerHTML = equipment.map((item,index) => `
        <article class="data-card equipment-card" data-equipment-id="equipment-${index}">
            <div class="profile-topline">
                <span class="tag">${escapeHTML(item.category)}</span>
                <span class="profile-code">WAYNE TECH</span>
            </div>
            <h3>${escapeHTML(item.title)}</h3>
            <p>${escapeHTML(item.description)}</p>
        </article>
    `).join("");
}


/* =========================================
   22. ALLIES / PERSONNEL DATABASE
========================================= */

const heroes = [
    { name: "Брюс Уэйн", alias: "BATMAN", role: "Основатель Бэт-семьи · Детектив · Стратег", status: "Активен", description: "Главный координатор операций Готэма. Известен аналитическим мышлением, подготовкой в боевых искусствах и многоуровневым планированием.", skills: "Детективная работа, тактика, инженерия, рукопашный бой, управление ресурсами.", base: "Бэт-пещера" },
    { name: "Тим Дрейк", alias: "RED ROBIN", role: "Аналитик · Технологический специалист", status: "Активен", description: "Один из лучших детективных умов команды. Специализируется на анализе данных, цифровых следах и координации расследований.", skills: "Криптоанализ, программирование, дедукция, тактическое планирование.", base: "Бэт-пещера / Готэм" },
    { name: "Дэмиан Уэйн", alias: "ROBIN", role: "Полевой оперативник", status: "Активен", description: "Сын Брюса Уэйна, воспитан Лигой Теней. Обладает исключительной дисциплиной и подготовкой, иногда действует импульсивно.", skills: "Боевые искусства, скрытность, холодное оружие, выслеживание.", base: "Бэт-пещера" },
    { name: "Дик Грейсон", alias: "NIGHTWING", role: "Полевой лидер · Акробат", status: "Активен", description: "Бывший первый Робин. Работает в Блэдхейвене и Готэме, поддерживает команду как опытный лидер и посредник.", skills: "Акробатика, рукопашный бой, лидерство, расследования.", base: "Блэдхейвен / Готэм" },
    { name: "Джейсон Тодд", alias: "RED HOOD", role: "Оперативник · Тактик", status: "Активен", description: "Бывший Робин, предпочитает автономный стиль работы. Имеет сложную историю отношений с Бэтменом, но остаётся важным союзником.", skills: "Тактика, рукопашный бой, наблюдение, криминальные сети.", base: "Готэм" },
    { name: "Барбара Гордон", alias: "ORACLE / BATGIRL", role: "Разведка · Кибербезопасность", status: "Активен", description: "Ключевой информационный центр команды. Организует защищённую связь, анализирует городские камеры и координирует полевые группы.", skills: "Хакерская экспертиза, OSINT, координация, расследования.", base: "Часовая башня" },
    { name: "Альфред Пенниуорт", alias: "ALFRED", role: "Медицинская поддержка · Логистика", status: "Активен", description: "Многолетний доверенный человек семьи Уэйнов. Поддерживает инфраструктуру пещеры, оказывает первую помощь и обеспечивает команду.", skills: "Медицина, логистика, безопасность, кризисная поддержка.", base: "Бэт-пещера / Поместье Уэйнов" },
    { name: "Стефани Браун", alias: "SPOILER", role: "Разведка · Полевой оперативник", status: "Активна", description: "Героиня, известная находчивостью и настойчивостью. Работала под несколькими именами и неоднократно помогала Бэт-семье.", skills: "Скрытность, наблюдение, импровизация, расследования.", base: "Готэм" },
    { name: "Кассандра Кейн", alias: "ORPHAN / BATGIRL", role: "Элитный боец · Скрытное проникновение", status: "Активна", description: "Воспитана как оружие и обучена читать движения тела. Со временем стала одним из самых надёжных защитников Готэма.", skills: "Рукопашный бой, чтение языка тела, скрытность, перехват.", base: "Готэм / Бэт-пещера" },
    { name: "Дюк Томас", alias: "THE SIGNAL", role: "Дневной патруль · Метачеловек", status: "Активен", description: "Оперативник, действующий преимущественно днём. Его способности связаны с восприятием света и визуальной информации.", skills: "Патрулирование, расследование, тактика, особое зрительное восприятие.", base: "Готэм" },
    { name: "Кейт Кейн", alias: "BATWOMAN", role: "Независимый союзник · Тактическая подготовка", status: "Активна", description: "Опытный боец с военной подготовкой. Действует самостоятельно, но может сотрудничать с Бэт-семьёй в общих делах.", skills: "Военная тактика, рукопашный бой, разведка, планирование.", base: "Готэм" },
    { name: "Люк Фокс", alias: "BATWING", role: "Инженер · Полевой оперативник", status: "Активен", description: "Специалист Wayne Enterprises, использующий высокотехнологичную броню и оборудование. Совмещает инженерные навыки с полевой работой.", skills: "Инженерия, пилотирование, диагностика систем, тактика.", base: "Готэм / Wayne Enterprises" },
    { name: "Люциус Фокс", alias: "WAYNE ENTERPRISES", role: "Научный консультант · Управление технологиями", status: "Активен", description: "Руководитель и ключевой технологический партнёр Wayne Enterprises. Обеспечивает разработку и обслуживание оборудования.", skills: "Инженерия, управление разработками, корпоративная безопасность.", base: "Wayne Enterprises" },
    { name: "Селина Кайл", alias: "CATWOMAN", role: "Союзник переменного статуса · Инфильтрация", status: "Независимый союзник", description: "Опытная воровка и информатор, чьи интересы часто пересекаются с защитой Готэма. Доверие зависит от конкретной операции.", skills: "Акробатика, скрытность, проникновение, работа с криминальными контактами.", base: "Готэм" },
    { name: "Лесли Томпкинс", alias: "MEDICAL SUPPORT", role: "Врач · Гуманитарная поддержка", status: "Союзник", description: "Врач, оказывающая помощь жителям Готэма и людям, оказавшимся вне официальной системы поддержки.", skills: "Медицина, травматология, кризисная помощь, социальная поддержка.", base: "Клиника в Готэме" },
    { name: "Харпер Роу", alias: "BLUEBIRD", role: "Технический специалист · Электроника", status: "Союзник", description: "Изобретательница и технарь, способная быстро адаптировать оборудование и создавать нестандартные решения.", skills: "Электроника, ремонт, инженерные импровизации, работа с гаджетами.", base: "Готэм" }
];

/* Внутренние медицинские досье WAYNE ARCHIVE.
   Описания являются вымышленными оперативными заметками, а не клиническими диагнозами. */
const MEDICAL_DOSSIER_DATA = {
  "Брюс Уэйн": [
    "В анамнезе отмечаются повторные травмы, полученные во время полевых операций: ушибы, переломы, повреждения мягких тканей и эпизоды сотрясения. Требуется контроль последствий старых повреждений позвоночника и суставов. Хронические заболевания документально не подтверждены.",
    "Высокая физическая подготовка, развитая выносливость, дисциплина и навыки оказания первой помощи. Доступ к оборудованному медицинскому отсеку и регулярной диагностике.",
    "Систематическое недосыпание, переутомление и склонность продолжать работу при боли. Риск повторного повреждения ранее травмированных участков."
  ],
  "Тим Дрейк": [
    "Подтверждённых хронических заболеваний в доступной карте нет. Возможны переутомление, нарушения режима сна и эпизодические травмы кистей и плечевого пояса из-за длительной работы с оборудованием и полевых нагрузок.",
    "Хорошая общая физическая форма, внимательность к деталям, способность быстро анализировать симптомы и соблюдать медицинские инструкции.",
    "Длительная работа без отдыха, зрительное напряжение и нерегулярное питание. При травмах может откладывать обращение за помощью ради завершения задачи."
  ],
  "Дэмиан Уэйн": [
    "В анамнезе вероятны многочисленные травмы, связанные с интенсивной физической подготовкой: ушибы, растяжения, порезы и повреждения суставов. Требуется наблюдение за восстановлением после нагрузок. Подтверждённые хронические заболевания не указаны.",
    "Высокая выносливость, хорошая координация, быстрая реакция и строгая физическая подготовка.",
    "Склонность скрывать боль и игнорировать ограничения в период восстановления. Необходим контроль за соблюдением режима реабилитации."
  ],
  "Дик Грейсон": [
    "Повышенная нагрузка на позвоночник, коленные и голеностопные суставы вследствие акробатической подготовки и регулярных падений. В карте следует фиксировать повторные растяжения, ушибы и возможные последствия сотрясений. Хронические заболевания не подтверждены.",
    "Отличная координация, развитая мышечная стабилизация, выносливость и хорошая способность восстанавливаться после стандартных нагрузок.",
    "Риск травм суставов и позвоночника при повторяющихся прыжках и приземлениях. Требуется полноценная разминка и контроль восстановления."
  ],
  "Джейсон Тодд": [
    "Отмечается высокий риск последствий тяжёлых травм и повторных повреждений после полевых столкновений. Необходимы периодические неврологические осмотры, оценка болевого синдрома и контроль сна. Подтверждённые хронические диагнозы в карте отсутствуют.",
    "Высокая выносливость, развитая сила, хорошая переносимость интенсивных физических нагрузок и практические навыки первой помощи.",
    "Возможны нарушения сна, повышенная настороженность и склонность игнорировать симптомы после травм. Требуется наблюдение за эмоциональным состоянием без преждевременных выводов."
  ],
  "Барбара Гордон": [
    "В медицинской карте необходимо учитывать историю повреждения позвоночника и индивидуальные особенности мобильности. Функциональное состояние может меняться в зависимости от периода восстановления и используемых средств реабилитации. Требуется актуальная оценка неврологического статуса.",
    "Высокая самостоятельность, хорошая адаптация к техническим средствам реабилитации, организованность и способность точно отслеживать изменения самочувствия.",
    "Необходимость учитывать доступность помещений, утомляемость и возможные ограничения при длительной физической нагрузке. План помощи должен опираться на текущий осмотр."
  ],
  "Альфред Пенниуорт": [
    "С учётом возраста требуется регулярный контроль артериального давления, сердечно-сосудистых показателей, зрения и состояния суставов. В анамнезе могут присутствовать последствия прежних физических нагрузок и травм; актуальные сведения необходимо уточнять при осмотре.",
    "Высокая медицинская грамотность, опыт оказания первой помощи, спокойствие в чрезвычайных ситуациях и внимательное отношение к симптомам окружающих.",
    "Возрастные факторы и риск переутомления при длительной работе. Не рекомендуется продолжать физическую нагрузку при появлении боли, головокружения или одышки."
  ],
  "Стефани Браун": [
    "В карте следует учитывать повторные ушибы, растяжения и поверхностные ранения, возможные при работе в полевых условиях. Данных о подтверждённых хронических заболеваниях нет. При жалобах необходимы осмотр и проверка последствий старых травм.",
    "Хорошая адаптация к нагрузкам, подвижность, общая выносливость и способность действовать в условиях ограниченных ресурсов.",
    "Риск переоценки физических возможностей и недостаточного отдыха после операций. Следует контролировать восстановление после травм."
  ],
  "Кассандра Кейн": [
    "Подтверждённые хронические заболевания не указаны. В медицинском наблюдении важно учитывать индивидуальные особенности коммуникации и сенсорной нагрузки; они сами по себе не являются диагнозом. Возможны стандартные спортивные и боевые травмы.",
    "Исключительная координация, скорость реакции, точность движений и высокий уровень физической подготовки.",
    "Риск повреждений кистей, суставов и мягких тканей при интенсивных тренировках. При сборе анамнеза рекомендуется использовать понятные и удобные для пациента способы коммуникации."
  ],
  "Дюк Томас": [
    "Подтверждённые хронические заболевания не указаны. При медицинском осмотре следует отдельно оценивать зрение, реакцию на яркий свет и работу в условиях резкой смены освещения. Возможны обычные травмы при полевых нагрузках.",
    "Хорошая физическая форма, наблюдательность и высокая эффективность при работе в дневное время.",
    "Чувствительность к отдельным условиям освещения требует индивидуальной оценки. Необходимо контролировать зрительное утомление и последствия ударов по голове."
  ],
  "Кейт Кейн": [
    "В анамнезе следует учитывать физические нагрузки, связанные с военной подготовкой и полевой службой. Возможны старые травмы суставов и мягких тканей. Подтверждённые хронические заболевания требуют отдельной проверки.",
    "Хорошая выносливость, дисциплина, развитая мускулатура и привычка соблюдать тренировочный режим.",
    "Риск перегрузки суставов и повторных травм при интенсивной подготовке. Необходимо соблюдать интервалы восстановления."
  ],
  "Люк Фокс": [
    "Повышенный риск ушибов и компрессионных травм при использовании защитного оборудования и участии в полевых операциях. Необходимо проверять состояние спины, плечевого пояса и конечностей после инцидентов. Хронические заболевания не подтверждены.",
    "Хорошая физическая подготовка, техническая грамотность и понимание ограничений защитного оборудования.",
    "Часть защитных функций зависит от исправности экипировки. После повреждения брони требуется медицинский осмотр, даже если внешние повреждения кажутся незначительными."
  ],
  "Люциус Фокс": [
    "Подтверждённые хронические заболевания в доступной карте не указаны. Рекомендуются плановые профилактические осмотры с контролем давления, зрения, обменных показателей и уровня стресса.",
    "Хорошая организованность, доступ к качественной медицинской помощи и способность соблюдать рекомендации специалистов.",
    "Высокая рабочая нагрузка и стресс могут влиять на сон и общее самочувствие. Необходимо поддерживать регулярный режим отдыха."
  ],
  "Селина Кайл": [
    "Повышенная нагрузка на коленные и голеностопные суставы, кисти и позвоночник вследствие акробатики, лазания и приземлений. Следует фиксировать повторные растяжения и ушибы. Подтверждённые хронические заболевания не указаны.",
    "Гибкость, координация, хорошая реакция и развитые навыки безопасного перемещения в сложной среде.",
    "Риск травм при падениях и перегрузки суставов. После высотных перемещений и жёстких приземлений необходима оценка состояния даже при отсутствии выраженной боли."
  ],
  "Лесли Томпкинс": [
    "Данные о хронических заболеваниях пациента в карте не представлены. При необходимости медицинского наблюдения требуется стандартный профилактический осмотр с учётом возраста, текущих жалоб и индивидуального анамнеза.",
    "Высокая медицинская компетентность, опыт травматологической помощи и навыки работы в кризисных условиях.",
    "При работе в опасных зонах существует риск контакта с инфекционными агентами и травмирования. Необходимо соблюдать средства индивидуальной защиты и режим отдыха."
  ],
  "Харпер Роу": [
    "Подтверждённые хронические заболевания не указаны. Следует учитывать риск ожогов, порезов и электротравм при работе с оборудованием. При инцидентах необходима проверка сердечного ритма и неврологического состояния.",
    "Хорошая техническая подготовка, мелкая моторика, внимательность и способность быстро оценивать состояние оборудования.",
    "Работа с электрическими системами и в ограниченных пространствах повышает риск производственных травм. Требуется использование защитных средств."
  ],
  "Джокер": [
    "Медицинская оценка затруднена из-за отсутствия надёжного анамнеза и нестабильного сотрудничества с медицинским персоналом. Требуется обследование кожных покровов, дыхательной системы и возможных последствий контакта с неизвестными химическими веществами. Психиатрические выводы без полноценного обследования недопустимы.",
    "Высокая активность и способность длительно сохранять работоспособность в стрессовой обстановке; медицинские показатели требуют объективной проверки.",
    "Высокий риск химического воздействия, травм и непредсказуемого поведения. Осмотр проводить в защищённом помещении с соблюдением мер безопасности."
  ],
  "Харли Квинн": [
    "В анамнезе следует уточнить возможные последствия травм, эпизоды интоксикации и качество сна. Психическое состояние требует индивидуальной клинической оценки; не следует устанавливать диагноз только по поведению или обстоятельствам жизни.",
    "Хорошая координация, физическая активность, гибкость и способность быстро адаптироваться к меняющейся обстановке.",
    "Риск травм при акробатических нагрузках и импульсивных действиях. Рекомендуются оценка последствий ушибов и доступ к независимой медицинской поддержке."
  ],
  "Пингвин": [
    "При осмотре необходимо оценить походку, состояние суставов нижних конечностей и возможные хронические болевые ощущения. Причины особенностей передвижения без обследования не устанавливаются. Другие хронические заболевания требуют уточнения.",
    "Способность организовывать медицинское сопровождение и получать специализированную помощь.",
    "Возможные ограничения подвижности и повышенная нагрузка на суставы. Следует учитывать риск падений и избегать длительного перемещения без отдыха."
  ],
  "Загадочник": [
    "Надёжные сведения о хронических заболеваниях отсутствуют. При медицинской оценке следует отдельно проверить сон, уровень тревоги, зрительное напряжение и последствия длительной интеллектуальной нагрузки. Особенности поведения не являются достаточным основанием для диагноза.",
    "Высокая концентрация внимания, развитые аналитические способности и способность к длительной умственной работе.",
    "Риск истощения из-за недостатка сна и чрезмерной фиксации на задачах. Рекомендуется плановый контроль общего состояния."
  ],
  "Двуликий": [
    "В анамнезе имеются выраженные рубцовые изменения и последствия химического ожога одной стороны лица. Требуется оценка состояния кожи, чувствительности, зрения и возможных последствий перенесённой травмы. Психическое состояние должно оцениваться специалистом отдельно.",
    "Хорошая общая подготовка, развитые навыки планирования и способность сохранять работоспособность в сложной обстановке.",
    "Возможны хронический дискомфорт в области рубцовых тканей и психологические последствия травмы. Необходимы защита повреждённых участков кожи и регулярное наблюдение."
  ],
  "Бэйн": [
    "Необходимо уточнить длительность и режим применения стимулирующих препаратов, их состав и возможные последствия отмены. Рекомендуются обследование сердечно-сосудистой системы, печени, почек и опорно-двигательного аппарата. Данные о препаратах требуют лабораторного подтверждения.",
    "Высокая мышечная сила и выносливость; при оценке физического состояния важно учитывать влияние применяемых веществ.",
    "Риск зависимости и осложнений со стороны сердечно-сосудистой системы. Резкое изменение режима приёма неизвестных препаратов требует медицинского наблюдения."
  ],
  "Пугало": [
    "Требуется обследование на предмет контакта с токсичными веществами, хронической интоксикации и поражения дыхательной системы. Психическое состояние и возможные расстройства должны оцениваться профильным специалистом, а не выводиться из профессиональной деятельности.",
    "Знания химии и токсикологии могут облегчить идентификацию используемых веществ и оценку рисков воздействия.",
    "Высокий риск отравления собственными реагентами и контакта с опасными аэрозолями. Осмотр проводить с защитой персонала и лабораторным контролем."
  ],
  "Мистер Фриз": [
    "Отмечается выраженная зависимость общего состояния от температурного режима и функционирования системы поддержания жизненно важных параметров. Требуется постоянный мониторинг температуры тела, дыхания, кровообращения и состояния кожи.",
    "Высокая техническая компетентность и способность самостоятельно контролировать параметры специализированного оборудования.",
    "Отказ системы терморегуляции или источника питания может привести к критическому ухудшению состояния. Необходим резервный контур жизнеобеспечения."
  ],
  "Ядовитый Плющ": [
    "Физиологические показатели могут существенно отличаться от стандартных человеческих параметров. Требуется отдельный протокол лабораторной диагностики, оценка реакции на токсины, аллергенные вещества и изменения окружающей среды. Не применять стандартные препараты без проверки совместимости.",
    "Высокая устойчивость к ряду растительных и химических соединений должна подтверждаться лабораторно; возможна специфическая реакция на отдельные вещества.",
    "Риск непредсказуемых реакций на токсичные соединения, загрязнение среды и экстремальные температуры. Требуется индивидуальный план медицинской помощи."
  ],
  "Ра'с аль Гул": [
    "Анамнез осложнён применением экспериментальных восстановительных составов. Необходимо оценивать функции печени, почек, сердечно-сосудистой и нервной систем, а также возможные побочные реакции после процедур.",
    "Высокая физическая подготовка и доступ к специализированным медицинским и восстановительным ресурсам.",
    "Неизвестные долгосрочные эффекты применяемых составов и процедур. Любое повторное воздействие требует лабораторного контроля."
  ],
  "Календарник": [
    "Подтверждённые хронические заболевания не указаны. Для составления карты необходимы стандартный осмотр, сбор анамнеза, оценка сна и общего уровня стресса. Поведенческие привычки не следует трактовать как медицинский диагноз.",
    "Способность к длительному планированию и последовательному выполнению заранее подготовленных действий.",
    "Возможны переутомление и нарушения режима отдыха при длительной подготовке. Требуется оценка общего состояния."
  ],
  "Глиноликий": [
    "Стандартные методы обследования могут быть недостаточны из-за нестандартной структуры тканей. Необходимы анализ состава биоматериала, оценка стабильности формы и реакции на температуру и химические вещества.",
    "Способность изменять внешнюю форму и восстанавливать отдельные повреждения требует индивидуального протокола диагностики.",
    "Реакция организма на высыхание, нагревание и химические реагенты может быть непредсказуемой. Требуется специализированное оборудование."
  ],
  "Чёрная Маска": [
    "Следует учитывать возможные повреждения кожи лица и последствия длительного ношения маски: раздражение, нарушение вентиляции и локальное давление. Хронические заболевания требуют подтверждения обследованием.",
    "Общее физическое состояние и переносимость нагрузок подлежат стандартной оценке.",
    "Риск инфицирования повреждённых участков кожи и осложнений при недостаточной обработке ран. Необходим контроль состояния тканей лица."
  ],
  "Суд Сов": [
    "Для организации в целом единая медицинская карта неприменима. Состояние каждого участника должно оцениваться отдельно; при наличии сведений о применении восстановительных препаратов необходимы лабораторная проверка состава и оценка побочных эффектов.",
    "Организованная система медицинского обеспечения и доступ к специализированным средствам восстановления могут присутствовать у отдельных участников.",
    "Медицинские риски и противопоказания различаются индивидуально. Нельзя переносить сведения одного участника на остальных."
  ]
};
function seedMedicalDossiers(){
 let changed=false;
 Object.entries(MEDICAL_DOSSIER_DATA).forEach(([person,info])=>{
   const existing=state.medical.find(r=>r.person===person);
   const record={id:existing?.id||"medical-"+person.toLowerCase().replace(/[^a-zа-яё0-9]+/gi,"-"),person,kind:heroes.some(h=>h.name===person)||externalAllies.some(h=>h.name===person)?"hero":"villain",status:"МЕДИЦИНСКОЕ ДОСЬЕ · ВНУТРЕННЯЯ ОЦЕНКА",anamnesis:info[0],illnesses:info[0],tactics:info[0],strengths:info[1],weaknesses:info[2],sourceNote:"Внутренняя медицинская заметка WAYNE ARCHIVE. Сведения предварительные; диагнозы устанавливаются только после обследования.",author:"Брюс Уэйн"};
   if(existing)Object.assign(existing,record);else state.medical.push(record);
   changed=true;
 });
 if(changed)save("medical");
}
const CHARACTER_PROFILES_COLLECTION = "character_profiles";
let characterProfiles = [];

function renderCharacterProfiles() {
    const host = $("character-profiles-list");
    if (!host) return;
    if (!characterProfiles.length) {
        host.innerHTML = '<p class="empty-state">В базе пока нет персонажей. Добавьте первую запись.</p>';
        return;
    }
    host.innerHTML = characterProfiles.map(person => `
        <article class="data-card character-profile-card" id="character-profile-${escapeHTML(person.id)}" data-character-profile-id="${escapeHTML(person.id)}">
            <div class="character-profile-main">
                ${person.portrait ? `<img class="dossier-summary-portrait" src="${escapeHTML(pb.files.getURL(person, person.portrait))}" alt="${escapeHTML(person.name || "Персонаж")}" loading="lazy">` : ""}
                <div>
                    <h3>${escapeHTML(person.name || "Без имени")}</h3>
                    <p>${escapeHTML(person.alias || person.role || person.category || "Персонаж")}</p>
                    <p>${escapeHTML(person.description || "Описание не добавлено.")}</p>
                    <small>${escapeHTML(({hero:"ГЕРОЙ / СОЮЗНИК",villain:"ПРОТИВНИК",ordinary:"ОБЫЧНОЕ ЛИЦО"})[person.kind] || person.kind || "ПЕРСОНАЖ")}</small>
                </div>
            </div>
        </article>
    `).join("");
}

let characterProfilesRealtimeReady = false;
async function setupCharacterProfilesRealtime() {
    if (characterProfilesRealtimeReady || !pb?.authStore?.isValid) return;
    try {
        await pb.collection(CHARACTER_PROFILES_COLLECTION).subscribe("*", async () => {
            await loadCharacterProfiles();
            if ($("archives")?.classList.contains("active")) renderArchives();
        });
        characterProfilesRealtimeReady = true;
    } catch (error) {
        console.warn("Realtime-подписка на персонажей недоступна; список обновится при следующей загрузке.", error);
    }
}

async function loadCharacterProfiles() {
    const host = $("character-profiles-list");
    if (!pb?.authStore?.isValid) {
        if (host) host.innerHTML = '<p class="empty-state">Войдите в систему, чтобы просматривать персонажей.</p>';
        return;
    }
    try {
        characterProfiles = await pb.collection(CHARACTER_PROFILES_COLLECTION).getFullList({sort:"-created"});
        renderCharacterProfiles();
        // Keep the Detective Mode picker in sync with the exact same live records
        // shown in the «Персонажи» tab (including newly-created/edited entries).
        window.WARefreshDetectiveLibrary?.();
    } catch (error) {
        console.error("PocketBase: не удалось загрузить character_profiles", error);
        characterProfiles = [];
        window.WARefreshDetectiveLibrary?.();
        if (host) host.innerHTML = '<p class="empty-state">Не удалось загрузить персонажей. Проверьте коллекцию и List/View API Rules в PocketBase.</p>';
    }
}

async function saveCharacterProfile(item) {
    if (!pb?.authStore?.isValid || !currentAuthRecord?.id) {
        throw new Error("Сессия PocketBase истекла. Войдите заново.");
    }
    // PocketBase File fields must be sent as multipart FormData, not as a Base64 string.
    const payload = new FormData();
    const fields = {
        kind: item.kind,
        name: item.name,
        alias: item.alias || "",
        role: item.role || "",
        threat: item.threat || "",
        type: item.type || "",
        status: item.status || "",
        description: item.description || "",
        skills: item.skills || "",
        methods: item.methods || "",
        base: item.base || "",
        family: item.family || "",
        presence: item.presence || "",
        category: item.category || "",
        submittedBy: currentUser || "",
        createdBy: currentUser || "",
        createdById: currentAuthRecord.id,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser || ""
    };
    Object.entries(fields).forEach(([key, value]) => payload.append(key, String(value)));
    if (item.portraitFile instanceof File && item.portraitFile.size) {
        const compressedPortrait = await compressImage(item.portraitFile);
        const blob = await (await fetch(compressedPortrait)).blob();
        const file = new File([blob], `portrait-${Date.now()}.jpg`, {type: "image/jpeg"});
        if (file.size > 5 * 1024 * 1024) {
            throw new Error("Сжатая фотография всё ещё больше 5 МБ. Выберите изображение меньшего размера.");
        }
        payload.append("portrait", file);
    }
    const saved = await pb.collection(CHARACTER_PROFILES_COLLECTION).create(payload);
    characterProfiles.unshift(saved);
    renderCharacterProfiles();
    return saved;
}

function showCharacterProfileForm() {
    return new Promise(resolve => {
        const overlay = document.createElement("div");
        overlay.className = "modal show wa-custom-modal";
        overlay.innerHTML = `
          <div class="modal-window wa-custom-window" role="dialog" aria-modal="true" aria-labelledby="character-form-title">
            <div class="wa-custom-heading">
              <span class="system-label">WAYNE ARCHIVE // CHARACTER DATABASE</span>
              <h2 id="character-form-title">НОВЫЙ ПЕРСОНАЖ</h2>
            </div>
            <form class="wa-custom-form" id="character-profile-form">
              <div class="editor-field"><label for="cp-kind">КАТЕГОРИЯ</label>
                <select id="cp-kind" name="kind" required>
                  <option value="hero">Герой / союзник</option>
                  <option value="villain">Противник</option>
                  <option value="ordinary">Обычное лицо</option>
                </select>
              </div>
              <div class="editor-field"><label for="cp-name">ИМЯ *</label><input id="cp-name" name="name" required maxlength="120" placeholder="Имя персонажа"></div>
              <div class="editor-field"><label for="cp-alias">ПОЗЫВНОЙ / ПСЕВДОНИМ</label><input id="cp-alias" name="alias" maxlength="120"></div>
              <div class="editor-field"><label for="cp-role">РОЛЬ / ТИП</label><input id="cp-role" name="role" maxlength="160"></div>
              <div class="editor-field"><label for="cp-status">СТАТУС</label><input id="cp-status" name="status" maxlength="120"></div>
              <div class="editor-field"><label for="cp-description">ОПИСАНИЕ</label><textarea id="cp-description" name="description" rows="4"></textarea></div>
              <div class="editor-field"><label for="cp-skills">КОМПЕТЕНЦИИ / МЕТОДЫ</label><textarea id="cp-skills" name="skills" rows="3"></textarea></div>
              <div class="editor-field"><label for="cp-base">БАЗА / РАЙОН</label><input id="cp-base" name="base"></div>
              <div class="editor-field"><label for="cp-family">РОДСТВЕННЫЕ СВЯЗИ</label><textarea id="cp-family" name="family" rows="2"></textarea></div>
              <div class="editor-field"><label for="cp-portrait">ФОТОГРАФИЯ ИЗ ФАЙЛОВ</label><input id="cp-portrait" name="portraitFile" type="file" accept="image/jpeg,image/png,image/webp"></div>
              <div class="modal-actions">
                <button type="button" class="secondary-button" data-character-cancel>ОТМЕНА</button>
                <button type="submit" class="primary-button">СОХРАНИТЬ В POCKETBASE</button>
              </div>
            </form>
          </div>`;
        const done = value => { overlay.remove(); resolve(value); };
        overlay.querySelector("[data-character-cancel]").addEventListener("click", () => done(null));
        overlay.addEventListener("click", event => { if (event.target === overlay) done(null); });
        overlay.querySelector("form").addEventListener("submit", async event => {
            event.preventDefault();
            const form = event.currentTarget;
            if (!form.reportValidity()) return;
            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            button.textContent = "СОХРАНЕНИЕ...";
            const data = Object.fromEntries(new FormData(form).entries());
            try {
                done(data);
            } catch (error) {
                console.error("Не удалось обработать изображение:", error);
                alert("Не удалось обработать изображение. Попробуйте другой файл.");
                button.disabled = false;
                button.textContent = "СОХРАНИТЬ В POCKETBASE";
            }
        });
        document.body.appendChild(overlay);
        overlay.querySelector("#cp-name")?.focus();
    });
}

$("add-character-profile")?.addEventListener("click", async () => {
    if (!currentUser || !pb?.authStore?.isValid) {
        alert("Сначала войдите в систему.");
        return;
    }
    const values = await showCharacterProfileForm();
    if (!values) return;
    const kind = values.kind;
    const name = String(values.name || "").trim();
    if (!name) return;
    try {
        const existing = characterProfiles.some(item =>
            String(item.name || "").trim().toLocaleLowerCase() === name.toLocaleLowerCase()
            && item.kind === kind
        );
        if (existing) {
            alert("Персонаж с таким именем и категорией уже существует.");
            return;
        }
        await saveCharacterProfile({
            ...values,
            name,
            kind,
            threat: kind === "villain" ? (values.threat || "СРЕДНИЙ") : "",
            methods: kind === "villain" ? values.skills : "",
            skills: kind === "hero" ? values.skills : "",
            category: kind === "ordinary" ? (values.role || "Гражданское лицо") : "",
            type: values.role || ""
        });
        logActivity("Добавлен персонаж: " + name);
    } catch (error) {
        console.error("PocketBase: не удалось сохранить персонажа", error);
        const fieldErrors = error?.data?.data ? Object.entries(error.data.data).map(([field, detail]) => `${field}: ${detail?.message || "ошибка значения"}`).join("\n") : "";
        alert("Не удалось сохранить персонажа в PocketBase.\n\n" + (fieldErrors || error?.data?.message || error?.message || "Неизвестная ошибка"));
    }
});

const CUSTOM_HEROES_KEY="wayne_custom_heroes_v1", CUSTOM_VILLAINS_KEY="wayne_custom_villains_v1";
function readCustomProfiles(key){try{return JSON.parse(localStorage.getItem(key)||"[]")}catch(_){return []}}
let customHeroes=readCustomProfiles(CUSTOM_HEROES_KEY), customVillains=readCustomProfiles(CUSTOM_VILLAINS_KEY);
const PROFILE_OVERRIDES_KEY="wayne_profile_overrides_v1";
function readProfileOverrides(){try{return JSON.parse(localStorage.getItem(PROFILE_OVERRIDES_KEY)||"{}")}catch(_){return {}}}
function applyProfileOverrides(list,kind){const overrides=readProfileOverrides();return list.map(person=>({...person,...(overrides[`${kind}:${person.name}`]||{})}));}
function allHeroes(){return applyProfileOverrides([...heroes,...externalAllies.map(a=>({...a,status:"Внешний союзник",description:"Союзный контакт. Архивная учётная запись не предоставлена.",skills:"Совместные операции и обмен информацией по согласованию.",base:"Вне Готэма",portrait:a.portrait||heroPortraits[a.name]})),...customHeroes],"hero")}
function allVillains(){return applyProfileOverrides([...villains,...customVillains],"villain")}

/* Единые фирменные окна редактирования WAYNE ARCHIVE */
function showStyledForm(title, fields, options = {}) {
 return new Promise(resolve => {
  const overlay=document.createElement("div"); overlay.className="modal show wa-custom-modal";
  overlay.innerHTML=`<div class="modal-window wa-custom-window" role="dialog" aria-modal="true"><div class="wa-custom-heading"><span class="system-label">WAYNE ARCHIVE // DATA EDITOR</span><h2>${escapeHTML(title)}</h2></div><form class="wa-custom-form"><div class="wa-custom-fields"></div><div class="modal-actions"><button type="button" class="secondary-button wa-custom-cancel">ОТМЕНА</button><button type="submit" class="primary-button">ПРИМЕНИТЬ</button></div></form></div>`;
  const host=overlay.querySelector(".wa-custom-fields");
  fields.forEach(([label,name,value="",type="text",placeholder=""],i)=>{const wrap=document.createElement("div");wrap.className="editor-field";const id=`wa-field-${i}`;const lab=document.createElement("label");lab.htmlFor=id;lab.textContent=label;wrap.appendChild(lab);const c=type==="textarea"?document.createElement("textarea"):document.createElement("input");if(type!=="textarea")c.type=type;c.id=id;c.name=name;if(type!=="file")c.value=value??"";else c.accept="image/*";c.placeholder=placeholder;if(options.requiredFirst&&i===0)c.required=true;wrap.appendChild(c);host.appendChild(wrap);});
  const done=v=>{overlay.remove();resolve(v);};overlay.querySelector(".wa-custom-cancel").onclick=()=>done(null);overlay.addEventListener("click",e=>{if(e.target===overlay)done(null);});
  overlay.querySelector("form").onsubmit=e=>{e.preventDefault();const d={};new FormData(e.currentTarget).forEach((v,k)=>{if(v instanceof File){if(v.size)d[k]=v;}else d[k]=String(v).trim();});if(options.requiredFirst&&!d[fields[0][1]]){e.currentTarget.elements[fields[0][1]].focus();return;}done(d);};
  document.body.appendChild(overlay);overlay.querySelector("input,textarea")?.focus();
 });
}
function showStyledConfirm(title,message,applyLabel="ПРИМЕНИТЬ"){
 return new Promise(resolve=>{const o=document.createElement("div");o.className="modal show wa-custom-modal";o.innerHTML=`<div class="modal-window wa-custom-window" role="dialog" aria-modal="true"><div class="wa-custom-heading"><span class="system-label">WAYNE ARCHIVE // CONFIRMATION</span><h2>${escapeHTML(title)}</h2></div><p class="wa-confirm-message">${escapeHTML(message)}</p><div class="modal-actions"><button type="button" class="secondary-button" data-no>ОТМЕНА</button><button type="button" class="primary-button" data-yes>${escapeHTML(applyLabel)}</button></div></div>`;const done=v=>{o.remove();resolve(v);};o.querySelector("[data-no]").onclick=()=>done(false);o.querySelector("[data-yes]").onclick=()=>done(true);o.addEventListener("click",e=>{if(e.target===o)done(false);});document.body.appendChild(o);});
}

async function editProfile(kind,name){ alert("Раздел персонажей доступен только для чтения."); }
document.addEventListener("click",event=>{const btn=event.target.closest("[data-edit-profile]");if(!btn)return;editProfile(btn.dataset.profileKind,btn.dataset.editProfile);});
const externalAllies=[
 {name:"Кларк Кент",alias:"SUPERMAN",role:"Лига справедливости · Метачеловек"},
 {name:"Хэл Джордан",alias:"GREEN LANTERN",role:"Корпус Зелёных Фонарей"},
 {name:"Диана Принс",alias:"WONDER WOMAN",role:"Лига справедливости · Дипломат и воин"},
 {name:"Барри Аллен",alias:"THE FLASH",role:"Лига справедливости · Central City"},
 {name:"Джон Стюарт",alias:"GREEN LANTERN",role:"Корпус Зелёных Фонарей"},
 {name:"Джон Константин",alias:"HELLBLAZER",role:"Оккультная экспертиза"},
 {name:"Оливер Куин",alias:"GREEN ARROW",role:"Старсити · Стрелок и стратег"},
 {name:"Артур Карри",alias:"AQUAMAN",role:"Атлантида · Лига справедливости"},
 {name:"Джон Джонс",alias:"MARTIAN MANHUNTER",role:"Лига справедливости · Марсианский телепат"},
 {name:"Затанна Затара",alias:"ZATANNA",role:"Магическая поддержка"},
 {name:"Джеймс Гордон",alias:"COMMISSIONER GORDON",role:"Комиссар GCPD · Связь с полицией Готэма"}
];
// seedMedicalDossiers(); // disabled: do not auto-create character-related records
function renderExternalAllies(){ /* Внешние союзники отображаются в общем списке */ }
async function addProfile(kind){
 if(!currentUser){alert("Сначала войдите в систему.");return}
 const hero=kind==="hero";
 const fields=[["Имя","name","","text"],["Позывной / псевдоним","alias","UNKNOWN"],[hero?"Роль / специализация":"Тип угрозы","role","Не классифицировано"],["Краткое описание","description","","textarea"],[hero?"Компетенции":"Известные методы","extra1","Неизвестно","textarea"],[hero?"База / район":"Статус","extra2","Неизвестно"],["Родственные связи","family","","textarea"],["Статус присутствия","presence","Неизвестно"],["ФОТО ПРОФИЛЯ (ЗАГРУЗИТЬ ФАЙЛ)","portraitFile","","file"]];
 const v=await showStyledForm(hero?"НОВЫЙ СОЮЗНИК":"НОВЫЙ ПРОТИВНИК",fields,{requiredFirst:true});if(!v)return;
 const {name,alias,role,description,extra1,extra2,family,presence,portraitFile}=v;
 const portrait=portraitFile?await compressImage(portraitFile):"";
 const item=hero?{id:makeId(),name:name.trim(),alias:alias||"UNKNOWN",role:role||"Не классифицировано",status:"Активен",description,skills:extra1,base:extra2,family,presence,portrait}:{id:makeId(),name:name.trim(),threat:"СРЕДНИЙ",type:role||"Не классифицировано",description,methods:extra1,status:extra2,family,presence,portrait};
 const list=hero?customHeroes:customVillains;if(list.concat(hero?heroes:villains).some(x=>x.name.toLowerCase()===item.name.toLowerCase())){alert("Такой профиль уже существует.");return}
 item.kind=hero?"hero":"villain";item.submittedBy=currentUser;item.createdById=currentAuthRecord?.id||"";
 try { await saveCharacterProfile(item); } catch(error) { console.error(error); alert("Не удалось сохранить профиль в PocketBase. Проверьте коллекцию character_profiles и её Create API Rule."); return; }
 if(hero){if(!state.medical.some(r=>r.person===item.name)){state.medical.push({id:"medical-"+makeId(),person:item.name,status:"Карта создана · осмотр не внесён",date:"НЕ УКАЗАНО",description:"Автоматически созданная медицинская карта. Медицинские данные не внесены; требуется осмотр.",author:"SYSTEM"});save("medical");}renderHeroes();}else renderVillains();
 logActivity((hero?"Добавлен союзник: ":"Добавлен противник: ")+item.name);
}
$("add-hero-profile")?.addEventListener("click",()=>addProfile("hero"));
$("add-villain-profile")?.addEventListener("click",()=>addProfile("villain"));

const heroPortraits = {
 "Брюс Уэйн":"https://static.dc.com/dc/files/default_images/Char_Thumb_Batman_20190116_5c3fc4b40fae42.85141247.jpg?w=1200",
 "Тим Дрейк":"https://i.pinimg.com/originals/05/d7/5d/05d75de1d53ea258db8ebb4682127d41.jpg",
 "Дэмиан Уэйн":"https://images.ponychar.com/avatars/damian_wayne-dc_comics.webp",
 "Дик Грейсон":"https://flash.comiccruncher.com/images/characters/nightwing2.jpg",
 "Джейсон Тодд":"https://i.pinimg.com/474x/47/8f/99/478f99027784dd95d0e75a88caf58af9.jpg",
 "Барбара Гордон":"https://static.dc.com/dc/files/default_images/Char_Profile_Batgirl_5c410fd9aa1552.82349860.jpg",
 "Кассандра Кейн":"https://i.pinimg.com/originals/15/90/18/159018c816d070bbbc8c15ad37ebf477.jpg",
 "Альфред Пенниуорт":"https://static.dc.com/dc/files/default_images/Char_Thumb_AlfredPennyworth_5c40ddc7b0e397.70092314.jpg?w=640",
 "Стефани Браун":"https://i.pinimg.com/originals/6f/aa/87/6faa87895431b300cea86bd50c156458.jpg",
 "Дюк Томас":"https://s3.amazonaws.com/comicgeeks/characters/avatars/1325.jpg",
 "Кейт Кейн":"https://static.dc.com/dc/files/default_images/BWMv1_blog_5a148d17be43f3.99148699.jpg",
 "Люк Фокс":"https://s3.amazonaws.com/comicgeeks/characters/avatars/7621.jpg",
 "Люциус Фокс":"https://images.squarespace-cdn.com/content/5133bc80e4b0c6fb04dcd6c4/1448381796568-B94CXZCAMRENBQ5HGJVM/?content-type=image%2Fjpeg",
 "Селина Кайл":"https://image.jannyai.com/bot-avatars/nnYm1_dtqUKeM9MjQBq6N.webp",
 "Лесли Томпкинс":"https://static.dc.com/dc/files/default_images/BM80-KeyMoments_marq_LeslieThompkins_5d2675b77e6d59.75523625.jpg",
 "Харпер Роу":"https://vignette.wikia.nocookie.net/casscain/images/1/1b/Bluebird3.jpg/revision/latest?cb=20151020104327"
};
Object.assign(heroPortraits, {
 "Кларк Кент":"https://fiverr-res.cloudinary.com/images/t_main1%2Cq_auto%2Cf_auto%2Cq_auto%2Cf_auto/gigs/442135776/original/41fd3a8207d7f91a4ceea62292de4b9de8cb4959/comic-book-illustration-with-comic-book-illustrator.png",
 "Хэл Джордан":"https://www.looper.com/img/gallery/the-history-of-the-green-lantern-corps-explained/l-intro-1604675887.jpg",
 "Джон Стюарт":"https://pbs.twimg.com/media/E4bcwZuWYAMNGXm.jpg",
 "Кларк Кент":"https://fiverr-res.cloudinary.com/images/t_main1%2Cq_auto%2Cf_auto%2Cq_auto%2Cf_auto/gigs/442135776/original/41fd3a8207d7f91a4ceea62292de4b9de8cb4959/comic-book-illustration-with-comic-book-illustrator.png",
 "Хэл Джордан":"https://www.zonanegativa.com/2007b/0405.jpg",
 "Диана Принс":"https://s3.amazonaws.com/comicgeeks/characters/avatars/40.jpg?t=1648022473",
 "Барри Аллен":"https://media.thecrimson.com/photos/2011/11/03/021117_1262309.jpeg",
 "Джон Константин":"https://cdn.sweezy-wallpapers.com/wallpapers/9c989524-7622-4c20-82cd-a6f1d6bca9db/john-constantine-dc-comics-illustration-desktop-wallpaper-preview_image.webp",
 "Оливер Куин":"https://wallpaper.forfun.com/fetch/14/14644ff2b115600d7e9bb7bf39d33af5.jpeg",
 "Артур Карри":"https://flash.comiccruncher.com/images/characters/689e2166.jpg",
 "Затанна Затара":"https://i.pinimg.com/originals/db/a4/cb/dba4cb55ee6e15fb2edce5ed5a1b178b.jpg",
 "Джон Джонс":"https://s3.amazonaws.com/comicgeeks/characters/avatars/541.jpg",
 "Джеймс Гордон":"https://static.dc.com/dc/files/default_images/Char_Thumb_JamesGordon_5c489d36ad5348.63590617.jpg?w=384"
});
const villainPortraits = {
 "Джокер":"https://s3.amazonaws.com/comicgeeks/characters/avatars/137558.jpg",
 "Харли Квинн":"https://www.looper.com/img/gallery/the-batman-villain-you-are-based-on-your-zodiac-sign/l-intro-1635368274.jpg",
 "Пингвин":"https://nygmagaming.com/wp-content/uploads/2023/06/Penguin-Profile-Character-156202333-MM1.jpg",
 "Загадочник":"https://images.squarespace-cdn.com/content/v1/61ef2be885bb3a5b13d1e949/01f79037-4736-4bc0-9105-8caee2f382e4/riddler-questions.png",
 "Двуликий":"https://cafans.b-cdn.net/images/Category_128816/subcat_190891/lbPQx7FB_2902202110391gpadd.jpg",
 "Бэйн":"https://www.cultture.com/pics/2023/02/los-10-villanos-mas-populares-de-dc-clasificados-por-inteligencia-6.webp",
 "Пугало":"https://static.dc.com/dc/files/default_images/Char_Profile_Scarecrow_5e4330b6937bc4.75455941.jpg",
 "Мистер Фриз":"https://s3.amazonaws.com/comicgeeks/characters/avatars/10463.jpg?t=1607820591",
 "Ядовитый Плющ":"https://i.pinimg.com/originals/85/91/61/859161aa4207c1bb72b24cfcc4d63113.jpg",
 "Ра'с аль Гул":"https://vignette.wikia.nocookie.net/batman/images/6/66/R_s_al_ghul_by_mikemahle-d5fojis.jpg/revision/latest?cb=20150207031425&path-prefix=es",
 "Календарник":"https://static.dc.com/dc/files/default_images/Char_Thumb_CalendarMan_60d39942591b97.30732712.jpg",
 "Глиноликий":"https://s3.amazonaws.com/comicgeeks/characters/avatars/1160.jpg?t=1771872763",
 "Чёрная Маска":"https://uniwersumdccomics.com.pl/wp-content/uploads/2020/02/roman-sionis-black-mask.jpg",
 "Суд Сов":"https://www.syfy.com/sites/syfy/files/styles/scale_862/public/court_of_owls_cover_slice_2.png"
};
const portraitPlaceholder = "data:image/svg+xml;charset=UTF-8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 420"><rect width="320" height="420" fill="#0b2034"/><circle cx="160" cy="155" r="58" fill="none" stroke="#59c9ee" stroke-width="5"/><path d="M55 390Q65 260 160 260Q255 260 265 390" fill="none" stroke="#59c9ee" stroke-width="5"/><text x="160" y="410" fill="#a4eaff" font-size="12" text-anchor="middle">IMAGE UNAVAILABLE</text></svg>');
function portraitHTML(url,name,className){return `<img class="${className}" src="${url||portraitPlaceholder}" alt="${escapeHTML(name)}" loading="lazy" onerror="this.onerror=null;this.src='${portraitPlaceholder}'">`;}

function renderHeroes() {
    $("heroes-list").innerHTML = allHeroes().map((hero, index) => `
        <details class="dossier-card">
            <summary>
                <span class="dossier-index">${String(index + 1).padStart(2, "0")}</span>
                ${portraitHTML(hero.portrait || heroPortraits[hero.name], hero.name, "dossier-summary-portrait")}
                <span class="dossier-heading">
                    <strong>${escapeHTML(hero.name)}</strong>
                    <small>${escapeHTML(hero.alias)} · ${escapeHTML(hero.role)}</small>
                </span>
                <span class="dossier-status">${escapeHTML(hero.status)}</span>
                <span class="dossier-chevron">＋</span>
            </summary>
            <div class="dossier-body">
                ${isAdmin() ? `<div class="data-card-actions"><button type="button" data-edit-profile="${escapeHTML(hero.name)}" data-profile-kind="hero">РЕДАКТИРОВАТЬ ДОСЬЕ</button></div>` : ""}
                ${portraitHTML(hero.portrait || heroPortraits[hero.name], hero.name, "dossier-portrait")}
                <p>${escapeHTML(hero.description)}</p>
                <div class="dossier-facts">
                    <div><small>РОДСТВЕННЫЕ СВЯЗИ</small><span>${escapeHTML(hero.family || "Не указаны")}</span></div>
                    <div><small>СТАТУС ПРИСУТСТВИЯ</small><span>${escapeHTML(hero.presence || hero.status || "Неизвестен")}</span></div>
                    <div><small>КОМПЕТЕНЦИИ</small><span>${escapeHTML(hero.skills)}</span></div>
                    <div><small>БАЗА / РАЙОН</small><span>${escapeHTML(hero.base)}</span></div>
                </div>
            </div>
        </details>
    `).join("");
}


/* =========================================
   23. ENEMY DATABASE
========================================= */

const villains = [
    { name: "Джокер", threat: "КРИТИЧЕСКИЙ", type: "Психологический терроризм", description: "Непредсказуемый преступник, использующий хаос, провокации и психологические манипуляции. Его действия часто направлены не только на физический ущерб, но и на разрушение доверия.", methods: "Манипуляции, ловушки, токсичные вещества, массовые угрозы.", status: "Высокая активность" },
    { name: "Харли Квинн", threat: "ВЫСОКИЙ", type: "Непредсказуемый криминальный фактор", description: "Бывший психиатр, обладающая акробатической подготовкой и нестандартной тактикой. В разные периоды выступала как противник и как независимый союзник.", methods: "Акробатика, импровизированное оружие, психологические игры.", status: "Переменный" },
    { name: "Пингвин", threat: "ВЫСОКИЙ", type: "Организованная преступность", description: "Освальд Кобблпот — влиятельный криминальный посредник, использующий бизнес, связи и сеть подчинённых для контроля над районами.", methods: "Контрабанда, коррупция, оружейные сделки, криминальные связи.", status: "Сеть влияния активна" },
    { name: "Загадочник", threat: "ВЫСОКИЙ", type: "Интеллектуальные преступления", description: "Эдвард Нигма оставляет головоломки и шифры, превращая расследование в публичную игру. Часто заранее планирует несколько ходов.", methods: "Шифры, загадки, цифровые ловушки, сложные сценарии.", status: "Требует наблюдения" },
    { name: "Двуликий", threat: "ВЫСОКИЙ", type: "Криминальная сеть", description: "Харви Дент — бывший окружной прокурор, чья личность и решения связаны с идеей случайности и двойственности.", methods: "Вооружённые группы, ограбления, принятие решений по жребию.", status: "Переменная активность" },
    { name: "Бэйн", threat: "КРИТИЧЕСКИЙ", type: "Стратегическая и физическая угроза", description: "Сочетает исключительную физическую силу с аналитическим мышлением. Способен изучать привычки противника и использовать его слабости.", methods: "Тактическое планирование, силовое давление, организованные группы.", status: "Высокий риск" },
    { name: "Пугало", threat: "ВЫСОКИЙ", type: "Химическая и психологическая угроза", description: "Джонатан Крейн применяет страх как инструмент контроля, используя токсикологические разработки и психологические эксперименты.", methods: "Токсины страха, аэрозоли, психологическое воздействие.", status: "Требует контроля" },
    { name: "Мистер Фриз", threat: "ВЫСОКИЙ", type: "Криогенные технологии", description: "Виктор Фрайс использует специализированные криогенные устройства. Его мотивы часто связаны с поиском способа спасти Нору.", methods: "Криогенное оборудование, замораживание, технологические атаки.", status: "Локализованная угроза" },
    { name: "Ядовитый Плющ", threat: "КРИТИЧЕСКИЙ", type: "Биологическая угроза", description: "Памела Айсли управляет растительными организмами и использует биологические соединения. Её мотивы связаны с защитой природы, но методы могут угрожать людям.", methods: "Токсичные споры, растения, биохимические вещества.", status: "Переменный" },
    { name: "Ра'с аль Гул", threat: "КРИТИЧЕСКИЙ", type: "Транснациональная организация", description: "Лидер Лиги Теней, обладающий многовековым влиянием, ресурсами и сетью подготовленных последователей.", methods: "Скрытые сети, стратегическое планирование, элитные бойцы.", status: "Глобальная угроза" },
    { name: "Календарник", threat: "СРЕДНИЙ", type: "Серийные преступления", description: "Джулиан Дэй использует даты, праздники и календарные символы как основу преступных сценариев.", methods: "Символические послания, заранее выбранные даты, постановочные сцены.", status: "Наблюдение" },
    { name: "Глиноликий", threat: "ВЫСОКИЙ", type: "Мимикрия и инфильтрация", description: "Способен изменять внешность и форму тела, что делает визуальную идентификацию ненадёжной.", methods: "Мимикрия, проникновение, физическая трансформация.", status: "Не подтверждён" },
    { name: "Чёрная Маска", threat: "ВЫСОКИЙ", type: "Криминальный синдикат", description: "Роман Сионис использует страх, деньги и организованное насилие для укрепления криминальной власти.", methods: "Наёмники, шантаж, подпольные сделки, коррупция.", status: "Сеть активна" },
    { name: "Суд Сов", threat: "КРИТИЧЕСКИЙ", type: "Тайное общество", description: "Скрытая организация, веками влияющая на элиты Готэма. Использует сеть агентов и легендарных убийц — Талонов.", methods: "Наблюдение, политическое влияние, тайные операции.", status: "Существование подтверждено" }
];

function renderVillains() {
    $("villains-list").innerHTML = allVillains().map((villain, index) => `
        <details class="dossier-card enemy-dossier">
            <summary>
                <span class="dossier-index">${String(index + 1).padStart(2, "0")}</span>
                ${portraitHTML(villain.portrait || villainPortraits[villain.name], villain.name, "dossier-summary-portrait")}
                <span class="dossier-heading">
                    <strong>${escapeHTML(villain.name)}</strong>
                    <small>${escapeHTML(villain.type)}</small>
                </span>
                <span class="dossier-status threat-status">${escapeHTML(villain.threat)}</span>
                <span class="dossier-chevron">＋</span>
            </summary>
            <div class="dossier-body">
                ${isAdmin() ? `<div class="data-card-actions"><button type="button" data-edit-profile="${escapeHTML(villain.name)}" data-profile-kind="villain">РЕДАКТИРОВАТЬ ДОСЬЕ</button></div>` : ""}
                ${portraitHTML(villain.portrait || villainPortraits[villain.name], villain.name, "dossier-portrait")}
                <p>${escapeHTML(villain.description)}</p>
                <div class="dossier-facts">
                    <div><small>ИЗВЕСТНЫЕ МЕТОДЫ</small><span>${escapeHTML(villain.methods)}</span></div>
                    <div><small>СТАТУС</small><span>${escapeHTML(villain.status)}</span></div>
                </div>
            </div>
        </details>
    `).join("");
}


function renderOrdinaryFaces() {
    const host=$("ordinary-faces-list"); if(!host)return;
    host.innerHTML=ordinaryFaces.map(person=>`
      <article class="data-card">
        ${person.portrait?`<img class="dossier-portrait" src="${escapeHTML(person.portrait)}" alt="${escapeHTML(person.name)}">`:""}
        <h3>${escapeHTML(person.name)}</h3>
        <p>${escapeHTML(person.description||"Описание не добавлено.")}</p>
        <p><b>Категория:</b> ${escapeHTML(person.category||"Не указана")}</p>
        <p><b>Контакт / статус:</b> ${escapeHTML(person.status||"Не указан")}</p>
      </article>`).join("") || "<p>Обычные лица пока не добавлены.</p>";
}
async function addOrdinaryFace() {
    const v=await showStyledForm("НОВОЕ ЛИЦО",[
      ["Имя","name","","text"],["Категория / отношение","category","Гражданское лицо"],
      ["Описание","description","","textarea"],["Контакт / статус","status","Не указан"],
      ["ФОТОГРАФИЯ (ВЫБРАТЬ ФАЙЛ)","portraitFile","","file"]
    ],{requiredFirst:true});
    if(!v)return;
    try {
      const portrait=v.portraitFile?await compressImage(v.portraitFile):"";
      await saveCharacterProfile({id:makeId(),kind:"ordinary",name:v.name,category:v.category,description:v.description,status:v.status,portrait,createdBy:currentUser,createdById:currentAuthRecord?.id||""});
      renderOrdinaryFaces(); logActivity("Добавлено обычное лицо: "+v.name);
    } catch(error) { console.error(error); alert("Не удалось сохранить лицо в PocketBase. Проверьте коллекцию character_profiles и её Create API Rule."); }
}
$("add-ordinary-face")?.addEventListener("click",addOrdinaryFace);

/* =========================================
   24. PROTOCOLS
========================================= */

const protocols = [
    {
        id:"black-signal", title:"ЧЁРНЫЙ СИГНАЛ",
        summary:"Резервная связь при потере основного канала.",
        purpose:"Восстановить связь и подтвердить, что участники команды действуют по подлинным распоряжениям.",
        steps:["Перейти на заранее согласованный резервный канал.","Передать короткий идентификатор участника и контрольную фразу.","Не передавать координаты и детали операции до подтверждения личности.","Если канал также скомпрометирован — перейти к личной точке сбора."]
    },
    {
        id:"evacuation", title:"ЭВАКУАЦИЯ",
        summary:"Безопасный вывод команды и гражданских из зоны угрозы.",
        purpose:"Снизить риск для людей и сохранить возможность продолжить операцию после выхода из опасной зоны.",
        steps:["Назначить координатора эвакуации и безопасную точку сбора.","Определить доступные маршруты и запасной маршрут.","Приоритет — гражданские, раненые и участники, не способные передвигаться самостоятельно.","Провести перекличку и медицинскую оценку после выхода.","Не возвращаться в зону до подтверждения её безопасности."]
    },
    {
        id:"distrust", title:"НЕДОВЕРИЕ",
        summary:"Проверка личности при подозрении на компрометацию.",
        purpose:"Не допустить выполнения ложных приказов и раскрытия закрытой информации.",
        steps:["Приостановить выполнение необычного или срочного распоряжения.","Проверить личность отправителя по независимому каналу.","Запросить подтверждение контрольной фразой или вторым доверенным участником.","Ограничить доступ к чувствительным данным до завершения проверки.","Зафиксировать инцидент и сменить скомпрометированные средства связи."]
    },
    {
        id:"family", title:"СЕМЬЯ",
        summary:"Безопасность членов команды имеет приоритет.",
        purpose:"Обеспечить взаимную поддержку и не допустить, чтобы личная угроза участнику стала угрозой всей команде.",
        steps:["Сообщить координатору о пропаже связи или угрозе участнику.","Назначить ответственного за проверку местонахождения.","Не отправлять одиночного участника на неподтверждённый вызов о помощи.","Согласовать медицинскую, психологическую и оперативную поддержку.","После инцидента провести разбор и обновить меры защиты."]
    }
];

function renderProtocols() {
    const host = $("protocols-list");
    if (!host) return;
    host.innerHTML = protocols.map(protocol => `
        <details class="data-card protocol-card" id="protocol-${protocol.id}">
            <summary>
                <span><b>${escapeHTML(protocol.title)}</b><small>${escapeHTML(protocol.summary)}</small></span>
                <span class="protocol-expand" aria-hidden="true">＋</span>
            </summary>
            <div class="protocol-body">
                <p><b>НАЗНАЧЕНИЕ:</b> ${escapeHTML(protocol.purpose)}</p>
                <h4>ПОРЯДОК ДЕЙСТВИЙ</h4>
                <ol>${protocol.steps.map(step => `<li>${escapeHTML(step)}</li>`).join("")}</ol>
            </div>
        </details>
    `).join("");
}

/* =========================================
   25. REFRESH
========================================= */

function refreshCollection(collection) {

    const renderers = {

        archives: renderArchives,
        operations: renderOperations,
        notes: renderNotes,
        evidence: renderEvidence,
        secrets: renderSecrets,
        medical: renderMedical,
        alerts: renderAlerts,
        investigations: renderInvestigations,
        policeWave: renderPoliceWave,
        patrols: renderPatrols,
        lab: renderLab

    };

    if (renderers[collection]) {
        renderers[collection]();
    }

    renderDashboard();

}



// Mission completion shortcut: open the styled mission editor and require a report before closure.
document.addEventListener("click", event => {
    const button = event.target.closest("[data-mission-complete]");
    if (!button) return;
    const record = state.operations.find(x => x.id === button.dataset.missionComplete);
    if (!record || !canManageRecord(record)) { alert("Завершить миссию может её автор или BATMAN."); return; }
    if (!record) return;
    openEditor("operations", record);
    const status = $("field-status");
    if (status) status.value = "ЗАВЕРШЕНА";
    const report = $("field-report");
    if (report) {
        report.required = true;
        report.placeholder = "Укажите ход выполнения, результат, потери/повреждения и оставшиеся вопросы...";
        report.scrollIntoView({behavior:"smooth",block:"center"});
    }
});

// Keep mission filters live when returning to the operations tab.
function refreshAll() {

    renderDashboard();

    renderArchives();

    renderOperations();

    renderNotes();

    renderEvidence();

    renderSecrets();

    renderMedical();

    renderAlerts();

    renderActivity();


    renderEquipment();




    renderProtocols();
    renderRecordLinks(); renderGarage(); renderDiagnostics();
    renderContactDirectory();
    renderInvestigations(); renderPoliceWave(); renderPatrols(); renderLab();

}



/* WAYNE ARCHIVE V14 // GLOBAL SEARCH, ENTITY LINKS, OPERATION PLANNER & AUDIT */
const WA_SEARCH_COLLECTIONS = ["archives","operations","notes","evidence","secrets","medical","alerts","investigations","policeWave","patrols","lab"];
const WA_COLLECTION_LABELS = {archives:"АРХИВ",operations:"ОПЕРАЦИЯ",evidence:"УЛИКА",secrets:"СЕКРЕТНЫЙ ФАЙЛ",medical:"МЕДКАРТА",alerts:"ПРЕДУПРЕЖДЕНИЕ",investigations:"РАССЛЕДОВАНИЕ",policeWave:"GCPD",patrols:"ПАТРУЛЬ",lab:"ЛАБОРАТОРИЯ"};
function waRecordText(record){return Object.entries(record||{}).filter(([k,v])=>!["attachments","historyEntries"].includes(k)&&v!=null).map(([k,v])=>typeof v==="object"?JSON.stringify(v):String(v)).join(" ").toLocaleLowerCase("ru");}
function renderGlobalSearch(){
 const input=$("global-search-input"), host=$("global-search-results"), meta=$("global-search-meta"); if(!input||!host)return;
 const q=input.value.trim().toLocaleLowerCase("ru");
 if(!q){host.innerHTML="";meta.textContent="Введите запрос для поиска по всему архиву.";return;}
 const results=[];
 WA_SEARCH_COLLECTIONS.forEach(key=>{if(key==="secrets"&&!canAccessSecrets())return;(state[key]||[]).forEach(record=>{if(waRecordText(record).includes(q))results.push({key,record,label:WA_COLLECTION_LABELS[key]||key,title:record.title||record.person||record.name||"Без названия",detail:[record.area,record.lead,record.status,record.date].filter(Boolean).join(" · ")});});});
 [...allHeroes().map(x=>({...x,kind:"Персонаж"})),...allVillains().map(x=>({...x,kind:"Персонаж"}))].forEach(person=>{if(waRecordText(person).includes(q))results.push({key:"profiles",record:person,label:"ПЕРСОНАЖ",title:person.name,detail:person.alias||person.role||""});});
 meta.textContent=`НАЙДЕНО: ${results.length} · ИНДЕКС ПРОВЕРИЛ ${WA_SEARCH_COLLECTIONS.length} РАЗДЕЛОВ И ПРОФИЛИ`;
 host.innerHTML=results.slice(0,100).map((x,i)=>`<article class="global-result"><div><span class="tag">${escapeHTML(x.label)}</span><h3>${escapeHTML(x.title)}</h3><p>${escapeHTML(x.detail||String(x.record.description||x.record.text||x.record.hypothesis||"").slice(0,220))}</p></div>${x.key!=="profiles"?`<button type="button" data-global-open="${escapeHTML(x.key)}" data-global-id="${escapeHTML(x.record.id)}">ОТКРЫТЬ ЗАПИСЬ</button>`:`<button type="button" data-global-profile="${escapeHTML(x.title)}">ОТКРЫТЬ ДОСЬЕ</button>`}</article>`).join("")||"<p>Совпадений не найдено.</p>";
}
function showRecordHistory(collection,id){
 const record=(state[collection]||[]).find(x=>x.id===id);if(!record)return;
 const entries=record.historyEntries||[];
 const legacy=(record.history||[]).map(line=>({at:"",by:"",action:line,changes:[]}));
 const all=[...entries,...legacy].reverse();
 $("history-modal-content").innerHTML=all.length?all.map(item=>`<article class="history-entry"><b>${escapeHTML(item.action||"ИЗМЕНЕНИЕ")}</b><span>${escapeHTML(item.by||"")} ${escapeHTML(item.at||"")}</span>${(item.changes||[]).map(c=>`<p><strong>${escapeHTML(c.field)}:</strong> ${escapeHTML(c.from)} → ${escapeHTML(c.to)}</p>`).join("")}</article>`).join(""):"<p>Для старых записей подробная история ещё не велась. Новые изменения будут фиксироваться здесь.</p>";
 $("history-modal").classList.add("show");
}
document.addEventListener("input",e=>{if(e.target?.id==="global-search-input")renderGlobalSearch();if(e.target?.id==="operations-planner-search")renderOperations();});
document.addEventListener("change",e=>{if(e.target?.id==="operations-planner-status")renderOperations();if(e.target?.id==="caseboard-search"||e.target?.id==="caseboard-priority-filter")renderInvestigations();});
document.addEventListener("click",e=>{
 const open=e.target.closest("[data-global-open]");if(open){const key=open.dataset.globalOpen,rec=(state[key]||[]).find(x=>x.id===open.dataset.globalId);if(rec){openTab(key==="policeWave"?"police":key);openRecordViewer(key,rec);}return;}
 const prof=e.target.closest("[data-global-profile]");if(prof){openTab("profiles");const input=$("profile-search");if(input){input.value=prof.dataset.globalProfile;renderAllProfiles();}return;}
 const hist=e.target.closest("[data-action='history']");if(hist){showRecordHistory(hist.dataset.collection,hist.dataset.id);return;}
 if(e.target.closest("#close-history")||e.target.closest("#close-history-bottom"))$("history-modal")?.classList.remove("show");
});
document.addEventListener("DOMContentLoaded",()=>{
 $("global-search-input")?.addEventListener("keydown",e=>{if(e.key==="Escape")e.target.value="",renderGlobalSearch();});
 $("operations-planner-status")?.addEventListener("change",renderOperations);
 $("caseboard-clear-filters")?.addEventListener("click",()=>{$("caseboard-search").value="";$("caseboard-priority-filter").value="";renderInvestigations();});
});


/* UNIVERSAL CLICK-TO-VIEW: record cards open the read-only dossier. */
document.addEventListener("click",event=>{
  const card=event.target.closest("[data-record-card]");
  if(!card||event.target.closest("button,a,input,textarea,select,summary,details,[data-photo],[data-action],[data-archive-addendum],[data-archive-comment]"))return;
  const collection=card.dataset.recordCard,id=card.dataset.recordId;
  const record=waResolveLinkedRecord(collection,id)||((state[collection]||[]).find(x=>String(x.id)===String(id)));
  if(record)openRecordViewer(collection,record);
});
document.addEventListener("keydown",event=>{
  if(event.key!=="Enter"&&event.key!==" ")return;
  const card=event.target.closest("[data-record-card][tabindex='0']");if(!card)return;
  event.preventDefault();const collection=card.dataset.recordCard,id=card.dataset.recordId;
  const record=waResolveLinkedRecord(collection,id)||((state[collection]||[]).find(x=>String(x.id)===String(id)));
  if(record)openRecordViewer(collection,record);
});

/* =========================================
   26. INITIALIZATION
========================================= */

document.addEventListener("DOMContentLoaded", function() {

    refreshAll();

    console.log(
        "WAYNE ARCHIVE // SYSTEM INITIALIZED"
    );

});
 
/* GOTHAM INTERACTIVE MAP */

const gothamLocations = {
    bleake: {
        title: "BLEAKE ISLAND",
        description: "Промышленная и портовая часть Готэма. Здесь находятся старые доки, Chinatown, The Cauldron и Panessa Studios.",
        sector: "СЕВЕРНЫЙ",
        threat: "ВЫСОКИЙ",
        status: "ПОД НАБЛЮДЕНИЕМ"
    },
    miagani: {
        title: "MIAGANI ISLAND",
        description: "Старый городской центр с исторической застройкой, торговыми улицами и Wayne Tower. Включает районы Kingston, Bristol и Grand Avenue.",
        sector: "ЮЖНЫЙ",
        threat: "СРЕДНИЙ",
        status: "АКТИВЕН"
    },
    founders: {
        title: "FOUNDERS' ISLAND",
        description: "Современная часть Готэма с высотными зданиями, корпоративными объектами и крупными инфраструктурными комплексами.",
        sector: "ВОСТОЧНЫЙ",
        threat: "ВЫСОКИЙ",
        status: "ПОД НАБЛЮДЕНИЕМ"
    },
    chinatown: {
        title: "CHINATOWN",
        description: "Торговый и развлекательный район Bleake Island. Высокая плотность зданий и большое количество переулков.",
        sector: "BLEAKE ISLAND",
        threat: "СРЕДНИЙ",
        status: "АКТИВЕН"
    },
    cauldron: {
        title: "THE CAULDRON",
        description: "Промышленная зона с хранилищами, складами и техническими объектами.",
        sector: "BLEAKE ISLAND",
        threat: "ВЫСОКИЙ",
        status: "ПОД НАБЛЮДЕНИЕМ"
    },
    panessa: {
        title: "PANESSA STUDIOS",
        description: "Старый киностудийный комплекс. В Arkham Knight использовался Бэтменом как временная база.",
        sector: "BLEAKE ISLAND",
        threat: "СРЕДНИЙ",
        status: "СЕКРЕТНЫЙ ОБЪЕКТ"
    },
    kingston: {
        title: "KINGSTON",
        description: "Один из районов Miagani Island с городской застройкой и коммерческими объектами.",
        sector: "MIAGANI ISLAND",
        threat: "СРЕДНИЙ",
        status: "АКТИВЕН"
    },
    bristol: {
        title: "BRISTOL",
        description: "Район Miagani Island с жилой и коммерческой застройкой.",
        sector: "MIAGANI ISLAND",
        threat: "НИЗКИЙ",
        status: "АКТИВЕН"
    },
    grand: {
        title: "GRAND AVENUE",
        description: "Крупная торговая и развлекательная зона Miagani Island.",
        sector: "MIAGANI ISLAND",
        threat: "СРЕДНИЙ",
        status: "АКТИВЕН"
    },
    "founders-center": {
        title: "NEW GOTHAM",
        description: "Современная высотная застройка Founders' Island.",
        sector: "FOUNDERS' ISLAND",
        threat: "ВЫСОКИЙ",
        status: "ПОД НАБЛЮДЕНИЕМ"
    },
    gcpd: {
        title: "GCPD",
        description: "Полицейское управление Готэма. Важный координационный и оперативный объект.",
        sector: "BLEAKE ISLAND",
        threat: "КОНТРОЛИРУЕМЫЙ",
        status: "ДЕЙСТВУЮЩИЙ ОБЪЕКТ"
    },
    ace: {
        title: "ACE CHEMICALS",
        description: "Промышленный химический комплекс за пределами основной городской застройки. Потенциально опасный объект.",
        sector: "ВНЕШНИЙ СЕКТОР",
        threat: "КРИТИЧЕСКИЙ",
        status: "ОПАСНАЯ ЗОНА"
    },
    clocktower: {
        title: "CLOCK TOWER",
        description: "Часовая башня, связанная с Барбарой Гордон и её оперативной работой.",
        sector: "MIAGANI ISLAND",
        threat: "СЕКРЕТНЫЙ",
        status: "ЗАСЕКРЕЧЕН"
    },
    "wayne-tower": {
        title: "WAYNE TOWER",
        description: "Один из главных символов корпорации Wayne Enterprises.",
        sector: "MIAGANI ISLAND",
        threat: "СРЕДНИЙ",
        status: "ДЕЙСТВУЮЩИЙ ОБЪЕКТ"
    },
    "lady-gotham": {
        title: "LADY GOTHAM",
        description: "Островная статуя и ориентир в центральной части карты Готэма.",
        sector: "ЦЕНТРАЛЬНЫЙ СЕКТОР",
        threat: "НИЗКИЙ",
        status: "ОРИЕНТИР"
    }
};

let selectedMapPoint = null;

const gothamPowerRecords = [
 {name:"Wayne Enterprises",type:"КОМПАНИЯ",sector:"founders",detail:"Крупнейший технологический и промышленный конгломерат; штаб-квартира Wayne Tower.",status:"ГРАЖДАНСКАЯ ИНФРАСТРУКТУРА"},
 {name:"GCPD",type:"ГОСУДАРСТВЕННАЯ СТРУКТУРА",sector:"bleake",detail:"Полицейское управление Готэма. Ключевые лица: Джеймс Гордон и Рене Монтойя.",status:"ПРАВОПОРЯДОК"},
 {name:"Falcone Crime Family",type:"ОРГАНИЗОВАННАЯ ГРУППИРОВКА",sector:"chinatown",detail:"Старая мафиозная сеть Кармайна Фальконе; влияние на порты, бизнес и теневые сделки.",status:"ПРЕСТУПНАЯ СЕТЬ"},
 {name:"Penguin / Cobblepot Organization",type:"ОРГАНИЗОВАННАЯ ГРУППИРОВКА",sector:"cauldron",detail:"Сеть Освальда Кобблпота: оружейные сделки, подпольные клубы и контрабанда.",status:"ВЫСОКАЯ УГРОЗА"},
 {name:"Black Mask Syndicate",type:"ОРГАНИЗОВАННАЯ ГРУППИРОВКА",sector:"founders",detail:"Преступная структура Романа Сиониса, связанная с наёмниками и нелегальными операциями.",status:"ВЫСОКАЯ УГРОЗА"},
 {name:"League of Assassins",type:"ТАЙНАЯ ОРГАНИЗАЦИЯ",sector:"miagani",detail:"Транснациональная сеть убийц и агентов; ключевая фигура — Ра'с аль Гул.",status:"ЭКСТРЕМАЛЬНАЯ УГРОЗА"},
 {name:"Arkham / лечебный комплекс",type:"УЧРЕЖДЕНИЕ",sector:"panessa",detail:"Психиатрическая инфраструктура и связанные с ней объекты содержания преступников.",status:"ОСОБЫЙ КОНТРОЛЬ"},
 {name:"Брюс Уэйн / Batman",type:"КЛЮЧЕВОЕ ЛИЦО",sector:"miagani",detail:"Основатель оперативной сети Бэт-семьи; действует из Бэт-пещеры и Wayne Enterprises.",status:"СОЮЗНИК"},
 {name:"Барбара Гордон / Oracle",type:"КЛЮЧЕВОЕ ЛИЦО",sector:"miagani",detail:"Координация разведданных и цифровой поддержки из Clock Tower.",status:"СОЮЗНИК"},
 {name:"Джеймс Гордон",type:"КЛЮЧЕВОЕ ЛИЦО",sector:"bleake",detail:"Комиссар GCPD; важный канал взаимодействия полиции с Бэтменом.",status:"СОЮЗНИК"}
];
function renderGothamPowerMap(sector) {
 const target=document.getElementById("gotham-power-map");
 if(!target) return;
 const records=gothamPowerRecords.filter(item=>item.sector===sector || ["bleake","miagani","founders"].includes(sector) && item.sector===sector);
 target.innerHTML=records.length ? records.map(item=>`<article class="power-record"><span>${escapeHTML(item.type)}</span><b>${escapeHTML(item.name)}</b><p>${escapeHTML(item.detail)}</p><small>${escapeHTML(item.status)}</small></article>`).join("") : `<p class="muted">Для выбранного сектора нет привязанных записей в базе влияния.</p>`;
}
let gothamWaypoints = [];
try {
    const savedWaypoints = JSON.parse(
        localStorage.getItem("wayne_gotham_waypoints") || "[]"
    );
    gothamWaypoints = Array.isArray(savedWaypoints) ? savedWaypoints : [];
} catch (error) {
    console.warn("Gotham map waypoint storage could not be read:", error);
    gothamWaypoints = [];
}

function selectGothamLocation(id) {
    const location = gothamLocations[id];
    if (!location) return;

    selectedMapPoint = id;

    document.querySelectorAll(".map-island").forEach(island => {
        island.classList.toggle(
            "selected",
            island.dataset.district === id
        );
    });

    document.getElementById("district-title").textContent =
        location.title;

    document.getElementById("district-description").textContent =
        location.description;

    document.getElementById("district-sector").textContent =
        location.sector;

    document.getElementById("district-threat").textContent =
        location.threat;

    document.getElementById("district-status").textContent =
        location.status;

    document.getElementById("map-coordinates").textContent =
        "TARGET: " + location.title;
    renderGothamPowerMap(id);
}

function renderGothamWaypoints() {
    const map = document.getElementById("map-waypoints");
    const list = document.getElementById("waypoint-list");

    if (!map || !list) return;

    map.innerHTML = "";
    list.innerHTML = "";

    gothamWaypoints.forEach((point, index) => {
        if (!point || !Number.isFinite(Number(point.x)) || !Number.isFinite(Number(point.y))) return;
        const marker = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "g"
        );

        marker.setAttribute("class", "user-waypoint");

        const circle = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "circle"
        );

        circle.setAttribute("cx", point.x);
        circle.setAttribute("cy", point.y);
        circle.setAttribute("r", "7");

        const label = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "text"
        );

        label.setAttribute("x", point.x + 12);
        label.setAttribute("y", point.y - 10);
        label.setAttribute("fill", "#65f4c1");
        label.setAttribute("font-size", "10");
        label.textContent = point.name;

        marker.append(circle, label);
        map.appendChild(marker);

        const item = document.createElement("div");
        item.className = "waypoint-item";

        const name = document.createElement("span");
        name.textContent = point.name;

        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "УДАЛИТЬ";
        remove.addEventListener("click", () => {
            gothamWaypoints.splice(index, 1);
            saveGothamWaypoints();
        });

        item.append(name, remove);
        list.appendChild(item);
    });
}

function saveGothamWaypoints() {
    localStorage.setItem(
        "wayne_gotham_waypoints",
        JSON.stringify(gothamWaypoints)
    );

    renderGothamWaypoints();
}

function initializeGothamLiveViewport(svgId) {
    const svg = document.getElementById(svgId);
    if (!svg || svg.dataset.liveViewportReady === "1") return;
    svg.dataset.liveViewportReady = "1";
    const original = (svg.getAttribute("viewBox") || "0 0 1200 800").split(/\s+/).map(Number);
    const base = {x:original[0], y:original[1], w:original[2], h:original[3]};
    const view = {...base};
    const minScale = 0.72, maxScale = 3.2;
    const apply = () => svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
    const zoomAt = (factor, px=base.w/2, py=base.h/2) => {
        const nextW = Math.max(base.w/maxScale, Math.min(base.w/minScale, view.w/factor));
        const nextH = nextW * base.h/base.w;
        const rx = (px-view.x)/view.w, ry = (py-view.y)/view.h;
        view.x = px-rx*nextW; view.y = py-ry*nextH; view.w=nextW; view.h=nextH; apply();
    };
    let drag = null, suppressClick = false;
    svg.addEventListener("click", e => { if(suppressClick){e.preventDefault();e.stopImmediatePropagation();suppressClick=false;} }, true);
    svg.addEventListener("pointerdown", e => {
        if (e.target.closest("[data-district],.atlas-poi")) return;
        if (e.button !== 0 && e.button !== 1) return;
        const pt=svg.createSVGPoint();pt.x=e.clientX;pt.y=e.clientY;
        const start=pt.matrixTransform(svg.getScreenCTM().inverse());
        drag={x:start.x,y:start.y,viewX:view.x,viewY:view.y,pointer:e.pointerId};
        svg.classList.add("is-map-panning");svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener("pointermove", e => {
        if(!drag)return;
        const pt=svg.createSVGPoint();pt.x=e.clientX;pt.y=e.clientY;
        const now=pt.matrixTransform(svg.getScreenCTM().inverse());
        const dx=now.x-drag.x,dy=now.y-drag.y;
        view.x=drag.viewX-dx;view.y=drag.viewY-dy;apply();
    });
    const stop=()=>{if(drag)suppressClick=true;drag=null;svg.classList.remove("is-map-panning");};
    svg.addEventListener("pointerup",stop);svg.addEventListener("pointercancel",stop);
    svg.addEventListener("wheel",e=>{
        e.preventDefault();
        const pt=svg.createSVGPoint();pt.x=e.clientX;pt.y=e.clientY;
        const at=pt.matrixTransform(svg.getScreenCTM().inverse());
        zoomAt(e.deltaY<0?1.12:1/1.12,at.x,at.y);
    },{passive:false});
    const frame=svg.closest(".gotham-map-frame,.camera-map-panel");
    if(frame&&!frame.querySelector(`[data-map-controls="${svgId}"]`)){
        const controls=document.createElement("div");
        controls.className="gotham-live-controls";
        controls.dataset.mapControls=svgId;
        controls.className="gotham-live-controls gotham-vector-map-controls";
        controls.innerHTML='<span class="gotham-live-indicator"><i></i> ARKHAM GEOINT</span><div class="gotham-vector-layer-switch" role="group" aria-label="Карта острова"><button type="button" data-map-layer="overview" class="is-active">ГОТЭМ</button><button type="button" data-map-layer="bleake">BLEAKE</button><button type="button" data-map-layer="founders">FOUNDERS</button><button type="button" data-map-layer="miagani">MIAGANI</button></div><button type="button" data-map-zoom="out" aria-label="Отдалить">−</button><button type="button" data-map-zoom="in" aria-label="Приблизить">＋</button><button type="button" data-map-zoom="reset">СБРОС</button>';
        frame.prepend(controls);
        controls.addEventListener("click",e=>{
            const layerButton=e.target.closest("[data-map-layer]");
            if(layerButton){
                const selected=layerButton.dataset.mapLayer;
                svg.querySelectorAll(".gotham-vector-layer").forEach(layer=>{
                    layer.style.display=layer.dataset.mapLayer===selected?"inline":"none";
                });
                controls.querySelectorAll("[data-map-layer]").forEach(button=>button.classList.toggle("is-active",button===layerButton));
                Object.assign(view,base);apply();return;
            }
            const b=e.target.closest("[data-map-zoom]");if(!b)return;
            if(b.dataset.mapZoom==="in")zoomAt(1.25);
            else if(b.dataset.mapZoom==="out")zoomAt(1/1.25);
            else {Object.assign(view,base);apply();}
        });
    }
}
function initializeGothamMap() {
    const map = document.getElementById("gotham-map");
    initializeGothamLiveViewport("gotham-map");
    initializeGothamLiveViewport("gotham-camera-map");
    const saveButton = document.getElementById("save-waypoint");
    const nameInput = document.getElementById("waypoint-name");

    if (!map || !saveButton || !nameInput) return;

    map.querySelectorAll("[data-district]").forEach(element => {
        element.addEventListener("click", event => {
            event.stopPropagation();
            selectGothamLocation(element.dataset.district);
        });
    });

    map.addEventListener("click", event => {
        if (event.target.closest("[data-district]")) return;

        const point = map.createSVGPoint();
        point.x = event.clientX;
        point.y = event.clientY;

        const svgPoint = point.matrixTransform(
            map.getScreenCTM().inverse()
        );

        window.pendingGothamWaypoint = {
            x: Math.round(svgPoint.x),
            y: Math.round(svgPoint.y)
        };

        document.getElementById("map-coordinates").textContent =
            `NEW COORDINATE: ${Math.round(svgPoint.x)}, ${Math.round(svgPoint.y)}`;
    });

    saveButton.addEventListener("click", () => {
        const name = nameInput.value.trim();
        const point = window.pendingGothamWaypoint;

        if (!point) {
            nameInput.placeholder = "Сначала выберите точку на карте";
            return;
        }

        if (!name) {
            nameInput.focus();
            nameInput.placeholder = "Введите название метки";
            return;
        }

        gothamWaypoints.push({
            name,
            x: point.x,
            y: point.y,
            author: currentUser || "UNKNOWN"
        });

        window.pendingGothamWaypoint = null;
        nameInput.value = "";
        saveGothamWaypoints();
    });

    renderGothamWaypoints();
    selectGothamLocation("bleake");
}

document.addEventListener("DOMContentLoaded", initializeGothamMap);


/* =========================================
   BATCAVE DESKTOP // FLOATING PANELS + PHOTO VIEWER
========================================= */
(function initBatcaveDesktop() {
    let highestZ = 1200;
    let windowCount = 0;

    function showPhoto(src) {
        let viewer = $("photo-lightbox");
        if (!viewer) {
            viewer = document.createElement("div");
            viewer.id = "photo-lightbox";
            viewer.className = "photo-lightbox";
            viewer.innerHTML = `
                <button type="button" class="photo-lightbox-close" aria-label="Закрыть">×</button>
                <img alt="Просмотр вложения">
                <span>WAYNE ARCHIVE // EVIDENCE VIEWER</span>`;
            document.body.appendChild(viewer);
            viewer.addEventListener("click", event => {
                if (event.target === viewer || event.target.closest(".photo-lightbox-close")) {
                    viewer.classList.remove("show");
                }
            });
        }
        viewer.querySelector("img").src = src;
        viewer.classList.add("show");
    }

    function restoreWindow(shell) {
        const section = shell.querySelector(".tab-content");
        if (section) {
            const marker = section._batPlaceholder;
            if (marker?.parentNode) {
                marker.parentNode.insertBefore(section, marker);
                marker.remove();
            } else {
                document.querySelector(".workspace")?.appendChild(section);
            }
            delete section._batPlaceholder;
            section.dataset.floating = "false";
            section.classList.add("active");
        }
        shell.remove();
    }

    function makeDraggable(shell) {
        const bar = shell.querySelector(".bat-window-bar");
        let sx = 0, sy = 0, left = 0, top = 0, dragging = false;
        bar.addEventListener("pointerdown", event => {
            if (event.target.closest("button")) return;
            dragging = true;
            bar.setPointerCapture(event.pointerId);
            sx = event.clientX; sy = event.clientY;
            left = shell.offsetLeft; top = shell.offsetTop;
            shell.style.zIndex = ++highestZ;
        });
        bar.addEventListener("pointermove", event => {
            if (!dragging) return;
            shell.style.left = `${Math.max(0, left + event.clientX - sx)}px`;
            shell.style.top = `${Math.max(0, top + event.clientY - sy)}px`;
        });
        bar.addEventListener("pointerup", () => dragging = false);
        bar.addEventListener("pointercancel", () => dragging = false);
    }

    function makeResizable(shell) {
        const grip = shell.querySelector(".bat-window-resize");
        let sx, sy, width, height;
        grip.addEventListener("pointerdown", event => {
            event.preventDefault();
            grip.setPointerCapture(event.pointerId);
            sx = event.clientX; sy = event.clientY;
            width = shell.offsetWidth; height = shell.offsetHeight;
        });
        grip.addEventListener("pointermove", event => {
            if (!grip.hasPointerCapture(event.pointerId)) return;
            shell.style.width = `${Math.max(320, width + event.clientX - sx)}px`;
            shell.style.height = `${Math.max(240, height + event.clientY - sy)}px`;
        });
    }

    function floatSection(section) {
        if (section.dataset.floating === "true") {
            const existing = document.querySelector(`.bat-window[data-section="${section.id}"]`);
            if (existing) {
                existing.classList.remove("minimized");
                existing.style.zIndex = ++highestZ;
            }
            return;
        }

        const marker = document.createComment(`RESTORE_${section.id}`);
        section.parentNode.insertBefore(marker, section);
        section._batPlaceholder = marker;
        section.dataset.floating = "true";

        const shell = document.createElement("section");
        shell.className = "bat-window";
        shell.dataset.section = section.id;
        shell.style.zIndex = ++highestZ;
        shell.style.left = `${Math.max(12, 250 + (windowCount % 5) * 32)}px`;
        shell.style.top = `${Math.max(82, 105 + (windowCount % 5) * 26)}px`;
        windowCount++;

        const title = section.querySelector("h2")?.textContent?.trim()
            || section.querySelector("h1")?.textContent?.trim()
            || section.id.toUpperCase();
        const safeTitle = title.replace(/[<>&"]/g, "");

        shell.innerHTML = `
            <div class="bat-window-bar">
                <span class="bat-window-grip"><i></i><i></i><i></i></span>
                <strong>${safeTitle}</strong>
                <div class="bat-window-controls">
                    <button type="button" data-window-action="minimize" title="Свернуть">—</button>
                    <button type="button" data-window-action="restore" title="Вернуть">↙</button>
                    <button type="button" data-window-action="close" title="Закрыть">×</button>
                </div>
            </div>
            <div class="bat-window-content"></div>
            <div class="bat-window-resize" title="Изменить размер"></div>`;
        shell.querySelector(".bat-window-content").appendChild(section);
        document.body.appendChild(shell);
        shell.addEventListener("pointerdown", () => shell.style.zIndex = ++highestZ);
        makeDraggable(shell);
        makeResizable(shell);
    }

    document.addEventListener("click", event => {
        const photo = event.target.closest("[data-photo]");
        if (photo) { showPhoto(photo.dataset.photo); return; }

        const floatButton = event.target.closest("[data-float-section]");
        if (floatButton) {
            const section = $(floatButton.dataset.floatSection);
            if (section) floatSection(section);
            return;
        }

        const action = event.target.closest("[data-window-action]");
        if (!action) return;
        const shell = action.closest(".bat-window");
        if (!shell) return;
        if (action.dataset.windowAction === "minimize") shell.classList.toggle("minimized");
        if (action.dataset.windowAction === "restore" || action.dataset.windowAction === "close") {
            restoreWindow(shell);
        }
    });

    document.addEventListener("DOMContentLoaded", () => {
        document.querySelectorAll(".tab-content").forEach(section => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "float-section-button";
            button.dataset.floatSection = section.id;
            button.innerHTML = '<span aria-hidden="true">↗</span>';
            button.setAttribute("aria-label", "Открыть раздел в отдельном окне");
            button.title = "Открыть раздел как плавающее окно";
            section.insertBefore(button, section.firstChild);
        });
    });
})();


/* =========================================
   ARCHIVE APPEND-ONLY NOTES + COMMENTS
========================================= */
document.addEventListener("click", async event => {
    const editButton = event.target.closest("[data-archive-edit]");
    if (editButton) {
        const record = state.archives.find(item => item.id === editButton.dataset.archiveEdit);
        if (record && canManageRecord(record)) openEditor("archives", record);
        else alert("Изменять эту запись может только её автор или BATMAN.");
        return;
    }
    const button = event.target.closest("[data-archive-addendum]");
    if (!button || !currentUser) return;
    const record = state.archives.find(item => item.id === button.dataset.archiveAddendum);
    if (!record) return;
    if (!canManageRecord(record)) {
        alert("Дополнение может внести только автор архивного файла или BATMAN.");
        return;
    }
    const form = await showStyledForm("ДОПОЛНЕНИЕ К АРХИВУ", [["Текст дополнения","text","","textarea"]], {requiredFirst:true});
    if (!form || !form.text) return;
    const text = form.text;
    if (!Array.isArray(record.addenda)) record.addenda = [];
    const previous = JSON.parse(JSON.stringify(record));
    record.addenda.push({ id: makeId(), text: text.trim(), author: currentUser, date: timestamp() });
    record.history = [...(record.history || []), `ДОПОЛНЕНИЕ-${String(record.addenda.length).padStart(2,"0")} внесено ${currentUser} · ${timestamp()}`];
    try {
        const saved = await saveCloudRecord("archives", record, record.id);
        Object.assign(record, saved);
        save("archives");
        logActivity(`Добавлено дополнение к архиву: ${record.title}`);
        renderArchives();
    } catch (error) {
        Object.assign(record, previous);
        alert("Не удалось сохранить дополнение в общей базе.\\n" + (error?.data?.message || error?.message || ""));
    }
});

document.addEventListener("submit", async event => {
    const form = event.target.closest("[data-archive-comment]");
    if (!form) return;
    event.preventDefault();
    if (!currentUser) return;
    const record = state.archives.find(item => item.id === form.dataset.archiveComment);
    const input = form.elements.comment;
    const text = input.value.trim();
    if (!record || !text) return;
    const previous = JSON.parse(JSON.stringify(record));
    if (!Array.isArray(record.comments)) record.comments = [];
    record.comments.push({ id: makeId(), author: currentUser, text, date: timestamp() });
    try {
        const saved = await saveCloudRecord("archives", record, record.id);
        Object.assign(record, saved);
        save("archives");
        logActivity(`Комментарий к архивному файлу: ${record.title}`);
        renderArchives();
    } catch (error) {
        Object.assign(record, previous);
        alert("Не удалось сохранить комментарий в общей базе.\\n" + (error?.data?.message || error?.message || ""));
    }
});

/* =========================================
   TRACKING MAP VISUALS + POCKETBASE CONTACTS
   Only real PocketBase users are shown.
========================================= */
let registeredUsers = [];
let cloudChatGroups = [];

/* REAL-TIME PRESENCE — requires PocketBase collection user_presence. */
const PRESENCE_COLLECTION = "user_presence";
const PRESENCE_HEARTBEAT_MS = 20000;
const PRESENCE_POLL_MS = 12000;
const PRESENCE_ONLINE_WINDOW_MS = 65000;
let presenceHeartbeatTimer = null;
let presencePollTimer = null;
let presenceSessionKey = null;
let presenceRecords = [];
let presenceCollectionWarningShown = false;

function getPresenceSessionKey() {
    if (presenceSessionKey) return presenceSessionKey;
    try {
        presenceSessionKey = sessionStorage.getItem("wa_presence_session");
        if (!presenceSessionKey) {
            presenceSessionKey = (crypto?.randomUUID?.() || `wa-${Date.now()}-${Math.random().toString(36).slice(2)}`);
            sessionStorage.setItem("wa_presence_session", presenceSessionKey);
        }
    } catch (_) {
        presenceSessionKey = `wa-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
    return presenceSessionKey;
}
function currentPresencePage() {
    const active = document.querySelector(".tab-content.active");
    return active?.id || "dashboard";
}
function presenceFilterValue(value) {
    return String(value || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}
async function sendPresenceHeartbeat(offline = false) {
    if (!pb?.authStore?.isValid || !currentAuthRecord?.id) return;
    const userId = currentAuthRecord.id;
    const sessionKey = getPresenceSessionKey();
    const payload = {
        user: userId,
        session_key: sessionKey,
        last_seen: new Date().toISOString(),
        page: offline ? "__offline__" : currentPresencePage()
    };
    try {
        const filter = `user = '${presenceFilterValue(userId)}' && session_key = '${presenceFilterValue(sessionKey)}'`;
        let existing = null;
        try { existing = await pb.collection(PRESENCE_COLLECTION).getFirstListItem(filter); }
        catch (error) { if (error?.status !== 404) throw error; }
        if (existing) await pb.collection(PRESENCE_COLLECTION).update(existing.id, payload);
        else await pb.collection(PRESENCE_COLLECTION).create(payload);
    } catch (error) {
        if (!presenceCollectionWarningShown) {
            presenceCollectionWarningShown = true;
            console.warn("Presence is unavailable. Create PocketBase collection user_presence and configure its API rules.", error);
            showSystemNotice("Онлайн команды пока недоступен: настройте коллекцию user_presence в PocketBase.", "warning");
        }
    }
}
async function refreshPresenceRecords() {
    if (!pb?.authStore?.isValid) return;
    try {
        presenceRecords = await pb.collection(PRESENCE_COLLECTION).getFullList({ sort: "-last_seen" });
        presenceCollectionWarningShown = false;
        renderDashboard();
    } catch (error) {
        if (!presenceCollectionWarningShown) {
            presenceCollectionWarningShown = true;
            console.warn("Не удалось обновить присутствие команды:", error);
        }
    }
}
function startPresenceTracking() {
    if (!pb?.authStore?.isValid || !currentAuthRecord?.id) return;
    if (presenceHeartbeatTimer) clearInterval(presenceHeartbeatTimer);
    if (presencePollTimer) clearInterval(presencePollTimer);
    sendPresenceHeartbeat(false);
    refreshPresenceRecords();
    presenceHeartbeatTimer = setInterval(() => sendPresenceHeartbeat(false), PRESENCE_HEARTBEAT_MS);
    presencePollTimer = setInterval(refreshPresenceRecords, PRESENCE_POLL_MS);
}
function stopPresenceTracking() {
    if (presenceHeartbeatTimer) clearInterval(presenceHeartbeatTimer);
    if (presencePollTimer) clearInterval(presencePollTimer);
    presenceHeartbeatTimer = null;
    presencePollTimer = null;
    sendPresenceHeartbeat(true);
}
document.addEventListener("visibilitychange", () => {
    if (!document.hidden) sendPresenceHeartbeat(false);
});
window.addEventListener("pagehide", () => {
    // A best-effort offline marker; stale heartbeats also expire automatically.
    sendPresenceHeartbeat(true);
});
const CHAT_GROUPS_COLLECTION = "chat_groups";
const CHAT_MESSAGES_COLLECTION = "chat_messages";
const CONTACT_META_KEY = "wayne_contact_meta_v1";
function readContactMeta(){ return {}; }

function userLabel(user){
    return user?.name || user?.username || "OPERATIVE";
}
function escapeFilterValue(value){
    return String(value || "").replace(/\\/g,"\\\\").replace(/'/g,"\\'");
}
async function loadRegisteredUsers(){
    if(!pb?.authStore?.isValid) return [];
    try{
        registeredUsers = await pb.collection("users").getFullList({sort:"name"});
        USERS.splice(0, USERS.length, ...registeredUsers.map(userLabel));
    }catch(error){
        console.error("Не удалось загрузить список пользователей:", error);
        registeredUsers = currentAuthRecord ? [currentAuthRecord] : [];
        USERS.splice(0, USERS.length, ...registeredUsers.map(userLabel));
    }
    return registeredUsers;
}
async function loadCloudChatGroups(){
    if(!pb?.authStore?.isValid) return [];
    try{
        cloudChatGroups = await pb.collection(CHAT_GROUPS_COLLECTION).getFullList({
            sort:"-created"
        });
    }catch(error){
        console.error("Не удалось загрузить группы BAT-COMMS:", error);
        cloudChatGroups = [];
    }
    return cloudChatGroups;
}
async function renderContactDirectory(){
    const directory = $("contact-directory");
    if(!directory) return;
    if(!currentAuthRecord || !pb?.authStore?.isValid){
        directory.innerHTML = `<p class="muted">Войдите в систему, чтобы увидеть зарегистрированных участников.</p>`;
        return;
    }
    directory.innerHTML = `<p class="muted">ЗАГРУЗКА ДОСЬЕ ОПЕРАТИВНИКОВ…</p>`;
    await loadRegisteredUsers();
    let profiles = [];
    try{ profiles = await pb.collection("operative_profiles").getFullList({expand:"user"}); }
    catch(error){ console.warn("Не удалось загрузить operative_profiles:",error); }
    const profileByUser = new Map(profiles.map(profile=>[profile.user,profile]));
    const others = registeredUsers.filter(user=>user.id !== currentAuthRecord.id);
    directory.innerHTML = others.map(user=>{
        const profile=profileByUser.get(user.id);
        const codename=profile?.codename || user.username || "NO CALLSIGN";
        const displayName=profile?.display_name || userLabel(user);
        return `<article class="data-card contact-card operative-contact-card" data-contact-id="${escapeHTML(user.id)}">
            <span class="tag">${escapeHTML(codename)}</span><h3>${escapeHTML(displayName)}</h3>
            <p class="operative-specialization">${escapeHTML(profile?.specialization || "СПЕЦИАЛИЗАЦИЯ НЕ УКАЗАНА")}</p>
            <div class="contact-detail"><small>ACCESS LEVEL</small><b>${escapeHTML(profile?.team_role || user.role || "member").toUpperCase()}</b></div>
            ${profile?.phone?`<div class="contact-detail"><small>ТЕЛЕФОН</small><b>${escapeHTML(profile.phone)}</b></div>`:""}
            ${profile?.secure_channel?`<div class="contact-detail"><small>ЗАЩИЩЁННЫЙ КАНАЛ</small><b>${escapeHTML(profile.secure_channel)}</b></div>`:""}
            <div class="data-card-actions"><button type="button" data-direct-message="${escapeHTML(user.id)}">НАПИСАТЬ ЛИЧНО</button></div>
        </article>`;
    }).join("") || `<p class="muted">Других зарегистрированных пользователей пока нет.</p>`;
    const picker = $("new-group-members");
    if(picker) picker.innerHTML = others.map(user=>`<label class="member-option"><input type="checkbox" value="${escapeHTML(user.id)}"><span>${escapeHTML(userLabel(user))} · ${escapeHTML(user.username || "")}</span></label>`).join("") || `<p class="muted">Пока некого добавить в группу.</p>`;
    await loadCloudChatGroups(); renderContactGroups();
    window.dispatchEvent(new CustomEvent("wayne-contacts-updated"));
}
function renderContactGroups(){
    const target = $("contact-groups");
    if(!target) return;
    target.innerHTML = cloudChatGroups.map(group=>{
        const memberNames = (group.members || []).map(id=>{
            const user = registeredUsers.find(item=>item.id===id);
            return user ? userLabel(user) : "УЧАСТНИК";
        });
        return `<article class="contact-group-card">
            <div><b>${escapeHTML(group.name)}</b><small>УЧАСТНИКОВ: ${memberNames.length}</small></div>
            <p><b>СОСТАВ:</b> ${memberNames.map(escapeHTML).join(" · ")}</p>
            <button type="button" data-open-group="${escapeHTML(group.id)}">ОТКРЫТЬ ГРУППОВОЙ ЧАТ</button>
        </article>`;
    }).join("") || `<p class="muted">Группы ещё не созданы.</p>`;
}

/* =========================================
   BAT-COMMS // CLOUD DIRECT MESSAGES + GROUPS
   Requires PocketBase collections chat_groups
   and chat_messages (schema in README).
========================================= */
(function initBatComms(){
    const launcher=$("chat-launcher"), panel=$("chat-panel");
    if(!launcher || !panel) return;
    let activeRoom = null;
    let messages = [];
    let roomUsers = [];
    let busy = false;
    let chatRefreshTimer = null;
    let lastRoomMessageIds = new Set();

    function dmRoomKey(otherUserId){
        return "dm:" + [currentAuthRecord?.id, otherUserId].sort().join(":");
    }
    function isGroupRoom(room){ return String(room||"").startsWith("group:"); }
    function groupForRoom(room){
        return cloudChatGroups.find(group=>"group:"+group.id===room);
    }
    function roomTitle(room){
        if(!room) return "BAT-COMMS";
        if(isGroupRoom(room)) return groupForRoom(room)?.name || "ГРУППОВОЙ КАНАЛ";
        const otherId = room.slice(3).split(":").find(id=>id!==currentAuthRecord?.id);
        const user = registeredUsers.find(item=>item.id===otherId);
        return user ? userLabel(user) : "ЛИЧНЫЙ ДИАЛОГ";
    }
    function canRead(room){
        if(!room || !currentAuthRecord) return false;
        if(isGroupRoom(room)){
            const group=groupForRoom(room);
            return !!group && (group.members||[]).includes(currentAuthRecord.id);
        }
        return room.startsWith("dm:") && room.split(":").includes(currentAuthRecord.id);
    }
    function renderRooms(){
        const list=$("chat-rooms");
        if(!list) return;
        const hiddenRooms=JSON.parse(localStorage.getItem("wayne_hidden_chat_rooms_v1")||"[]");
        const others=registeredUsers.filter(user=>user.id!==currentAuthRecord?.id);
        const dms=others.map(user=>({
            id:dmRoomKey(user.id),
            label:"↔ "+userLabel(user)
        }));
        const groups=cloudChatGroups.filter(group=>(group.members||[]).includes(currentAuthRecord?.id))
            .map(group=>({id:"group:"+group.id,label:"# "+group.name}));
        const visibleDms=dms.filter(room=>!hiddenRooms.includes(room.id));
        const visibleGroups=groups.filter(room=>!hiddenRooms.includes(room.id));
        list.innerHTML=`<div class="chat-room-heading">ЛИЧНЫЕ ДИАЛОГИ</div>`+
            visibleDms.map(room=>`<button type="button" class="${room.id===activeRoom?"active":""}" data-room="${escapeHTML(room.id)}">${escapeHTML(room.label)}</button>`).join("")+
            `<div class="chat-room-heading">ГРУППЫ</div>`+
            visibleGroups.map(room=>`<button type="button" class="${room.id===activeRoom?"active":""}" data-room="${escapeHTML(room.id)}">${escapeHTML(room.label)}</button>`).join("")+
            ((!visibleDms.length&&!visibleGroups.length)?`<p class="chat-empty">НЕТ ДОСТУПНЫХ ДИАЛОГОВ</p>`:"");
    }
    const shareSelect=$("chat-share-record");
    function availableShareRecords(){
        const groups=[
            ["archives","АРХИВ",state.archives||[]],
            ["investigations","ДЕЛА",state.investigations||[]],
            ["operations","ОПЕРАЦИИ",state.operations||[]],
            ["evidence","УЛИКИ",state.evidence||[]],
            ["notes","ЗАМЕТКИ",state.notes||[]],
            ["alerts","ПРЕДУПРЕЖДЕНИЯ",state.alerts||[]],
            ["policeWave","GCPD",state.policeWave||[]],
            ["patrols","ПАТРУЛИ",state.patrols||[]],
            ["lab","WAYNE TECH",state.lab||[]],
            ["vehicles","ТРАНСПОРТ",waVehicles||[]]
        ];
        return groups.flatMap(([collection,label,records])=>records.map(record=>({collection,id:record.id,title:record.title||record.name||"Без названия",label})));
    }
    function refreshSharePicker(){
        if(!shareSelect)return;
        shareSelect.innerHTML='<option value="">ФАЙЛ АРХИВА…</option>'+availableShareRecords().map(record=>`<option value="${escapeHTML(record.collection)}|${escapeHTML(record.id)}">${escapeHTML(record.label)} · ${escapeHTML(record.title)}</option>`).join("");
    }
    function openSharedRecord(ref){
        if(!ref||!ref.collection||!ref.id)return;
        openLinkedRecord(ref.collection,ref.id);
    }
    async function loadRoomMessages(silent = false){
        const list=$("chat-messages");
        if(!list)return;
        if(!currentAuthRecord || !activeRoom || !canRead(activeRoom)){
            list.innerHTML=`<div class="chat-empty">ВЫБЕРИТЕ ДОСТУПНЫЙ ДИАЛОГ</div>`;
            return;
        }
        if (!silent) list.innerHTML=`<div class="chat-empty">ЗАГРУЗКА СООБЩЕНИЙ…</div>`;
        try{
            const filter = isGroupRoom(activeRoom)
                ? `group = '${escapeFilterValue(activeRoom.slice(6))}'`
                : `room_key = '${escapeFilterValue(activeRoom)}'`;
            const freshMessages = await pb.collection(CHAT_MESSAGES_COLLECTION).getFullList({
                filter, sort:"created", expand:"sender"
            });
            messages = freshMessages;
            lastRoomMessageIds = new Set(messages.map(message => message.id));
            renderMessages();
        }catch(error){
            console.error("Ошибка загрузки сообщений:",error);
            list.innerHTML=`<div class="chat-empty">НЕ УДАЛОСЬ ЗАГРУЗИТЬ СООББЩЕНИЯ. ПРОВЕРЬТЕ НАСТРОЙКИ BAT-COMMS В POCKETBASE.</div>`;
        }
    }
    function renderMessages(){
        const list=$("chat-messages");
        if(!list)return;
        const visible=messages;
        const previousScrollTop = list.scrollTop;
        const wasNearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 90;
        list.innerHTML=`<div class="chat-current-title"><span>${escapeHTML(roomTitle(activeRoom))}</span><button type="button" class="chat-delete-room" data-delete-room="${escapeHTML(activeRoom||"")}">УДАЛИТЬ ЧАТ</button></div>`+
            (visible.map(message=>{
                const author=message.expand?.sender ? userLabel(message.expand.sender) :
                    (message.sender===currentAuthRecord?.id ? userLabel(currentAuthRecord) : "OPERATIVE");
                let files=[]; let sharedRecord=null;
                try{files=JSON.parse(message.files_json||"[]");}catch(_){}
                try{sharedRecord=JSON.parse(message.shared_record_json||"null");}catch(_){}
                return `<article class="chat-message ${message.sender===currentAuthRecord?.id?"mine":""}">
                    <b>${escapeHTML(author)}</b><p>${escapeHTML(message.text||"")}</p>
                    ${files.map(file=>file.type?.startsWith("image/")?
                        `<a href="${file.data}" target="_blank" rel="noopener"><img class="chat-image" src="${file.data}" alt="${escapeHTML(file.name)}"></a>`:
                        `<a class="chat-file" href="${file.data}" download="${escapeHTML(file.name)}">📎 ${escapeHTML(file.name)}</a>`).join("")}
                    ${sharedRecord?`<button type="button" class="chat-shared-record" data-chat-open-shared="${escapeHTML(sharedRecord.collection)}|${escapeHTML(sharedRecord.id)}"><span>▤ ${escapeHTML(sharedRecord.label||"АРХИВНЫЙ ФАЙЛ")}</span><b>${escapeHTML(sharedRecord.title)}</b><small>ОТКРЫТЬ ЗАПИСЬ →</small></button>`:""}
                    <small>${escapeHTML(message.sent_at||message.created||"")}</small>
                </article>`;
            }).join("")||`<div class="chat-empty">КАНАЛ ОЖИДАЕТ СООБЩЕНИЙ</div>`);
        if (wasNearBottom || !previousScrollTop) list.scrollTop=list.scrollHeight;
        else list.scrollTop=previousScrollTop;
    }
    async function chooseRoom(room){
        activeRoom=room;
        renderRooms();
        await loadRoomMessages();
    }
    async function openChat(){
        refreshSharePicker();
        panel.hidden=false; panel.classList.add("is-open"); launcher.classList.add("is-active");
        if(!currentAuthRecord){$("chat-messages").innerHTML=`<div class="chat-empty">СНАЧАЛА ВОЙДИТЕ В СИСТЕМУ</div>`;return;}
        await renderContactDirectory();
        renderRooms();
        if(!activeRoom || !canRead(activeRoom)){
            const firstGroup=cloudChatGroups.find(group=>(group.members||[]).includes(currentAuthRecord.id));
            const firstUser=registeredUsers.find(user=>user.id!==currentAuthRecord.id);
            activeRoom=firstGroup?"group:"+firstGroup.id:(firstUser?dmRoomKey(firstUser.id):null);
        }
        if(activeRoom) await loadRoomMessages();
        else $("chat-messages").innerHTML=`<div class="chat-empty">ПОКА НЕТ ДРУГИХ УЧАСТНИКОВ. ПОЗЖЕ ВЕРНИТЕСЬ К ЭТОМУ РАЗДЕЛУ.</div>`;
        if (chatRefreshTimer) clearInterval(chatRefreshTimer);
        chatRefreshTimer = setInterval(() => {
            if (!panel.hidden && activeRoom && pb?.authStore?.isValid) {
                loadRoomMessages(true).catch(error => console.warn("Обновление чата не удалось:", error));
            }
        }, 3000);
    }
    function closeChat(){
        if (chatRefreshTimer) clearInterval(chatRefreshTimer);
        chatRefreshTimer = null;
        panel.hidden=true;panel.classList.remove("is-open");launcher.classList.remove("is-active");
    }
    launcher.addEventListener("click",()=>panel.hidden?openChat():closeChat());
    $("chat-close")?.addEventListener("click",closeChat);
    $("chat-minimize")?.addEventListener("click",closeChat);
    $("chat-rooms")?.addEventListener("click",event=>{
        const button=event.target.closest("[data-room]");
        if(button) chooseRoom(button.dataset.room);
    });
    $("chat-share-send")?.addEventListener("click",async()=>{
        if(!currentAuthRecord||!canRead(activeRoom)){alert("Нет доступа к этому каналу.");return;}
        const value=shareSelect?.value;
        if(!value){alert("Выберите файл архива для отправки.");return;}
        const [collection,id]=value.split("|");
        const record=(state[collection]||[]).find(item=>item.id===id);
        if(!record)return;
        const labels={archives:"АРХИВНОЕ ДЕЛО",investigations:"РАССЛЕДОВАНИЕ",operations:"ОПЕРАЦИЯ",evidence:"УЛИКА"};
        await sendMessage("Поделился(лась) записью из WAYNE ARCHIVE",[],{collection,id,title:record.title||record.name||"Без названия",label:labels[collection]});
        if(shareSelect)shareSelect.value="";
    });
    async function sendMessage(text,files=[],sharedRecord=null){
        if(busy)return;
        busy=true;
        try{
            const data={
                room_key:activeRoom,
                sender:currentAuthRecord.id,
                text:text||"",
                files_json:JSON.stringify(files),
                shared_record_json:JSON.stringify(sharedRecord),
                sent_at:new Date().toISOString()
            };
            if(isGroupRoom(activeRoom)){
                data.group=activeRoom.slice(6);
            }else{
                data.recipient=activeRoom.slice(3).split(":").find(id=>id!==currentAuthRecord.id);
            }
            await pb.collection(CHAT_MESSAGES_COLLECTION).create(data);
            const preview = String(text || (files.length ? "Вложение" : "Новое сообщение")).slice(0,120);
            const recipients = isGroupRoom(activeRoom)
                ? (groupForRoom(activeRoom)?.members || []).filter(id => id !== currentAuthRecord.id)
                : [data.recipient].filter(Boolean);
            for (const recipientId of recipients) {
                await addNotificationForUser(recipientId, "НОВОЕ СООБЩЕНИЕ", `${userLabel(currentAuthRecord)}: ${preview}`, {type:"chat", link:activeRoom});
            }
            await loadRoomMessages();
            renderRooms();
        }catch(error){
            console.error("Ошибка отправки:",error);
            alert("Не удалось отправить сообщение. Проверьте права коллекции chat_messages и размер вложения в PocketBase.");
            throw error;
        }finally{busy=false;}
    }
    async function readFileAsDataURL(file){
        return await new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(String(reader.result||""));
            reader.onerror=()=>reject(new Error("FILE_READ_FAILED"));
            reader.onabort=()=>reject(new Error("FILE_READ_ABORTED"));
            reader.readAsDataURL(file);
        });
    }
    async function decodeChatImage(file){
        if("createImageBitmap" in window){
            try{return await createImageBitmap(file);}catch(_){}
        }
        const source=await readFileAsDataURL(file);
        return await new Promise((resolve,reject)=>{
            const img=new Image();
            img.onload=()=>resolve(img);
            img.onerror=()=>reject(new Error("IMAGE_FORMAT_UNSUPPORTED"));
            img.src=source;
        });
    }
    async function encodeChatAttachment(file){
        if(!file || !file.size) throw new Error("EMPTY_FILE");
        if(file.type && file.type.startsWith("image/")){
            const supported=["image/jpeg","image/png","image/webp","image/gif","image/bmp"];
            if(!supported.includes(file.type.toLowerCase())) throw new Error("IMAGE_FORMAT_UNSUPPORTED");
            const image=await decodeChatImage(file);
            const width=image.width||image.naturalWidth, height=image.height||image.naturalHeight;
            if(!width||!height) throw new Error("IMAGE_DECODE_FAILED");
            const scale=Math.min(1,1280/Math.max(width,height));
            const canvas=document.createElement("canvas");
            canvas.width=Math.max(1,Math.round(width*scale)); canvas.height=Math.max(1,Math.round(height*scale));
            const context=canvas.getContext("2d");
            if(!context) throw new Error("CANVAS_UNAVAILABLE");
            context.drawImage(image,0,0,canvas.width,canvas.height);
            if(typeof image.close==="function") image.close();
            let data=canvas.toDataURL("image/jpeg",.72);
            if(data.length>1800000)data=canvas.toDataURL("image/jpeg",.52);
            if(data.length>2200000)throw new Error("IMAGE_TOO_LARGE");
            return {name:file.name.replace(/\\.[^.]+$/,"")+".jpg",type:"image/jpeg",data};
        }
        if(file.size>650*1024)throw new Error("FILE_TOO_LARGE");
        return {name:file.name,type:file.type||"application/octet-stream",data:await readFileAsDataURL(file)};
    }
    async function deleteCurrentRoom(){
        if(!activeRoom||!currentAuthRecord)return;
        const group=isGroupRoom(activeRoom)?groupForRoom(activeRoom):null;
        const canDeleteGroup=group&&(group.created_by===currentAuthRecord.id||currentAuthRecord.role==="admin");
        const promptText=group?(canDeleteGroup?"Удалить группу и всю её историю сообщений для всех участников?":"Убрать групповой чат только из вашего списка? История останется у остальных участников.") : "Удалить всю историю этого личного диалога для обоих участников?";
        if(!confirm(promptText))return;
        try{
            if(!group||canDeleteGroup){
                const filter=isGroupRoom(activeRoom)?`group = '${escapeFilterValue(group.id)}'`:`room_key = '${escapeFilterValue(activeRoom)}'`;
                const records=await pb.collection(CHAT_MESSAGES_COLLECTION).getFullList({filter});
                for(const record of records)await pb.collection(CHAT_MESSAGES_COLLECTION).delete(record.id);
                if(group)await pb.collection(CHAT_GROUPS_COLLECTION).delete(group.id);
            }else{
                const hidden=JSON.parse(localStorage.getItem("wayne_hidden_chat_rooms_v1")||"[]");
                if(!hidden.includes(activeRoom))hidden.push(activeRoom);
                localStorage.setItem("wayne_hidden_chat_rooms_v1",JSON.stringify(hidden));
            }
            activeRoom=null;messages=[];await loadCloudChatGroups();renderRooms();
            const nextGroup=cloudChatGroups.find(item=>(item.members||[]).includes(currentAuthRecord.id));
            const nextUser=registeredUsers.find(user=>user.id!==currentAuthRecord.id);
            activeRoom=nextGroup?"group:"+nextGroup.id:(nextUser?dmRoomKey(nextUser.id):null);
            if(activeRoom)await loadRoomMessages();else $("chat-messages").innerHTML=`<div class="chat-empty">НЕТ АКТИВНЫХ ДИАЛОГОВ</div>`;
            renderRooms();
        }catch(error){console.error("Не удалось удалить чат:",error);alert("Не удалось удалить чат. Проверьте Delete API Rules коллекций chat_messages и chat_groups.");}
    }
    $("chat-files")?.addEventListener("change",event=>{const hint=$("chat-file-hint");if(hint)hint.textContent=Array.from(event.target.files||[]).map(file=>file.name).join(" · ")||"ФАЙЛЫ НЕ ВЫБРАНЫ";});
    $("chat-form")?.addEventListener("submit",async event=>{
        event.preventDefault();
        if(!currentAuthRecord||!canRead(activeRoom)){alert("Нет доступа к этому каналу.");return;}
        const input=$("chat-input"),text=input.value.trim(),picker=$("chat-files"),files=Array.from(picker?.files||[]).slice(0,4);
        if(!text&&!files.length)return;
        try{
            const encoded=await Promise.all(files.map(encodeChatAttachment));
            await sendMessage(text,encoded);
            input.value="";if(picker)picker.value="";
            const hint=$("chat-file-hint");if(hint)hint.textContent="ФАЙЛЫ НЕ ВЫБРАНЫ";
        }catch(error){
            console.error("Ошибка подготовки вложения:",error);
            const messages={FILE_TOO_LARGE:"Документ слишком большой. Максимум 650 КБ на файл.",IMAGE_TOO_LARGE:"Изображение слишком большое даже после сжатия. Выберите другое изображение.",IMAGE_FORMAT_UNSUPPORTED:"Этот формат изображения не поддерживается. Сохраните его как JPG или PNG.",IMAGE_DECODE_FAILED:"Не удалось прочитать изображение. Пересохраните его как JPG или PNG.",FILE_READ_FAILED:"Браузер не смог прочитать файл. Выберите его ещё раз.",FILE_READ_ABORTED:"Чтение файла прервано. Попробуйте ещё раз.",EMPTY_FILE:"Выбран пустой файл."};
            alert(messages[error.message]||"Не удалось подготовить вложение. Попробуйте JPG или PNG размером до 10 МБ.");
        }
    });
    document.addEventListener("click",event=>{
        const deleteRoom=event.target.closest("[data-delete-room]");
        if(deleteRoom){deleteCurrentRoom();return;}
        const shared=event.target.closest("[data-chat-open-shared]");
        if(shared){const [collection,id]=shared.dataset.chatOpenShared.split("|");openSharedRecord({collection,id});closeChat();return;}
        const dm=event.target.closest("[data-direct-message]");
        if(dm){
            if(!currentAuthRecord){alert("Сначала войдите в систему.");return;}
            if(dm.dataset.directMessage===currentAuthRecord.id)return;
            activeRoom=dmRoomKey(dm.dataset.directMessage);openChat();
        }
        const group=event.target.closest("[data-open-group]");
        if(group){activeRoom="group:"+group.dataset.openGroup;openChat();}
        if(event.target.closest("#open-comms-from-contacts"))openChat();
    });
    $("create-chat-group")?.addEventListener("submit",async event=>{
        event.preventDefault();
        if(!currentAuthRecord){alert("Сначала войдите в систему.");return;}
        const name=$("new-group-name").value.trim();
        const selected=Array.from($("new-group-members").querySelectorAll("input[type=checkbox]:checked")).map(option=>option.value);
        const members=[...new Set([currentAuthRecord.id,...selected])];
        if(!name)return;
        if(members.length<2){alert("Добавьте хотя бы одного другого зарегистрированного участника.");return;}
        try{
            const group=await pb.collection(CHAT_GROUPS_COLLECTION).create({
                name,members,created_by:currentAuthRecord.id
            });
            $("new-group-name").value="";
            $("new-group-members").querySelectorAll("input[type=checkbox]").forEach(option=>option.checked=false);
            await renderContactDirectory();
            activeRoom="group:"+group.id;
            await openChat();
            logActivity("Создана группа BAT-COMMS: "+name);
        }catch(error){
            console.error("Ошибка создания группы:",error);
            alert("Не удалось создать группу. Проверьте коллекцию chat_groups и её API Rules в PocketBase.");
        }
    });
    document.addEventListener("keydown",event=>{if(event.key==="Escape"&&!panel.hidden)closeChat();});
    window.openBatComms=openChat;
    window.refreshBatComms=async()=>{await renderContactDirectory();renderRooms();if(activeRoom)await loadRoomMessages();};
})();

document.addEventListener("DOMContentLoaded",()=>{
    if(currentAuthRecord) renderContactDirectory();
});
/* WAYNE ARCHIVE V8 // SUBTLE INTERFACE AUDIO (Web Audio, no external files) */
(function initHudSounds(){
    let audioContext = null;
    let soundReady = false;
    function tone(freq=620, duration=.055, type="sine", volume=.025){
        if(!soundReady) return;
        try{
            audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
            if(audioContext.state === "suspended") audioContext.resume();
            const osc=audioContext.createOscillator(), gain=audioContext.createGain();
            osc.type=type; osc.frequency.setValueAtTime(freq,audioContext.currentTime);
            gain.gain.setValueAtTime(volume,audioContext.currentTime);
            gain.gain.exponentialRampToValueAtTime(.0001,audioContext.currentTime+duration);
            osc.connect(gain); gain.connect(audioContext.destination);
            osc.start(); osc.stop(audioContext.currentTime+duration);
        }catch(_){}
    }
    document.addEventListener("pointerdown",()=>{soundReady=true;},{once:true,capture:true});
    document.addEventListener("keydown",()=>{soundReady=true;},{once:true,capture:true});
    document.addEventListener("click",event=>{
        if(event.target.closest(".nav-button")){tone(520,.07,"triangle",.018);setTimeout(()=>tone(760,.06,"sine",.012),55);}
        else if(event.target.closest("#chat-launcher,#chat-close,#chat-minimize,[data-room],[data-direct-message],[data-open-group]")) tone(680,.045,"sine",.018);
        else if(event.target.closest("button")) tone(430,.035,"square",.009);
    },true);
    document.addEventListener("submit",event=>{
        if(event.target.matches("#chat-form")){tone(760,.06,"sine",.018);setTimeout(()=>tone(980,.08,"sine",.012),65);}
        else if(event.target.matches("#create-chat-group")){tone(480,.08,"triangle",.02);setTimeout(()=>tone(720,.1,"triangle",.018),80);}
    },true);
})();

document.addEventListener("click",event=>{
 const link=event.target.closest("[data-person-profile-id]");
 if(!link)return;
 const id=link.dataset.personProfileId;
 const person=characterProfiles.find(item=>String(item.id)===String(id));
 if(!person)return;
 openTab("character-profiles");
 requestAnimationFrame(()=>{
   const card=document.getElementById(`character-profile-${CSS.escape(String(id))}`);
   if(card)card.scrollIntoView({behavior:"smooth",block:"center"});
 });
});


/* GOTHAM CCTV: clickable schematic camera markers and synthetic, non-live feed */
const GOTHAM_CAMERAS = [
 {id:"CAM-01",name:"GCPD AVENUE",caption:"GCPD AVENUE / NORTHBOUND",district:"Олд-Готэм",type:"ДОРОЖНАЯ",x:425,y:285,scene:0},
 {id:"CAM-02",name:"CHINATOWN CROSSING",caption:"CHINATOWN / INTERSECTION 04",district:"Норт-Энд",type:"ПЕРЕКРЁСТОК",x:245,y:185,scene:1},
 {id:"CAM-03",name:"WAYNE TOWER",caption:"WAYNE TOWER / PLAZA",district:"Даунтаун",type:"ГОРОДСКАЯ",x:680,y:495,scene:2},
 {id:"CAM-04",name:"PARK ROW TUNNEL",caption:"PARK ROW / UNDERPASS",district:"Парк-Роу",type:"ДОРОЖНАЯ",x:590,y:625,scene:3},
 {id:"CAM-05",name:"TRICORNER DOCKS",caption:"TRICORNER / DOCK ROAD",district:"Остров Трикорнер",type:"ПОРТОВАЯ",x:145,y:335,scene:4},
 {id:"CAM-06",name:"FINANCIAL DISTRICT",caption:"FINANCIAL DISTRICT / EAST",district:"Файнэшл-дистрикт",type:"ГОРОДСКАЯ",x:955,y:365,scene:5},
 {id:"CAM-07",name:"ROBINSON PARK",caption:"ROBINSON PARK / SOUTH GATE",district:"Робинсон-парк",type:"ПАРКОВАЯ",x:820,y:650,scene:6},
 {id:"CAM-08",name:"ACE CHEMICALS ROAD",caption:"ACE CHEMICALS / ACCESS ROAD",district:"Ист-Энд",type:"ПРОМЫШЛЕННАЯ",x:70,y:155,scene:7}
];
let activeGothamCamera="CAM-01";
function renderGothamCameras(){
 const map=$("camera-markers"),selector=$("camera-selector");if(!map||!selector)return;
 map.innerHTML=GOTHAM_CAMERAS.map(cam=>`<g class="camera-marker ${cam.id===activeGothamCamera?"active":""}" data-camera-id="${cam.id}" transform="translate(${cam.x} ${cam.y})" role="button" tabindex="0" aria-label="Открыть ${cam.id} ${cam.name}"><circle r="17"/><circle class="camera-marker-core" r="6"/><path d="M0 -25V-18M0 18V25M-25 0H-18M18 0H25"/><text x="21" y="4">${cam.id}</text></g>`).join("");
 selector.innerHTML=GOTHAM_CAMERAS.map(cam=>`<button type="button" class="camera-select-button ${cam.id===activeGothamCamera?"active":""}" data-camera-id="${cam.id}"><b>${cam.id}</b><span>${cam.name}</span><small>${cam.district}</small></button>`).join("");
 const choose=(id)=>{activeGothamCamera=id;updateGothamCameraFeed();renderGothamCameras()};
 map.querySelectorAll("[data-camera-id]").forEach(el=>{el.addEventListener("click",()=>choose(el.dataset.cameraId));el.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();choose(el.dataset.cameraId)}})});
 selector.querySelectorAll("[data-camera-id]").forEach(el=>el.addEventListener("click",()=>choose(el.dataset.cameraId)));
 updateGothamCameraFeed();
}
function updateGothamCameraFeed(){
 const cam=GOTHAM_CAMERAS.find(x=>x.id===activeGothamCamera)||GOTHAM_CAMERAS[0];
 $("camera-feed-name").textContent=cam.id+" // "+cam.name;
 $("camera-feed-caption").textContent=cam.caption;
 $("camera-feed-type").textContent=cam.type;
 $("camera-feed-time").textContent="GOTHAM CITY · "+new Date().toLocaleTimeString("ru-RU");
 const screen=$("fake-cctv-screen");if(screen)screen.dataset.scene=String(cam.scene%4);
}



/* Демонстрационные карточки доски расследований отключены: раздел начинается пустым. */
function ensureInitialInvestigationCases(){ return; }

/* WAYNE ARCHIVE V12 // CONNECTED OPERATIONS MODULES */
function renderInvestigations(){
 const host=$("investigations-list");if(!host)return;
 const query=($("caseboard-search")?.value||"").trim().toLocaleLowerCase("ru");
 const priority=($("caseboard-priority-filter")?.value||"").toUpperCase();
 const all=state.investigations||[];
 const filtered=all.filter(r=>{const hay=[r.title,r.hypothesis,r.links,r.nextStep,r.caseNotes,r.lead,r.area,r.author].join(" ").toLocaleLowerCase("ru");return (!query||hay.includes(query))&&(!priority||(r.priority||"СРЕДНИЙ").toUpperCase()===priority);});
 const active=all.filter(r=>!["ЗАКРЫТО","ЗАВЕРШЕНО"].includes((r.status||"НОВОЕ").toUpperCase())).length;
 const urgent=all.filter(r=>["ВЫСОКИЙ","КРИТИЧЕСКИЙ"].includes((r.priority||"").toUpperCase())&&!["ЗАКРЫТО","ЗАВЕРШЕНО"].includes((r.status||"").toUpperCase())).length;
 const summary=$("caseboard-summary");
 if(summary)summary.innerHTML=`<article><small>ВСЕ ДЕЛА</small><strong>${all.length}</strong></article><article><small>ОТКРЫТЫЕ</small><strong>${active}</strong></article><article><small>ПОВЫШЕННЫЙ ПРИОРИТЕТ</small><strong>${urgent}</strong></article><article><small>ЗАКРЫТЫЕ</small><strong>${all.length-active}</strong></article>`;
 const lanes=["НОВОЕ","В РАБОТЕ","ОЖИДАЕТ","ЗАКРЫТО"];
 const laneFor=r=>{const s=(r.status||"НОВОЕ").toUpperCase();if(["ЗАКРЫТО","ЗАВЕРШЕНО"].includes(s))return "ЗАКРЫТО";if(["ОЖИДАЕТ","ОЖИДАЕТ ОТЧЁТА","ПРИОСТАНОВЛЕНО","НАЗНАЧЕНО"].includes(s))return "ОЖИДАЕТ";if(["В РАБОТЕ","НА МЕСТЕ"].includes(s))return "В РАБОТЕ";return "НОВОЕ";};
 const collapsedKey="wayne_caseboard_collapsed_v1";
 let collapsed={};
 try{collapsed=JSON.parse(localStorage.getItem(collapsedKey)||"{}")||{};}catch(_){collapsed={};}
 host.innerHTML=lanes.map(lane=>{const items=filtered.filter(r=>laneFor(r)===lane);const isCollapsed=!!collapsed[lane];return `<section class="case-lane${isCollapsed?" is-collapsed":""}" data-case-lane="${lane}">
 <header><button type="button" class="case-lane-toggle" data-toggle-case-lane="${lane}" aria-expanded="${!isCollapsed}" aria-label="${isCollapsed?"Развернуть":"Свернуть"} колонку ${lane}"><span class="case-lane-chevron" aria-hidden="true">▾</span><span class="case-lane-title">${lane}</span><span class="case-lane-count">${items.length}</span></button></header>
 <div class="case-lane-content"${isCollapsed?' hidden':""}>${items.map(r=>{const p=(r.priority||"СРЕДНИЙ").toUpperCase();const overdue=r.dueDate&&r.dueDate<new Date().toISOString().slice(0,10)&&lane!=="ЗАКРЫТО";return `<article class="data-card case-card" draggable="true" data-case-id="${escapeHTML(r.id)}">
 <div class="case-card-top"><small class="case-record-id">${escapeHTML(r.id||"")}</small><span class="case-priority priority-${p.toLowerCase()}">${escapeHTML(p)}</span><small>${escapeHTML(r.area||"РАЙОН НЕ УКАЗАН")}</small></div>
 <h3>${escapeHTML(r.title||"Без названия")}</h3><p><b>Гипотеза</b> · ${escapeHTML(r.hypothesis||"Не сформирована")}</p><p><b>Связи</b> · ${escapeHTML(r.links||"Не указаны")}</p><p><b>Следующий шаг</b> · ${escapeHTML(r.nextStep||"Не назначен")}</p>
 <p class="case-card-reference"><b>АРХИВ</b> · ${escapeHTML(r.relatedCases||"Не привязано")}${r.relatedEvidence?`<br><b>УЛИКИ</b> · ${escapeHTML(r.relatedEvidence)}`:""}</p>
 <div class="case-card-meta"><span>ОТВЕТСТВЕННЫЙ: ${escapeHTML(r.lead||r.author||"Не назначен")}</span><span class="${overdue?"case-overdue":""}">${r.dueDate?"СРОК: "+escapeHTML(r.dueDate):"СРОК НЕ НАЗНАЧЕН"}</span></div>
 <div class="case-responders"><b>ОТКЛИКНУЛИСЬ:</b> <span>${(r.responders||[]).map(x=>escapeHTML(typeof x==="string"?x:x.name)).join(", ")||"ПОКА НИКТО"}</span></div>
 <div class="data-card-actions"><button type="button" data-case-respond="${escapeHTML(r.id)}">${(r.responders||[]).some(x=>(typeof x==="string"?x:x.name)===currentUser)?"ОТКЛИК УЧТЁН":"ОТКЛИКНУТЬСЯ"}</button><button type="button" data-case-link="${escapeHTML(r.id)}">СВЯЗИ (${(waRecordLinks||[]).filter(link=>link.source_collection==="investigations"&&link.source_id===r.id).length}) ↗</button><button type="button" data-action="view" data-collection="investigations" data-id="${escapeHTML(r.id)}">ОТКРЫТЬ ДЕЛО</button><button type="button" data-action="delete" data-collection="investigations" data-id="${escapeHTML(r.id)}" class="danger-button">УДАЛИТЬ</button></div></article>`;}).join("")||'<p class="lane-empty">В этой колонке пока нет дел</p>'}</div></section>`;}).join("");
 host.querySelectorAll("[data-case-id]").forEach(card=>card.addEventListener("dragstart",e=>{e.dataTransfer.setData("text/plain",card.dataset.caseId);e.dataTransfer.effectAllowed="move";}));
 host.querySelectorAll("[data-case-lane]").forEach(lane=>{lane.addEventListener("dragover",e=>{e.preventDefault();lane.classList.add("drag-over");});lane.addEventListener("dragleave",()=>lane.classList.remove("drag-over"));lane.addEventListener("drop",e=>{e.preventDefault();lane.classList.remove("drag-over");const rec=state.investigations.find(r=>r.id===e.dataTransfer.getData("text/plain"));if(!rec)return;rec.status=lane.dataset.caseLane;rec.updatedAt=timestamp();rec.history=[...(rec.history||[]),`Статус изменён на ${rec.status}: ${currentUser||"SYSTEM"} · ${timestamp()}`];save("investigations");logActivity("Изменён статус расследования: "+rec.title+" → "+rec.status);renderInvestigations();});});
 renderCaseNetwork();
}

function renderPoliceWave(){
 const host=$("police-wave-list");if(!host)return;
 host.innerHTML=state.policeWave.slice().sort((a,b)=>(b.date||"").localeCompare(a.date||"")).map(r=>`<article class="dispatch-card"><div class="dispatch-top"><span class="tag">${escapeHTML(r.level||"СИГНАЛ")}</span><small>${escapeHTML(r.date||"")}</small></div><h3>${escapeHTML(r.title)}</h3><p>${escapeHTML(r.description)}</p><div class="dispatch-meta">${escapeHTML(r.area||"ГОТЭМ")} · ${escapeHTML(r.author||"GCPD")}</div><div class="data-card-actions"><button type="button" data-dispatch-investigation="${escapeHTML(r.id)}">СОЗДАТЬ РАССЛЕДОВАНИЕ</button><button type="button" data-action="delete" data-collection="policeWave" data-id="${escapeHTML(r.id)}" class="danger-button">УДАЛИТЬ</button></div></article>`).join("")||'<p>Радиоэфир пока пуст.</p>';
}
function renderPatrols(){
 const host=$("patrols-list");if(!host)return;
 host.innerHTML=state.patrols.map(r=>createCard(r.title,r.status||"ПАТРУЛЬ",`Участники: ${r.members||"не назначены"}<br>Маршрут: ${r.route||"не задан"}<br>Отчёт: ${r.report||"ожидается"}`,`Выход: ${r.startTime||"—"} · Возвращение: ${r.endTime||"—"} · ${r.author||""}`,"patrols",r)).join("")||"<p>Патрули ещё не запланированы.</p>";
}
function renderLab(){
 const host=$("lab-list");if(!host)return;
 renderFolderToolbar("lab",host);
 host.innerHTML=folderFilteredRecords("lab",state.lab).map(r=>`<div class="wa-folder-record">${createCard(r.title,r.status||"РАЗРАБОТКА",`${r.description||""}<br>Испытания: ${r.testNotes||"не проводились"}<br>Версия: ${r.version||"—"}`,`Специалист: ${r.owner||"не назначен"} · ${r.author||""}`,"lab",r)}${folderItemControl("lab",r)}</div>`).join("")||"<p>Технических разработок пока нет.</p>";
}
function renderAllProfiles(){
 const host=$("all-profiles-list");if(!host)return;
 const roster=[...allHeroes().map(p=>({...p,kind:"СОЮЗНИК"})),...allVillains().map(p=>({...p,kind:"ПРОТИВНИК"}))];
 const query=($("profile-search")?.value||"").toLowerCase();
 host.innerHTML=roster.filter(p=>(p.name+" "+(p.alias||"")+" "+p.kind).toLowerCase().includes(query)).map(p=>`<article class="profile-index-card"><div><span class="tag">${p.kind}</span><h3>${escapeHTML(p.name)}</h3><p>${escapeHTML(p.alias||p.role||"")}</p></div><div class="data-card-actions"><button type="button" data-profile-open="${escapeHTML(p.name)}" data-profile-kind="${p.kind}">ОТКРЫТЬ ДОСЬЕ</button><button type="button" data-medical-open="${escapeHTML(p.name)}">МЕДКАРТА</button></div></article>`).join("")||"<p>Совпадений нет.</p>";
}
document.addEventListener("click",event=>{
 const laneToggle=event.target.closest("[data-toggle-case-lane]");
 if(laneToggle){
  const key="wayne_caseboard_collapsed_v1";let prefs={};
  try{prefs=JSON.parse(localStorage.getItem(key)||"{}")||{};}catch(_){prefs={};}
  const lane=laneToggle.dataset.toggleCaseLane;prefs[lane]=!prefs[lane];
  try{localStorage.setItem(key,JSON.stringify(prefs));}catch(_){}
  renderInvestigations();return;
 }
 const respond=event.target.closest("[data-case-respond]");
 if(respond){
  if(!currentUser){alert("Войдите в систему, чтобы откликнуться на дело.");return;}
  const rec=state.investigations.find(x=>x.id===respond.dataset.caseRespond);if(!rec)return;
  rec.responders=Array.isArray(rec.responders)?rec.responders:[];
  if(rec.responders.some(x=>(typeof x==="string"?x:x.name)===currentUser)){alert("Ваш отклик уже внесён в дело.");return;}
  rec.responders.push({name:currentUser,date:timestamp()});rec.updatedAt=timestamp();
  rec.history=[...(rec.history||[]),`Отклик на дело: ${currentUser} · ${timestamp()}`];
  save("investigations");logActivity(`${currentUser} откликнулся на расследование: ${rec.title}`);renderInvestigations();return;
 }
 const dispatch=event.target.closest("[data-dispatch-investigation]");
 if(dispatch){const source=state.policeWave.find(x=>x.id===dispatch.dataset.dispatchInvestigation);if(!source)return;
  const rec={id:makeId(),title:"По сигналу GCPD: "+source.title,status:"НОВОЕ",lead:currentUser,links:source.area||"",hypothesis:source.description,nextStep:"Проверить место происшествия",author:currentUser,date:timestamp(),updatedAt:timestamp()};
  state.investigations.unshift(rec);save("investigations");logActivity("Создано расследование по сигналу GCPD");renderInvestigations();openTab("investigations");}
 const medical=event.target.closest("[data-medical-open]");
 if(medical){openTab("medical");const target=[...document.querySelectorAll("#medical-list details")].find(x=>x.textContent.includes(medical.dataset.medicalOpen));if(target){target.open=true;target.scrollIntoView({behavior:"smooth",block:"center"});}}
});
document.addEventListener("DOMContentLoaded",()=>{
 $("add-investigation")?.addEventListener("click",()=>openEditor("investigations"));
 $("add-dispatch")?.addEventListener("click",()=>openEditor("policeWave"));
 $("add-patrol")?.addEventListener("click",()=>openEditor("patrols"));
 $("add-lab-item")?.addEventListener("click",()=>openEditor("lab"));
 ensureInitialInvestigationCases();renderInvestigations();renderPoliceWave();renderPatrols();renderLab();
});


/* Демонстрационные сигналы GCPD отключены: полицейская волна начинается пустой. */

/* Paginate long lists into compact in-tab pages; no full-page scrolling needed. */
const WA_PAGE_SIZE = 8;
function waPaginate(host, pageSize=WA_PAGE_SIZE) {
 if(!host || host.dataset.waPaginated==="1") return;
 host.dataset.waPaginated="1";
 const pager=document.createElement("nav"); pager.className="wa-pagination"; pager.setAttribute("aria-label","Страницы раздела");
 host.insertAdjacentElement("afterend",pager);
 let page=0;
 const draw=()=>{
   const items=[...host.children].filter(el=>!el.classList.contains("wa-pagination"));
   const pages=Math.max(1,Math.ceil(items.length/pageSize)); page=Math.min(page,pages-1);
   items.forEach((el,i)=>el.hidden=Math.floor(i/pageSize)!==page);
   pager.innerHTML=`<button type="button" ${page===0?"disabled":""} data-wa-page="-1">← НАЗАД</button><span>СТРАНИЦА ${page+1} / ${pages} · ${items.length} ЗАПИСЕЙ</span><button type="button" ${page>=pages-1?"disabled":""} data-wa-page="1">ДАЛЕЕ →</button>`;
 };
 pager.addEventListener("click",e=>{const b=e.target.closest("[data-wa-page]");if(!b)return;page+=Number(b.dataset.waPage);draw();host.scrollIntoView({behavior:"smooth",block:"start"});});
 const observer=new MutationObserver(()=>{page=0;draw();});
 observer.observe(host,{childList:true});
 draw();
}
document.addEventListener("DOMContentLoaded",()=>{
 ["archive-list","operations-list","notes-list","evidence-list","secret-list","medical-list","alerts-list","activity-list","police-wave-list","patrols-list","lab-list","all-profiles-list","investigations-list"].forEach(id=>waPaginate($(id),id==="medical-list"?10:8));
});

/* CCTV feed scene templates: illustrative comic-book-inspired locations, not live footage. */
const WA_SCENES = [
 {name:"GCPD precinct approach",html:'<div class="wa-scene precinct"><i class="tower"></i><i class="entry"></i><i class="street"></i><i class="patrol-car"></i><i class="lamp"></i></div>'},
 {name:"Chinatown night market",html:'<div class="wa-scene chinatown"><i class="shop s1"></i><i class="shop s2"></i><i class="sign">夜市</i><i class="lantern l1"></i><i class="lantern l2"></i><i class="street"></i></div>'},
 {name:"Wayne Tower plaza",html:'<div class="wa-scene tower"><i class="skyscraper"></i><i class="tower-lights"></i><i class="plaza"></i><i class="limousine"></i></div>'},
 {name:"Park Row underpass",html:'<div class="wa-scene underpass"><i class="arch"></i><i class="tunnel"></i><i class="lamp"></i><i class="silhouette"></i></div>'},
 {name:"Tricorner docks",html:'<div class="wa-scene docks"><i class="crane"></i><i class="container c1"></i><i class="container c2"></i><i class="water"></i><i class="ship"></i></div>'},
 {name:"Financial district",html:'<div class="wa-scene financial"><i class="glass g1"></i><i class="glass g2"></i><i class="glass g3"></i><i class="street"></i><i class="traffic"></i></div>'},
 {name:"Robinson Park",html:'<div class="wa-scene park"><i class="tree t1"></i><i class="tree t2"></i><i class="tree t3"></i><i class="path"></i><i class="bench"></i></div>'},
 {name:"ACE Chemicals perimeter",html:'<div class="wa-scene chemicals"><i class="factory"></i><i class="pipe"></i><i class="tank"></i><i class="warning-light"></i><i class="fence"></i></div>'}
];
const waOldUpdateCameraFeed=updateGothamCameraFeed;
updateGothamCameraFeed=function(){
 waOldUpdateCameraFeed();
 const cam=GOTHAM_CAMERAS.find(x=>x.id===activeGothamCamera)||GOTHAM_CAMERAS[0];
 const screen=$("fake-cctv-screen"); if(!screen)return;
 let scene=screen.querySelector(".wa-scene");
 if(!scene){scene=document.createElement("div");scene.className="wa-scene-host";screen.insertBefore(scene,screen.querySelector(".cctv-overlay"));}
 scene.innerHTML=WA_SCENES[cam.scene%WA_SCENES.length].html;
 screen.classList.toggle("wa-cctv-noir",true);
};

/* Dashboard intelligence panel: local in-world bulletins, clearly fictional. */
function waRenderIntel(){
 const dashboard=$("dashboard"); if(!dashboard || $("wa-intel-panel"))return;
 const panel=document.createElement("section");panel.id="wa-intel-panel";panel.className="wa-intel-panel";
 panel.innerHTML=`<div class="wa-intel-heading"><div><small>GOTHAM INTELLIGENCE NETWORK</small><h2>ОБЗОР ГОРОДА</h2></div><span>● СВОДКА ОБНОВЛЯЕТСЯ ЛОКАЛЬНО</span></div>
 <div class="wa-intel-grid">
 <article><b>GCPD // ПОЛИЦЕЙСКАЯ ВОЛНА</b><strong id="wa-news-dispatch">0</strong><p>непрочитанных сигналов в эфире</p></article>
 <article><b>FIELD OPS // ОПЕРАЦИИ</b><strong id="wa-news-ops">0</strong><p>активных задач команды</p></article>
 <article><b>CASE FILES // РАССЛЕДОВАНИЯ</b><strong id="wa-news-cases">0</strong><p>открытых дел</p></article></div>
 <div class="wa-news-list"><h3>ПОСЛЕДНИЕ СООБЩЕНИЯ ГОТЭМА</h3><div id="wa-news-items"></div></div>
 <small class="wa-fiction-note">Внутриигровая сводка WAYNE ARCHIVE. Это вымышленные события, а не реальные новости.</small>`;
 dashboard.appendChild(panel);
}
const waOldRenderDashboard=renderDashboard;
renderDashboard=function(){
 waOldRenderDashboard();waRenderIntel();
 $("wa-news-dispatch").textContent=state.policeWave.filter(x=>(x.status||"НОВОЕ")==="НОВОЕ").length;
 $("wa-news-ops").textContent=state.operations.filter(x=>!["Завершена","ЗАВЕРШЕНО","ЗАКРЫТО"].includes(x.status)).length;
 $("wa-news-cases").textContent=state.investigations.filter(x=>!["ЗАКРЫТО","ЗАВЕРШЕНО"].includes(x.status)).length;
 $("wa-news-items").innerHTML=state.policeWave.slice().sort((a,b)=>(b.date||"").localeCompare(a.date||"")).slice(0,5).map(x=>`<article><span class="tag">${escapeHTML(x.level||"СИГНАЛ")}</span><div><b>${escapeHTML(x.title)}</b><small>${escapeHTML(x.area||"Готэм")} · ${escapeHTML(x.date||"")}</small></div></article>`).join("");
};


// Расширенные медицинские карты: переход к редактору по ID записи.
document.addEventListener("click", event => {
 const button=event.target.closest("[data-medical-edit]");
 if(!button)return;
 const record=state.medical.find(item=>item.id===button.dataset.medicalEdit);
 if(record)openEditor("medical",record);
});

document.addEventListener("click",async event=>{
 const b=event.target.closest("[data-contact-meta]"); if(!b)return;
 const name=b.dataset.contactMeta, meta=readContactMeta(), old=meta[name]||{};
 const values=await showStyledForm("ПАРАМЕТРЫ КОНТАКТА: "+name,[["Защищённый канал связи","channel",old.channel||"BAT-COMMS / ENCRYPTED"],["Уровень доверия","trust",old.trust||"СРЕДНИЙ"],["Запись в историю связи","entry","Контакт установлен — "+timestamp(),"textarea"]]);
 if(!values)return;
 meta[name]={channel:values.channel,trust:values.trust,history:[old.history,values.entry].filter(Boolean).join(" | ")};
 localStorage.setItem(CONTACT_META_KEY,JSON.stringify(meta));renderContactDirectory();logActivity("Обновлены контактные данные: "+name);
});

/* V15 notification panel interactions */
document.addEventListener("click", event => {
    const toggle = event.target.closest("#notification-toggle");
    const panel = $("notification-panel");
    if (toggle && panel) {
        panel.hidden = !panel.hidden;
        toggle.setAttribute("aria-expanded", String(!panel.hidden));
        renderNotifications();
        return;
    }
    const readButton = event.target.closest("[data-notification-read]");
    if (readButton) {
        markNotificationRead(readButton.dataset.notificationRead);
        return;
    }
    if (event.target.closest("#notification-clear")) {
        clearAllNotifications();
        return;
    }
    if (panel && !panel.hidden && !event.target.closest("#notification-panel")) {
        panel.hidden = true;
        $("notification-toggle")?.setAttribute("aria-expanded","false");
    }
});
document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        const panel = $("notification-panel");
        if (panel && !panel.hidden) {
            panel.hidden = true;
            $("notification-toggle")?.setAttribute("aria-expanded","false");
        }
    }
});
document.addEventListener("DOMContentLoaded", () => {
    renderNotifications();
    const toggle = $("notification-toggle");
    if (toggle) {
        toggle.setAttribute("aria-controls","notification-panel");
        toggle.setAttribute("aria-expanded","false");
        toggle.setAttribute("aria-label","Открыть уведомления");
    }
});


/* Shared notification refresh: PocketBase is the source of truth. */
let waNotificationRefreshTimer = null;
function startNotificationRefresh() {
    if (waNotificationRefreshTimer) clearInterval(waNotificationRefreshTimer);
    waNotificationRefreshTimer = setInterval(() => {
        if (pb?.authStore?.isValid && currentAuthRecord?.id) {
            loadNotifications().catch(error => console.warn("Обновление уведомлений не удалось:", error));
        }
    }, 5000);
}
document.addEventListener("pointerdown", unlockWayneAudio, {once:true});
document.addEventListener("keydown", unlockWayneAudio, {once:true});
document.addEventListener("DOMContentLoaded", startNotificationRefresh);

/* WAYNE ARCHIVE // RESPONSIVE NAVIGATION — presentation only; no PocketBase calls. */
document.addEventListener("DOMContentLoaded", () => {
    const toggle = document.getElementById("sidebar-toggle");
    const sidebar = document.getElementById("main-sidebar");
    if (!toggle || !sidebar) return;
    toggle.addEventListener("click", () => {
        const open = sidebar.classList.toggle("is-open");
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", open ? "Закрыть навигацию" : "Открыть навигацию");
    });
    sidebar.addEventListener("click", event => {
        if (event.target.closest("[data-tab]") && window.matchMedia("(max-width: 900px)").matches) {
            sidebar.classList.remove("is-open");
            toggle.setAttribute("aria-expanded", "false");
        }
    });
});

/* Keep the header access badge in sync with the existing UI label only. */
document.addEventListener("DOMContentLoaded", () => {
    const source = document.getElementById("access-level");
    const target = document.getElementById("access-level-header");
    if (!source || !target) return;
    const sync = () => { target.textContent = source.textContent || "GUEST"; };
    sync();
    new MutationObserver(sync).observe(source, {childList:true, characterData:true, subtree:true});
});


/* GOTHAM ATLAS — one shared static geography for Map and CCTV; Tracking is intentionally untouched. */
document.addEventListener("DOMContentLoaded", () => {
  const known = new Set(["bleake","miagani","founders","chinatown","cauldron","panessa","kingston","bristol","grand","founders-center","gcpd","ace","clocktower","wayne-tower","lady-gotham"]);
  ["gotham-map","gotham-camera-map"].forEach(id => {
    const map = document.getElementById(id); if (!map) return;
    map.querySelectorAll("[data-district]").forEach(node => {
      const key = node.dataset.district; if (!known.has(key)) return;
      node.addEventListener("click", event => {
        event.stopPropagation();
        if (typeof selectGothamLocation === "function") selectGothamLocation(key);
        document.querySelectorAll(".atlas-island.is-selected").forEach(el => el.classList.remove("is-selected"));
        const island = node.closest(".atlas-island") || map.querySelector(`.atlas-island[data-district="${key}"]`);
        if (island) island.classList.add("is-selected");
      });
      node.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); node.dispatchEvent(new MouseEvent("click", {bubbles:true})); } });
    });
  });
});


/* WAYNE ARCHIVE // CROSS-MODULE RECORD LINKS, GARAGE & SYSTEM DIAGNOSTICS */
const WA_EXPANSION_COLLECTIONS = { links:"record_links", vehicles:"vehicles" };
let waRecordLinks = [];
let waVehicles = [];
let waExpansionWarnings = new Set();

const WA_LINKABLE = {
  archives:{label:"Архив",tab:"archives"}, operations:{label:"Операции",tab:"operations"},
  investigations:{label:"Расследования / CASE BOARD",tab:"investigations"},
  evidence:{label:"Доказательства",tab:"evidence"}, notes:{label:"Заметки",tab:"notes"},
  secrets:{label:"Секретные файлы",tab:"secret"}, medical:{label:"Медицинский архив",tab:"medical"},
  alerts:{label:"Предупреждения",tab:"alerts"}, policeWave:{label:"GCPD / Полицейская волна",tab:"police"},
  patrols:{label:"Патрули",tab:"patrols"}, lab:{label:"Wayne Tech",tab:"lab"},
  locations:{label:"Метки / карта",tab:"map"}, vehicles:{label:"Транспорт",tab:"garage"},
  profiles:{label:"Досье персонажа",tab:"profiles"},
  users:{label:"Пользователь команды",tab:"contacts"},
  cameras:{label:"Камера Готэма",tab:"cameras"},
  equipment:{label:"Оснащение Wayne Tech",tab:"equipment"},
  characterDossiers:{label:"Персонажи · Досье",tab:"character-profiles"},
  teamUsers:{label:"Контакты команды",tab:"contacts"},
  protocols:{label:"Операционные протоколы",tab:"protocols"},
  activity:{label:"Журнал активности",tab:"activity"}
};
function waExpansionWarn(key,error){
  if(waExpansionWarnings.has(key))return;
  waExpansionWarnings.add(key);
  console.warn(`WAYNE ARCHIVE: коллекция ${key} пока недоступна`,error);
  showSystemNotice(`Новый модуль ${key} ожидает создания коллекции PocketBase. См. инструкцию в ZIP.`, "warning");
}
async function loadExpansionCollections(){
  if(!pb?.authStore?.isValid)return;
  try{
    waRecordLinks=await pb.collection(WA_EXPANSION_COLLECTIONS.links).getFullList({sort:"-created"});
    waExpansionWarnings.delete("record_links");
  }catch(error){waRecordLinks=[];waExpansionWarn("record_links",error);}
  try{
    waVehicles=await pb.collection(WA_EXPANSION_COLLECTIONS.vehicles).getFullList({sort:"-created"});
    waExpansionWarnings.delete("vehicles");
  }catch(error){waVehicles=[];waExpansionWarn("vehicles",error);}
  renderRecordLinks();renderGarage();renderDiagnostics();renderCaseNetwork();
  // Backfill associations for older records that already mention each other's archive IDs.
  waAutoLinkAllRecords().catch(error=>console.warn("WAYNE ARCHIVE: initial auto-link scan failed",error));
}

// ---------------------------------------------------------------------------
// Automatic cross-reference engine.
// A human-readable archive code is used for matching; PocketBase record IDs
// are still stored in record_links so links remain stable if titles change.
// ---------------------------------------------------------------------------
const WA_REFERENCE_FIELD_HINTS = /(^|_)(code|number|reference|ref|case|caseid|case_number|archive|archiveid|archive_number|document|documentid|document_number|record_code|file_number|operationid|evidenceid|identifier|designation)$/i;
const WA_REFERENCE_SKIP_KEYS = new Set([
  "id","collectionId","collectionName","created","updated","author","createdBy",
  "updatedBy","createdById","authorId","userId","password","token","image",
  "imageUrl","avatarData","session_key"
]);
function waCollectReferenceText(value, key="", output=[]){
  if(value===null||value===undefined||WA_REFERENCE_SKIP_KEYS.has(key)) return output;
  if(typeof value==="string"){
    if(!/^data:image\\//i.test(value) && value.length < 12000) output.push(value);
  } else if(Array.isArray(value)){
    value.forEach(item=>waCollectReferenceText(item,key,output));
  } else if(typeof value==="object"){
    Object.entries(value).forEach(([childKey,child])=>waCollectReferenceText(child,childKey,output));
  }
  return output;
}
function waRecordIdentifiers(record){
  if(!record||typeof record!=="object") return [];
  const values=[];
  // PocketBase usually supplies a random internal ID, but some archive records
  // use a human-facing code (BR-OBS-001) as their actual id. Support both.
  if(typeof record.id==="string")values.push(record.id);
  // Search all textual values: references may be in "Связанные документы",
  // "relations", addenda, notes, descriptions, or similar free-text fields.
  values.push(...waCollectReferenceText(record));
  const seen=new Set(), output=[];
  for(const value of values){
    const tokens=String(value).match(/\b[A-Z][A-Z0-9]{1,9}(?:-[A-Z0-9]{1,12}){1,5}\b/gi)||[];
    for(const token of tokens){
      const normalized=token.toUpperCase();
      if(!seen.has(normalized)){seen.add(normalized);output.push(normalized);}
    }
  }
  return output;
}
function waRecordMentionsIdentifier(record, identifier){
  if(!record||!identifier)return false;
  const escaped=identifier.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const pattern=new RegExp(`(^|[^A-Z0-9])${escaped}($|[^A-Z0-9])`,"i");
  return waCollectReferenceText(record).some(text=>pattern.test(text));
}
function waStableRecordItems(extraCollection=null,extraRecord=null){
  const byKey=new Map();
  for(const item of (typeof waGetLinkableItems==="function"?waGetLinkableItems():[])){
    if(!item?.record?.id || !PB_COLLECTIONS[item.key]) continue;
    byKey.set(`${item.key}|${item.id}`,item);
  }
  if(extraCollection && extraRecord?.id && PB_COLLECTIONS[extraCollection]){
    byKey.set(`${extraCollection}|${extraRecord.id}`,{
      key:extraCollection,id:String(extraRecord.id),title:waRecordTitle(extraRecord),
      label:WA_LINKABLE[extraCollection]?.label||extraCollection,record:extraRecord
    });
  }
  return [...byKey.values()];
}
async function waEnsureRecordLink(a,b,reason){
  if(!a||!b||a.key===b.key&&a.id===b.id)return false;
  const exists=(waRecordLinks||[]).some(link=>
    (link.source_collection===a.key&&link.source_id===a.id&&link.target_collection===b.key&&link.target_id===b.id)||
    (link.source_collection===b.key&&link.source_id===b.id&&link.target_collection===a.key&&link.target_id===a.id)
  );
  if(exists)return false;
  const [source,target]=[`${a.key}|${a.id}`,`${b.key}|${b.id}`].sort((x,y)=>x.localeCompare(y));
  const [source_collection,source_id]=source.split("|");
  const [target_collection,target_id]=target.split("|");
  try{
    const created=await pb.collection(WA_EXPANSION_COLLECTIONS.links).create({
      source_collection,source_id,target_collection,target_id,
      label:reason||"АВТОМАТИЧЕСКАЯ СВЯЗЬ ПО ID",
      created_by:currentAuthRecord.id
    });
    waRecordLinks.unshift(created);
    return true;
  }catch(error){
    // Permission/collection errors are intentionally isolated from normal saves.
    console.warn("WAYNE ARCHIVE: auto-link create skipped",source,target,error);
    return false;
  }
}

function waNormalizeRecordTitle(value){
  return String(value||"")
    .normalize("NFKC")
    .toLocaleLowerCase("ru")
    .replace(/ё/g,"е")
    .replace(/[«»„“”"'`]/g,"")
    .replace(/[—–−]/g,"-")
    .replace(/[^\p{L}\p{N}]+/gu," ")
    .trim()
    .replace(/\s+/g," ");
}
function waMeaningfulRecordTitle(item){
  const title=waNormalizeRecordTitle(item?.record?.title||item?.record?.name||
    item?.record?.person||item?.record?.vehicleName||item?.record?.alias||item?.title);
  if(title.length<5)return "";
  if(["запись без названия","без названия","без имени","новая запись","архив","документ"].includes(title))return "";
  return title;
}
function waTitleMatchesInRecord(record,title){
  const normalizedTitle=waNormalizeRecordTitle(title);
  if(!normalizedTitle)return false;
  return waCollectReferenceText(record).some(text=>{
    const normalizedText=waNormalizeRecordTitle(text);
    if(!normalizedText)return false;
    // Exact phrase match after normalizing punctuation, case, ё/е and spaces.
    return (` ${normalizedText} `).includes(` ${normalizedTitle} `);
  });
}
function waUniqueTitleTargets(items){
  const grouped=new Map();
  for(const item of items){
    const title=waMeaningfulRecordTitle(item);
    if(!title)continue;
    if(!grouped.has(title))grouped.set(title,[]);
    grouped.get(title).push(item);
  }
  // Ambiguous duplicate titles are intentionally excluded rather than linked
  // to an arbitrary record.
  return [...grouped.entries()].filter(([,matches])=>matches.length===1)
    .map(([title,matches])=>({title,item:matches[0]}));
}
async function waAutoLinkByTitle(items,reason="АВТОСВЯЗЬ · ТОЧНОЕ НАЗВАНИЕ"){
  let created=0;
  const uniqueTitles=waUniqueTitleTargets(items);
  for(const source of items){
    const sourceTitle=waMeaningfulRecordTitle(source);
    for(const {title,item:target} of uniqueTitles){
      if(source===target || (source.key===target.key&&source.id===target.id))continue;
      if(sourceTitle===title)continue;
      if(waTitleMatchesInRecord(source.record,title)){
        if(await waEnsureRecordLink(source,target,reason))created++;
      }
    }
  }
  return created;
}

async function waAutoLinkSavedRecord(collection,record){
  if(!pb?.authStore?.isValid||!currentAuthRecord?.id||!record?.id||!PB_COLLECTIONS[collection])return;
  const items=waStableRecordItems(collection,record);
  const current=items.find(item=>item.key===collection&&item.id===String(record.id));
  if(!current)return;
  let changed=false;
  const titleLinks=await waAutoLinkByTitle(items,"АВТОСВЯЗЬ · НАЗВАНИЕ УПОМЯНУТО В ЗАПИСИ");
  changed=titleLinks>0||changed;
  // Link references written in this record to already-existing records.
  for(const other of items){
    if(other===current)continue;
    const ids=waRecordIdentifiers(other.record);
    if(ids.some(identifier=>waRecordMentionsIdentifier(record,identifier))){
      changed=(await waEnsureRecordLink(current,other,"АВТОСВЯЗЬ · ID УПОМЯНУТ В ЗАПИСИ"))||changed;
    }
  }
  // Also create the reverse association when an older record already mentions
  // the newly saved record's code.
  const currentIds=waRecordIdentifiers(record);
  if(currentIds.length){
    for(const other of items){
      if(other===current)continue;
      if(currentIds.some(identifier=>waRecordMentionsIdentifier(other.record,identifier))){
        changed=(await waEnsureRecordLink(current,other,"АВТОСВЯЗЬ · ОБРАТНОЕ УПОМИНАНИЕ ID"))||changed;
      }
    }
  }
  if(changed){
    renderRecordLinks?.();
    renderInvestigations?.();
    renderCaseNetwork?.();
    if(activeViewRecord?.record?.id===record.id)openRecordViewer(activeViewRecord.collection,activeViewRecord.record);
  }
}
async function waAutoLinkAllRecords(){
  if(!pb?.authStore?.isValid||!currentAuthRecord?.id)return;
  const items=waStableRecordItems();
  let created=0;
  // Scan all currently loaded records. Only exact identifiers belonging to
  // another loaded record can create a relation; free-form names are ignored.
  for(const item of items){
    for(const other of items){
      if(item===other)continue;
      const identifiers=waRecordIdentifiers(other.record);
      if(identifiers.some(identifier=>waRecordMentionsIdentifier(item.record,identifier))){
        if(await waEnsureRecordLink(item,other,"АВТОСВЯЗЬ · СОВПАДЕНИЕ ID"))created++;
      }
    }
  }
  created += await waAutoLinkByTitle(items,"АВТОСВЯЗЬ · ТОЧНОЕ НАЗВАНИЕ");
  if(created){
    renderRecordLinks?.();renderInvestigations?.();renderCaseNetwork?.();
    console.info(`WAYNE ARCHIVE: создано автоматических связей: ${created}`);
  }
}

function waRecordTitle(record){
  return record?.title||record?.name||record?.person||record?.vehicleName||record?.alias||"Запись без названия";
}
// Data adapters for every current data-bearing tab. The tab list itself is read
// from the live navigation, so newly added tabs are discovered automatically.
const WA_TAB_DATA_SOURCES = {
  "archives":{key:"archives",label:"Архив",get:()=>state.archives||[]},
  "operations":{key:"operations",label:"Операции",get:()=>state.operations||[]},
  "investigations":{key:"investigations",label:"Расследования",get:()=>state.investigations||[]},
  "evidence":{key:"evidence",label:"Доказательства",get:()=>state.evidence||[]},
  "notes":{key:"notes",label:"Заметки",get:()=>state.notes||[]},
  "secret":{key:"secrets",label:"Секретные файлы",get:()=>state.secrets||[]},
  "medical":{key:"medical",label:"Медицинский архив",get:()=>state.medical||[]},
  "alerts":{key:"alerts",label:"Предупреждения",get:()=>state.alerts||[]},
  "police":{key:"policeWave",label:"Полицейская волна",get:()=>state.policeWave||[]},
  "patrols":{key:"patrols",label:"Патрульный журнал",get:()=>state.patrols||[]},
  "lab":{key:"lab",label:"Wayne Tech",get:()=>state.lab||[]},
  "map":{key:"locations",label:"Метки / карта",get:()=>Object.values(state.locations||{})},
  "garage":{key:"vehicles",label:"Гараж Wayne · Транспорт",get:()=>waVehicles||[]},
  "character-profiles":{key:"characterDossiers",label:"Персонажи · Досье",get:()=>characterProfiles||[]},
  "profiles":{key:"profiles",label:"Личные профили · Каталог",get:()=>[...(allHeroes?.()||[]),...(allVillains?.()||[])]},
  "contacts":{key:"teamUsers",label:"Контакты команды",get:()=>registeredUsers||[]},
  "cameras":{key:"cameras",label:"Камеры Готэма",get:()=>GOTHAM_CAMERAS||[]},
  "equipment":{key:"equipment",label:"Оснащение Wayne Tech",get:()=>equipment||[]},
  "activity":{key:"activity",label:"Журнал активности",get:()=>state.activity||[]},
  "protocols":{key:"protocols",label:"Операционные протоколы",get:()=>protocols||[]}
};
function waCurrentTabLabel(tabId){
  const button=document.querySelector(`.nav-button[data-tab="${tabId}"]`);
  return (button?.textContent||"").replace(/[⌂⌕▱⌁▣▧◉⌖◎⚡⚙♙♧☏↗▰✚▤◷⌘]/g,"").trim()||tabId;
}
function waGetLinkableItems(){
  const output=[],seen=new Set();
  const add=(key,label,record,index=0)=>{
    if(!record||typeof record!=="object")return;
    const id=record.id!==undefined&&record.id!==null?String(record.id):
      (key==="equipment"?`equipment-${index}`:key==="protocols"?String(record.slug||record.code||record.title||index):null);
    if(!id)return;
    const dedupe=`${key}|${id}`;if(seen.has(dedupe))return;seen.add(dedupe);
    const title=record.name||record.title||record.person||record.alias||record.display_name||record.codename||record.message||record.id||"Без названия";
    output.push({key,id,title:String(title),label,record});
  };
  // Dynamic nav discovery: a new tab backed by state[tabId] becomes selectable
  // automatically; known special modules use explicit adapters above.
  const navTabs=[...document.querySelectorAll(".nav-button[data-tab]")].map(b=>b.dataset.tab);
  for(const tabId of navTabs){
    const adapter=WA_TAB_DATA_SOURCES[tabId];
    if(adapter){
      if(adapter.key==="secrets"&&!canAccessSecrets())continue;
      if(adapter.key==="medical"&&!canAccessMedical())continue;
      let rows=[];try{rows=adapter.get()||[]}catch(e){console.warn("Detective library adapter",tabId,e);}
      if(!Array.isArray(rows))rows=Object.values(rows||{});
      rows.forEach((record,index)=>add(adapter.key,adapter.label,record,index));
      continue;
    }
    // Future modules using the common state model need no separate dropdown edit.
    const dynamicRows=state?.[tabId];
    if(Array.isArray(dynamicRows)){
      dynamicRows.forEach((record,index)=>add(tabId,waCurrentTabLabel(tabId),record,index));
    }else if(dynamicRows&&typeof dynamicRows==="object"){
      Object.values(dynamicRows).forEach((record,index)=>add(tabId,waCurrentTabLabel(tabId),record,index));
    }
  }
  // Existing expansion collections not represented by a sidebar tab.
  (waVehicles||[]).forEach((r,i)=>add("vehicles","Гараж Wayne · Транспорт",r,i));
  (registeredUsers||[]).forEach((r,i)=>add("teamUsers","Контакты команды",r,i));
  (GOTHAM_CAMERAS||[]).forEach((r,i)=>add("cameras","Камеры Готэма",r,i));
  (equipment||[]).forEach((r,i)=>add("equipment","Оснащение Wayne Tech",r,i));
  return output;
}
function waLinkOption(item){
  return `<option value="${escapeHTML(item.key+"|"+item.id)}">${escapeHTML(item.label+" · "+item.title+" ["+item.id+"]")}</option>`;
}
function renderRecordLinkPickers(){
  const items=waGetLinkableItems().sort((a,b)=>(a.label+a.title).localeCompare(b.label+b.title,"ru"));
  const source=$("link-source-record"),target=$("link-target-record");
  const option='<option value="">ВЫБРАТЬ ЗАПИСЬ…</option>'+items.map(waLinkOption).join("");
  if(source){const prior=source.value;source.innerHTML=option;if(items.some(x=>x.key+"|"+x.id===prior))source.value=prior;}
  if(target){const prior=target.value;target.innerHTML=option;if(items.some(x=>x.key+"|"+x.id===prior))target.value=prior;}
}
function waResolveLinkedRecord(key,id){
  if(key==="vehicles")return waVehicles.find(x=>x.id===id);
  if(key==="locations")return Object.values(state.locations||{}).find(x=>x.id===id);
  if(key==="profiles"){
    const saved=(Array.isArray(characterProfiles)?characterProfiles:[]).find(x=>String(x.id)===String(id));
    if(saved)return saved;
    try{const name=id.startsWith("profile:")?decodeURIComponent(id.slice(8)):id;return [...(allHeroes?.()||[]),...(allVillains?.()||[])].find(x=>x.id===id||x.name===name);}catch(_){return null;}
  }
  if(key==="users"||key==="teamUsers")return (registeredUsers||[]).find(x=>String(x.id)===String(id));
  if(key==="characterDossiers")return (characterProfiles||[]).find(x=>String(x.id)===String(id));
  if(key==="protocols")return (protocols||[]).find((x,i)=>String(x.id||x.slug||x.code||x.title||i)===String(id));
  if(key==="cameras")return (GOTHAM_CAMERAS||[]).find(x=>String(x.id)===String(id));
  if(key==="equipment"){const index=Number(String(id).replace("equipment-",""));return (equipment||[])[index]||null;}
  return (state[key]||[]).find(x=>x.id===id);
}
function waLinkedRecordTitle(key,id){
  const record=waResolveLinkedRecord(key,id);
  return record?waRecordTitle(record):`Запись недоступна (${id})`;
}
function renderRecordLinks(){
  const host=$("record-links-list");if(!host)return;
  renderRecordLinkPickers();
  const q=($("record-links-search")?.value||"").trim().toLocaleLowerCase("ru");
  const rows=(waRecordLinks||[]).filter(link=>{
    if((link.source_collection==="secrets"||link.target_collection==="secrets")&&!canAccessSecrets())return false;
    if((link.source_collection==="medical"||link.target_collection==="medical")&&!canAccessMedical())return false;
    const text=[link.label,link.source_collection,link.target_collection,waLinkedRecordTitle(link.source_collection,link.source_id),waLinkedRecordTitle(link.target_collection,link.target_id)].join(" ").toLocaleLowerCase("ru");
    return !q||text.includes(q);
  });
  const stats=$("record-links-stats");
  if(stats){
    const unique=new Set(rows.flatMap(x=>[x.source_collection+"|"+x.source_id,x.target_collection+"|"+x.target_id]));
    stats.innerHTML=`<article class="wa-module-card"><small>СОХРАНЁННЫЕ СВЯЗИ</small><b>${waRecordLinks.length}</b></article><article class="wa-module-card"><small>ЗАПИСЕЙ В СЕТИ</small><b>${unique.size}</b></article><article class="wa-module-card"><small>ДОСТУПНЫХ ДЛЯ СВЯЗИ ЗАПИСЕЙ</small><b>${waGetLinkableItems().length}</b></article>`;
  }
  host.innerHTML=rows.map(link=>`
    <article class="wa-link-row">
      <button type="button" class="wa-link-endpoint" data-link-open="${escapeHTML(link.source_collection)}" data-link-id="${escapeHTML(link.source_id)}"><small>${escapeHTML(WA_LINKABLE[link.source_collection]?.label||link.source_collection)}</small><b>${escapeHTML(waLinkedRecordTitle(link.source_collection,link.source_id))}</b><span>ОТКРЫТЬ ИСТОЧНИК ↗</span></button>
      <div class="wa-link-connector"><span>⟷</span><small>${escapeHTML(link.label||"СВЯЗАНО")}</small></div>
      <button type="button" class="wa-link-endpoint" data-link-open="${escapeHTML(link.target_collection)}" data-link-id="${escapeHTML(link.target_id)}"><small>${escapeHTML(WA_LINKABLE[link.target_collection]?.label||link.target_collection)}</small><b>${escapeHTML(waLinkedRecordTitle(link.target_collection,link.target_id))}</b><span>ОТКРЫТЬ ЦЕЛЬ ↗</span></button>
      <div class="wa-link-meta"><small>СОЗДАЛ: ${escapeHTML(link.created_by||"—")}</small><button type="button" class="wa-link-delete" data-link-delete="${escapeHTML(link.id)}" ${link.created_by===currentAuthRecord?.id||isAdmin()?"":"disabled"}>УДАЛИТЬ СВЯЗЬ</button></div>
    </article>`).join("")||'<p class="empty-state">Связей пока нет. Создай первую связь выше или открой CASE BOARD и добавь к делу существующие записи.</p>';
}
async function createRecordLink(){
  const source=$("link-source-record")?.value||"",target=$("link-target-record")?.value||"";
  if(!source||!target){alert("Выбери исходную и связанную запись.");return;}
  if(source===target){alert("Нельзя связать запись саму с собой.");return;}
  const [source_collection,source_id]=source.split("|"),[target_collection,target_id]=target.split("|");
  if(!WA_LINKABLE[source_collection]||!WA_LINKABLE[target_collection]){alert("Один из разделов не поддерживает ссылки.");return;}
  if(waRecordLinks.some(x=>x.source_collection===source_collection&&x.source_id===source_id&&x.target_collection===target_collection&&x.target_id===target_id)){
    alert("Такая связь уже существует.");return;
  }
  try{
    const created=await pb.collection(WA_EXPANSION_COLLECTIONS.links).create({
      source_collection,source_id,target_collection,target_id,
      label:$("link-label")?.value.trim()||"СВЯЗАННАЯ ЗАПИСЬ",
      created_by:currentAuthRecord.id
    });
    waRecordLinks.unshift(created);
    if($("link-label"))$("link-label").value="";
    renderRecordLinks();renderInvestigations();renderCaseNetwork();
    logActivity("Создана связь между записями архива");
  }catch(error){console.error(error);alert("Не удалось создать связь. Проверь коллекцию record_links и её Create/List API Rules.");}
}
async function deleteRecordLink(id){
  const link=waRecordLinks.find(x=>x.id===id);if(!link)return;
  if(link.created_by!==currentAuthRecord?.id&&!isAdmin()){alert("Удалить связь может её автор или администратор.");return;}
  if(!confirm("Удалить связь между записями?"))return;
  try{await pb.collection(WA_EXPANSION_COLLECTIONS.links).delete(id);waRecordLinks=waRecordLinks.filter(x=>x.id!==id);renderRecordLinks();renderInvestigations();renderCaseNetwork();}
  catch(error){console.error(error);alert("Не удалось удалить связь. Проверь Delete API Rule коллекции record_links.");}
}
function openLinkedRecord(key,id){
  if((key==="secrets"&&!canAccessSecrets())||(key==="medical"&&!canAccessMedical())){
    showSystemNotice("Недостаточно прав для просмотра этой записи.","warning");return;
  }
  const meta=WA_LINKABLE[key];if(!meta)return;
  const record=waResolveLinkedRecord(key,id);
  if(!record){showSystemNotice("Запись не найдена в текущем кеше. Обнови раздел и повтори переход.","warning");return;}
  if(meta.tab)openTab(meta.tab);
  openRecordViewer(key,record);
}
function openCaseRecordLinks(id){
  renderRecordLinkPickers();
  openTab("record-links");
  const source=$("link-source-record");
  if(source)source.value=`investigations|${id}`;
  $("link-target-record")?.focus();
}
function renderGarage(){
  const host=$("garage-list");if(!host)return;
  const count=$("garage-vehicle-count");if(count)count.textContent=`${waVehicles.length} ЕДИНИЦ`;
  host.innerHTML=waVehicles.map(vehicle=>`
    <article class="wa-vehicle-card" data-vehicle-id="${escapeHTML(vehicle.id)}">
      <div class="wa-vehicle-art"><span>WAYNE</span><b>${escapeHTML(String(vehicle.name||"VEHICLE").slice(0,2).toUpperCase())}</b><small>FLEET ASSET // ${escapeHTML(vehicle.type||"TRANSPORT")}</small></div>
      <div class="wa-vehicle-copy"><small>${escapeHTML(vehicle.type||"ТРАНСПОРТ")}</small><h3>${escapeHTML(vehicle.name||"Без названия")}</h3><span class="wa-vehicle-status">${escapeHTML(vehicle.status||"Состояние не указано")}</span><p>${escapeHTML(vehicle.description||"Описание не добавлено")}</p><details><summary>ТЕХНИЧЕСКИЕ ХАРАКТЕРИСТИКИ</summary><p>${escapeHTML(vehicle.specs_json||"Характеристики не внесены")}</p></details><div class="wa-vehicle-actions"><button type="button" data-vehicle-edit="${escapeHTML(vehicle.id)}">ИЗМЕНИТЬ СТАТУС</button><button type="button" data-link-vehicle="${escapeHTML(vehicle.id)}">СОЗДАТЬ СВЯЗЬ ↗</button><button type="button" class="danger-button" data-vehicle-delete="${escapeHTML(vehicle.id)}" ${vehicle.created_by===currentAuthRecord?.id||isAdmin()?"":"disabled"}>УДАЛИТЬ</button></div></div>
    </article>`).join("")||'<p class="empty-state">Гараж пока пуст. Добавь первую единицу транспорта.</p>';
}
async function createVehicle(){
  const name=$("vehicle-name")?.value.trim();if(!name){alert("Укажи название транспорта.");return;}
  const payload={
    name,type:$("vehicle-type")?.value||"Другое",status:$("vehicle-status")?.value||"В резерве",
    description:$("vehicle-description")?.value.trim()||"",specs_json:$("vehicle-specs")?.value.trim()||"",
    created_by:currentAuthRecord.id,updated_by:currentAuthRecord.id
  };
  try{
    const saved=await pb.collection(WA_EXPANSION_COLLECTIONS.vehicles).create(payload);
    waVehicles.unshift(saved);["vehicle-name","vehicle-description","vehicle-specs"].forEach(id=>{if($(id))$(id).value="";});
    renderGarage();renderRecordLinks();renderDiagnostics();logActivity(`Добавлен транспорт: ${name}`);
  }catch(error){console.error(error);alert("Не удалось добавить транспорт. Проверь коллекцию vehicles и Create API Rule.");}
}
async function updateVehicleStatus(id){
  const vehicle=waVehicles.find(x=>x.id===id);if(!vehicle)return;
  const options=["Готов к выезду","На обслуживании","В ремонте","В резерве","Списан"];
  const status=prompt("Новое состояние:\n"+options.join("\n"),vehicle.status||options[0]);
  if(!status||!options.includes(status))return;
  try{
    const saved=await pb.collection(WA_EXPANSION_COLLECTIONS.vehicles).update(id,{status,updated_by:currentAuthRecord.id,created_by:vehicle.created_by});
    waVehicles=waVehicles.map(x=>x.id===id?saved:x);renderGarage();renderDiagnostics();
  }catch(error){console.error(error);alert("Не удалось обновить транспорт. Проверь Update API Rule.");}
}
async function deleteVehicle(id){
  const vehicle=waVehicles.find(x=>x.id===id);if(!vehicle)return;
  if(vehicle.created_by!==currentAuthRecord?.id&&!isAdmin()){alert("Удалить транспорт может его автор или администратор.");return;}
  if(!confirm(`Удалить «${vehicle.name}» из гаража?`))return;
  try{await pb.collection(WA_EXPANSION_COLLECTIONS.vehicles).delete(id);waVehicles=waVehicles.filter(x=>x.id!==id);renderGarage();renderRecordLinks();renderDiagnostics();}
  catch(error){console.error(error);alert("Не удалось удалить транспорт. Проверь Delete API Rule.");}
}
function renderDiagnostics(){
  const host=$("diagnostics-grid");if(!host)return;
  const modules=[
    ["АРХИВНЫЕ ФАЙЛЫ",state.archives?.length||0],["ОПЕРАЦИИ",state.operations?.length||0],
    ["РАССЛЕДОВАНИЯ",state.investigations?.length||0],["УЛИКИ",state.evidence?.length||0],
    ["ПРЕДУПРЕЖДЕНИЯ",state.alerts?.length||0],["ПРОФИЛИ КОМАНДЫ",registeredUsers?.length||0],
    ["СВЯЗИ АРХИВА",waRecordLinks.length],["ТРАНСПОРТ",waVehicles.length],
    ["УРОВЕНЬ ДОСТУПА",currentAuthRecord?.accessLevel||currentUserRole||"member"]
  ];
  host.innerHTML=modules.map(([label,count])=>`<article class="wa-module-card"><small>${label}</small><b>${count}</b><span class="wa-diagnostic-state"><i></i> ЛОКАЛЬНЫЙ ИНДЕКС ЗАГРУЖЕН</span></article>`).join("");
  const status=$("diagnostics-pb-status");
  if(status)status.innerHTML=pb?.authStore?.isValid?'<span class="wa-status-online">● АВТОРИЗОВАННАЯ СЕССИЯ АКТИВНА</span>':'<span class="wa-status-offline">● НЕТ АКТИВНОЙ СЕССИИ</span>';
  const presence=$("batcom-presence-summary");
  if(presence){const online=(presenceRecords||[]).filter(x=>x.page!=="__offline__"&&Date.now()-new Date(x.last_seen).getTime()<=PRESENCE_ONLINE_WINDOW_MS).length;presence.textContent=`Онлайн-сессий: ${online}. Зарегистрированных профилей: ${registeredUsers?.length||0}.`;}
}
function bindExpansionUI(){
  $("quick-links-button")?.addEventListener("click",()=>openTab("record-links"));
  ["batcom-open-chat","batcom-open-chat-secondary"].forEach(id=>$(id)?.addEventListener("click",()=>{$("chat-launcher")?.click();}));
  document.querySelectorAll("[data-open-module]").forEach(button=>button.addEventListener("click",()=>openTab(button.dataset.openModule)));
  $("record-link-create")?.addEventListener("click",createRecordLink);
  $("case-network-toggle")?.addEventListener("click",()=>{
    const panel=$("case-network-panel"),button=$("case-network-toggle");
    if(!panel)return;panel.hidden=!panel.hidden;button.setAttribute("aria-expanded",String(!panel.hidden));
    button.textContent=panel.hidden?"ОТКРЫТЬ РЕЖИМ ДЕТЕКТИВА":"СКРЫТЬ РЕЖИМ ДЕТЕКТИВА";
    renderCaseNetwork();
  });
  $("case-network-case")?.addEventListener("change",renderCaseNetwork);
  $("record-links-refresh")?.addEventListener("click",async()=>{await loadExpansionCollections();});
  $("record-links-search")?.addEventListener("input",renderRecordLinks);
  $("vehicle-create")?.addEventListener("click",createVehicle);
  $("diagnostics-refresh")?.addEventListener("click",renderDiagnostics);
  document.addEventListener("click",event=>{
    const caseLink=event.target.closest("[data-case-link]");if(caseLink){openCaseRecordLinks(caseLink.dataset.caseLink);return;}
    const linkOpen=event.target.closest("[data-link-open]");if(linkOpen){openLinkedRecord(linkOpen.dataset.linkOpen,linkOpen.dataset.linkId);return;}
    const linkDelete=event.target.closest("[data-link-delete]");if(linkDelete){deleteRecordLink(linkDelete.dataset.linkDelete);return;}
    const vehicleEdit=event.target.closest("[data-vehicle-edit]");if(vehicleEdit){updateVehicleStatus(vehicleEdit.dataset.vehicleEdit);return;}
    const vehicleDelete=event.target.closest("[data-vehicle-delete]");if(vehicleDelete){deleteVehicle(vehicleDelete.dataset.vehicleDelete);return;}
    const vehicleLink=event.target.closest("[data-link-vehicle]");if(vehicleLink){
      renderRecordLinkPickers();openTab("record-links");
      const source=$("link-source-record");if(source)source.value=`vehicles|${vehicleLink.dataset.linkVehicle}`;
      $("link-target-record")?.focus();return;
    }
  });
  $("record-links-list")?.addEventListener("click",()=>{});
  ["record-view-close","record-view-close-bottom"].forEach(id=>$(id)?.addEventListener("click",closeRecordViewer));
  $("record-view-modal")?.addEventListener("click",event=>{if(event.target.id==="record-view-modal")closeRecordViewer();});
  $("record-view-edit")?.addEventListener("click",()=>{
    if(!activeViewRecord)return;
    const {collection,record}=activeViewRecord;
    if(!PB_COLLECTIONS[collection]||!canManageRecord(record))return;
    closeRecordViewer();openEditor(collection,record);
  });
  $("record-view-content")?.addEventListener("click",event=>{
    const related=event.target.closest("[data-view-related]");if(!related)return;
    openLinkedRecord(related.dataset.viewRelated,related.dataset.viewRelatedId);
  });
  document.addEventListener("keydown",event=>{if(event.key==="Escape"&&$("record-view-modal")?.classList.contains("show"))closeRecordViewer();});
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bindExpansionUI,{once:true});else bindExpansionUI();


function renderCaseNetwork(){
  const select=$("case-network-case"),panel=$("case-network-panel"),host=$("case-network-nodes");
  if(!select||!host)return;
  const cases=state.investigations||[];
  const prior=select.value;
  select.innerHTML='<option value="">ВЫБРАТЬ ДЕЛО…</option>'+cases.map(c=>`<option value="${escapeHTML(c.id)}">${escapeHTML(c.title||c.id)}</option>`).join("");
  if(cases.some(c=>c.id===prior))select.value=prior;
  else if(cases.length)select.value=cases[0].id;
  const caseId=select.value,record=cases.find(c=>c.id===caseId);
  const related=(waRecordLinks||[]).filter(link=>
    (link.source_collection==="investigations"&&link.source_id===caseId)||
    (link.target_collection==="investigations"&&link.target_id===caseId)
  ).map(link=>{
    const sourceIsCase=link.source_collection==="investigations"&&link.source_id===caseId;
    const key=sourceIsCase?link.target_collection:link.source_collection;
    const id=sourceIsCase?link.target_id:link.source_id;
    return {key,id,label:link.label||"СВЯЗАННЫЙ МАТЕРИАЛ",title:waLinkedRecordTitle(key,id)};
  });
  $("case-network-title").textContent=record?`ДЕЛО: ${record.title||record.id}`:"СВЯЗИ ДЕЛА";
  $("case-network-count").textContent=`${related.length} СВЯЗЕЙ`;
  host.innerHTML=record?`<button type="button" class="case-network-core" data-link-open="investigations" data-link-id="${escapeHTML(record.id)}"><small>ЦЕНТР РАССЛЕДОВАНИЯ</small><b>${escapeHTML(record.title||record.id)}</b><span>ОТКРЫТЬ ДЕЛО ↗</span></button><div class="case-network-branches">${related.map(item=>`<article class="case-network-branch"><span class="case-network-line">⟶</span><button type="button" data-link-open="${escapeHTML(item.key)}" data-link-id="${escapeHTML(item.id)}"><small>${escapeHTML(WA_LINKABLE[item.key]?.label||item.key)}</small><b>${escapeHTML(item.title)}</b><span>${escapeHTML(item.label)}</span><i>ОТКРЫТЬ ЗАПИСЬ ↗</i></button></article>`).join("")||'<p class="empty-state">К этому делу пока не привязаны другие записи. Нажми «Связи» на карточке дела, чтобы добавить материалы.</p>'}</div>`:'<p class="empty-state">Сначала создай или выбери расследование.</p>';
}

/* =====================================================
   WAYNE ARCHIVE // LIVE SYSTEMS ADD-ON (MERGED)
   Previously: wayne-live-systems.js
   Kept after the core script to preserve initialization order.
===================================================== */

/* WAYNE ARCHIVE // LIVE GEOINT + DETECTIVE BOARD ENHANCEMENT
   Additive front-end layer. Existing PocketBase collections and records remain intact.
*/
(() => {
  "use strict";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const MAP_IDS = ["gotham-map", "gotham-camera-map"];
  const VIEWBOX = { width: 1200, height: 800 };
  const LAYOUT_PREFIX = "wayne_caseboard_layout_v2:";
  const liveMapState = new WeakMap();
  let boardSaveTimer = null;

  const streetPaths = [
    // Bleake Island: dense industrial and Chinatown street grid.
    "M105 165 L500 245 M100 215 L485 295 M115 270 L465 340 M145 325 L420 385",
    "M165 95 L205 405 M235 85 L270 420 M305 80 L335 420 M375 105 L405 395 M445 135 L470 350",
    "M135 130 L475 360 M120 365 L470 150",
    // Founders Island: broad avenues and a denser downtown core.
    "M700 170 L1055 215 M690 235 L1065 285 M720 310 L1045 355 M760 380 L1015 425",
    "M760 100 L800 455 M845 105 L875 475 M930 115 L950 470 M1010 135 L1030 420",
    "M710 155 L1030 420 M700 400 L1035 155",
    // Miagani Island: curved central roads and neighborhood streets.
    "M450 485 L900 690 M465 560 L865 445 M490 635 L860 520 M535 700 L900 585",
    "M500 430 L560 735 M590 395 L650 770 M690 380 L735 770 M800 405 L825 735 M875 450 L900 675",
    "M460 575 L875 575 M515 470 L850 650"
  ];

  function svgEl(name, attrs = {}) {
    const node = document.createElementNS(SVG_NS, name);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
    return node;
  }

  function ensureViewport(svg) {
    if (!svg || svg.querySelector(":scope > g[data-wa-viewport]")) return svg?.querySelector(":scope > g[data-wa-viewport]");
    const viewport = svgEl("g", {"data-wa-viewport": "true"});
    const children = [...svg.childNodes];
    children.forEach(child => viewport.appendChild(child));
    svg.appendChild(viewport);
    return viewport;
  }

  function addStreetLayer(svg, viewport) {
    if (viewport.querySelector(".wa-atlas-streets")) return;
    const defs = svgEl("defs");
    const clipShapes = [
      "M120 115L360 72L505 155L530 265L470 355L315 430L150 365L92 235Z",
      "M735 95L990 125L1085 270L1045 420L920 505L770 430L675 275Z",
      "M520 430L690 365L845 420L930 570L865 730L690 785L500 710L430 565Z"
    ];
    const clipIds = clipShapes.map((d,index) => {
      const id = `${svg.id}-wa-clip-${index}`;
      const clip = svgEl("clipPath",{id});
      clip.appendChild(svgEl("path",{d}));
      defs.appendChild(clip);
      return id;
    });
    svg.appendChild(defs);
    const layer = svgEl("g", {class: "wa-atlas-streets", "aria-hidden": "true"});
    const blocks = [
      [[175,155],[250,145],[330,190],[190,235],[275,275],[365,300]],
      [[780,175],[870,190],[950,250],[820,300],[930,355]],
      [[550,500],[640,470],[730,520],[800,600],[620,650],[730,690]]
    ];
    for (let island=0; island<3; island++) {
      const group = svgEl("g",{"clip-path":`url(#${clipIds[island]})`});
      streetPaths.slice(island*3,island*3+3).forEach((d,index) => {
        group.appendChild(svgEl("path", {d, class: index === 0 ? "wa-street-major" : "wa-street-minor"}));
      });
      blocks[island].forEach(([x,y],i) => {
        group.appendChild(svgEl("rect", {x,y,width:i%3===0?18:12,height:i%3===0?12:9,rx:1,class:"wa-city-block"}));
      });
      layer.appendChild(group);
    }
    const firstIsland = viewport.querySelector(".atlas-island");
    if (firstIsland) viewport.insertBefore(layer,firstIsland);
    else viewport.appendChild(layer);
  }

  function addMapMarkers(svg, viewport) {
    let layer = viewport.querySelector(".wa-live-location-layer");
    if (!layer) {
      layer = svgEl("g", {class: "wa-live-location-layer"});
      viewport.appendChild(layer);
    }
    layer.replaceChildren();
    let locations = {};
    try {
      if (typeof state !== "undefined" && state.locations && typeof state.locations === "object") locations = state.locations;
    } catch (_) {}
    const rows = Object.values(locations).filter(row =>
      row && Number.isFinite(Number(row.x)) && Number.isFinite(Number(row.y))
    );
    rows.forEach((row, index) => {
      const group = svgEl("g", {
        class: "wa-live-location",
        transform: `translate(${Number(row.x)} ${Number(row.y)})`,
        tabindex: "0",
        role: "button",
        "aria-label": `Метка: ${row.note || row.district || "Локация"}`
      });
      group.appendChild(svgEl("circle", {r: 13, class: "wa-location-pulse"}));
      group.appendChild(svgEl("circle", {r: 5, class: "wa-location-core"}));
      const label = svgEl("text", {x: 17, y: -10});
      label.textContent = String(row.note || row.district || `MARKER ${index + 1}`).slice(0, 34);
      group.appendChild(label);
      group.addEventListener("click", event => {
        event.stopPropagation();
        const title = document.getElementById("district-title");
        const description = document.getElementById("district-description");
        if (title) title.textContent = row.note || row.district || "ПОЛЬЗОВАТЕЛЬСКАЯ МЕТКА";
        if (description) description.textContent = `Автор: ${row.user || "участник"} · ${row.date || "дата не указана"}`;
        const coords = document.getElementById("map-coordinates");
        if (coords) coords.textContent = `COORDINATES ${row.x}, ${row.y}`;
      });
      layer.appendChild(group);
    });
  }

  function applyTransform(svg, stateObj) {
    const viewport = stateObj.viewport;
    viewport.setAttribute("transform",
      `translate(${stateObj.tx} ${stateObj.ty}) translate(600 400) scale(${stateObj.scale}) translate(-600 -400)`
    );
    const zoomLabel = svg.parentElement?.querySelector(".wa-zoom-value");
    if (zoomLabel) zoomLabel.textContent = `${Math.round(stateObj.scale * 100)}%`;
  }

  function svgPoint(svg, clientX, clientY) {
    const point = svg.createSVGPoint();
    point.x = clientX; point.y = clientY;
    return point.matrixTransform(svg.getScreenCTM().inverse());
  }

  function attachMapControls(svg, stateObj) {
    const host = svg.closest(".gotham-map-frame, .camera-map-panel");
    if (!host || host.querySelector(".wa-map-controls")) return;
    const controls = document.createElement("div");
    controls.className = "wa-map-controls";
    controls.innerHTML = `
      <div class="wa-map-zoom">
        <button type="button" data-wa-zoom="out" aria-label="Уменьшить карту">−</button>
        <span class="wa-zoom-value">100%</span>
        <button type="button" data-wa-zoom="in" aria-label="Увеличить карту">+</button>
        <button type="button" data-wa-zoom="reset">СБРОС</button>
      </div>
      <span class="wa-map-live-state"><i></i> GEOINT ${typeof pb !== "undefined" && pb?.authStore?.isValid ? "CONNECTED" : "LOCAL VIEW"}</span>`;
    host.appendChild(controls);
    controls.addEventListener("click", event => {
      const button = event.target.closest("[data-wa-zoom]");
      if (!button) return;
      const action = button.dataset.waZoom;
      if (action === "reset") Object.assign(stateObj, {scale:1,tx:0,ty:0});
      else {
        const next = Math.max(1, Math.min(3.2, stateObj.scale * (action === "in" ? 1.2 : 1/1.2)));
        stateObj.scale = next;
      }
      applyTransform(svg, stateObj);
    });
  }

  function addMapLayerToggles(svg, stateObj) {
    const host = svg.closest(".gotham-map-frame, .camera-map-panel");
    if (!host || host.querySelector(".wa-map-layers")) return;
    const layers = document.createElement("div");
    layers.className = "wa-map-layers";
    layers.innerHTML = `
      <button type="button" class="is-active" data-wa-layer="streets">УЛИЦЫ</button>
      <button type="button" class="is-active" data-wa-layer="locations">МОИ МЕТКИ</button>`;
    host.appendChild(layers);
    layers.addEventListener("click", event => {
      const button = event.target.closest("[data-wa-layer]");
      if (!button) return;
      const key = button.dataset.waLayer;
      const target = key === "streets" ? stateObj.viewport.querySelector(".wa-atlas-streets") : stateObj.viewport.querySelector(".wa-live-location-layer");
      if (target) target.classList.toggle("is-hidden");
      button.classList.toggle("is-active");
    });
  }

  function enhanceMap(svgId) {
    const svg = document.getElementById(svgId);
    if (!svg || liveMapState.has(svg)) return;
    const viewport = ensureViewport(svg);
    if (!viewport) return;
    addStreetLayer(svg, viewport);
    addMapMarkers(svg, viewport);
    const stateObj = {viewport, scale:1, tx:0, ty:0, dragging:false, moved:false, startX:0, startY:0, tx0:0, ty0:0};
    liveMapState.set(svg, stateObj);
    attachMapControls(svg, stateObj);
    addMapLayerToggles(svg, stateObj);
    applyTransform(svg, stateObj);

    svg.addEventListener("wheel", event => {
      event.preventDefault();
      const p = svgPoint(svg, event.clientX, event.clientY);
      const old = stateObj.scale;
      const next = Math.max(1, Math.min(3.2, old * (event.deltaY < 0 ? 1.12 : 1/1.12)));
      const mapX = (p.x - 600 - stateObj.tx) / old + 600;
      const mapY = (p.y - 400 - stateObj.ty) / old + 400;
      stateObj.scale = next;
      stateObj.tx = p.x - 600 - (mapX - 600) * next;
      stateObj.ty = p.y - 400 - (mapY - 400) * next;
      applyTransform(svg, stateObj);
    }, {passive:false});

    svg.addEventListener("pointerdown", event => {
      if (event.button !== 0 || event.target.closest("[data-camera-id], .atlas-poi, .wa-live-location")) return;
      stateObj.dragging = true;
      stateObj.moved = false;
      stateObj.startX = event.clientX; stateObj.startY = event.clientY;
      stateObj.tx0 = stateObj.tx; stateObj.ty0 = stateObj.ty;
      svg.setPointerCapture(event.pointerId);
      svg.classList.add("wa-map-panning");
    });
    svg.addEventListener("pointermove", event => {
      if (!stateObj.dragging) return;
      const dx = (event.clientX - stateObj.startX) * VIEWBOX.width / Math.max(1, svg.getBoundingClientRect().width);
      const dy = (event.clientY - stateObj.startY) * VIEWBOX.height / Math.max(1, svg.getBoundingClientRect().height);
      if (Math.abs(dx) + Math.abs(dy) > 3) stateObj.moved = true;
      stateObj.tx = stateObj.tx0 + dx;
      stateObj.ty = stateObj.ty0 + dy;
      applyTransform(svg, stateObj);
    });
    const finish = () => {
      stateObj.dragging = false;
      svg.classList.remove("wa-map-panning");
      if (stateObj.moved) {
        svg.dataset.waSuppressClick = "1";
        setTimeout(() => delete svg.dataset.waSuppressClick, 80);
      }
    };
    svg.addEventListener("pointerup", finish);
    svg.addEventListener("pointercancel", finish);
    svg.addEventListener("click", event => {
      if (svg.dataset.waSuppressClick === "1") {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    }, true);
  }

  function refreshMapLayers() {
    MAP_IDS.forEach(id => {
      const svg = document.getElementById(id);
      const obj = svg && liveMapState.get(svg);
      if (svg && obj) addMapMarkers(svg, obj.viewport);
    });
  }

  function patchDistrictSelection() {
    const original = window.selectGothamLocation;
    if (typeof original !== "function" || original.__waPatched) return;
    const wrapped = function(id) {
      original(id);
      document.querySelectorAll("#gotham-map .atlas-island, #gotham-camera-map .atlas-island").forEach(node => {
        node.classList.toggle("is-selected", node.dataset.district === id);
      });
      document.querySelectorAll("#gotham-map .atlas-districts [data-district], #gotham-camera-map .atlas-districts [data-district]").forEach(node => {
        node.classList.toggle("is-selected", node.dataset.district === id);
      });
    };
    wrapped.__waPatched = true;
    window.selectGothamLocation = wrapped;
  }

  function defaultBoardPositions(count) {
    const positions = {0:{x:50,y:45}};
    const radius = count > 7 ? 37 : 34;
    for (let i=1;i<count;i++) {
      const angle = (Math.PI * 2 * (i-1) / Math.max(1,count-1)) - Math.PI/2;
      positions[i] = {x:50 + Math.cos(angle)*radius, y:45 + Math.sin(angle)*radius};
    }
    return positions;
  }

  function currentBoardRecords() {
    const select = document.getElementById("case-network-case");
    const caseId = select?.value;
    const record = (typeof state !== "undefined" ? state.investigations : []).find(item => item.id === caseId);
    if (!record) return null;
    const links = (typeof waRecordLinks !== "undefined" ? waRecordLinks : []).filter(link =>
      (link.source_collection === "investigations" && link.source_id === caseId) ||
      (link.target_collection === "investigations" && link.target_id === caseId)
    );
    const nodes = [{key:"investigations",id:record.id,title:record.title || record.id,label:"CASE FILE",core:true}];
    const seen = new Set([`investigations|${record.id}`]);
    links.forEach(link => {
      const isSource = link.source_collection === "investigations" && link.source_id === caseId;
      const key = isSource ? link.target_collection : link.source_collection;
      const id = isSource ? link.target_id : link.source_id;
      const stamp = `${key}|${id}`;
      if (seen.has(stamp)) return;
      seen.add(stamp);
      let title = id;
      try { title = waLinkedRecordTitle(key,id) || id; } catch (_) {}
      let label = key.toUpperCase();
      try { label = WA_LINKABLE[key]?.label || label; } catch (_) {}
      nodes.push({key,id,title,label,relation:link.label || "RELATED MATERIAL"});
    });
    return {caseId,record,nodes};
  }

  function localLayoutKey(caseId) { return LAYOUT_PREFIX + caseId; }
  function loadLocalLayout(caseId) {
    try { return JSON.parse(localStorage.getItem(localLayoutKey(caseId)) || "{}"); } catch (_) { return {}; }
  }
  function saveLocalLayout(caseId, positions) {
    try { localStorage.setItem(localLayoutKey(caseId), JSON.stringify(positions)); } catch (_) {}
  }

  async function loadBoardLayout(caseId) {
    let positions = loadLocalLayout(caseId);
    try {
      if (typeof pb !== "undefined" && pb?.authStore?.isValid) {
        const row = await pb.collection("caseboard_layouts").getFirstListItem(`investigation_id = "${String(caseId).replace(/"/g,"")}"`);
        const cloud = JSON.parse(row.layout_json || "{}");
        if (cloud && typeof cloud === "object") positions = cloud;
      }
    } catch (_) { /* Missing optional collection: local layout remains usable. */ }
    return positions;
  }

  async function persistBoardLayout(caseId, positions) {
    saveLocalLayout(caseId, positions);
    if (typeof pb === "undefined" || !pb?.authStore?.isValid || typeof currentAuthRecord === "undefined" || !currentAuthRecord?.id) return;
    try {
      const collection = pb.collection("caseboard_layouts");
      const filter = `investigation_id = "${String(caseId).replace(/"/g,"")}"`;
      let row = null;
      try { row = await collection.getFirstListItem(filter); } catch (_) {}
      const payload = {
        investigation_id: caseId,
        layout_json: JSON.stringify(positions),
        created_by: currentAuthRecord.id,
        updated_by: currentAuthRecord.id
      };
      if (row) await collection.update(row.id, payload);
      else await collection.create(payload);
    } catch (error) {
      console.info("Detective board layout is local until caseboard_layouts is installed.", error?.message || error);
    }
  }

  function renderDetectiveBoard() {
    const host = document.getElementById("case-network-nodes");
    const select = document.getElementById("case-network-case");
    if (!host || !select) return;
    const data = currentBoardRecords();
    if (!data) return;
    const {caseId,nodes,record} = data;
    const previous = host.dataset.caseId;
    if (previous !== caseId) host.dataset.caseId = caseId;
    const render = positions => {
      if (select.value !== caseId) return;
      const fallback = defaultBoardPositions(nodes.length);
      nodes.forEach((node,index) => { if (!positions[node.id]) positions[node.id] = positions[index] || fallback[index]; });
      host.classList.add("wa-detective-board");
      host.innerHTML = `<div class="wa-board-canvas" aria-label="Интерактивная доска расследования">
        <svg class="wa-board-connections" viewBox="0 0 1000 650" preserveAspectRatio="none" aria-hidden="true"></svg>
        <div class="wa-board-nodes"></div>
        <div class="wa-board-hint">ПЕРЕТАСКИВАЙ КАРТОЧКИ · НАЖМИ ДЛЯ ОТКРЫТИЯ ЗАПИСИ</div>
      </div>`;
      const canvas = host.querySelector(".wa-board-canvas");
      const nodeHost = host.querySelector(".wa-board-nodes");
      nodes.forEach((node,index) => {
        const pos = positions[node.id] || fallback[index];
        const card = document.createElement("button");
        card.type = "button";
        card.className = `wa-board-node${node.core?" is-core":""}`;
        card.dataset.nodeId = node.id;
        card.dataset.nodeKey = node.key;
        card.style.left = `${Math.max(4,Math.min(86,pos.x))}%`;
        card.style.top = `${Math.max(6,Math.min(82,pos.y))}%`;
        card.innerHTML = `<small>${escapeHTML(node.label)}</small><b>${escapeHTML(node.title)}</b>${node.core?'<span>ЦЕНТР РАССЛЕДОВАНИЯ</span>':`<i>${escapeHTML(node.relation || "RELATED")}</i>`}`;
        card.addEventListener("click", event => {
          if (card.dataset.dragged === "1") { delete card.dataset.dragged; return; }
          if (node.core) openLinkedRecord("investigations",node.id);
          else openLinkedRecord(node.key,node.id);
        });
        card.addEventListener("pointerdown", event => {
          if (event.button !== 0) return;
          event.preventDefault();
          const rect = canvas.getBoundingClientRect();
          const startX = event.clientX, startY = event.clientY;
          const left = parseFloat(card.style.left), top = parseFloat(card.style.top);
          card.setPointerCapture(event.pointerId);
          card.classList.add("is-dragging");
          const move = moveEvent => {
            const dx = (moveEvent.clientX-startX)/Math.max(1,rect.width)*100;
            const dy = (moveEvent.clientY-startY)/Math.max(1,rect.height)*100;
            if (Math.abs(dx)+Math.abs(dy)>0.5) card.dataset.dragged = "1";
            const x = Math.max(2,Math.min(88,left+dx)), y = Math.max(3,Math.min(84,top+dy));
            card.style.left = `${x}%`; card.style.top = `${y}%`;
            positions[node.id] = {x,y};
            drawLines();
          };
          const up = () => {
            card.classList.remove("is-dragging");
            card.removeEventListener("pointermove",move);
            card.removeEventListener("pointerup",up);
            card.removeEventListener("pointercancel",up);
            if (card.dataset.dragged === "1") {
              persistBoardLayout(caseId,positions);
              setTimeout(()=>delete card.dataset.dragged,120);
            }
          };
          card.addEventListener("pointermove",move);
          card.addEventListener("pointerup",up);
          card.addEventListener("pointercancel",up);
        });
        nodeHost.appendChild(card);
      });
      function drawLines() {
        const svg = host.querySelector(".wa-board-connections");
        svg.replaceChildren();
        const core = host.querySelector('.wa-board-node.is-core');
        if (!core) return;
        const cr = {x:parseFloat(core.style.left)/100*1000+7,y:parseFloat(core.style.top)/100*650+5};
        host.querySelectorAll(".wa-board-node:not(.is-core)").forEach(card => {
          const x = parseFloat(card.style.left)/100*1000+7, y = parseFloat(card.style.top)/100*650+5;
          svg.appendChild(svgEl("path",{d:`M ${cr.x} ${cr.y} Q ${(cr.x+x)/2} ${(cr.y+y)/2-25} ${x} ${y}`,class:"wa-board-link-line"}));
        });
      }
      drawLines();
    };
    loadBoardLayout(caseId).then(render).catch(()=>render({}));
    const title = document.getElementById("case-network-title");
    if (title) title.textContent = `ДЕЛО: ${record.title || record.id}`;
    const count = document.getElementById("case-network-count");
    if (count) count.textContent = `${nodes.length-1} СВЯЗЕЙ`;
  }

  function refreshAll() {
    MAP_IDS.forEach(enhanceMap);
    patchDistrictSelection();
    refreshMapLayers();
    renderDetectiveBoard();
  }

  document.addEventListener("DOMContentLoaded", () => {
    refreshAll();
    const baseOpenTab = window.openTab;
    if (typeof baseOpenTab === "function" && !baseOpenTab.__waLiveWrapped) {
      const wrappedOpenTab = function(tabName,...args) {
        const result = baseOpenTab.call(this,tabName,...args);
        if (tabName === "map" || tabName === "cameras") setTimeout(refreshMapLayers,0);
        if (tabName === "investigations") setTimeout(renderDetectiveBoard,0);
        return result;
      };
      wrappedOpenTab.__waLiveWrapped = true;
      window.openTab = wrappedOpenTab;
    }
    const baseLoadCloud = window.loadCloudCollections;
    if (typeof baseLoadCloud === "function" && !baseLoadCloud.__waLiveWrapped) {
      const wrappedLoadCloud = async function(...args) {
        const result = await baseLoadCloud.apply(this,args);
        refreshAll();
        return result;
      };
      wrappedLoadCloud.__waLiveWrapped = true;
      window.loadCloudCollections = wrappedLoadCloud;
    }
    const baseLoadExpansion = window.loadExpansionCollections;
    if (typeof baseLoadExpansion === "function" && !baseLoadExpansion.__waLiveWrapped) {
      const wrappedLoadExpansion = async function(...args) {
        const result = await baseLoadExpansion.apply(this,args);
        refreshAll();
        return result;
      };
      wrappedLoadExpansion.__waLiveWrapped = true;
      window.loadExpansionCollections = wrappedLoadExpansion;
    }
    const baseRenderCaseNetwork = window.renderCaseNetwork;
    if (typeof baseRenderCaseNetwork === "function" && !baseRenderCaseNetwork.__waBoardWrapped) {
      const wrappedRender = function(...args) {
        const result = baseRenderCaseNetwork.apply(this,args);
        const panel = document.getElementById("case-network-panel");
        if (panel && !panel.hidden) setTimeout(renderDetectiveBoard,0);
        return result;
      };
      wrappedRender.__waBoardWrapped = true;
      window.renderCaseNetwork = wrappedRender;
    }
    document.getElementById("case-network-case")?.addEventListener("change",renderDetectiveBoard);
    document.getElementById("case-network-toggle")?.addEventListener("click",()=>setTimeout(renderDetectiveBoard,0));
    document.getElementById("record-links-refresh")?.addEventListener("click",()=>setTimeout(renderDetectiveBoard,500));
    document.getElementById("map")?.addEventListener("click",()=>setTimeout(refreshMapLayers,100));
    document.getElementById("cameras")?.addEventListener("click",()=>setTimeout(refreshMapLayers,100));
    window.addEventListener("wayne:cloud-data-updated",refreshAll);
  });
  // Expose a harmless refresh hook for existing UI code and diagnostics.
  window.refreshWayneLiveSystems = refreshAll;
})();


/* WAYNE ARCHIVE // MULTI-BOARD DETECTIVE MODE */
(function(){
 "use strict";
 const C="detective_boards", M="detective_board_media";
 let boards=[],active=null,items=[],connections=[],media=[],library=[],timer=null,loading=false,connectMode=false,connectFrom=null,dragLine=null,localMode=false,boardZoom=1,boardPanX=0,boardPanY=0;
 const LOCAL_KEY="wayne_detective_local_boards_v1";
 function readLocalBoards(){try{return JSON.parse(localStorage.getItem(LOCAL_KEY)||"[]");}catch(_){return [];}}
 function writeLocalBoards(){try{localStorage.setItem(LOCAL_KEY,JSON.stringify(boards.filter(b=>b.local)));}catch(e){status("ЛОКАЛЬНОЕ СОХРАНЕНИЕ НЕ УДАЛОСЬ",true);}}
 function currentLocal(){return !!boards.find(b=>b.id===active)?.local;}
 function persistLocal(){const b=boards.find(x=>x.id===active);if(!b)return;b.items_json=JSON.stringify(items);b.connections_json=JSON.stringify(connections);b.updated=new Date().toISOString();writeLocalBoards();status("СОХРАНЕНО В ЭТОМ БРАУЗЕРЕ · POCKETBASE НЕ ПОДКЛЮЧЁН");}
 const $=id=>document.getElementById(id), esc=v=>typeof escapeHTML==="function"?escapeHTML(String(v??"")):String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const key=x=>`${x.key}|${x.id}`;
 function status(s,bad=false){const e=$("detective-sync-state");if(e){e.textContent=s;e.style.color=bad?"#ff8b91":"#63d6eb";}}
 function userId(){return window.currentAuthRecord?.id||pb?.authStore?.model?.id||"";}
 function parse(v){try{let x=typeof v==="string"?JSON.parse(v):v;return Array.isArray(x)?x.map((v,i)=>({...v,type:v.type||"record",uid:v.uid||((v.key&&v.id)?"rec-"+v.key+"|"+v.id:"legacy-"+i)})):[];}catch(_){return [];}}
 function recordSummary(r){if(!r||typeof r!=="object")return "";const keys=["summary","description","essence","content","details","body","text","notes","purpose","objective","brief","report","comment"];for(const k of keys){const v=r[k];if(typeof v==="string"&&v.trim().length>20)return v.trim();}const parts=Object.entries(r).filter(([k,v])=>!["id","created","updated","collectionId","collectionName","expand","user","created_by","updated_by"].includes(k)&&typeof v==="string"&&v.trim().length>35).map(([k,v])=>`${k}: ${v.trim()}`);return parts[0]||"";}
 function lib(){try{return typeof waGetLinkableItems==="function"?waGetLinkableItems().filter(x=>x?.key&&x?.id&&x?.record).map(x=>({type:"record",key:String(x.key),id:String(x.id),title:String(x.title||"Без названия"),label:String(x.label||x.key),summary:recordSummary(x.record)})):[];}catch(e){console.warn(e);return [];}}
 async function loadBoards(){if(!pb?.authStore?.isValid){status("ТРЕБУЕТСЯ ВХОД В СИСТЕМУ",true);return;}try{boards=await pb.collection(C).getFullList({sort:"created"});if(!boards.length){const uid=userId();const b=await pb.collection(C).create({board_key:"board-"+Date.now(),board_name:"Основная доска",items_json:"[]",connections_json:"[]",created_by:uid,updated_by:uid});boards=[b];}if(!active||!boards.some(b=>b.id===active))active=boards[0].id;renderBoardPicker();await loadBoard(active);}catch(e){console.error("Detective boards",e);localMode=true;const saved=readLocalBoards();boards=saved.length?saved:[{id:"local-main",board_key:"local-main",board_name:"Локальная доска",items_json:JSON.stringify(items),connections_json:JSON.stringify(connections),local:true}];if(!active||!boards.some(b=>b.id===active))active=boards[0].id;renderBoardPicker();await loadBoard(active);status(`ОШИБКА POCKETBASE: ${e?.response?.message||e?.message||"неизвестная ошибка"} · ЛОКАЛЬНЫЙ РЕЖИМ`,true);}}
 async function loadBoard(id){const b=boards.find(x=>x.id===id);if(!b)return;if(b.local){active=id;items=parse(b.items_json);connections=parse(b.connections_json);media=[];$("detective-current-board-name").textContent=b.board_name||"ЛОКАЛЬНАЯ ДОСКА";loading=false;renderBoard();status("ЛОКАЛЬНАЯ ДОСКА · НЕТ СИНХРОНИЗАЦИИ");return;}loading=true;try{const fresh=await pb.collection(C).getOne(id);active=id;items=parse(fresh.items_json);connections=parse(fresh.connections_json);$("detective-current-board-name").textContent=fresh.board_name||"РАБОЧЕЕ ПОЛЕ";try{media=await pb.collection(M).getFullList({filter:`board="${id}"`,sort:"created"});}catch(_){media=[];}status("ДОСКА СИНХРОНИЗИРОВАНА");}catch(e){status("ОШИБКА ЗАГРУЗКИ ДОСКИ",true);console.error(e);}finally{loading=false;renderBoard();}}
 function renderBoardPicker(){const s=$("detective-board-select");if(!s)return;s.innerHTML=boards.map(b=>`<option value="${esc(b.id)}" ${b.id===active?"selected":""}>${esc(b.board_name||"Без названия")}</option>`).join("");}
 async function save(){if(loading||!active)return;if(currentLocal()){persistLocal();return;}if(!pb?.authStore?.isValid){persistLocal();return;}status("СОХРАНЕНИЕ…");try{await pb.collection(C).update(active,{items_json:JSON.stringify(items),connections_json:JSON.stringify(connections),updated_by:userId()});status("СОХРАНЕНО · ОБЩАЯ ДОСКА");}catch(e){status("ОШИБКА СОХРАНЕНИЯ · ПРОВЕРЬ POCKETBASE",true);console.error(e);}}
 function queue(){clearTimeout(timer);timer=setTimeout(save,450);}
 function refreshLibrary(){library=lib();const sel=$("detective-library-category"),old=sel?.value||"";if(sel){const cats=[...new Map(library.map(x=>[x.key,x.label]))];sel.innerHTML='<option value="">ВСЕ РАЗДЕЛЫ</option>'+cats.map(([k,v])=>`<option value="${esc(k)}">${esc(v)}</option>`).join("");if(cats.some(x=>x[0]===old))sel.value=old;}renderLibrary();}
 window.WARefreshDetectiveLibrary=refreshLibrary;
 function renderLibrary(){const host=$("detective-library-list");if(!host)return;const q=($("detective-library-search")?.value||"").toLocaleLowerCase("ru"),cat=$("detective-library-category")?.value||"",added=new Set(items.filter(x=>x.type==="record").map(key));const rows=library.filter(x=>(!cat||x.key===cat)&&(!q||`${x.title} ${x.label} ${x.id}`.toLocaleLowerCase("ru").includes(q)));host.innerHTML=rows.map(x=>{const done=added.has(key(x));return `<label class="wa-detective-library-item${done?" is-added":""}"><input type="checkbox" value="${esc(key(x))}" ${done?"disabled":""}><span><small>${esc(x.label)}</small><b>${esc(x.title)}</b><i>${done?"УЖЕ НА ДОСКЕ":esc(x.id)}</i></span></label>`;}).join("")||'<p class="empty-state">Записи не найдены.</p>';}
 function openCanvasStickerComposer(){
  const board=$("detective-global-board");if(!board)return;
  board.querySelector(".wa-canvas-sticker-composer")?.remove();
  const panel=document.createElement("div");panel.className="wa-canvas-sticker-composer";
  panel.innerHTML='<header><b>НОВЫЙ СТИКЕР</b><button type="button" class="wa-composer-close">×</button></header><textarea maxlength="3000" placeholder="Напиши заметку, гипотезу или наблюдение…"></textarea><label>＋ ДОБАВИТЬ ФОТО<input type="file" accept="image/png,image/jpeg,image/webp,image/gif"></label><button type="button" class="primary-button wa-composer-create">СОЗДАТЬ НА ДОСКЕ</button>';
  board.appendChild(panel);
  panel.querySelector(".wa-composer-close").addEventListener("click",()=>panel.remove());
  panel.querySelector(".wa-composer-create").addEventListener("click",async()=>{
    const text=panel.querySelector("textarea").value.trim(),file=panel.querySelector('input[type="file"]').files[0];
    if(!text&&!file){status("ДОБАВЬ ТЕКСТ ИЛИ ФОТО",true);return;}
    if(!active){localMode=true;boards=[{id:"local-main",board_key:"local-main",board_name:"Локальная доска",items_json:"[]",connections_json:"[]",local:true}];active=boards[0].id;renderBoardPicker();}
    let mediaId=null,imageData=null;
    if(file){
      if(!currentLocal()&&pb?.authStore?.isValid){
        try{const rec=await pb.collection(M).create({board:active,caption:text,image:file,created_by:userId()});mediaId=rec.id;media.push(rec);}
        catch(e){status("НЕ УДАЛОСЬ ЗАГРУЗИТЬ ФОТО В POCKETBASE · СОХРАНЯЮ ЛОКАЛЬНО",true);console.warn(e);imageData=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});}
      }else{
        imageData=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
      }
    }
    items.push({type:"sticker",uid:"sticker-"+Date.now(),text,mediaId,imageData,position:{x:22+(items.length%3)*23,y:16+(Math.floor(items.length/3)%3)*22}});
    panel.remove();renderBoard();queue();
  });
 }
 function addSelected(){const host=$("detective-library-list"),chosen=[...host.querySelectorAll('input:checked')].map(x=>x.value),known=new Set(items.filter(x=>x.type==="record").map(key));chosen.forEach(k=>{const x=library.find(y=>key(y)===k);if(x&&!known.has(k))items.push({...x,uid:"rec-"+k,position:{x:18+(items.length%3)*30,y:15+Math.floor(items.length/3)*25}});});renderBoard();queue();}
 function makeCard(item,index){
  const card=document.createElement("article");
  card.className="wa-detective-global-card"+(item.type==="sticker"?" is-sticker":"");
  const pos=item.position||{x:12+(index%3)*30,y:12+Math.floor(index/3)*26};
  card.style.left=`${pos.x}%`;
  card.style.top=`${pos.y}%`;
  card.dataset.uid=item.uid;
  const remove=document.createElement("button");
  remove.type="button";remove.className="wa-card-remove";remove.title=item.type==="sticker"?"Удалить стикер":"Убрать с доски";remove.textContent="×";
  if(item.type==="sticker"){
    card.classList.add("wa-sticker-window");
    const bar=document.createElement("header");bar.className="wa-sticker-titlebar";
    const title=document.createElement("b");title.textContent="СТИКЕР / ЗАМЕТКА";
    const pin=document.createElement("span");pin.textContent="WAYNE ARCHIVE";
    bar.append(title,pin,remove);card.appendChild(bar);
    const m=media.find(x=>x.id===item.mediaId);
    if(item.imageData||m?.image&&pb?.files?.getURL){const image=document.createElement("img");image.className="wa-sticker-image";image.src=item.imageData||(pb.files.getURL(m,m.image));image.alt="Изображение в заметке";card.appendChild(image);}
    if(item.text){const body=document.createElement("p");body.className="wa-sticker-body";body.textContent=item.text;card.appendChild(body);}
    if(!item.text&&!m) {const body=document.createElement("p");body.className="wa-sticker-body";body.textContent="Пустая заметка";card.appendChild(body);}
  }else{
    card.appendChild(remove);
    const category=document.createElement("small");category.textContent=item.label||item.key||"АРХИВ";
    const title=document.createElement("b");title.textContent=item.title||item.id||"Без названия";
    const id=document.createElement("i");id.textContent=item.id||"";
    const action=document.createElement("span");action.textContent="ОТКРЫТЬ ОРИГИНАЛ ↗";
    card.append(category,title,id,action);
  }
  const port=document.createElement("button");
  port.type="button";port.className="wa-card-port";port.title="Потяни линию к другой карточке";port.setAttribute("aria-label","Начать соединение");
  port.textContent="＋";
  port.addEventListener("pointerdown",e=>{
    e.preventDefault();e.stopPropagation();
    const board=$("detective-global-board"),rect=board.getBoundingClientRect();
    const ghost=document.createElementNS("http://www.w3.org/2000/svg","path");
    const svg=board.querySelector("svg");svg.appendChild(ghost);ghost.setAttribute("class","wa-detective-ghost-line");
    const start=card.getBoundingClientRect(),sx=(start.left+start.width/2-rect.left-boardPanX)/boardZoom,sy=(start.top+start.height/2-rect.top-boardPanY)/boardZoom;
    const move=ev=>{const x=(ev.clientX-rect.left-boardPanX)/boardZoom,y=(ev.clientY-rect.top-boardPanY)/boardZoom;ghost.setAttribute("d",`M${sx},${sy} L${x},${y}`);};
    const up=ev=>{
      document.removeEventListener("pointermove",move);document.removeEventListener("pointerup",up);
      ghost.remove();
      const target=document.elementFromPoint(ev.clientX,ev.clientY)?.closest(".wa-detective-global-card");
      const targetId=target?.dataset?.uid;
      if(targetId&&targetId!==item.uid&&!connections.some(c=>c.a===item.uid&&c.b===targetId||c.b===item.uid&&c.a===targetId)){
        connections.push({id:"line-"+Date.now()+"-"+Math.random().toString(36).slice(2,6),a:item.uid,b:targetId});
        renderBoard();queue();
      }
    };
    document.addEventListener("pointermove",move);document.addEventListener("pointerup",up);
  });
  card.appendChild(port);
  card.addEventListener("click",e=>{
    if(e.target.closest(".wa-card-remove")){
      e.stopPropagation();items=items.filter(x=>x.uid!==item.uid);
      connections=connections.filter(c=>c.a!==item.uid&&c.b!==item.uid);
      renderBoard();queue();
    }
  });
  card.addEventListener("dblclick",e=>{
    if(e.target.closest("button")||item.type!=="record")return;
    e.preventDefault();
    card.classList.toggle("is-expanded");
    const body=card.querySelector(".wa-record-summary");
    if(body)body.remove();
    else{const summary=document.createElement("p");summary.className="wa-record-summary";summary.textContent=item.summary||"Краткое описание в этой записи не найдено.";card.appendChild(summary);}
  });
  card.addEventListener("pointerdown",e=>{
    if(e.target.closest("button"))return;
    const board=$("detective-global-board"),rect=board.getBoundingClientRect(),sx=e.clientX,sy=e.clientY,l=pos.x,t=pos.y;
    card.setPointerCapture(e.pointerId);
    const move=ev=>{
      const x=l+(ev.clientX-sx)/Math.max(1,rect.width)/boardZoom*100;
      const y=t+(ev.clientY-sy)/Math.max(1,rect.height)/boardZoom*100;
      card.style.left=x+"%";card.style.top=y+"%";item.position={x,y};drawLines();
    };
    const up=()=>{card.removeEventListener("pointermove",move);card.removeEventListener("pointerup",up);card.removeEventListener("pointercancel",up);queue();};
    card.addEventListener("pointermove",move);card.addEventListener("pointerup",up);card.addEventListener("pointercancel",up);
  });
  return card;
 }
 function drawLines(){
  const host=$("detective-global-board"),svg=host?.querySelector("svg");if(!svg)return;
  const r=host.getBoundingClientRect();svg.setAttribute("viewBox",`0 0 ${r.width} ${r.height}`);svg.replaceChildren();
  const point=(uid,side)=>{
    const card=host.querySelector(`[data-uid="${CSS.escape(uid)}"]`);if(!card)return null;
    const cr=card.getBoundingClientRect();
    return {x:(cr.left+cr.width/2-r.left-boardPanX)/boardZoom,y:(cr.top+cr.height/2-r.top-boardPanY)/boardZoom};
  };
  connections.forEach((c,index)=>{
    const a=point(c.a),b=point(c.b);if(!a||!b)return;
    const ax=c.ax!=null?c.ax/100*r.width:a.x, ay=c.ay!=null?c.ay/100*r.height:a.y;
    const bx=c.bx!=null?c.bx/100*r.width:b.x, by=c.by!=null?c.by/100*r.height:b.y;
    const line=document.createElementNS("http://www.w3.org/2000/svg","path");
    line.setAttribute("d",`M${ax},${ay} L${bx},${by}`);line.setAttribute("class","wa-detective-global-line");svg.appendChild(line);
    [["a",ax,ay],["b",bx,by]].forEach(([end,x,y])=>{
      const handle=document.createElementNS("http://www.w3.org/2000/svg","circle");
      handle.setAttribute("cx",x);handle.setAttribute("cy",y);handle.setAttribute("r","7");
      handle.setAttribute("class","wa-line-endpoint");handle.setAttribute("tabindex","0");
      handle.addEventListener("pointerdown",e=>{
        e.preventDefault();e.stopPropagation();handle.setPointerCapture(e.pointerId);
        const move=ev=>{const nr=host.getBoundingClientRect(),nx=Math.max(0,Math.min(100,(ev.clientX-nr.left-boardPanX)/nr.width*100)),ny=Math.max(0,Math.min(100,(ev.clientY-nr.top-boardPanY)/nr.height*100));c[end+"x"]=nx/boardZoom;c[end+"y"]=ny/boardZoom;drawLines();};
        const up=()=>{handle.removeEventListener("pointermove",move);handle.removeEventListener("pointerup",up);handle.removeEventListener("pointercancel",up);queue();};
        handle.addEventListener("pointermove",move);handle.addEventListener("pointerup",up);handle.addEventListener("pointercancel",up);
      });
      svg.appendChild(handle);
    });
  });
 }
 function renderBoard(){const host=$("detective-global-board");if(!host)return;$("detective-board-count").textContent=`${items.length} ЭЛЕМЕНТОВ`;host.innerHTML='<div class="wa-detective-zoom-layer"><svg class="wa-detective-global-lines" aria-hidden="true"></svg><div class="wa-detective-global-nodes"></div></div>';const layer=host.querySelector(".wa-detective-zoom-layer"),nodes=host.querySelector(".wa-detective-global-nodes");layer.style.transformOrigin="0 0";layer.style.transform=`translate(${boardPanX}px,${boardPanY}px) scale(${boardZoom})`;if(!items.length){nodes.innerHTML='<div class="wa-detective-empty"><span>⌘</span><b>ДОСКА ПОКА ПУСТА</b><p>Добавь записи из библиотеки или создай стикер.</p></div>';drawLines();renderLibrary();return;}items.forEach((it,i)=>nodes.appendChild(makeCard(it,i)));drawLines();renderLibrary();}
 async function addSticker(){const text=$("detective-sticker-text").value.trim(),file=$("detective-sticker-image").files[0];if(!text&&!file){status("ДОБАВЬ ТЕКСТ ИЛИ ФОТО",true);return;}if(!active)return;let mediaId=null;if(file){try{const rec=await pb.collection(M).create({board:active,caption:text,image:file,created_by:userId()});mediaId=rec.id;media.push(rec);}catch(e){status("НЕ УДАЛОСЬ ЗАГРУЗИТЬ ФОТО · ПРОВЕРЬ КОЛЛЕКЦИЮ ВЛОЖЕНИЙ",true);console.error(e);return;}}items.push({type:"sticker",uid:"sticker-"+Date.now(),text,mediaId,position:{x:22+(items.length%3)*25,y:18+Math.floor(items.length/3)*24}});$("detective-sticker-text").value="";$("detective-sticker-image").value="";renderBoard();queue();}
 async function newBoard(){const name=prompt("Название новой доски расследования:",`Расследование ${boards.length+1}`);if(!name?.trim())return;if(localMode||!pb?.authStore?.isValid){const b={id:"local-"+Date.now(),board_key:"local-"+Date.now(),board_name:name.trim().slice(0,100),items_json:"[]",connections_json:"[]",local:true};boards.push(b);active=b.id;writeLocalBoards();renderBoardPicker();await loadBoard(active);return;}try{const b=await pb.collection(C).create({board_key:"board-"+Date.now()+"-"+Math.random().toString(36).slice(2,7),board_name:name.trim().slice(0,100),items_json:"[]",connections_json:"[]",created_by:userId(),updated_by:userId()});boards.push(b);active=b.id;renderBoardPicker();await loadBoard(active);}catch(e){status("НЕ УДАЛОСЬ СОЗДАТЬ ДОСКУ · ПРОВЕРЬ ПРАВА POCKETBASE",true);console.error(e);}}
 async function init(){if(!$("detective-mode"))return;
  const tools=$("detective-connect-mode")?.parentElement;
  if(tools&&!$("detective-zoom-controls")){const z=document.createElement("div");z.id="detective-zoom-controls";z.className="wa-detective-zoom-controls";z.innerHTML='<button type="button" data-zoom="out" aria-label="Отдалить">−</button><span id="detective-zoom-value">100%</span><button type="button" data-zoom="in" aria-label="Приблизить">＋</button><button type="button" data-zoom="reset">СБРОС</button>';tools.appendChild(z);z.addEventListener("click",e=>{const b=e.target.closest("button[data-zoom]");if(!b)return;const act=b.dataset.zoom;if(act==="in")boardZoom=Math.min(2.2,+(boardZoom+.1).toFixed(2));else if(act==="out")boardZoom=Math.max(.5,+(boardZoom-.1).toFixed(2));else boardZoom=1;const layer=$("detective-global-board")?.querySelector(".wa-detective-zoom-layer");if(layer)layer.style.transformOrigin="0 0";layer.style.transform=`translate(${boardPanX}px,${boardPanY}px) scale(${boardZoom})`;const v=$("detective-zoom-value");if(v)v.textContent=`${Math.round(boardZoom*100)}%`;drawLines();});}
  if(tools&&!$("detective-canvas-add-sticker")){const b=document.createElement("button");b.type="button";b.id="detective-canvas-add-sticker";b.className="text-action";b.textContent="＋ СТИКЕР";b.addEventListener("click",openCanvasStickerComposer);tools.prepend(b);}
const canvas=$("detective-global-board");
 if(canvas&&!canvas.dataset.panBound){canvas.dataset.panBound="1";canvas.addEventListener("pointerdown",e=>{if(e.target.closest(".wa-detective-global-card,.wa-canvas-sticker-composer,button"))return;if(e.button!==0&&e.button!==1)return;e.preventDefault();const sx=e.clientX,sy=e.clientY,px=boardPanX,py=boardPanY;canvas.classList.add("is-panning");canvas.setPointerCapture(e.pointerId);const move=ev=>{boardPanX=px+(ev.clientX-sx);boardPanY=py+(ev.clientY-sy);const layer=canvas.querySelector(".wa-detective-zoom-layer");if(layer)layer.style.transform=`translate(${boardPanX}px,${boardPanY}px) scale(${boardZoom})`;};const up=()=>{canvas.classList.remove("is-panning");canvas.removeEventListener("pointermove",move);canvas.removeEventListener("pointerup",up);canvas.removeEventListener("pointercancel",up);drawLines();};canvas.addEventListener("pointermove",move);canvas.addEventListener("pointerup",up);canvas.addEventListener("pointercancel",up);});}
 $("detective-global-board")?.addEventListener("wheel",e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();boardZoom=Math.max(.5,Math.min(2.2,+(boardZoom+(e.deltaY<0?.08:-.08)).toFixed(2)));const layer=$("detective-global-board")?.querySelector(".wa-detective-zoom-layer");if(layer)layer.style.transformOrigin="0 0";layer.style.transform=`translate(${boardPanX}px,${boardPanY}px) scale(${boardZoom})`;const v=$("detective-zoom-value");if(v)v.textContent=`${Math.round(boardZoom*100)}%`;drawLines();},{passive:false});
$("detective-library-search")?.addEventListener("input",renderLibrary);$("detective-library-category")?.addEventListener("change",renderLibrary);$("detective-add-selected")?.addEventListener("click",addSelected);$("detective-add-sticker")?.addEventListener("click",addSticker);$("detective-new-board")?.addEventListener("click",newBoard);$("detective-board-select")?.addEventListener("change",e=>loadBoard(e.target.value));$("detective-connect-mode")?.addEventListener("click",()=>{connectMode=!connectMode;connectFrom=null;$("detective-connect-mode").classList.toggle("active",connectMode);$("detective-connect-hint").hidden=!connectMode;$("detective-connect-hint").textContent="Потяни значок ＋ на карточке к другой карточке, чтобы провести нить.";});$("detective-clear-board")?.addEventListener("click",()=>{if(!confirm("Очистить только текущую доску? Другие доски и исходные записи останутся."))return;items=[];connections=[];renderBoard();queue();});document.addEventListener("click",e=>{if(e.target.closest('.nav-button[data-tab="detective-mode"]'))setTimeout(()=>{refreshLibrary();loadBoards();},180);});try{pb.collection(C).subscribe("*",ev=>{if(ev.record?.id===active&&ev.record.updated_by!==userId()){items=parse(ev.record.items_json);connections=parse(ev.record.connections_json);renderBoard();status("ДОСКА ОБНОВЛЕНА КОМАНДОЙ");}});}catch(e){console.warn(e);}refreshLibrary();await loadBoards();}
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();window.refreshWayneDetectiveMode=()=>{refreshLibrary();loadBoards();};
})();


/* ==========================================================
   WAYNE ARCHIVE // GOTHAM ATLAS DATABASE
   Shared markers and routes are stored only in PocketBase.
   Required collection: gotham_map_items (see README).
========================================================== */
(() => {
  const COLLECTION = "gotham_map_items";
  const MAP_IDS = ["gotham-map", "gotham-camera-map"];
  let records = [];
  let mode = "browse";
  let draftPoint = null;
  let routePoints = [];
  let editingId = null;
  let subscriptionReady = false;
  const $g = id => document.getElementById(id);
  const escG = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const validPoint = p => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y));
  const getMap = id => $g(id);
  const setStatus = (text, bad=false) => {
    const a=$g("wa-map-sync-status"),b=$g("wa-camera-db-status");
    if(a){a.textContent=text;a.style.borderColor=bad?"#b65b68":"#3c9fb4";}
    if(b)b.textContent=text;
  };
  function overlay(svg){
    if(!svg)return null;
    let layer=svg.querySelector(":scope > .wa-live-map-layer");
    if(!layer){layer=document.createElementNS("http://www.w3.org/2000/svg","g");layer.setAttribute("class","wa-live-map-layer");svg.appendChild(layer);}
    return layer;
  }
  function draw(){
    MAP_IDS.forEach(id=>{
      const svg=getMap(id); if(!svg)return;
      const layer=overlay(svg); layer.replaceChildren();
      const yScale=id==="gotham-map"?(1000/986):1;
      records.filter(r=>r.kind==="route" && Array.isArray(r.points)).forEach(r=>{
        if(r.points.length<2)return;
        const path=document.createElementNS("http://www.w3.org/2000/svg","polyline");
        path.setAttribute("points",r.points.filter(validPoint).map(p=>`${p.x},${Number(p.y)*yScale}`).join(" "));
        path.setAttribute("class","wa-live-map-route"); layer.appendChild(path);
      });
      records.filter(r=>r.kind!=="route" && validPoint(r)).forEach(r=>{
        const g=document.createElementNS("http://www.w3.org/2000/svg","g");
        g.setAttribute("class","wa-live-map-item"+(r.id===editingId?" is-active":""));
        g.setAttribute("transform",`translate(${Number(r.x)} ${Number(r.y)*yScale})`);
        g.setAttribute("tabindex","0");g.setAttribute("role","button");
        g.setAttribute("aria-label",r.title||"Метка Готэма");
        const c=document.createElementNS("http://www.w3.org/2000/svg","circle");
        c.setAttribute("r","8");c.setAttribute("fill",r.color||"#43d9f5");
        const t=document.createElementNS("http://www.w3.org/2000/svg","text");
        t.setAttribute("x","12");t.setAttribute("y","4");t.textContent=(r.title||"Метка").slice(0,22);
        g.append(c,t);
        g.addEventListener("click",e=>{e.stopPropagation();openRecord(r);});
        g.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();openRecord(r);}});
        layer.appendChild(g);
      });
    });
    renderList();
  }
  function renderList(){
    const host=$g("wa-map-record-list");if(!host)return;
    const items=[...records].filter(r=>r.title!=="__GOTHAM_EDITOR_STATE__").sort((a,b)=>String(b.updated||b.created||"").localeCompare(String(a.updated||a.created||"")));
    host.innerHTML=items.length?items.map(r=>`<div class="wa-atlas-record"><div><b>${escG(r.title|| (r.kind==="route"?"Маршрут":"Без названия"))}</b><small>${r.kind==="route"?"МАРШРУТ":escG(r.category||"ОБЪЕКТ")} · ${escG(r.createdByName||"WAYNE ARCHIVE")}</small></div><div><button type="button" data-wa-open="${escG(r.id)}">ОТКРЫТЬ</button><button type="button" class="wa-map-delete" data-wa-delete="${escG(r.id)}">УДАЛИТЬ</button></div></div>`).join(""):'<p class="map-hint">Общих меток и маршрутов пока нет.</p>';
    host.querySelectorAll("[data-wa-open]").forEach(b=>b.addEventListener("click",()=>{const r=records.find(x=>x.id===b.dataset.waOpen);if(r)openRecord(r);}));
  }
  function openRecord(r){
    if(r.kind==="route"){setStatus(`МАРШРУТ: ${r.title} · ${Array.isArray(r.points)?r.points.length:0} ТОЧЕК`);return;}
    editingId=r.id;draftPoint={x:Number(r.x),y:Number(r.y)};draw();
    $g("district-title").textContent=r.title||"ОБЪЕКТ ГОТЭМА";
    $g("district-description").textContent=r.description||"Описание не добавлено.";
    $g("district-sector").textContent=r.category||"ОБЪЕКТ";
    $g("district-threat").textContent="НЕ ОЦЕНЁН";
    $g("district-status").textContent="ОБЩАЯ БАЗА";
    setStatus("ОТКРЫТА МЕТКА: "+(r.title||"ОБЪЕКТ"));
    if($g("wa-map-title"))$g("wa-map-title").value=r.title||"";
    if($g("wa-map-description"))$g("wa-map-description").value=r.description||"";
    if($g("wa-map-category"))$g("wa-map-category").value=r.category||"Объект";
    $g("wa-map-save").disabled=false;$g("wa-map-save").textContent="СОХРАНИТЬ ИЗМЕНЕНИЯ В POCKETBASE";
  }
  function setMode(next){
    mode=next;
    if(next==="add")editingId=null;
    document.querySelectorAll("[data-wa-map-mode]").forEach(b=>b.classList.toggle("active",b.dataset.waMapMode===mode));
    const status=$g("wa-map-mode-status");
    if(status)status.textContent=mode==="browse"?"РЕЖИМ ОБЗОРА · выберите метку":mode==="add"?"РЕЖИМ МЕТКИ · нажмите на карту":"РЕЖИМ МАРШРУТА · добавляйте точки на карту";
    if(mode!=="add"){draftPoint=null;$g("wa-map-save").disabled=true;$g("wa-map-save").textContent="СОХРАНИТЬ В POCKETBASE";}
    if(mode!=="route")routePoints=[];
  }
  function eventPoint(svg,event){
    const p=svg.createSVGPoint();p.x=event.clientX;p.y=event.clientY;
    const q=p.matrixTransform(svg.getScreenCTM().inverse());
    return {x:Math.round(q.x),y:Math.round(q.y*(svg.id==="gotham-map"?986/1000:1))};
  }
  async function saveRecord(data,id){
    if(!window.pb?.authStore?.isValid)throw new Error("Сначала войдите в WAYNE ARCHIVE.");
    const payload={...data,updatedBy:currentAuthRecord?.id||"",updatedByName:currentUser||"WAYNE ARCHIVE"};
    if(id)return await pb.collection(COLLECTION).update(id,payload);
    payload.createdBy=currentAuthRecord?.id||"";
    payload.createdByName=currentUser||"WAYNE ARCHIVE";
    return await pb.collection(COLLECTION).create(payload);
  }
  async function loadRecords(){
    if(!pb?.authStore?.isValid){setStatus("ОЖИДАНИЕ АВТОРИЗАЦИИ POCKETBASE");return;}
    try{
      records=await pb.collection(COLLECTION).getFullList({sort:"-updated"});
      draw();setStatus(`POCKETBASE ONLINE · ${records.length} ЗАПИСЕЙ`);
      if(!subscriptionReady){
        await migrateLegacyBrowserData();
        subscriptionReady=true;
        await pb.collection(COLLECTION).subscribe("*",e=>{
          if(e.action==="delete")records=records.filter(r=>r.id!==e.record.id);
          else{const i=records.findIndex(r=>r.id===e.record.id);if(i<0)records.unshift(e.record);else records[i]=e.record;}
          draw();setStatus(`POCKETBASE LIVE · ${records.length} ЗАПИСЕЙ`);
        });
      }
    }catch(error){console.error("Gotham map PocketBase:",error);setStatus("ОШИБКА POCKETBASE · ПРОВЕРЬТЕ КОЛЛЕКЦИЮ",true);}
  }

  async function migrateLegacyBrowserData(){
    const markerKey="gotham-atlas-marks-v4", routeKey="gotham-atlas-route-v4", namedKey="gotham-saved-routes-v1";
    let legacyMarkers=[],legacyRoute=[],legacyNamed=[];
    try{legacyMarkers=JSON.parse(localStorage.getItem(markerKey)||"[]");}catch(_){}
    try{legacyRoute=JSON.parse(localStorage.getItem(routeKey)||"[]");}catch(_){}
    try{legacyNamed=JSON.parse(localStorage.getItem(namedKey)||"[]");}catch(_){}
    if(!legacyMarkers.length&&!legacyRoute.length&&!legacyNamed.length)return;
    try{
      const factorX=1200/1376,factorY=986/1100;
      const batch=[];
      legacyMarkers.forEach(m=>batch.push({kind:"marker",title:String(m.name||"Перенесённая метка"),category:String(m.cat||"Заметка"),description:String(m.description||""),x:Number(m.x)*factorX,y:Number(m.y)*factorY,color:m.color||"#42d9f5"}));
      if(legacyRoute.length>1)batch.push({kind:"route",title:"Перенесённый маршрут",category:"Маршрут",points:legacyRoute.map(p=>({x:Number(p.x)*factorX,y:Number(p.y)*factorY}))});
      legacyNamed.forEach(r=>{if(Array.isArray(r.points)&&r.points.length>1)batch.push({kind:"route",title:String(r.name||"Сохранённый маршрут"),category:"Маршрут",points:r.points.map(p=>({x:Number(p.x)*factorX,y:Number(p.y)*factorY}))});});
      for(const item of batch)records.unshift(await saveRecord(item,null));
      // Remove legacy browser storage only after every record was accepted by PocketBase.
      localStorage.removeItem(markerKey);localStorage.removeItem(routeKey);localStorage.removeItem(namedKey);
      draw();setStatus(`МИГРАЦИЯ ЗАВЕРШЕНА · ${batch.length} ЗАПИСЕЙ В POCKETBASE`);
    }catch(error){console.error("Gotham legacy migration failed:",error);setStatus("МИГРАЦИЯ НЕ ЗАВЕРШЕНА · ЛОКАЛЬНЫЕ ДАННЫЕ СОХРАНЕНЫ",true);}
  }
  async function deleteRecord(id){
    if(!confirm("Удалить эту запись из общей карты?"))return;
    try{await pb.collection(COLLECTION).delete(id);records=records.filter(r=>r.id!==id);editingId=null;draw();setStatus("ЗАПИСЬ УДАЛЕНА ИЗ POCKETBASE");}
    catch(e){setStatus("ОШИБКА УДАЛЕНИЯ POCKETBASE",true);}
  }
  function init(){
    MAP_IDS.forEach(id=>{
      const svg=getMap(id);if(!svg||svg.dataset.waItemsBound==="1")return;
      svg.dataset.waItemsBound="1";
      svg.addEventListener("click",event=>{
        if(event.target.closest(".wa-live-map-item"))return;
        if(mode==="browse")return;
        const point=eventPoint(svg,event);
        // Keep both maps in the same 1200x986 coordinate space.
        if(mode==="add"){draftPoint=point;$g("wa-map-title").focus();$g("wa-map-save").disabled=false;setStatus(`ТОЧКА ВЫБРАНА · ${point.x}, ${point.y}`);}
        if(mode==="route"){routePoints.push(point);$g("wa-map-mode-status").textContent=`МАРШРУТ · ${routePoints.length} ТОЧЕК`; $g("wa-map-route-save").disabled=routePoints.length<2;}
      });
    });
    document.querySelectorAll("[data-wa-map-mode]").forEach(b=>b.addEventListener("click",()=>setMode(b.dataset.waMapMode)));
    $g("wa-map-save")?.addEventListener("click",async()=>{
      if(!draftPoint)return;
      const title=$g("wa-map-title").value.trim();if(!title){$g("wa-map-title").focus();return;}
      try{
        const data={kind:"marker",title,category:$g("wa-map-category").value,description:$g("wa-map-description").value.trim(),x:draftPoint.x,y:draftPoint.y,color:"#42d9f5"};
        const saved=await saveRecord(data,editingId);const i=records.findIndex(r=>r.id===saved.id);if(i<0)records.unshift(saved);else records[i]=saved;
        editingId=null;draftPoint=null;$g("wa-map-title").value="";$g("wa-map-description").value="";$g("wa-map-save").disabled=true;$g("wa-map-save").textContent="СОХРАНЕНО В POCKETBASE";
        draw();setStatus("МЕТКА СОХРАНЕНА В POCKETBASE");
      }catch(e){setStatus("НЕ УДАЛОСЬ СОХРАНИТЬ: "+e.message,true);}
    });
    $g("wa-map-route-save")?.addEventListener("click",async()=>{
      if(routePoints.length<2)return;
      const title=prompt("Название маршрута:","Маршрут Готэма");if(!title)return;
      try{const saved=await saveRecord({kind:"route",title,category:"Маршрут",points:routePoints},null);records.unshift(saved);routePoints=[];$g("wa-map-route-save").disabled=true;draw();setStatus("МАРШРУТ СОХРАНЁН В POCKETBASE");}
      catch(e){setStatus("ОШИБКА СОХРАНЕНИЯ МАРШРУТА: "+e.message,true);}
    });
    $g("wa-map-route-clear")?.addEventListener("click",()=>{routePoints=[];$g("wa-map-route-save").disabled=true;$g("wa-map-mode-status").textContent="МАРШРУТ ОЧИЩЕН";});
    $g("wa-map-cancel")?.addEventListener("click",()=>{editingId=null;draftPoint=null;$g("wa-map-title").value="";$g("wa-map-description").value="";$g("wa-map-save").disabled=true;draw();});
    // A delete action is intentionally available only on the opened item in the record list.
    document.addEventListener("click",e=>{const b=e.target.closest("[data-wa-delete]");if(b)deleteRecord(b.dataset.waDelete);});
    // Initialize after the existing WAYNE ARCHIVE authentication flow has completed.
    const waitForAuth=()=>{if(pb?.authStore?.isValid)loadRecords();};
    pb.authStore.onChange(waitForAuth);
    if(pb.authStore.isValid)loadRecords();
    window.WA_GOTHAM_MAP={reload:loadRecords,get records(){return [...records];},setMode};
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();


/* Integrated atlas is rendered directly in #map; no iframe bridge is used. */


/* GOTHAM ATLAS — integrated directly into WAYNE ARCHIVE map tab */

(()=>{const $=id=>document.getElementById(id);let mode='browse',selected='',pending=null,markers=[],route=[],scale=1,tx=0,ty=0,base=1,drag=null,dragMoved=false;
const districts={
oldgotham:['OLD GOTHAM','Историческая часть города. В этой версии карты размещена на западной и центральной части Founders Island.','founders'],
eastend:['EAST END','Городские кварталы восточной части исторического центра, адаптированные к центральной и восточной части Founders Island.','founders'],
blackgate:['BLACKGATE','Отдельная территория тюрьмы Blackgate. Контур взят из отдельного замкнутого элемента загруженного SVG и совмещён с тюремным комплексом на юго-востоке карты.','outer'],
northend:['NORTH END','Северная часть городской застройки, адаптированная к северному сектору Bleake Island.','bleake'],
chinatown:['CHINATOWN','Кварталы Chinatown на Bleake Island. Это один из районов, подтверждённых непосредственно географией Arkham Knight.','bleake'],
parkrow:['PARK ROW','Исторический квартал, адаптированный к южной части Founders Island. Crime Alley показан как вложенная территория Park Row.','founders'],
tricorner:['TRICORNER','Юго-западная территория Founders Island, адаптированная к отдельному портовому выступу исходного контура.','founders'],
financial:['FINANCIAL DISTRICT','Деловой центр, адаптированный к восточной части Founders Island.','founders'],
robinson:['ROBINSON PARK','Большая парковая зона, адаптированная к западной части Miagani Island.','miagani'],
downtown:['DOWNTOWN','Центральная городская зона Miagani Island, объединяющая плотную городскую застройку и транспортные узлы.','miagani'],
heights:['GOTHAM HEIGHTS','Жилой район, адаптированный к восточной части Miagani Island.','miagani'],
crimealley:['CRIME ALLEY','Небольшая территория внутри Park Row. В канонической географии Crime Alley часто описывается как часть Park Row в East End; здесь она показана отдельной вложенной кликабельной зоной.','founders'],
narrows:['THE NARROWS','Плотно застроенная территория, адаптированная к восточной и южной части Bleake Island.','bleake'],
harbor:['GOTHAM HARBOR','Южная портовая зона Miagani Island, привязанная к докам и береговой инфраструктуре.','miagani']
};
const landmarks={
bank:['BANK OF GOTHAM','Филиал Bank of Gotham на Bleake Island.','northend'],
panessa:['PANESSA STUDIOS','Кинематографическая студия в северной части Bleake Island.','northend'],
clock:['CLOCK TOWER','Часовая башня и штаб-квартира Oracle на Bleake Island.','northend'],
parlor:['PRETTY DOLL PARLOR','Объект в городской застройке Founders Island.','oldgotham'],
gcpd:['GCPD HEADQUARTERS','Штаб-квартира полиции Готэма.','narrows'],
portadams:['PORT ADAMS','Портовая территория в юго-западной части карты, в зоне Tricorner.','tricorner'],
stagg:['STAGG AIRSHIPS','Комплекс дирижаблей Stagg. На референсной кампанийной карте он подписан без звёздного маркера.','oldgotham'],
pinkney:['PINKNEY ORPHANAGE','Приют Пинкни, отмеченный на южной части карты.','downtown'],
wayne:['WAYNE TOWER','Башня Wayne на Miagani Island.','heights'],
lady:['LADY GOTHAM ISLAND','Небольшой отдельный остров между основными островами Готэма. Метка расположена непосредственно на его территории.','harbor']
};

const landmarkImages={"bank":{"url":"https://images.steamusercontent.com/ugc/942833979461254195/230F61DDD0118BFE9154CC2C7904116500C89E4D/?ima=fit&imcolor=%23000000&imh=576&impolicy=Letterbox&imw=1024&letterbox=true","caption":"Общий городской кадр из игры; точный фасад Bank of Gotham не подтверждён.","source":"Arkham Knight gameplay screenshot"},"panessa":{"url":"https://mir-s3-cdn-cf.behance.net/project_modules/1400_opt_1/34c9d276882625.5c76e0b72a3b1.jpg","caption":"Panessa Studios — Stage C.","source":"Batman: Arkham Knight environment capture"},"clock":{"url":"https://i.pinimg.com/originals/bd/2d/59/bd2d593e620dfd442ba4b7452d255b02.jpg","caption":"Интерьер Clock Tower и рабочее место Oracle.","source":"Batman: Arkham Knight screenshot"},"parlor":{"url":"https://mir-s3-cdn-cf.behance.net/project_modules/fs/d547dd94964253.5e8c094fb2368.jpg","caption":"Кадр из игровых интерьеров Arkham Knight; не точный фасад Pretty Dolls Parlor.","source":"Batman: Arkham Knight environment capture"},"gcpd":{"url":"https://images3.alphacoders.com/854/thumb-1920-854812.jpg","caption":"GCPD Headquarters — внешний вид здания полиции Готэма в Batman: Arkham Knight.","source":"Игровой кадр / wallpaper by Streid"},"portadams":{"url":"https://images.steamusercontent.com/ugc/942833979461254195/230F61DDD0118BFE9154CC2C7904116500C89E4D/?ima=fit&imcolor=%23000000&imh=576&impolicy=Letterbox&imw=1024&letterbox=true","caption":"Общий городской кадр из игры; точный вид Port Adams не подтверждён.","source":"Arkham Knight gameplay screenshot"},"stagg":{"url":"https://images.steamusercontent.com/ugc/942833979461254195/230F61DDD0118BFE9154CC2C7904116500C89E4D/?ima=fit&imcolor=%23000000&imh=576&impolicy=Letterbox&imw=1024&letterbox=true","caption":"Общий городской кадр из игры; отдельный кадр Stagg Airships пока не найден.","source":"Arkham Knight gameplay screenshot"},"pinkney":{"url":"https://mir-s3-cdn-cf.behance.net/project_modules/fs/d547dd94964253.5e8c094fb2368.jpg","caption":"Интерьер сиротского приюта Загадочника.","source":"Batman: Arkham Knight environment capture"},"wayne":{"url":"https://images.steamusercontent.com/ugc/942833979461254195/230F61DDD0118BFE9154CC2C7904116500C89E4D/?ima=fit&imcolor=%23000000&imh=576&impolicy=Letterbox&imw=1024&letterbox=true","caption":"Wayne Tower at Night — башня с фирменной подсветкой W.","source":"Steam Community screenshot"},"lady":{"url":"https://images.steamusercontent.com/ugc/942833979461254195/230F61DDD0118BFE9154CC2C7904116500C89E4D/?ima=fit&imcolor=%23000000&imh=576&impolicy=Letterbox&imw=1024&letterbox=true","caption":"Общий городской кадр из игры; отдельный кадр Lady Gotham Island не найден.","source":"Arkham Knight gameplay screenshot"}};
const islandNames={founders:'FOUNDERS ISLAND',bleake:'BLEAKE ISLAND',miagani:'MIAGANI ISLAND',outer:'BLACKGATE ISLAND'};
const objectTypes={bank:'БАНК',panessa:'СТУДИЯ',clock:'ШТАБ ORACLE',parlor:'МАГАЗИН / ОБЪЕКТ',gcpd:'ПОЛИЦИЯ',portadams:'ПОРТ',stagg:'КОМПЛЕКС',pinkney:'ПРИЮТ',wayne:'ШТАБ-КВАРТИРА',lady:'ОСТРОВ'};
const districtNotes={
oldgotham:'Историческое ядро города: старые кварталы, гражданские учреждения и важные городские ориентиры.',
eastend:'Плотная городская ткань восточной части исторического центра.',
blackgate:'Островная территория тюрьмы Blackgate и прилегающей инфраструктуры.',
northend:'Северные кварталы Bleake Island с несколькими известными объектами.',
chinatown:'Городской район с выраженной коммерческой и жилой застройкой.',
parkrow:'Один из наиболее мрачных исторических кварталов Готэма; включает Crime Alley.',
tricorner:'Юго-западная часть Founders Island с портовой и промышленной инфраструктурой.',
financial:'Деловая территория с финансовыми учреждениями и высотной застройкой.',
robinson:'Большая зелёная территория Miagani Island.',
downtown:'Центральная городская зона с транспортными и коммерческими узлами.',
heights:'Жилые и деловые кварталы восточной части Miagani Island.',
crimealley:'Небольшая историческая территория внутри Park Row.',
narrows:'Плотно застроенная территория Bleake Island.',
harbor:'Южная портовая зона Miagani Island и прилегающие островные территории.'
};
function districtObjects(id){
 return Object.entries(landmarks).filter(([key,val])=>val[2]===id).map(([key,val])=>({id:key,name:val[0],type:objectTypes[key]||'ОБЪЕКТ'}));
}

function renderDistrictCard(id){
 const d=districts[id]; if(!d)return;
 const objs=districtObjects(id);
 const custom=markers.filter(m=>m.zone===id);
 const card=$('districtCard');
 card.innerHTML=`<section class="dossier"><div class="dossier-kicker">DISTRICT DOSSIER / GOTHAM DATABASE</div><div class="dossier-name">${esc(d[0])}</div><div class="dossier-island">${esc(islandNames[d[2]]||'GOTHAM CITY')}</div><div class="dossier-grid"><div class="dossier-stat"><b>${objs.length}</b>ИЗВЕСТНЫХ ОБЪЕКТА</div><div class="dossier-stat"><b>${custom.length}</b>ВАШИХ МЕТОК</div><div class="dossier-stat"><b>${d[2]==='outer'?'ОСТРОВ':'ГОРОДСКОЙ РАЙОН'}</b>ТИП ТЕРРИТОРИИ</div><div class="dossier-stat"><b>НЕ ЗАДАН</b>УРОВЕНЬ ОПАСНОСТИ</div></div><div class="dossier-kicker">ОБЗОР РАЙОНА</div><div class="dossier-copy">${esc(d[1])}</div><div class="dossier-copy">${esc(districtNotes[id]||'Информация о районе уточняется.')}</div></section>`;
 $('objectCatalog').innerHTML=`<div class="eyebrow">ОБЪЕКТЫ РАЙОНА</div>`+(objs.length?objs.map(o=>{let im=landmarkImages[o.id];return `<article class="object-image-card"><button class="object-image-open" data-landmark-open="${o.id}"><img src="${im.url}" alt="${esc(o.name)} — кадр из Batman: Arkham Knight" loading="lazy" onerror="this.parentElement.parentElement.classList.add('image-missing')"><span class="object-image-text"><b>${esc(o.name)}</b><small>${esc(o.type)}</small></span><span class="star-mark">★</span></button><div class="image-caption">${esc(im.caption)} <span>${esc(im.source)}</span></div></article>`}).join(''):'<div class="hint">В базе пока нет привязанных объектов. Их можно добавить в режиме добавления метки.</div>')+(custom.length?'<div class="eyebrow" style="margin-top:12px">МЕТКИ СООБЩЕСТВА</div>'+custom.map(m=>`<div class="object-card"><button data-marker-open="${m.id}">${esc(m.name)}</button><span>${esc(m.cat)}</span></div>`).join(''):'');
 $('objectCatalog').querySelectorAll('[data-landmark-open]').forEach(b=>b.onclick=()=>openLandmark(b.dataset.landmarkOpen));
 $('objectCatalog').querySelectorAll('[data-marker-open]').forEach(b=>b.onclick=()=>openMarker(b.dataset.markerOpen));
}
function landmarkPoint(id){
 const el=document.querySelector(`.landmark[data-landmark="${id}"] .star`);
 if(!el)return null;
 const box=el.getBBox();
 const local=$('gotham-atlas-map').createSVGPoint();
 local.x=box.x+box.width/2;local.y=box.y+box.height/2;
 const world=local.matrixTransform(el.getCTM());
 return {x:Math.round(world.x),y:Math.round(world.y),name:landmarks[id][0],id};
}
function initNavigation(){
 renderSavedRoutes();renderRouteStops();updateManualRouteStatus();
}
function updateManualRouteStatus(){
 const el=$('routeManualStatus');if(!el)return;
 const active=mode==='route';
 el.textContent=(active?'РЕЖИМ РУЧНОЙ ПРОКЛАДКИ АКТИВЕН':'РЕЖИМ МАРШРУТА ВЫКЛЮЧЕН')+' · '+route.length+'/10 ТОЧЕК';
 el.style.color=active?'#7df2ff':'#83aab4';
 $('startManualRoute').textContent=active?'ДОБАВЛЯТЬ ТОЧКИ НА КАРТЕ':'НАЧАТЬ / ПРОДОЛЖИТЬ';
}
function renderRouteStops(){
 $('routeStops').innerHTML=route.length?'<div class="eyebrow" style="margin-top:12px">ТЕКУЩИЙ МАРШРУТ</div>'+route.map((p,i)=>`<div class="route-stop">${i+1}. ${esc(p.name||('Точка '+(i+1)))}</div>`).join(''):'<div class="hint" style="margin-top:8px">Точки маршрута пока не добавлены.</div>';
}
function renderSavedRoutes(){
 let list=[];try{list=JSON.parse(localStorage.getItem('gotham-saved-routes-v1')||'[]')}catch(e){}
 $('savedRoutes').innerHTML=list.length?'<div class="eyebrow" style="margin-top:12px">СОХРАНЁННЫЕ МАРШРУТЫ</div>'+list.map((r,i)=>`<div class="object-card"><button data-route-load="${i}">${esc(r.name)}</button><span>${r.points.length} ТОЧКИ</span></div>`).join(''):'<div class="hint" style="margin-top:8px">Сохранённых маршрутов пока нет.</div>';
 $('savedRoutes').querySelectorAll('[data-route-load]').forEach(btn=>btn.onclick=()=>{let r=list[Number(btn.dataset.routeLoad)];route=r.points;drawRoute();renderRouteStops();save()});
}
const esc=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
try{markers=JSON.parse(localStorage.getItem('gotham-atlas-marks-v4')||'[]');markers.forEach(m=>{if(!m.color)m.color='#42d9f5'});route=JSON.parse(localStorage.getItem('gotham-atlas-route-v4')||'[]')}catch(e){}
function save(){try{localStorage.setItem('gotham-atlas-marks-v4',JSON.stringify(markers));localStorage.setItem('gotham-atlas-route-v4',JSON.stringify(route));$('feedback').textContent='ИЗМЕНЕНИЯ СОХРАНЕНЫ В БРАУЗЕРЕ'}catch(e){$('feedback').textContent='ОШИБКА СОХРАНЕНИЯ'}}
function layout(){let v=$('viewport');base=Math.min(v.clientWidth/1376,v.clientHeight/1100);if(!isFinite(base)||base<=0)base=.5;scale=1;tx=(v.clientWidth-1376*base)/2;ty=(v.clientHeight-1100*base)/2;apply()}
function apply(){let s=base*scale;$('mapinner').style.transform=`translate(${tx}px,${ty}px) scale(${s})`}
function zoom(f,cx,cy){let old=base*scale,ns=Math.max(.65,Math.min(4,scale*f)),next=base*ns,x=cx??$('viewport').clientWidth/2,y=cy??$('viewport').clientHeight/2;tx=x-(x-tx)*next/old;ty=y-(y-ty)*next/old;scale=ns;apply()}
function modeSet(m){mode=m;['browse','add','route'].forEach(x=>$(x).classList.toggle('active',x===m));$('feedback').textContent='РЕЖИМ: '+({browse:'ОБЗОР',add:'ДОБАВЛЕНИЕ МЕТКИ',route:'РУЧНАЯ ПРОКЛАДКА МАРШРУТА'}[m]);if($('routeManualStatus'))updateManualRouteStatus()}
function select(id){if(!districts[id])return;selected=id;$('gotham-atlas-map').querySelectorAll('.zone').forEach(z=>z.classList.toggle('selected',z.dataset.id===id));$('title').textContent=districts[id][0];$('desc').textContent=districts[id][1];$('title').closest('.panel').classList.add('district-open');renderDistrictCard(id);$('title').scrollIntoView({block:'nearest',behavior:'smooth'})}
function drawPins(){$('customPins').innerHTML='';markers.forEach(m=>{let g=document.createElementNS('http://www.w3.org/2000/svg','g');g.setAttribute('class','custompin');g.innerHTML=`<circle cx="${m.x}" cy="${m.y}" r="10" fill="${m.color||'#42d9f5'}"/><circle cx="${m.x}" cy="${m.y}" r="3" fill="#07131a"/><text x="${m.x+14}" y="${m.y+5}">${esc((m.name||'Метка').slice(0,18))}</text>`;g.onclick=e=>{e.stopPropagation();openMarker(m.id)};$('customPins').appendChild(g)});$('customPins').style.display=$('showPins').checked?'':'none';$('markCount').textContent=markers.length}
function drawRoute(){
 const layer=$('routeLayer');layer.innerHTML='';
 if(route.length>1){
  let l=document.createElementNS('http://www.w3.org/2000/svg','polyline');
  l.setAttribute('points',route.map(p=>p.x+','+p.y).join(' '));
  l.setAttribute('class','route-line');layer.appendChild(l);
 }
 route.forEach((p,i)=>{
  let g=document.createElementNS('http://www.w3.org/2000/svg','g');
  g.setAttribute('class','route-stop-marker');
  let c=document.createElementNS('http://www.w3.org/2000/svg','circle');
  c.setAttribute('cx',p.x);c.setAttribute('cy',p.y);c.setAttribute('r',12);
  c.setAttribute('fill','#4bf29b');c.setAttribute('stroke','#06131a');c.setAttribute('stroke-width',3);
  let t=document.createElementNS('http://www.w3.org/2000/svg','text');
  t.setAttribute('x',p.x);t.setAttribute('y',p.y+4);t.setAttribute('text-anchor','middle');
  t.setAttribute('fill','#06131a');t.setAttribute('font-size',12);t.setAttribute('font-weight','800');t.textContent=i+1;
  g.appendChild(c);g.appendChild(t);layer.appendChild(g);
 });
 $('routeCount').textContent=route.length;
}
let activeMarkerId=null;
function closeMarkerPopup(){$('markerPopup').classList.remove('open');activeMarkerId=null}
function openMarker(id){let m=markers.find(x=>x.id===id);if(!m)return;activeMarkerId=id;$('popupMarkerName').textContent=m.name||'Метка';$('popupMarkerText').textContent=m.description||'Для этой метки пока нет текста.';$('markerPopup').style.borderColor=m.color||'#347184';$('markerPopup').classList.add('open')}
function openModal(p,existing=null){pending=p;activeMarkerId=existing?.id||null;$('modal').classList.add('open');$('mname').value=existing?.name||'';$('mcat').value=existing?.cat||'Заметка';$('mdesc').value=existing?.description||'';$('mphoto').value=existing?.photo||'';$('mcolor').value=existing?.color||'#42d9f5';$('modal').querySelector('h3').textContent=existing?'РЕДАКТОР МЕТКИ':'НОВАЯ МЕТКА';$('confirm').textContent=existing?'СОХРАНИТЬ ИЗМЕНЕНИЯ':'СОХРАНИТЬ';$('mname').focus()}
$('confirm').onclick=()=>{let name=$('mname').value.trim();if(!name){$('mname').focus();return}let data={name,cat:$('mcat').value.trim()||'Заметка',description:$('mdesc').value.trim(),photo:'',color:$('mcolor').value||'#42d9f5'};if(activeMarkerId){let m=markers.find(x=>x.id===activeMarkerId);if(m)Object.assign(m,data)}else markers.push({id:'m'+Date.now(),...data,x:pending.x,y:pending.y,zone:pending.zone});$('modal').classList.remove('open');closeMarkerPopup();if(!activeMarkerId)modeSet('browse');save();drawPins();if(selected)renderDistrictCard(selected)};
$('cancel').onclick=()=>{$('modal').classList.remove('open');activeMarkerId=null};
$('markerPopup').addEventListener('click',e=>e.stopPropagation());
$('closeMarkerPopup').onclick=closeMarkerPopup;
$('editMarker').onclick=()=>{let m=markers.find(x=>x.id===activeMarkerId);if(m)openModal(m,m)};
$('removeMarker').onclick=()=>{let id=activeMarkerId;markers=markers.filter(x=>x.id!==id);closeMarkerPopup();save();drawPins();if(selected)renderDistrictCard(selected)};
function openLandmark(id){let d=landmarks[id];if(!d)return;select(d[2]);$('title').textContent=d[0];$('desc').innerHTML=esc(d[1])+'<br><span style="color:#62e9f7;font-size:10px">РАЙОН: '+esc(districts[d[2]][0])+'</span>';let im=landmarkImages[id];$('districtCard').innerHTML='<section class="dossier"><div class="dossier-kicker">POINT OF INTEREST / ★</div><div class="dossier-name">'+esc(d[0])+'</div><img class="poi-hero" src="'+im.url+'" alt="'+esc(d[0])+'" onerror="this.style.display=\'none\'"><div class="image-caption">'+esc(im.caption)+' <span>'+esc(im.source)+'</span></div><div class="dossier-copy">'+esc(d[1])+'</div><div class="dossier-island">КАТЕГОРИЯ: '+esc(objectTypes[id]||'ОБЪЕКТ')+'</div></section>'}
$('viewport').addEventListener('click',e=>{if(dragMoved)return;
let hit=document.elementFromPoint(e.clientX,e.clientY)||e.target;
let pin=hit.closest?hit.closest('.custompin'):null;
if(pin){let pinIndex=Array.from($('customPins').children).indexOf(pin);let pinId=markers[pinIndex]?.id;if(pinId){openMarker(pinId);return}}
let lm=hit.closest?hit.closest('.landmark'):null;
if(lm&&mode==='browse'){openLandmark(lm.dataset.landmark);return}
let z=hit.closest?hit.closest('.zone'):null;
if(z&&mode==='browse'){select(z.dataset.id);return}
let p=$('gotham-atlas-map').createSVGPoint();p.x=e.clientX;p.y=e.clientY;let q=p.matrixTransform($('gotham-atlas-map').getScreenCTM().inverse());
if(mode==='add'){openModal({x:Math.round(q.x),y:Math.round(q.y),zone:z?.dataset.id||selected||'harbor'})}
else if(mode==='route'){if(route.length>=10){$('feedback').textContent='ДОСТИГНУТ ЛИМИТ: МАКСИМУМ 10 ТОЧЕК';updateManualRouteStatus();return}route.push({x:Math.round(q.x),y:Math.round(q.y),name:'Точка '+(route.length+1)});drawRoute();renderRouteStops();save();updateManualRouteStatus();$('feedback').textContent='ДОБАВЛЕНА ТОЧКА '+route.length+' ИЗ 10'}
});
$('gotham-atlas-map').querySelectorAll('.zone,.landmark').forEach(g=>g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();if(g.classList.contains('zone'))select(g.dataset.id);else openLandmark(g.dataset.landmark)}}));
document.querySelectorAll('[data-district]').forEach(b=>b.onclick=()=>select(b.dataset.district));
$('detectiveMode').onclick=()=>{document.querySelector('.wa-gotham-atlas-integrated').classList.toggle('detective');let on=document.querySelector('.wa-gotham-atlas-integrated').classList.contains('detective');$('detectiveMode').classList.toggle('active',on);$('modeReadout').textContent=on?'DETECTIVE SCAN ACTIVE':'STANDARD SURVEILLANCE';try{localStorage.setItem('gotham-detective-mode',on?'1':'0')}catch(e){}};
try{if(localStorage.getItem('gotham-detective-mode')==='1'){document.querySelector('.wa-gotham-atlas-integrated').classList.add('detective');$('detectiveMode').classList.add('active');$('modeReadout').textContent='DETECTIVE SCAN ACTIVE'}}catch(e){}
$('startManualRoute').onclick=()=>{modeSet('route');updateManualRouteStatus();$('feedback').textContent='РУЧНОЙ МАРШРУТ: НАЖИМАЙТЕ НА КАРТУ, ЧТОБЫ ДОБАВИТЬ ТОЧКИ'};
$('undoRoutePoint').onclick=()=>{if(route.length){route.pop();drawRoute();renderRouteStops();save()}updateManualRouteStatus()};
$('clearManualRoute').onclick=()=>{route=[];drawRoute();renderRouteStops();save();updateManualRouteStatus();$('feedback').textContent='МАРШРУТ ОЧИЩЕН'};

$('saveNamedRoute').onclick=()=>{if(route.length<2){$('feedback').textContent='ДОБАВЬТЕ ХОТЯ БЫ ДВЕ ТОЧКИ НА КАРТЕ';return}let name=$('routeName').value.trim()||('Маршрут '+new Date().toLocaleDateString('ru-RU'));let list=[];try{list=JSON.parse(localStorage.getItem('gotham-saved-routes-v1')||'[]')}catch(e){}list.push({name,points:route});try{localStorage.setItem('gotham-saved-routes-v1',JSON.stringify(list));$('routeName').value='';renderSavedRoutes();modeSet('browse');updateManualRouteStatus();$('feedback').textContent='РУЧНОЙ МАРШРУТ СОХРАНЁН'}catch(e){$('feedback').textContent='НЕ УДАЛОСЬ СОХРАНИТЬ МАРШРУТ'}};
$('browse').onclick=()=>modeSet('browse');$('add').onclick=()=>modeSet('add');$('route').onclick=()=>modeSet('route');$('clearRoute').onclick=()=>{route=[];drawRoute();renderRouteStops();save()};$('resetView').onclick=()=>layout();
$('zin').onclick=()=>zoom(1.25);$('zout').onclick=()=>zoom(.8);
$('viewport').addEventListener('wheel',e=>{e.preventDefault();let r=$('viewport').getBoundingClientRect();zoom(e.deltaY<0?1.12:.89,e.clientX-r.left,e.clientY-r.top)},{passive:false});
$('viewport').addEventListener('pointerdown',e=>{if(e.target.closest('button'))return;drag={x:e.clientX,y:e.clientY,tx,ty};dragMoved=false;$('viewport').classList.add('dragging');$('viewport').setPointerCapture(e.pointerId)});
$('viewport').addEventListener('pointermove',e=>{if(!drag)return;let dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>5)dragMoved=true;tx=drag.tx+dx;ty=drag.ty+dy;apply()});
function endDrag(){drag=null;$('viewport').classList.remove('dragging');setTimeout(()=>dragMoved=false,0)}
$('viewport').addEventListener('pointerup',endDrag);$('viewport').addEventListener('pointercancel',endDrag);
$('showZones').onchange=e=>$('zones').style.display=e.target.checked?'':'none';$('showLabels').onchange=e=>{$('labels').style.display=e.target.checked?'':'none';$('islandLabels').style.display=e.target.checked?'':'none'};$('showLandmarks').onchange=e=>$('landmarks').style.display=e.target.checked?'':'none';$('showPins').onchange=drawPins;
$('search').oninput=e=>{let q=e.target.value.toLowerCase().trim(),out=[];if(q){Object.entries(districts).forEach(([id,d])=>{if((d[0]+' '+d[1]).toLowerCase().includes(q))out.push({id,name:d[0],type:'Район'})});Object.entries(landmarks).forEach(([id,d])=>{if((d[0]+' '+d[1]).toLowerCase().includes(q))out.push({id,name:d[0],type:'Объект'})});markers.forEach(m=>{if((m.name+' '+m.cat+' '+m.description).toLowerCase().includes(q))out.push({id:m.id,name:m.name,type:'Метка'})})}$('results').innerHTML=out.length?out.map(o=>`<div class="item"><button data-search="${o.id}" data-type="${o.type}">${esc(o.name)}</button><span>${o.type}</span></div>`).join(''):q?'Ничего не найдено.':'Поиск по 14 районам и важным точкам.';$('results').querySelectorAll('[data-search]').forEach(b=>b.onclick=()=>{if(b.dataset.type==='Район')select(b.dataset.search);else if(b.dataset.type==='Объект')openLandmark(b.dataset.search);else openMarker(b.dataset.search)})};
drawPins();drawRoute();initNavigation();renderRouteStops();requestAnimationFrame(layout);window.addEventListener('resize',()=>{tx=0;ty=0;layout()});
})();


/* Recalculate the atlas fit only after the parent Map tab is visible. */
window.addEventListener("wa-gotham-map-visible", () => {
    const viewport = document.getElementById("viewport");
    if (!viewport) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
        if (viewport.clientWidth > 0 && viewport.clientHeight > 0) {
            const fit = Math.min(viewport.clientWidth / 1376, viewport.clientHeight / 1100);
            if (Number.isFinite(fit) && fit > 0) {
                base = fit;
                scale = 1;
                tx = (viewport.clientWidth - 1376 * base) / 2;
                ty = (viewport.clientHeight - 1100 * base) / 2;
                apply();
            }
        }
    }));
});
