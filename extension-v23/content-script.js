'use strict';

const PANEL_ID = 'works-marketplace-scheduler-v23';
const MAX_PHOTOS = 10;
let folderPhotos = [];
let editingJobId = '';
let editingDeleteRuleId = '';
let groupProfiles = [];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
const visible = element => Boolean(element && element.getClientRects().length);

async function send(message) {
  try {
    return await chrome.runtime.sendMessage(message);
  } catch (error) {
    if (/Extension context invalidated/i.test(error?.message || '')) {
      const panel = document.getElementById(PANEL_ID);
      const status = panel?.querySelector('[data-status]');
      if (status) status.textContent = '擴充功能剛重新載入；請先重新整理 Facebook，再重新打開助手面板。';
      throw new Error('擴充功能已重新載入，請重新整理 Facebook 頁面。');
    }
    throw error;
  }
}

function statusText(status) {
  return ({
    scheduled: '已排程', running: '執行中', submitted: '已送出 Facebook', published: '已發布', ready_review: '已填入，等待確認',
    publishing: '已按發布，正在確認結果', submitted_review: '已送出，Facebook 審閱中',
    needs_attention: '結果待確認',
    failed: '失敗', pending: '待補發', queued: '排隊中', cancelled: '已取消',
    scanning: '掃描中', awaiting_confirmation: '等待確認刪除', deleting: '刪除中', deleted: '已刪除',
    completed: '已完成', partial: '部分完成'
  })[status] || status;
}

function dateTimeInputValue(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function quickTime(panel, minutes = 0, days = 0) {
  const date = new Date(Date.now() + minutes * 60000 + days * 86400000);
  if (!days) date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5, 0, 0);
  const [day, clock] = dateTimeInputValue(date).split('T');
  panel.querySelector('[data-date]').value = day;
  panel.querySelector('[data-clock]').value = clock;
}

function quickDeleteTime(panel, minutes = 0, days = 0) {
  const date = new Date(Date.now() + minutes * 60000 + days * 86400000);
  if (!days) date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5, 0, 0);
  const [day, clock] = dateTimeInputValue(date).split('T');
  panel.querySelector('[data-delete-date]').value = day;
  panel.querySelector('[data-delete-clock]').value = clock;
}

function timing(job) {
  return job.speedMode === 'slow'
    ? {page: 120000, photo: 240000, photoSettle: 20000, groups: 150000, pause: 1800}
    : {page: 60000, photo: 90000, photoSettle: 7000, groups: 75000, pause: 800};
}

async function progress(job, step) {
  await send({type: 'MARKETPLACE_JOB_PROGRESS', id: job.id, step}).catch(() => {});
  const panel = document.getElementById(PANEL_ID);
  if (panel) panel.querySelector('[data-status]').textContent = step;
}

function localDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('zh-TW', {timeZone: 'Asia/Taipei', hour12: false});
}

function firstLine(text) {
  return String(text || '').split(/\r?\n/).map(line => line.trim()).find(Boolean) || '';
}

function inferPrice(text) {
  const match = String(text || '').match(/(?:開價|售價|價格)?\s*([\d,]+(?:\.\d+)?)\s*萬/);
  if (!match) return '';
  return String(Math.round(Number(match[1].replace(/,/g, '')) * 10000));
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function buildPanel() {
  if (document.getElementById(PANEL_ID)) return document.getElementById(PANEL_ID);
  const panel = document.createElement('aside');
  panel.id = PANEL_ID;
  panel.innerHTML = `
    <header><b>33 Marketplace 自動上架助手</b><span>v2.6.4</span><button data-close aria-label="關閉">×</button></header>
    <div class="works-body">
      <div class="works-status" data-status>建立案件後設定時間；到點由擴充功能自動上架。</div>
      <label>選擇案件資料夾<input data-folder type="file" webkitdirectory multiple></label>
      <small data-folder-summary>尚未選擇資料夾</small>
      <div class="works-photo-preview" data-photo-preview></div>
      <label>商品標題<input data-title maxlength="200"></label>
      <label>售價（完整元）<input data-price inputmode="numeric" placeholder="例如 15980000"></label>
      <label>Marketplace 文案<textarea data-description rows="9"></textarea></label>
      <div class="works-grid">
        <label>類別<input data-category value="其他商品"></label>
        <label>狀況<input data-condition value="二手 - 良好"></label>
        <label>存貨狀況<input data-stock value="列為有存貨"></label>
        <label>地點<input data-location value="台中市"></label>
      </div>
      <details class="works-groups" open>
        <summary>社團刊登設定</summary>
        <label>社團組合<select data-group-profile><option value="">只刊登 Marketplace</option></select></label>
        <small data-group-summary>尚未建立固定社團名單。</small>
        <label>新組合名稱<input data-profile-name placeholder="例如：台中買賣固定社團"></label>
        <label class="works-check"><input data-require-all type="checkbox" checked> 固定社團全部勾選成功才允許發布</label>
        <div class="works-actions"><button type="button" data-capture-groups class="secondary">讀取目前已勾選社團</button><button type="button" data-capture-published class="secondary">讀取已發布社團</button><button type="button" data-export-groups class="secondary">匯出社團</button><button type="button" data-import-groups class="secondary">匯入社團</button><button type="button" data-delete-profile class="danger">刪除組合</button></div>
        <input data-import-file type="file" accept="application/json,.json" hidden>
      </details>
      <div class="works-grid">
        <label>上架日期（台灣時間）<input data-date type="date"></label>
        <label>上架時間<input data-clock type="time" step="300"></label>
      </div>
      <div class="works-quick-time"><button type="button" data-after="5">5 分鐘後</button><button type="button" data-after="10">10 分鐘後</button><button type="button" data-after="30">30 分鐘後</button><button type="button" data-tomorrow>明天同時間</button></div>
      <div class="works-grid">
        <label>電腦速度<select data-speed><option value="normal">一般</option><option value="slow">慢速電腦</option></select></label>
        <label>案件間隔（分鐘）<input data-delay type="number" min="1" max="30" value="5"></label>
      </div>
      <label class="works-check"><input data-background type="checkbox" checked> 背景執行，不切換目前使用的分頁</label>
      <label class="works-check"><input data-auto type="checkbox"> 到時間允許助手直接按下「發布」</label>
      <div class="works-actions"><button data-save>儲存排程</button><button data-reset class="secondary">清除表單</button><button data-refresh class="secondary">重新整理</button></div>
      <section><h3>上架排程</h3><div data-jobs></div></section>
      <details class="works-delete-center" open>
        <summary>刪除排程中心 v2.6</summary>
        <small>刪除流程不依賴上架紀錄，可依完整標題或關鍵字搜尋「你的商品」。</small>
        <label>刪除排程名稱<input data-delete-name placeholder="例如：南屯物件晚間下架"></label>
        <label>比對方式<select data-delete-mode><option value="any" selected>包含任一關鍵字（推薦）</option><option value="all">包含全部關鍵字</option><option value="exact">完整標題完全相同（需貼完整名稱）</option></select></label>
        <label>標題／關鍵字<textarea data-delete-keywords rows="3" placeholder="每行一個關鍵字；例如：&#10;南屯&#10;平車"></textarea></label>
        <div class="works-actions"><button type="button" data-use-title class="secondary">帶入上方商品標題</button></div>
        <div class="works-grid">
          <label>刪除日期（台灣時間）<input data-delete-date type="date"></label>
          <label>刪除時間<input data-delete-clock type="time" step="300"></label>
        </div>
        <div class="works-quick-time"><button type="button" data-delete-after="5">5 分鐘後</button><button type="button" data-delete-after="10">10 分鐘後</button><button type="button" data-delete-after="30">30 分鐘後</button><button type="button" data-delete-tomorrow>明天同時間</button></div>
        <div class="works-grid">
          <label>電腦速度<select data-delete-speed><option value="normal">一般</option><option value="slow">慢速電腦</option></select></label>
          <label>刪除規則間隔（分鐘）<input data-delete-delay type="number" min="1" max="30" value="3"></label>
        </div>
        <label class="works-check"><input data-delete-background type="checkbox" checked> 背景掃描，不切換目前使用的分頁</label>
        <label class="works-check works-danger-check"><input data-delete-auto type="checkbox"> 到時間直接刪除所有符合商品（未勾選則先列出清單）</label>
        <div class="works-actions"><button type="button" data-save-delete>儲存刪除排程</button><button type="button" data-reset-delete class="secondary">清除刪除表單</button></div>
        <section><h3>刪除排程</h3><div data-delete-rules></div></section>
      </details>
    </div>`;
  document.body.append(panel);
  enablePanelDrag(panel);
  panel.querySelector('[data-close]').onclick = () => { clearInterval(panel._jobsTimer); panel.remove(); };
  panel.querySelector('[data-folder]').onchange = event => loadFolder(event.target.files, panel);
  panel.querySelector('[data-save]').onclick = () => saveFromPanel(panel);
  panel.querySelector('[data-reset]').onclick = () => resetForm(panel);
  panel.querySelector('[data-refresh]').onclick = () => renderJobs(panel);
  panel.querySelectorAll('[data-after]').forEach(button => button.onclick = () => quickTime(panel, Number(button.dataset.after)));
  panel.querySelector('[data-tomorrow]').onclick = () => quickTime(panel, 0, 1);
  panel.querySelectorAll('[data-delete-after]').forEach(button => button.onclick = () => quickDeleteTime(panel, Number(button.dataset.deleteAfter)));
  panel.querySelector('[data-delete-tomorrow]').onclick = () => quickDeleteTime(panel, 0, 1);
  panel.querySelector('[data-use-title]').onclick = () => {
    panel.querySelector('[data-delete-mode]').value = 'exact';
    panel.querySelector('[data-delete-keywords]').value = panel.querySelector('[data-title]').value.trim();
  };
  panel.querySelector('[data-save-delete]').onclick = () => saveDeleteRuleFromPanel(panel);
  panel.querySelector('[data-reset-delete]').onclick = () => resetDeleteRuleForm(panel);
  panel.querySelector('[data-capture-groups]').onclick = () => captureGroupProfile(panel);
  panel.querySelector('[data-capture-published]').onclick = () => capturePublishedGroupProfile(panel);
  panel.querySelector('[data-export-groups]').onclick = () => exportGroupProfiles(panel);
  panel.querySelector('[data-import-groups]').onclick = () => panel.querySelector('[data-import-file]').click();
  panel.querySelector('[data-import-file]').onchange = event => importGroupProfilesFile(panel, event.target.files?.[0]);
  panel.querySelector('[data-delete-profile]').onclick = () => deleteSelectedProfile(panel);
  panel.querySelector('[data-group-profile]').onchange = () => renderSelectedProfile(panel);
  quickTime(panel, 10);
  quickDeleteTime(panel, 30);
  loadGroupProfiles(panel);
  renderJobs(panel);
  renderDeleteRules(panel);
  panel._jobsTimer = setInterval(() => {
    if (!panel.isConnected) clearInterval(panel._jobsTimer);
    else if (!editingJobId && !editingDeleteRuleId && !panel.matches(':hover')) { renderJobs(panel); renderDeleteRules(panel); }
  }, 15000);
  return panel;
}

function enablePanelDrag(panel) {
  const header = panel.querySelector('header');
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;
  header.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button')) return;
    const rect = panel.getBoundingClientRect();
    dragging = true;
    startX = event.clientX; startY = event.clientY;
    startLeft = rect.left; startTop = rect.top;
    panel.style.left = `${rect.left}px`;
    panel.style.top = `${rect.top}px`;
    panel.style.right = 'auto';
    header.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  header.addEventListener('pointermove', event => {
    if (!dragging) return;
    const maxLeft = Math.max(0, window.innerWidth - panel.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - 70);
    panel.style.left = `${Math.min(maxLeft, Math.max(0, startLeft + event.clientX - startX))}px`;
    panel.style.top = `${Math.min(maxTop, Math.max(0, startTop + event.clientY - startY))}px`;
  });
  const stop = event => {
    if (!dragging) return;
    dragging = false;
    if (header.hasPointerCapture(event.pointerId)) header.releasePointerCapture(event.pointerId);
  };
  header.addEventListener('pointerup', stop);
  header.addEventListener('pointercancel', stop);
}

async function loadFolder(fileList, panel) {
  const files = [...fileList];
  const textFile = files.find(file => /\.(txt|md)$/i.test(file.name));
  const images = files.filter(file => /^image\//.test(file.type)).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant', {numeric: true})).slice(0, MAX_PHOTOS);
  const videos = files.filter(file => /^video\//.test(file.type));
  folderPhotos = await Promise.all(images.map(async file => ({name: file.name, dataUrl: await fileToDataUrl(file)})));
  if (textFile) {
    const text = await textFile.text();
    panel.querySelector('[data-description]').value = text;
    panel.querySelector('[data-title]').value = firstLine(text).slice(0, 200);
    panel.querySelector('[data-price]').value = inferPrice(text);
  }
  panel.querySelector('[data-folder-summary]').textContent = `文稿 ${textFile ? 1 : 0} 份、照片 ${images.length} 張、影片 ${videos.length} 支（Marketplace 此頁只使用照片）`;
  renderPhotoPreview(panel);
}

function renderPhotoPreview(panel) {
  const box = panel.querySelector('[data-photo-preview]');
  box.replaceChildren();
  folderPhotos.forEach((photo, index) => {
    const item = document.createElement('div');
    item.className = 'works-photo-item';
    item.innerHTML = `<img alt=""><span></span><div><button type="button" data-left>←</button><button type="button" data-right>→</button><button type="button" data-remove>移除</button></div>`;
    item.querySelector('img').src = photo.dataUrl;
    item.querySelector('img').alt = photo.name;
    item.querySelector('span').textContent = `${index === 0 ? '封面｜' : ''}${index + 1}. ${photo.name}`;
    item.querySelector('[data-left]').disabled = index === 0;
    item.querySelector('[data-right]').disabled = index === folderPhotos.length - 1;
    item.querySelector('[data-left]').onclick = () => { [folderPhotos[index - 1], folderPhotos[index]] = [folderPhotos[index], folderPhotos[index - 1]]; renderPhotoPreview(panel); };
    item.querySelector('[data-right]').onclick = () => { [folderPhotos[index + 1], folderPhotos[index]] = [folderPhotos[index], folderPhotos[index + 1]]; renderPhotoPreview(panel); };
    item.querySelector('[data-remove]').onclick = () => { folderPhotos.splice(index, 1); renderPhotoPreview(panel); panel.querySelector('[data-folder-summary]').textContent = `目前保留照片 ${folderPhotos.length} 張`; };
    box.append(item);
  });
}

function resetForm(panel) {
  editingJobId = '';
  folderPhotos = [];
  panel.querySelectorAll('input[data-title],input[data-price],textarea[data-description],input[data-profile-name]').forEach(element => { element.value = ''; });
  panel.querySelector('[data-folder]').value = '';
  panel.querySelector('[data-folder-summary]').textContent = '尚未選擇資料夾';
  panel.querySelector('[data-auto]').checked = false;
  panel.querySelector('[data-background]').checked = true;
  panel.querySelector('[data-save]').textContent = '儲存排程';
  panel.querySelector('[data-status]').textContent = '可以建立下一個案件。';
  quickTime(panel, 10);
  renderPhotoPreview(panel);
}

async function loadGroupProfiles(panel, selectedId = '') {
  const result = await send({type: 'LIST_GROUP_PROFILES'});
  groupProfiles = result.profiles || [];
  const select = panel.querySelector('[data-group-profile]');
  const previous = selectedId || select.value;
  select.replaceChildren(new Option('只刊登 Marketplace', ''));
  groupProfiles.forEach(profile => select.add(new Option(`${profile.name}（${profile.groups.length} 個）`, profile.id)));
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
  else if (groupProfiles.length === 1) select.value = groupProfiles[0].id;
  renderSelectedProfile(panel);
}

function selectedProfile(panel) {
  return groupProfiles.find(profile => profile.id === panel.querySelector('[data-group-profile]').value) || null;
}

function renderSelectedProfile(panel) {
  const profile = selectedProfile(panel);
  panel.querySelector('[data-group-summary]').textContent = profile
    ? `已選 ${profile.groups.length}/20 個：${profile.groups.join('、')}`
    : '只刊登 Marketplace；若要固定社團，請在 Facebook 社團選擇頁先勾選後讀取。';
  if (profile) {
    panel.querySelector('[data-profile-name]').value = profile.name;
    panel.querySelector('[data-require-all]').checked = profile.requireAll !== false;
  }
}

function isChecked(element) {
  return element.checked === true || element.getAttribute('aria-checked') === 'true';
}

function checkboxName(checkbox) {
  const labelledBy = checkbox.getAttribute('aria-labelledby');
  if (labelledBy) {
    const label = labelledBy.split(/\s+/).map(id => document.getElementById(id)?.innerText || '').join(' ').trim();
    if (label) return clean(label).replace(/\s+(?:[\d,.萬]+ 位成員|公開|私密).*$/, '');
  }
  let node = checkbox;
  for (let depth = 0; node && depth < 7; depth++, node = node.parentElement) {
    const boxes = node.querySelectorAll?.('input[type="checkbox"],[role="checkbox"]') || [];
    const lines = String(node.innerText || '').split(/\n+/).map(clean).filter(Boolean);
    if (boxes.length === 1 && lines.length) {
      const name = lines.find(line => !/^(Marketplace|公開上架|在社團上架|最多可以在|公開|私密)$/i.test(line) && !/位成員/.test(line));
      if (name && name.length <= 120) return name;
    }
  }
  return clean(checkbox.getAttribute('aria-label'));
}

function pageGroupCheckboxes() {
  return [...document.querySelectorAll('input[type="checkbox"],[role="checkbox"]')]
    .filter(element => visible(element) && !element.closest(`#${PANEL_ID}`))
    .map(element => ({element, name: checkboxName(element)}))
    .filter(item => item.name && !/^Marketplace$/i.test(item.name));
}

function groupScrollContainer() {
  const checkbox = pageGroupCheckboxes()[0]?.element;
  if (!checkbox) return null;
  let node = checkbox?.parentElement;
  while (node && node !== document.body) {
    if (node.scrollHeight > node.clientHeight + 80 && node.clientHeight > 200) return node;
    node = node.parentElement;
  }
  return document.scrollingElement || document.documentElement;
}

async function scanSelectedGroups(timeout = 45000) {
  if (!/在更多地方上架|List in more places/i.test(document.body.innerText)) throw new Error('請先進入 Facebook「在更多地方上架」頁面。');
  const selected = new Set();
  const scroller = groupScrollContainer();
  if (!scroller) throw new Error('找不到 Facebook 社團清單，請確認頁面已載入完成。');
  const original = scroller.scrollTop;
  scroller.scrollTop = 0;
  const end = Date.now() + timeout;
  let previous = -1;
  while (Date.now() < end) {
    for (const item of pageGroupCheckboxes()) if (isChecked(item.element)) selected.add(item.name);
    if (scroller.scrollTop === previous || scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) break;
    previous = scroller.scrollTop;
    scroller.scrollTop = Math.min(scroller.scrollTop + Math.max(180, scroller.clientHeight * .75), scroller.scrollHeight);
    await sleep(500);
  }
  scroller.scrollTop = original;
  return [...selected].slice(0, 20);
}

async function captureGroupProfile(panel) {
  try {
    panel.querySelector('[data-status]').textContent = '正在讀取已勾選的社團…';
    const groups = await scanSelectedGroups();
    const current = selectedProfile(panel);
    const name = panel.querySelector('[data-profile-name]').value.trim() || current?.name;
    const result = await send({type: 'SAVE_GROUP_PROFILE', profile: {
      id: current?.id, name, groups, requireAll: panel.querySelector('[data-require-all]').checked
    }});
    if (!result.ok) throw new Error(result.error);
    await loadGroupProfiles(panel, result.profile.id);
    panel.querySelector('[data-status]').textContent = `已儲存「${result.profile.name}」，共 ${result.profile.groups.length} 個社團。`;
  } catch (error) { panel.querySelector('[data-status]').textContent = '社團名單未儲存：' + error.message; }
}

function publishedGroupNames() {
  if (!/已在\s*\d+\s*個地方上架|Listed in\s*\d+\s*places/i.test(document.body.innerText)) {
    throw new Error('請先在「你的商品」打開已發布商品的社團清單。');
  }
  const commentPattern = /^\d+\s*(?:則留言|comments?)$/i;
  const commentNodes = [...document.querySelectorAll('div,span')].filter(element => {
    if (!visible(element) || !commentPattern.test(clean(element.innerText))) return false;
    return ![...element.children].some(child => commentPattern.test(clean(child.innerText)));
  });
  const groups = [];
  for (const commentNode of commentNodes) {
    let row = commentNode.parentElement;
    for (let depth = 0; row && depth < 6; depth++, row = row.parentElement) {
      const text = clean(String(row.innerText || '').replace(commentNode.innerText, ''));
      if (!text || text.length > 180) continue;
      const nestedComments = [...row.querySelectorAll('div,span')].filter(node => commentPattern.test(clean(node.innerText)));
      if (nestedComments.length > 3) continue;
      groups.push(text);
      break;
    }
  }
  return [...new Set(groups.map(clean).filter(name => name && !/^Marketplace$/i.test(name)))].slice(0, 20);
}

function publishedGroupScrollContainer() {
  const commentNode = [...document.querySelectorAll('div,span')].find(element => visible(element) && /^\d+\s*(?:則留言|comments?)$/i.test(clean(element.innerText)));
  let node = commentNode?.parentElement;
  while (node && node !== document.body) {
    if (node.scrollHeight > node.clientHeight + 80 && node.clientHeight > 180) return node;
    node = node.parentElement;
  }
  return null;
}

async function scanPublishedGroups(timeout = 45000) {
  const scroller = publishedGroupScrollContainer();
  if (!scroller) return publishedGroupNames();
  const original = scroller.scrollTop;
  const groups = new Set();
  scroller.scrollTop = 0;
  await sleep(400);
  const end = Date.now() + timeout;
  let previous = -1;
  while (Date.now() < end) {
    publishedGroupNames().forEach(name => groups.add(name));
    if (scroller.scrollTop === previous || scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) break;
    previous = scroller.scrollTop;
    scroller.scrollTop = Math.min(scroller.scrollTop + Math.max(160, scroller.clientHeight * .7), scroller.scrollHeight);
    await sleep(500);
  }
  publishedGroupNames().forEach(name => groups.add(name));
  scroller.scrollTop = original;
  return [...groups].slice(0, 20);
}

async function capturePublishedGroupProfile(panel) {
  try {
    panel.querySelector('[data-status]').textContent = '正在讀取已發布商品的社團清單…';
    const groups = await scanPublishedGroups();
    if (!groups.length) throw new Error('畫面中沒有讀取到社團；請確認社團清單已打開並載入完成。');
    const current = selectedProfile(panel);
    const name = panel.querySelector('[data-profile-name]').value.trim() || current?.name;
    if (!name) throw new Error('請先在「新組合名稱」輸入名稱，例如：台中主打。');
    const result = await send({type: 'SAVE_GROUP_PROFILE', profile: {
      id: current?.id, name, groups, requireAll: panel.querySelector('[data-require-all]').checked
    }});
    if (!result.ok) throw new Error(result.error);
    await loadGroupProfiles(panel, result.profile.id);
    panel.querySelector('[data-status]').textContent = `已從已發布商品儲存「${result.profile.name}」，共 ${result.profile.groups.length} 個社團。`;
  } catch (error) {
    panel.querySelector('[data-status]').textContent = '已發布社團未儲存：' + error.message;
  }
}

async function deleteSelectedProfile(panel) {
  const profile = selectedProfile(panel);
  if (!profile) { panel.querySelector('[data-status]').textContent = '目前沒有選擇社團組合。'; return; }
  if (!confirm(`刪除社團組合「${profile.name}」？`)) return;
  await send({type: 'DELETE_GROUP_PROFILE', id: profile.id});
  await loadGroupProfiles(panel);
  panel.querySelector('[data-status]').textContent = '社團組合已刪除。';
}

async function exportGroupProfiles(panel) {
  const result = await send({type: 'LIST_GROUP_PROFILES'});
  const profiles = result.profiles || [];
  if (!profiles.length) { panel.querySelector('[data-status]').textContent = '目前沒有可匯出的社團組合。'; return; }
  const payload = {
    format: '33-marketplace-group-profiles', version: 1,
    exportedAt: new Date().toISOString(), profiles
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `33-marketplace-groups-${new Date().toISOString().slice(0, 10)}.json`;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  panel.querySelector('[data-status]').textContent = `已匯出 ${profiles.length} 個社團組合。`;
}

async function importGroupProfilesFile(panel, file) {
  const input = panel.querySelector('[data-import-file]');
  try {
    if (!file) return;
    const payload = JSON.parse(await file.text());
    if (payload?.format !== '33-marketplace-group-profiles' || payload?.version !== 1) throw new Error('這不是 33 Marketplace 社團備份檔。');
    const result = await send({type: 'IMPORT_GROUP_PROFILES', profiles: payload.profiles});
    if (!result.ok) throw new Error(result.error);
    await loadGroupProfiles(panel, result.result.selectedId || '');
    panel.querySelector('[data-status]').textContent = `已匯入 ${result.result.imported} 個社團組合，共 ${result.result.groupCount} 個社團。`;
  } catch (error) {
    panel.querySelector('[data-status]').textContent = '匯入失敗：' + error.message;
  } finally { input.value = ''; }
}

async function saveFromPanel(panel) {
  const value = selector => panel.querySelector(selector).value.trim();
  const profile = selectedProfile(panel);
  const scheduleDate = panel.querySelector('[data-date]').value;
  const scheduleClock = panel.querySelector('[data-clock]').value;
  const job = {
    id: editingJobId || undefined,
    title: value('[data-title]'), price: value('[data-price]').replace(/[^\d]/g, ''),
    description: panel.querySelector('[data-description]').value.trim(), photos: folderPhotos,
    category: value('[data-category]') || '其他商品', condition: value('[data-condition]') || '二手 - 良好',
    stock: value('[data-stock]') || '列為有存貨', location: value('[data-location]') || '台中市',
    scheduledAt: `${scheduleDate}T${scheduleClock}`, autoPublish: panel.querySelector('[data-auto]').checked,
    backgroundMode: panel.querySelector('[data-background]').checked,
    speedMode: panel.querySelector('[data-speed]').value,
    queueDelayMinutes: Number(panel.querySelector('[data-delay]').value) || 5,
    groupProfile: profile ? {id: profile.id, name: profile.name, groups: [...profile.groups], requireAll: profile.requireAll !== false} : null
  };
  if (!job.title || !job.price || !job.description || !scheduleDate || !scheduleClock) {
    panel.querySelector('[data-status]').textContent = '請填寫標題、價格、文案與上架時間。';
    return;
  }
  if (!job.photos.length) {
    panel.querySelector('[data-status]').textContent = '請先選擇包含照片的案件資料夾。';
    return;
  }
  if (new Date(job.scheduledAt).getTime() <= Date.now()) {
    panel.querySelector('[data-status]').textContent = '上架時間必須晚於現在。';
    return;
  }
  if (job.autoPublish && !job.groupProfile) {
    const proceed = confirm('目前沒有選擇固定社團組合，將只發布到 Marketplace。確定儲存嗎？');
    if (!proceed) return;
  }
  const result = await send({type: 'SAVE_MARKETPLACE_JOB', job});
  const wasEditing = Boolean(editingJobId);
  if (result.ok) {
    resetForm(panel);
    panel.querySelector('[data-status]').textContent = wasEditing ? '排程修改完成。' : '排程已儲存。';
    await renderJobs(panel);
  } else panel.querySelector('[data-status]').textContent = result.error;
}

async function renderJobs(panel = document.getElementById(PANEL_ID)) {
  if (!panel) return;
  const result = await send({type: 'LIST_MARKETPLACE_JOBS'});
  const box = panel.querySelector('[data-jobs]');
  box.replaceChildren();
  for (const job of result.jobs || []) {
    const card = document.createElement('article');
    card.innerHTML = `<b></b><p></p><p></p><p data-step></p><p class="works-error"></p><div class="works-actions"><button data-edit>修改</button><button data-run class="secondary">立即執行</button><button data-focus-review class="secondary">前往確認頁</button><button data-confirm-publish>確認完成並發布</button><button data-mark-sent>人工確認已送出</button><button data-stop class="danger">停止並釋放隊列</button><button data-recheck class="secondary">重新檢查目前頁面</button><button data-confirm-review class="secondary">確認仍在審閱</button><button data-confirm-published>確認已上架</button><button data-mark-failed class="secondary">確認未上架，允許重試</button><button data-open-listing class="secondary">開啟剛上架商品</button><button data-delete-listing class="danger">刪除剛上架商品</button><button data-cancel class="secondary">取消</button><button data-delete class="danger">刪除紀錄</button></div>`;
    card.querySelector('b').textContent = job.title;
    card.querySelectorAll('p')[0].textContent = `${localDateTime(job.scheduledAt)}｜${statusText(job.status)}`;
    card.querySelectorAll('p')[1].textContent = `NT$${Number(job.price).toLocaleString('en-US')}｜照片 ${job.photoCount || 0} 張｜${job.groupProfile?.name || '只刊登 Marketplace'}｜${job.autoPublish ? '自動發布' : '停在確認頁'}｜${job.backgroundMode ? '背景執行' : '前景執行'}`;
    card.querySelector('[data-step]').textContent = `${job.currentStep || ''}${job.speedMode === 'slow' ? '｜慢速模式' : ''}｜案件間隔 ${job.queueDelayMinutes || 5} 分鐘`;
    card.querySelector('.works-error').textContent = job.lastError || job.listingUrl || '';
    card.querySelector('[data-edit]').disabled = job.status === 'running';
    card.querySelector('[data-run]').disabled = !['scheduled', 'failed', 'pending', 'queued'].includes(job.status);
    card.querySelector('[data-edit]').onclick = () => editJob(panel, job);
    card.querySelector('[data-run]').onclick = async () => { const response = await send({type: 'RUN_MARKETPLACE_JOB_NOW', id: job.id}); panel.querySelector('[data-status]').textContent = response.ok ? '案件已送入執行佇列。' : response.error; await renderJobs(panel); };
    card.querySelector('[data-focus-review]').hidden = job.status !== 'ready_review';
    card.querySelector('[data-focus-review]').onclick = async () => {
      const response = await send({type: 'FOCUS_MARKETPLACE_JOB', id: job.id});
      panel.querySelector('[data-status]').textContent = response.ok ? '已切換到這筆案件的確認頁。' : response.error;
    };
    card.querySelector('[data-confirm-publish]').hidden = job.status !== 'ready_review';
    card.querySelector('[data-confirm-publish]').onclick = async () => {
      const response = await send({type: 'CONTINUE_MARKETPLACE_JOB', id: job.id});
      panel.querySelector('[data-status]').textContent = response.ok ? '已通知原確認頁繼續發布，正在追蹤 Facebook 結果。' : response.error;
      await renderJobs(panel);
    };
    card.querySelector('[data-mark-sent]').hidden = !['ready_review', 'needs_attention', 'submitted_review'].includes(job.status);
    card.querySelector('[data-mark-sent]').onclick = async () => {
      if (!confirm('已在 Facebook 看見商品、審閱紀錄，或確認發布動作已送出？\n\n這只更新歷程，不會重新刊登。')) return;
      const response = await send({type: 'MARKETPLACE_JOB_MARK_SUBMITTED', id: job.id});
      panel.querySelector('[data-status]').textContent = response.ok ? '已標記為「已送出 Facebook」。' : response.error;
      await renderJobs(panel);
    };
    card.querySelector('[data-stop]').hidden = !['running', 'publishing', 'queued', 'ready_review'].includes(job.status);
    card.querySelector('[data-stop]').onclick = async () => {
      if (!confirm(`停止「${job.title}」並讓下一筆排程繼續？\n\n這只停止助手，不會刪除 Facebook 上已存在的商品。`)) return;
      const response = await send({type: 'STOP_MARKETPLACE_JOB', id: job.id});
      panel.querySelector('[data-status]').textContent = response.ok ? '已停止此案件並釋放後續隊列。' : response.error;
      await renderJobs(panel);
    };
    card.querySelector('[data-recheck]').hidden = !['needs_attention', 'submitted_review'].includes(job.status);
    card.querySelector('[data-recheck]').onclick = async () => {
      const outcome = listingOutcome(job);
      if (!outcome || outcome.failed) {
        panel.querySelector('[data-status]').textContent = '目前頁面找不到這筆商品的明確狀態；請先開啟 Facebook「你的商品」再重試。';
        return;
      }
      const response = await send({type: 'MARKETPLACE_JOB_RECONCILE', id: job.id, published: outcome.published, submitted: outcome.submitted, listingUrl: outcome.listingUrl || ''});
      panel.querySelector('[data-status]').textContent = response.ok ? (outcome.submitted ? '已同步為 Facebook 審閱中。' : '已同步為上架成功。') : response.error;
      await renderJobs(panel);
    };
    card.querySelector('[data-confirm-review]').hidden = job.status !== 'needs_attention';
    card.querySelector('[data-confirm-review]').onclick = async () => {
      if (!confirm('已在 Facebook「你的商品」確認這筆商品仍在審閱中？')) return;
      const response = await send({type: 'MARKETPLACE_JOB_CONFIRM_STATUS', id: job.id, status: 'submitted_review'});
      panel.querySelector('[data-status]').textContent = response.ok ? '已人工確認為 Facebook 審閱中。' : response.error;
      await renderJobs(panel);
    };
    card.querySelector('[data-confirm-published]').hidden = !['needs_attention', 'submitted_review'].includes(job.status);
    card.querySelector('[data-confirm-published]').onclick = async () => {
      if (!confirm('已在 Facebook「你的商品」確認這筆商品成功上架？\n\n請勿只憑發布按鈕判斷。')) return;
      const exactUrl = marketplaceItemId(location.href) ? location.href : '';
      const response = await send({type: 'MARKETPLACE_JOB_CONFIRM_STATUS', id: job.id, status: 'published', listingUrl: exactUrl});
      panel.querySelector('[data-status]').textContent = response.ok ? '已人工確認為上架成功。' : response.error;
      await renderJobs(panel);
    };
    card.querySelector('[data-mark-failed]').hidden = job.status !== 'needs_attention';
    card.querySelector('[data-mark-failed]').onclick = async () => {
      if (!confirm('請先確認 Facebook「你的商品」中沒有這次的新刊登。\n\n確定標記為未上架，讓此案件可以重新執行嗎？')) return;
      const response = await send({type: 'MARKETPLACE_JOB_NOT_PUBLISHED', id: job.id});
      panel.querySelector('[data-status]').textContent = response.ok ? '已標記為未上架，可以修改時間或立即重試。' : response.error;
      await renderJobs(panel);
    };
    card.querySelector('[data-open-listing]').hidden = job.status !== 'published' || !job.listingUrl;
    card.querySelector('[data-open-listing]').onclick = async () => {
      const response = await send({type: 'OPEN_MARKETPLACE_LISTING', id: job.id});
      panel.querySelector('[data-status]').textContent = response.ok ? '已開啟這次上架的 Marketplace 商品。請先不要刪除。' : response.error;
    };
    card.querySelector('[data-delete-listing]').hidden = job.status !== 'published' || !job.listingUrl;
    card.querySelector('[data-delete-listing]').onclick = async () => {
      if (!confirm(`確定刪除 Facebook 商品「${job.title}」？\n\n系統會選擇「否，未售出」，刪除失敗時不會改動其他同名商品。`)) return;
      const response = await send({type: 'DELETE_PUBLISHED_MARKETPLACE_LISTING', id: job.id});
      panel.querySelector('[data-status]').textContent = response.ok ? '正在開啟 Marketplace 並刪除這次的確切刊登…' : response.error;
      await renderJobs(panel);
    };
    card.querySelector('[data-cancel]').disabled = ['running', 'published', 'submitted_review', 'ready_review', 'cancelled'].includes(job.status);
    card.querySelector('[data-cancel]').onclick = async () => { const response = await send({type: 'CANCEL_MARKETPLACE_JOB', id: job.id}); panel.querySelector('[data-status]').textContent = response.ok ? '排程已取消。' : response.error; await renderJobs(panel); };
    card.querySelector('[data-delete]').onclick = async () => { if (confirm(`刪除排程「${job.title}」？`)) { await send({type: 'DELETE_MARKETPLACE_JOB', id: job.id}); renderJobs(panel); } };
    card.querySelector('[data-delete]').disabled = job.status === 'running';
    box.append(card);
  }
}

function deleteKeywordsFromPanel(panel) {
  return [...new Set(panel.querySelector('[data-delete-keywords]').value
    .split(/[\n,，]+/).map(value => clean(value)).filter(Boolean))];
}

function resetDeleteRuleForm(panel) {
  editingDeleteRuleId = '';
  panel.querySelector('[data-delete-name]').value = '';
  panel.querySelector('[data-delete-mode]').value = 'any';
  panel.querySelector('[data-delete-keywords]').value = '';
  panel.querySelector('[data-delete-speed]').value = 'normal';
  panel.querySelector('[data-delete-delay]').value = '3';
  panel.querySelector('[data-delete-background]').checked = true;
  panel.querySelector('[data-delete-auto]').checked = false;
  panel.querySelector('[data-save-delete]').textContent = '儲存刪除排程';
  quickDeleteTime(panel, 30);
}

async function saveDeleteRuleFromPanel(panel) {
  const scheduledDate = panel.querySelector('[data-delete-date]').value;
  const scheduledClock = panel.querySelector('[data-delete-clock]').value;
  const keywords = deleteKeywordsFromPanel(panel);
  const matchMode = panel.querySelector('[data-delete-mode]').value;
  if (!panel.querySelector('[data-delete-name]').value.trim() || !keywords.length || !scheduledDate || !scheduledClock) {
    panel.querySelector('[data-status]').textContent = '請填寫刪除排程名稱、關鍵字與刪除時間。';
    return;
  }
  if (matchMode === 'exact' && keywords.length !== 1) {
    panel.querySelector('[data-status]').textContent = '完整標題符合模式只能輸入一個完整標題。';
    return;
  }
  const autoDelete = panel.querySelector('[data-delete-auto]').checked;
  if (autoDelete) {
    const description = matchMode === 'exact' ? `完整標題「${keywords[0]}」` : `${matchMode === 'all' ? '全部' : '任一'}關鍵字：${keywords.join('、')}`;
    if (!confirm(`到時間將直接刪除所有符合 ${description} 的商品。\n\n刪除原因固定選「否，未售出」。確定儲存嗎？`)) return;
  }
  const response = await send({type: 'SAVE_DELETE_RULE', rule: {
    id: editingDeleteRuleId || undefined,
    name: panel.querySelector('[data-delete-name]').value.trim(),
    matchMode, keywords,
    scheduledAt: `${scheduledDate}T${scheduledClock}`,
    autoDelete,
    backgroundMode: panel.querySelector('[data-delete-background]').checked,
    speedMode: panel.querySelector('[data-delete-speed]').value,
    queueDelayMinutes: Number(panel.querySelector('[data-delete-delay]').value) || 3
  }});
  if (!response.ok) {
    panel.querySelector('[data-status]').textContent = response.error;
    return;
  }
  resetDeleteRuleForm(panel);
  panel.querySelector('[data-status]').textContent = '刪除排程已儲存。';
  await renderDeleteRules(panel);
}

async function editDeleteRule(panel, summary) {
  const response = await send({type: 'GET_DELETE_RULE', id: summary.id});
  if (!response.ok) { panel.querySelector('[data-status]').textContent = response.error; return; }
  const rule = response.rule;
  editingDeleteRuleId = rule.id;
  panel.querySelector('[data-delete-name]').value = rule.name || '';
  panel.querySelector('[data-delete-mode]').value = rule.matchMode || 'exact';
  panel.querySelector('[data-delete-keywords]').value = (rule.keywords || []).join('\n');
  const [day, clock] = dateTimeInputValue(new Date(rule.scheduledAt)).split('T');
  panel.querySelector('[data-delete-date]').value = day;
  panel.querySelector('[data-delete-clock]').value = clock;
  panel.querySelector('[data-delete-speed]').value = rule.speedMode || 'normal';
  panel.querySelector('[data-delete-delay]').value = rule.queueDelayMinutes || 3;
  panel.querySelector('[data-delete-background]').checked = rule.backgroundMode !== false;
  panel.querySelector('[data-delete-auto]').checked = rule.autoDelete === true;
  panel.querySelector('[data-save-delete]').textContent = '儲存刪除修改';
  panel.querySelector('[data-status]').textContent = `正在修改刪除排程「${rule.name}」。`;
  panel.querySelector('.works-delete-center').open = true;
  panel.querySelector('.works-delete-center').scrollIntoView({block: 'start'});
}

async function renderDeleteRules(panel = document.getElementById(PANEL_ID)) {
  if (!panel) return;
  const response = await send({type: 'LIST_DELETE_RULES'});
  const box = panel.querySelector('[data-delete-rules]');
  box.replaceChildren();
  for (const rule of response.rules || []) {
    const card = document.createElement('article');
    card.className = 'works-delete-rule';
    card.innerHTML = `<b></b><p data-meta></p><p data-match></p><p data-step></p><p class="works-error"></p><div data-candidates></div><div class="works-actions"><button data-edit>修改</button><button data-run class="secondary">立即掃描／執行</button><button data-confirm>確認刪除清單</button><button data-cancel class="secondary">取消</button><button data-remove class="danger">刪除紀錄</button></div>`;
    card.querySelector('b').textContent = rule.name;
    card.querySelector('[data-meta]').textContent = `${localDateTime(rule.scheduledAt)}｜${statusText(rule.status)}｜${rule.autoDelete ? '到時直接刪除' : '先預覽確認'}`;
    const modeName = rule.matchMode === 'exact' ? '完整標題' : (rule.matchMode === 'all' ? '包含全部' : '包含任一');
    card.querySelector('[data-match]').textContent = `${modeName}：${(rule.keywords || []).join('、')}`;
    card.querySelector('[data-step]').textContent = `${rule.currentStep || ''}｜規則間隔 ${rule.queueDelayMinutes || 3} 分鐘`;
    card.querySelector('.works-error').textContent = rule.lastError || '';
    const candidates = card.querySelector('[data-candidates]');
    if (rule.candidates?.length) {
      const title = document.createElement('small');
      title.textContent = `即將刪除 ${rule.candidates.length} 筆：`;
      candidates.append(title);
      const list = document.createElement('ul');
      rule.candidates.forEach(item => { const li = document.createElement('li'); li.textContent = item.title || item.itemId; list.append(li); });
      candidates.append(list);
    }
    card.querySelector('[data-edit]').disabled = ['scanning', 'deleting'].includes(rule.status);
    card.querySelector('[data-edit]').onclick = () => editDeleteRule(panel, rule);
    card.querySelector('[data-run]').disabled = !['scheduled', 'failed', 'pending', 'queued', 'completed', 'partial'].includes(rule.status);
    card.querySelector('[data-run]').onclick = async () => {
      const result = await send({type: 'RUN_DELETE_RULE_NOW', id: rule.id});
      panel.querySelector('[data-status]').textContent = result.ok ? '刪除規則已送入執行佇列。' : result.error;
      await renderDeleteRules(panel);
    };
    card.querySelector('[data-confirm]').hidden = rule.status !== 'awaiting_confirmation';
    card.querySelector('[data-confirm]').onclick = async () => {
      const names = (rule.candidates || []).map(item => item.title || item.itemId).join('\n');
      if (!confirm(`確定刪除以下 ${rule.candidates?.length || 0} 筆 Facebook 商品？\n\n${names}\n\n刪除原因將選擇「否，未售出」。`)) return;
      const result = await send({type: 'CONFIRM_DELETE_RULE', id: rule.id});
      panel.querySelector('[data-status]').textContent = result.ok ? '已確認清單，正在逐筆刪除。' : result.error;
      await renderDeleteRules(panel);
    };
    card.querySelector('[data-cancel]').disabled = ['completed', 'cancelled'].includes(rule.status);
    card.querySelector('[data-cancel]').onclick = async () => {
      const result = await send({type: 'CANCEL_DELETE_RULE', id: rule.id});
      panel.querySelector('[data-status]').textContent = result.ok ? '刪除排程已取消。' : result.error;
      await renderDeleteRules(panel);
    };
    card.querySelector('[data-remove]').disabled = ['scanning', 'deleting'].includes(rule.status);
    card.querySelector('[data-remove]').onclick = async () => {
      if (!confirm(`刪除排程紀錄「${rule.name}」？\n\n這不會刪除 Facebook 商品。`)) return;
      await send({type: 'DELETE_DELETE_RULE', id: rule.id});
      await renderDeleteRules(panel);
    };
    box.append(card);
  }
}

async function editJob(panel, job) {
  panel.querySelector('[data-status]').textContent = '正在載入案件照片…';
  const response = await send({type: 'GET_MARKETPLACE_JOB', id: job.id});
  if (!response.ok) { panel.querySelector('[data-status]').textContent = response.error; return; }
  job = response.job;
  editingJobId = job.id;
  folderPhotos = (job.photos || []).map(photo => ({...photo}));
  const set = (selector, value) => { panel.querySelector(selector).value = value ?? ''; };
  set('[data-title]', job.title); set('[data-price]', job.price); set('[data-description]', job.description);
  set('[data-category]', job.category); set('[data-condition]', job.condition); set('[data-stock]', job.stock); set('[data-location]', job.location);
  const [jobDate, jobClock] = dateTimeInputValue(new Date(job.scheduledAt)).split('T');
  set('[data-date]', jobDate); set('[data-clock]', jobClock); set('[data-speed]', job.speedMode || 'normal'); set('[data-delay]', job.queueDelayMinutes || 5);
  panel.querySelector('[data-auto]').checked = Boolean(job.autoPublish);
  panel.querySelector('[data-background]').checked = job.backgroundMode !== false;
  if (job.groupProfile?.id) await loadGroupProfiles(panel, job.groupProfile.id);
  panel.querySelector('[data-folder-summary]').textContent = `已載入排程照片 ${folderPhotos.length} 張；若不需更換，不必重新選擇資料夾。`;
  panel.querySelector('[data-save]').textContent = '儲存修改';
  panel.querySelector('[data-status]').textContent = `正在修改「${job.title}」。`;
  renderPhotoPreview(panel);
  panel.querySelector('.works-body').scrollTop = 0;
}

function fieldLabel(element) {
  const direct = clean(element.getAttribute('aria-label') || element.getAttribute('placeholder'));
  if (direct) return direct;
  let node = element.parentElement;
  for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
    const label = clean(node.innerText);
    if (label && label.length < 80) return label;
  }
  return '';
}

function nativeSetter(element, value) {
  const proto = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
  element.dispatchEvent(new Event('input', {bubbles: true}));
  element.dispatchEvent(new Event('change', {bubbles: true}));
}

function findField(labels, required = true) {
  const scope = document.querySelector('[role="main"]') || document;
  const fields = [...scope.querySelectorAll('input,textarea')].filter(element => visible(element) && element.type !== 'file');
  const matches = fields.filter(element => labels.some(label => fieldLabel(element) === label));
  if (matches.length === 1) return matches[0];
  if (required) throw new Error(`無法唯一辨識欄位：${labels[0]}`);
  return null;
}

async function waitFor(test, timeout = 15000, interval = 250) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = test();
    if (value) return value;
    await sleep(interval);
  }
  throw new Error('等待 Facebook 畫面逾時。');
}

async function ensureMoreDetails() {
  const toggle = [...document.querySelectorAll('button,[role="button"]')].find(element => visible(element) && /更多詳情|More details/i.test(clean(element.innerText || element.getAttribute('aria-label'))));
  if (toggle && toggle.getAttribute('aria-expanded') !== 'true') {
    toggle.click();
    await sleep(600);
  }
}

function choiceKey(value) {
  return clean(value)
    .normalize('NFKC')
    .replace(/[\s\-‐‑‒–—―﹘﹣－·•・:：_]/g, '')
    .toLowerCase();
}

function comboForLabel(label) {
  const key = choiceKey(label);
  return [...document.querySelectorAll('[role="combobox"]')]
    .filter(visible)
    .find(element => {
      const text = `${element.getAttribute('aria-label') || ''} ${element.innerText || ''}`;
      return choiceKey(text).startsWith(key) || choiceKey(fieldLabel(element)).startsWith(key);
    });
}

function comboHasOption(combo, option) {
  const selected = `${combo?.getAttribute('aria-label') || ''} ${combo?.innerText || ''}`;
  return Boolean(combo && choiceKey(selected).includes(choiceKey(option)));
}

async function selectCombo(label, option, limits = {page: 45000, pause: 800}) {
  const optionKey = choiceKey(option);
  const attemptTimeout = Math.min(limits.page, limits.page >= 100000 ? 30000 : 20000);
  let lastReason = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const combo = comboForLabel(label);
    if (!combo) {
      lastReason = '找不到選單';
      await sleep(limits.pause * attempt);
      continue;
    }
    if (comboHasOption(combo, option)) return;
    combo.scrollIntoView({block: 'center'});
    combo.click();
    try {
      const choice = await waitFor(() => {
        const roleChoice = [...document.querySelectorAll('[role="option"],[role="menuitem"],[role="radio"]')]
          .find(element => visible(element) && choiceKey(element.innerText || element.getAttribute('aria-label')) === optionKey);
        if (roleChoice) return roleChoice;
        const textChoice = [...document.querySelectorAll('div,span')].find(element => {
          if (!visible(element) || choiceKey(element.innerText) !== optionKey) return false;
          return ![...element.children].some(child => choiceKey(child.innerText) === optionKey);
        });
        return textChoice?.closest('[role="option"],[role="menuitem"],[role="radio"],[role="button"]') || textChoice;
      }, attemptTimeout);
      choice.scrollIntoView({block: 'center'});
      choice.click();
      await sleep(limits.pause * attempt);
      await waitFor(() => {
        const current = comboForLabel(label);
        return current && comboHasOption(current, option);
      }, attemptTimeout);
      return;
    } catch {
      lastReason = `第 ${attempt} 次選取後 Facebook 尚未回寫`;
      document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape', bubbles: true}));
      await sleep(limits.pause * attempt);
    }
  }
  throw new Error(`${lastReason || 'Facebook 沒有回應'}；已重試 3 次`);
}

async function uploadPhotos(job, limits = timing(job)) {
  const requestId = crypto.randomUUID();
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { window.removeEventListener('message', receive); reject(new Error('Facebook 照片上傳回應逾時。')); }, Math.min(limits.photo, 30000));
    function receive(event) {
      if (event.source !== window || event.data?.source !== '33works-marketplace-page' || event.data.requestId !== requestId) return;
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      event.data.ok ? resolve(event.data) : reject(new Error(event.data.error || '照片上傳失敗。'));
    }
    window.addEventListener('message', receive);
    window.postMessage({source: '33works-marketplace-extension', type: 'UPLOAD_PHOTOS', requestId, photos: job.photos.slice(0, MAX_PHOTOS)}, '*');
  });
  if (result.assigned !== job.photos.length) throw new Error(`照片只交付 ${result.assigned}/${job.photos.length} 張。`);
  await waitFor(() => {
    const match = document.body.innerText.match(/相片\s*·\s*(\d+)\s*[／/]\s*10/);
    return match && Number(match[1]) >= job.photos.length;
  }, limits.photo);
  await sleep(limits.photoSettle);
  await waitFor(() => {
    const match = document.body.innerText.match(/相片\s*·\s*(\d+)\s*[／/]\s*10/);
    return match && Number(match[1]) >= job.photos.length;
  }, limits.photo);
}

function clickButton(names) {
  const candidates = [...document.querySelectorAll('button,[role="button"]')].filter(visible);
  const button = candidates.find(element => names.includes(clean(element.innerText || element.getAttribute('aria-label'))));
  if (!button) throw new Error(`找不到按鈕：${names[0]}`);
  if (button.getAttribute('aria-disabled') === 'true' || button.disabled) throw new Error(`按鈕尚未可用：${names[0]}`);
  button.click();
}

function readyButton(names) {
  return [...document.querySelectorAll('button,[role="button"]')].find(element => {
    const name = clean(element.innerText || element.getAttribute('aria-label'));
    return visible(element) && names.includes(name) && element.getAttribute('aria-disabled') !== 'true' && !element.disabled;
  });
}

function listingOutcome(job) {
  const pageText = clean(document.body.innerText);
  if (/重複刊登|刊登商品重複|重複的刊登|duplicate listing|looks like another item/i.test(pageText)) {
    return {failed: true, error: 'Facebook 判定這次為重複刊登，商品沒有成功建立。'};
  }
  const currentId = marketplaceItemId(location.href);
  if (currentId) return {published: true, submitted: false, listingUrl: location.href};
  const title = clean(job.title);
  for (const link of document.querySelectorAll('a[href*="/marketplace/item/"]')) {
    let node = link;
    for (let depth = 0; node && depth < 9; depth++, node = node.parentElement) {
      const text = clean(node.innerText);
      if (!text.includes(title)) continue;
      const review = /正在檢閱中|審閱中|in review/i.test(text);
      return {published: !review, submitted: review, listingUrl: link.href};
    }
  }
  if (pageText.includes(title) && /正在檢閱中|審閱中|in review/i.test(pageText)) {
    return {published: false, submitted: true, listingUrl: location.href};
  }
  return null;
}

async function watchPublishOutcome(job, limits = timing(job)) {
  try {
    const outcome = await waitFor(() => listingOutcome(job), Math.max(limits.page, 120000), 500);
    if (outcome.failed) {
      await send({type: 'MARKETPLACE_JOB_RESULT', id: job.id, ok: false, error: outcome.error, listingUrl: location.href});
      return;
    }
    await send({type: 'MARKETPLACE_JOB_RESULT', id: job.id, ok: true, ...outcome});
    const panel = document.getElementById(PANEL_ID);
    if (panel) panel.querySelector('[data-status]').textContent = outcome.submitted
      ? 'Facebook 已收到刊登，目前正在審閱；不會再次重發。'
      : 'Marketplace 上架完成。';
  } catch {
    await send({type: 'MARKETPLACE_JOB_UNCERTAIN', id: job.id, url: location.href}).catch(() => {});
  }
}

async function finishPublishClick(job, limits) {
  await progress(job, '已確認，正在按下發布');
  const button = readyButton(['發佈', '發布', 'Publish']);
  if (!button) throw new Error('目前畫面找不到可按的「發布」，請確認仍停在這筆案件的發布前頁面。');
  const started = await send({type: 'MARKETPLACE_PUBLISH_CLICKED', id: job.id});
  if (!started.ok) throw new Error(started.error || '無法開始追蹤發布結果。');
  button.click();
  const panel = document.getElementById(PANEL_ID);
  if (panel) panel.querySelector('[data-status]').textContent = '已送出 Facebook；平台審閱不會阻塞下一個案件。';
}

async function continueReviewedPublish(job) {
  const panel = document.getElementById(PANEL_ID);
  try {
    if (!location.pathname.startsWith('/marketplace/create/item')) {
      throw new Error('請回到這筆案件原本的 Facebook 發布前確認頁，再按此按鈕。');
    }
    const limits = timing(job);
    const continueButton = readyButton(['繼續', 'Continue']);
    if (continueButton) {
      await progress(job, '人工確認完成，正在進入發布頁');
      continueButton.click();
      await sleep(limits.pause);
    }
    await waitFor(() => readyButton(['發佈', '發布', 'Publish']), limits.page);
    await finishPublishClick(job, limits);
  } catch (error) {
    if (panel) panel.querySelector('[data-status]').textContent = '無法繼續發布：' + error.message;
  }
}

async function selectConfiguredGroups(job, limits) {
  const profile = job.groupProfile;
  if (!profile?.groups?.length) return {selected: [], missing: []};
  await waitFor(() => /在更多地方上架|List in more places/i.test(document.body.innerText), limits.page);
  const desired = new Map(profile.groups.map(name => [clean(name), name]));
  const found = new Set();
  const scroller = await waitFor(() => groupScrollContainer(), limits.page);
  scroller.scrollTop = 0;
  const end = Date.now() + limits.groups;
  let previous = -1;
  while (Date.now() < end) {
    for (const item of pageGroupCheckboxes()) {
      const key = clean(item.name);
      if (!desired.has(key)) continue;
      found.add(key);
      if (!isChecked(item.element)) {
        item.element.click();
        await sleep(limits.pause);
        if (!isChecked(item.element)) throw new Error(`社團無法勾選：${desired.get(key)}`);
      }
    }
    if (found.size === desired.size) break;
    if (scroller.scrollTop === previous || scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) break;
    previous = scroller.scrollTop;
    scroller.scrollTop = Math.min(scroller.scrollTop + Math.max(180, scroller.clientHeight * .72), scroller.scrollHeight);
    await sleep(limits.pause);
  }
  scroller.scrollTop = 0;
  const missing = [...desired].filter(([key]) => !found.has(key)).map(([, name]) => name);
  if (missing.length && profile.requireAll !== false) throw new Error(`必要社團未找到：${missing.join('、')}`);
  return {selected: [...found].map(key => desired.get(key)), missing};
}

async function runMarketplaceJob(job) {
  try {
    const limits = timing(job);
    await progress(job, '等待 Marketplace 頁面載入');
    await waitFor(() => location.pathname.startsWith('/marketplace/create/item'), limits.page);
    await waitFor(() => [...document.querySelectorAll('input')].some(element => fieldLabel(element) === '標題'), limits.page);
    await progress(job, '正在填寫商品資料');
    await ensureMoreDetails();
    nativeSetter(findField(['標題', 'Title']), job.title);
    nativeSetter(findField(['價格', 'Price']), String(job.price));
    nativeSetter(findField(['說明', '描述', '商品說明', 'Description']), job.description);
    const stageErrors = [];
    await progress(job, `正在上傳 ${job.photos.length} 張照片`);
    try { await uploadPhotos(job, limits); } catch (error) { stageErrors.push('照片：' + error.message); }
    await progress(job, `照片已到齊並穩定等待 ${Math.round(limits.photoSettle / 1000)} 秒，正在設定其他欄位`);
    try { await selectCombo('類別', job.category || '其他商品', limits); } catch (error) { stageErrors.push('類別：' + error.message); }
    try { await selectCombo('狀況', job.condition || '二手 - 良好', limits); } catch (error) { stageErrors.push('狀況：' + error.message); }
    try { await selectCombo('存貨狀況', job.stock || '列為有存貨', limits); } catch (error) { stageErrors.push('存貨：' + error.message); }
    const locationField = findField(['地點', 'Location'], false);
    if (locationField && clean(locationField.value) !== clean(job.location)) nativeSetter(locationField, job.location);
    for (const label of ['發佈後推廣商品資訊', '對朋友隱藏']) {
      const checkbox = document.querySelector(`input[aria-label="${label}"]`);
      if (checkbox?.getAttribute('aria-checked') === 'true') checkbox.click();
    }
    if (stageErrors.length) {
      const warning = '部分欄位需人工確認｜' + stageErrors.join('｜');
      await send({type: 'MARKETPLACE_JOB_RESULT', id: job.id, ok: true, published: false, warning, listingUrl: location.href});
      const panel = buildPanel();
      panel.querySelector('[data-status]').textContent = `${warning}。原分頁已保留，補選後可按「確認完成並發布」。`;
      return;
    }
    if (!job.groupProfile?.groups?.length && !job.autoPublish) {
      await send({type: 'MARKETPLACE_JOB_RESULT', id: job.id, ok: true, published: false});
      buildPanel().querySelector('[data-status]').textContent = '案件已填入，依設定停在確認頁。';
      return;
    }
    await progress(job, '商品資料完成，準備進入社團選擇');
    await waitFor(() => readyButton(['繼續', 'Continue']), limits.page);
    clickButton(['繼續', 'Continue']);
    await sleep(limits.pause);
    if (job.groupProfile?.groups?.length) {
      await progress(job, `正在選擇「${job.groupProfile.name}」社團`);
      const groupResult = await selectConfiguredGroups(job, limits);
      if (groupResult.missing.length) await progress(job, `已選 ${groupResult.selected.length} 個，另有 ${groupResult.missing.length} 個社團未找到`);
      else await progress(job, `社團已全部選好（${groupResult.selected.length} 個）`);
    }
    await waitFor(() => readyButton(['發佈', '發布', 'Publish']), limits.page);
    if (!job.autoPublish) {
      await send({type: 'MARKETPLACE_JOB_RESULT', id: job.id, ok: true, published: false, listingUrl: location.href});
      buildPanel().querySelector('[data-status]').textContent = '商品與固定社團已選好，停在發布前確認頁。';
      return;
    }
    await finishPublishClick(job, limits);
  } catch (error) {
    await send({type: 'MARKETPLACE_JOB_RESULT', id: job.id, ok: false, error: error.message, listingUrl: location.href});
    const panel = buildPanel();
    panel.querySelector('[data-status]').textContent = '自動上架停止：' + error.message;
  }
}

function marketplaceItemId(url) {
  const value = String(url || '');
  const direct = value.match(/\/marketplace\/item\/(\d+)/)?.[1];
  if (direct) return direct;
  const params = new URL(value, location.origin).searchParams;
  return params.get('target_id') || params.get('item_id') || params.get('listing_id') || '';
}

function exactListingCard(itemId, title) {
  const links = [...document.querySelectorAll('a[href]')].filter(link => marketplaceItemId(link.href) === itemId);
  for (const link of links) {
    let node = link;
    for (let depth = 0; node && depth < 10; depth++, node = node.parentElement) {
      const more = moreOptionsButton(node);
      if (more && clean(node.innerText).includes(clean(title))) return {card: node, more};
    }
  }
  return null;
}

function clickExactText(scope, role, names) {
  const candidates = [...scope.querySelectorAll(`[role="${role}"],button`)].filter(visible);
  const target = candidates.find(element => names.includes(clean(element.innerText || element.getAttribute('aria-label'))));
  if (!target) throw new Error(`找不到「${names[0]}」。`);
  target.click();
  return target;
}

function controlText(element) {
  return clean(element?.innerText || element?.textContent || element?.getAttribute?.('aria-label') || element?.getAttribute?.('title'));
}

function visibleFacebookDialogs() {
  return [...document.querySelectorAll('[role="dialog"]')]
    .filter(dialog => visible(dialog) && !dialog.closest(`#${PANEL_ID}`));
}

function topFacebookDialog(pattern = null) {
  const dialogs = visibleFacebookDialogs();
  if (!dialogs.length) return null;
  if (!pattern) return dialogs.at(-1);
  return [...dialogs].reverse().find(dialog => pattern.test(clean(dialog.innerText || dialog.textContent))) || null;
}

function visibleFacebookAction(dialog, names) {
  const exact = element => names.includes(controlText(element)) && visible(element) && elementEnabled(element);
  const scoped = [...(dialog?.querySelectorAll?.('button,[role="button"]') || [])].filter(exact);
  if (scoped.length) return scoped.at(-1);
  const global = [...document.querySelectorAll('button,[role="button"]')]
    .filter(element => !element.closest(`#${PANEL_ID}`) && exact(element));
  return global.at(-1) || null;
}

function deleteRuleMatches(rule, text) {
  const haystack = clean(text).toLocaleLowerCase('zh-Hant');
  const keys = (rule.keywords || []).map(value => clean(value).toLocaleLowerCase('zh-Hant')).filter(Boolean);
  if (!keys.length) return false;
  if (rule.matchMode === 'exact') return haystack === keys[0];
  if (rule.matchMode === 'all') return keys.every(key => haystack.includes(key));
  return keys.some(key => haystack.includes(key));
}

function listingCandidateTitle(card, link, itemId) {
  const lines = String(card?.innerText || '').split(/\n+/).map(clean).filter(Boolean);
  const priceIndex = lines.findIndex(line => /^(?:NT\$|\$)\s*[\d,]+/i.test(line));
  if (priceIndex > 0 && lines[priceIndex - 1].length <= 220) return lines[priceIndex - 1];
  const linkTitles = [...(card?.querySelectorAll?.('a[href]') || [])]
    .filter(item => marketplaceItemId(item.href) === itemId)
    .map(item => clean(item.innerText || item.getAttribute('aria-label')))
    .filter(text => text.length >= 3 && text.length <= 220 && !/^(?:NT\$|\$)/i.test(text));
  const direct = clean(link?.innerText || link?.getAttribute('aria-label'));
  if (direct.length >= 3 && direct.length <= 220 && !/^(?:NT\$|\$)/i.test(direct)) linkTitles.push(direct);
  return linkTitles.sort((a, b) => b.length - a.length)[0] || '';
}

function listingCardForLink(link) {
  let node = link;
  for (let depth = 0; node && depth < 12; depth++, node = node.parentElement) {
    const text = clean(node.innerText);
    if (!/(?:NT\$|\$)\s*[\d,]+/i.test(text)) continue;
    const hasListingAction = [...(node.querySelectorAll?.('button,[role="button"]') || [])].some(button =>
      /標示為缺貨|立即推廣|分享|Mark as pending|Boost|Share/i.test(clean(button.innerText || button.getAttribute('aria-label')))
    );
    if (hasListingAction) return node;
  }
  return null;
}

function listingLinks() {
  return [...document.querySelectorAll('a[href]')].filter(link => marketplaceItemId(link.href));
}

function moreOptionsButton(card) {
  const buttons = [...(card?.querySelectorAll?.('button,[role="button"]') || [])].filter(visible);
  return buttons.find(button => /更多(?:選項|動作)?|More (?:options|actions)/i.test(
    clean(button.innerText || button.getAttribute('aria-label') || button.getAttribute('title'))
  )) || buttons.find(button => button.getAttribute('aria-haspopup') === 'menu' &&
    !/分享|Share|推廣|Boost/i.test(clean(button.innerText || button.getAttribute('aria-label'))));
}

function titleFromMoreButton(button) {
  const label = clean(button?.getAttribute('aria-label') || button?.innerText || button?.getAttribute('title'));
  return clean(label
    .replace(/適用的更多(?:選項|動作).*$/i, '')
    .replace(/(?:的)?更多(?:選項|動作).*$/i, '')
    .replace(/(?:More options|More actions)(?: for)?\s*/i, ''));
}

function listingCardForMoreButton(more) {
  const title = titleFromMoreButton(more);
  let node = more;
  for (let depth = 0; node && depth < 12; depth++, node = node.parentElement) {
    const text = clean(node.innerText);
    if (!/(?:NT\$|\$)\s*[\d,]+/i.test(text)) continue;
    if (title && !text.includes(title)) continue;
    return node;
  }
  return null;
}

function textHash(value) {
  let hash = 2166136261;
  for (const character of String(value || '')) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function candidateIdentity(candidate) {
  return candidate?.itemId || candidate?.candidateId || '';
}

function listingCardDescriptors() {
  const descriptors = [];
  const occurrence = new Map();
  const moreButtons = [...document.querySelectorAll('button,[role="button"]')].filter(button => {
    if (!visible(button)) return false;
    const label = clean(button.getAttribute('aria-label') || button.innerText || button.getAttribute('title'));
    return /適用的更多(?:選項|動作)|More (?:options|actions)/i.test(label);
  });
  for (const more of moreButtons) {
    const card = listingCardForMoreButton(more);
    if (!card) continue;
    const links = [...card.querySelectorAll('a[href]')];
    const itemLink = links.find(link => marketplaceItemId(link.href));
    const itemId = marketplaceItemId(itemLink?.href);
    const title = titleFromMoreButton(more) || listingCandidateTitle(card, itemLink, itemId);
    if (!title) continue;
    const text = clean(card.innerText);
    const price = text.match(/(?:NT\$|\$)\s*[\d,]+/i)?.[0] || '';
    const listed = text.match(/\d{1,2}\/\d{1,2}\s*上架/i)?.[0] || '';
    const base = `${title}|${price}|${listed}`;
    const ordinal = (occurrence.get(base) || 0) + 1;
    occurrence.set(base, ordinal);
    descriptors.push({
      itemId,
      candidateId: itemId || `card-${textHash(base)}-${ordinal}`,
      ordinal,
      title,
      url: itemLink?.href || '',
      card,
      more
    });
  }
  if (descriptors.length) return descriptors;
  for (const link of listingLinks()) {
    const itemId = marketplaceItemId(link.href);
    const card = listingCardForLink(link);
    const more = moreOptionsButton(card);
    if (!itemId || !card || !more || descriptors.some(item => item.itemId === itemId)) continue;
    const title = listingCandidateTitle(card, link, itemId);
    if (title) descriptors.push({itemId, candidateId: itemId, ordinal: 1, title, url: link.href, card, more});
  }
  return descriptors;
}

function visibleListingCandidates(rule) {
  const found = new Map();
  const descriptors = listingCardDescriptors();
  for (const item of descriptors) {
    const identity = candidateIdentity(item);
    if (!identity || found.has(identity) || !deleteRuleMatches(rule, item.title)) continue;
    const {card, more, ...candidate} = item;
    found.set(identity, candidate);
  }
  return {candidates: [...found.values()], detectedCount: descriptors.length};
}

async function scanKeywordDeleteCandidates(rule) {
  if (!location.pathname.startsWith('/marketplace/you/selling')) throw new Error('目前不是 Facebook「你的商品」頁面。');
  const loadTimeout = rule.speedMode === 'slow' ? 90000 : 45000;
  await waitFor(() => listingCardDescriptors().length > 0, loadTimeout, 500).catch(() => {
    throw new Error('Facebook 商品清單尚未載入，沒有讀取到任何商品卡片。');
  });
  const scroller = document.scrollingElement || document.documentElement;
  const original = scroller.scrollTop;
  const timeout = rule.speedMode === 'slow' ? 150000 : 90000;
  const pause = rule.speedMode === 'slow' ? 1800 : 900;
  const scanCurrentList = async () => {
    const found = new Map();
    const end = Date.now() + timeout;
    let previousTop = -1;
    let unchanged = 0;
    let detectedCount = 0;
    scroller.scrollTop = 0;
    await sleep(pause);
    while (Date.now() < end) {
      const current = visibleListingCandidates(rule);
      detectedCount = Math.max(detectedCount, current.detectedCount);
      current.candidates.forEach(item => found.set(candidateIdentity(item), item));
      const atEnd = scroller.scrollTop + window.innerHeight >= scroller.scrollHeight - 8;
      if (atEnd) {
        unchanged++;
        if (unchanged >= 3) break;
      } else unchanged = 0;
      if (scroller.scrollTop === previousTop && atEnd) break;
      previousTop = scroller.scrollTop;
      scroller.scrollTop = Math.min(scroller.scrollTop + Math.max(500, window.innerHeight * .75), scroller.scrollHeight);
      await sleep(pause);
    }
    return {candidates: [...found.values()], detectedCount};
  };
  const search = [...document.querySelectorAll('input')].find(input => visible(input) &&
    /搜尋你的商品|Search your listings/i.test(clean(input.getAttribute('placeholder') || input.getAttribute('aria-label'))));
  let result;
  if (search) {
    const searchTerm = clean(rule.keywords?.[0]);
    nativeSetter(search, searchTerm);
    search.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', code: 'Enter', bubbles: true}));
    search.dispatchEvent(new KeyboardEvent('keyup', {key: 'Enter', code: 'Enter', bubbles: true}));
    await sleep(pause * 3);
    result = await scanCurrentList();
    if (!result.detectedCount) {
      nativeSetter(search, '');
      await sleep(pause * 3);
      result = await scanCurrentList();
    }
    nativeSetter(search, '');
  } else {
    result = await scanCurrentList();
  }
  scroller.scrollTop = original;
  if (!result.detectedCount) throw new Error('已開啟「你的商品」，但無法辨識任何商品卡片；Facebook 版面可能已更新。');
  return result.candidates;
}

async function findListingCandidate(candidate, timeout = 60000) {
  const scroller = document.scrollingElement || document.documentElement;
  scroller.scrollTop = 0;
  const end = Date.now() + timeout;
  let previous = -1;
  while (Date.now() < end) {
    const identity = candidateIdentity(candidate);
    const current = listingCardDescriptors().find(item =>
      candidateIdentity(item) === identity ||
      (!candidate.itemId && item.title === candidate.title && (item.ordinal || 1) === (candidate.ordinal || 1))
    );
    if (current?.card && current?.more) return {card: current.card, more: current.more};
    if (scroller.scrollTop === previous || scroller.scrollTop + window.innerHeight >= scroller.scrollHeight - 8) break;
    previous = scroller.scrollTop;
    scroller.scrollTop = Math.min(scroller.scrollTop + Math.max(500, window.innerHeight * .75), scroller.scrollHeight);
    await sleep(700);
  }
  return null;
}

async function deleteMarketplaceCandidate(candidate, slow = false) {
  const pause = slow ? 1800 : 900;
  const target = await findListingCandidate(candidate, slow ? 120000 : 60000);
  if (!target) throw new Error('找不到商品卡片，可能已被刪除或清單尚未載入。');
  target.more.click();
  const menu = await waitFor(() => [...document.querySelectorAll('[role="menu"]')].find(visible), 20000);
  clickExactText(menu, 'menuitem', ['刪除商品', 'Delete listing']);
  let handledUnsold = false;
  for (let step = 0; step < 5; step++) {
    const dialog = await waitFor(() => topFacebookDialog(/刪除商品|確定要刪除|是否已售出|未售出|Delete listing|Are you sure|sold/i) || topFacebookDialog(), 20000);
    const dialogText = clean(dialog.innerText);
    const unsold = [...dialog.querySelectorAll('[role="radio"]')].find(element => {
      let node = element;
      for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
        if (/否，?未售出|未售出|No,? not sold/i.test(clean(node.innerText || node.getAttribute?.('aria-label')))) return true;
      }
      return false;
    });
    if (unsold) {
      unsold.click();
      handledUnsold = true;
      await sleep(pause);
    }
    const actionNames = unsold
      ? ['繼續', 'Continue', '下一步', 'Next']
      : ['刪除', 'Delete', '確認', 'Confirm', '繼續', 'Continue'];
    const action = await waitFor(() => visibleFacebookAction(dialog, actionNames), 10000, 250).catch(() => null);
    if (!action) throw new Error(`無法辨識 Facebook 刪除確認按鈕：${dialogText.slice(0, 80)}`);
    action.click();
    await sleep(pause * 2);
    const stillVisible = [...document.querySelectorAll('[role="dialog"]')].some(element => visible(element));
    if (!stillVisible) break;
  }
  if (!handledUnsold) throw new Error('刪除流程中沒有出現「否，未售出」，已停止以避免選錯原因。');
  await waitFor(() => !listingCardDescriptors().some(item =>
    candidateIdentity(item) === candidateIdentity(candidate) ||
    (!candidate.itemId && item.title === candidate.title && (item.ordinal || 1) === (candidate.ordinal || 1))
  ), slow ? 45000 : 25000, 500);
}

async function runKeywordDeleteRule(rule, approvedItemIds = null) {
  try {
    await waitFor(() => location.pathname.startsWith('/marketplace/you/selling'), 60000);
    await send({type: 'KEYWORD_DELETE_PROGRESS', id: rule.id, step: '正在掃描 Facebook「你的商品」'});
    const candidates = await scanKeywordDeleteCandidates(rule);
    if (!candidates.length && rule.matchMode === 'exact') {
      const error = `沒有找到與「${rule.keywords?.[0] || ''}」完全相同的商品標題。若輸入的是「平車」或「南屯」這類關鍵字，請將比對方式改為「包含任一關鍵字」。`;
      await send({type: 'KEYWORD_DELETE_RESULT', id: rule.id, deleted: [], failed: [{title: rule.name, error}]});
      buildPanel().querySelector('[data-status]').textContent = error;
      return;
    }
    if (!approvedItemIds && !rule.autoDelete) {
      await send({type: 'KEYWORD_DELETE_PREVIEW_RESULT', id: rule.id, candidates});
      buildPanel().querySelector('[data-status]').textContent = candidates.length
        ? `找到 ${candidates.length} 筆符合商品，請在刪除排程卡確認。`
        : '掃描完成，沒有符合商品。';
      return;
    }
    const approved = approvedItemIds ? new Set(approvedItemIds) : null;
    const targets = approved ? candidates.filter(item => approved.has(candidateIdentity(item))) : candidates;
    targets.sort((a, b) => (b.ordinal || 0) - (a.ordinal || 0));
    const deleted = [];
    const failed = [];
    for (let index = 0; index < targets.length; index++) {
      const candidate = targets[index];
      await send({type: 'KEYWORD_DELETE_PROGRESS', id: rule.id, step: `正在刪除 ${index + 1}/${targets.length}：${candidate.title}`});
      try {
        await deleteMarketplaceCandidate(candidate, rule.speedMode === 'slow');
        deleted.push(candidate);
      } catch (error) {
        failed.push({...candidate, error: error.message});
      }
    }
    if (approved) {
      for (const itemId of approved) {
        if (!targets.some(item => candidateIdentity(item) === itemId)) failed.push({itemId, title: itemId, error: '已確認的商品目前未在清單中找到。'});
      }
    }
    await send({type: 'KEYWORD_DELETE_RESULT', id: rule.id, deleted, failed});
    buildPanel().querySelector('[data-status]').textContent = `刪除完成 ${deleted.length} 筆${failed.length ? `，失敗 ${failed.length} 筆` : ''}。`;
  } catch (error) {
    await send({type: 'KEYWORD_DELETE_RESULT', id: rule.id, deleted: [], failed: [{title: rule.name, error: error.message}]});
    buildPanel().querySelector('[data-status]').textContent = '關鍵字刪除停止：' + error.message;
  }
}

async function runMarketplaceDelete(job, expectedItemId) {
  try {
    const savedItemId = marketplaceItemId(job.listingUrl);
    if (!savedItemId || savedItemId !== expectedItemId) throw new Error('刊登 ID 不一致，已停止刪除。');
    await waitFor(() => location.pathname.startsWith('/marketplace/you/selling'), 60000);
    await send({type: 'MARKETPLACE_DELETE_PROGRESS', id: job.id, step: '正在尋找這次上架的確切刊登 ID'});
    const target = await waitFor(() => exactListingCard(savedItemId, job.title), 60000, 500);
    target.more.click();
    const menu = await waitFor(() => [...document.querySelectorAll('[role="menu"]')].find(visible), 15000);
    clickExactText(menu, 'menuitem', ['刪除商品', 'Delete listing']);
    const firstDialog = await waitFor(() => [...document.querySelectorAll('[role="dialog"]')].find(dialog => visible(dialog) && /確定要刪除此商品|Are you sure/i.test(dialog.innerText)), 15000);
    clickExactText(firstDialog, 'button', ['刪除', 'Delete']);
    const soldDialog = await waitFor(() => [...document.querySelectorAll('[role="dialog"]')].find(dialog => visible(dialog) && /是否已售出|sold/i.test(dialog.innerText)), 15000);
    const unsold = [...soldDialog.querySelectorAll('[role="radio"]')].find(element => {
      let node = element;
      for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
        if (/否，未售出|No, not sold/i.test(clean(node.innerText || node.getAttribute?.('aria-label')))) return true;
      }
      return false;
    });
    if (!unsold) throw new Error('找不到「否，未售出」選項。');
    unsold.click();
    await waitFor(() => {
      const button = [...soldDialog.querySelectorAll('button,[role="button"]')].find(element => ['繼續', 'Continue'].includes(clean(element.innerText)));
      return button && !button.disabled && elementEnabled(button) ? button : null;
    }, 10000).then(button => button.click());
    await waitFor(() => !exactListingCard(savedItemId, job.title), 30000, 500);
    await send({type: 'MARKETPLACE_DELETE_RESULT', id: job.id, ok: true, itemId: savedItemId});
  } catch (error) {
    await send({type: 'MARKETPLACE_DELETE_RESULT', id: job.id, ok: false, error: error.message});
    buildPanel().querySelector('[data-status]').textContent = '刪除停止：' + error.message;
  }
}

function elementEnabled(element) {
  return element.getAttribute('aria-disabled') !== 'true' && !element.disabled;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'TOGGLE_SCHEDULER_PANEL') {
    const panel = document.getElementById(PANEL_ID);
    if (panel) { clearInterval(panel._jobsTimer); panel.remove(); } else buildPanel();
    sendResponse({ok: true});
  } else if (message.type === 'RUN_MARKETPLACE_JOB') {
    runMarketplaceJob(message.job);
    sendResponse({ok: true});
  } else if (message.type === 'RUN_MARKETPLACE_DELETE') {
    runMarketplaceDelete(message.job, message.itemId);
    sendResponse({ok: true});
  } else if (message.type === 'CONTINUE_MARKETPLACE_JOB') {
    continueReviewedPublish(message.job);
    sendResponse({ok: true});
  } else if (message.type === 'RUN_KEYWORD_DELETE_RULE') {
    runKeywordDeleteRule(message.rule, message.approvedItemIds);
    sendResponse({ok: true});
  }
});

send({type: 'GET_CURRENT_TAB_MARKETPLACE_JOB'}).then(response => {
  if (response?.ok && response.job?.status === 'publishing') {
    watchPublishOutcome(response.job).catch(() => {});
  }
}).catch(() => {});

