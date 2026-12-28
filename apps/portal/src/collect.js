const MAX_REQUEST_CHARS = 8192;
const MAX_PLAINTEXT_BYTES = 4096;
const MAX_CONTACTS = 10;
const MAX_CUSTOM_FIELDS = 10;
const MAX_IMPORTANT_DATES = 20;
const MAX_CONTACT_TYPE_LENGTH = 16;
const MAX_CONTACT_VALUE_LENGTH = 100;
const MAX_CUSTOM_FIELD_KEY_LENGTH = 20;
const MAX_CUSTOM_FIELD_VALUE_LENGTH = 2000;
const MAX_IMPORTANT_DATE_NAME_LENGTH = 30;
const MAX_IMPORTANT_DATE_NOTE_LENGTH = 100;
const MAX_FORM_FIELDS = 20;
const MAX_SCHEMA_TEXT_LENGTH = 4000;
const MAX_SCHEMA_OPTIONS = 100;
const MAX_SCHEMA_LIST_ITEMS = 50;
const MAX_SCHEMA_LIST_FIELDS = 10;
const MAX_SCHEMA_TAG_GROUPS = 50;
const MAX_SCHEMA_TAG_OPTIONS = 100;
const MAX_SCHEMA_TAG_CUSTOM_ITEMS = 50;
const MAX_SCHEMA_TAG_CUSTOM_LENGTH = 100;
const FIELD_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const OPTION_ID_PATTERN = /^[A-Za-z0-9_-]{0,64}$/;
const TAG_OPTION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MBTI_TYPES = ['INTJ', 'INTP', 'ENTJ', 'ENTP', 'INFJ', 'INFP', 'ENFJ', 'ENFP', 'ISTJ', 'ISFJ', 'ESTJ', 'ESFJ', 'ISTP', 'ISFP', 'ESTP', 'ESFP'];
// 仅用于兼容已发出的 v1 邀请；新字段通过 v2 字段规则下发，不再改这里的字段清单。
const ALLOWED_FIELDS = new Set(['name', 'nickname', 'bio', 'gender', 'birthday', 'mbti', 'customTags', 'contacts', 'customFields', 'importantDates']);
const statusPanel = document.querySelector('[data-status]');
const form = document.querySelector('[data-form]');
const fieldsRoot = document.querySelector('[data-fields]');
const resultPanel = document.querySelector('[data-result]');
const submitButton = document.querySelector('[data-submit]');
const feedback = document.querySelector('[data-feedback]');
const card = document.querySelector('.collection-card');
const progress = document.querySelector('[data-progress]');
const shareButton = document.querySelector('[data-share]');
const copyButton = document.querySelector('[data-copy]');
const editButton = document.querySelector('[data-edit]');
const resultHeading = document.querySelector('#result-title');
const manualLink = document.querySelector('[data-link]');
let invitation;
let responseUrl = '';

form.addEventListener('input', clearFieldError);
form.addEventListener('change', clearFieldError);

initialize().catch(() => showError('无法读取邀请', '邀请内容可能已经损坏，请联系邀请你的人重新生成。'));

async function initialize() {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const encoded = params.get('request') || '';
  history.replaceState(null, '', window.location.pathname + window.location.search);
  if (!encoded || encoded.length > MAX_REQUEST_CHARS) throw new Error('Invalid request');
  invitation = parseInvitation(encoded);
  if (new Date(invitation.exp).getTime() <= Date.now()) return showError('邀请已经过期', '请联系邀请你的人重新生成一次性链接。');
  if (!globalThis.crypto?.subtle) return showError('浏览器不支持安全填写', '请使用较新的系统浏览器打开这个链接。');
  renderForm(invitation);
  configureResultActions();
  statusPanel.hidden = true;
  form.hidden = false;
  progress.hidden = false;
  card.dataset.state = 'fill';
  setStep('fill');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFieldError();
  try {
    submitButton.disabled = true;
    submitButton.textContent = '正在生成加密回信…';
    const answers = collectAnswers(invitation);
    if (!Object.keys(answers).length) throw new Error('请至少填写一项内容');
    const payload = { v: 1, id: invitation.id, submittedAt: new Date().toISOString(), answers };
    const plaintext = new TextEncoder().encode(JSON.stringify(payload));
    if (plaintext.byteLength > MAX_PLAINTEXT_BYTES) throw new Error('填写内容超过允许大小');
    const code = await encryptResponse(invitation, plaintext);
    const base = document.body.dataset.base || '/';
    const url = new URL(`${base}receive/`, window.location.origin);
    url.hash = `response=${code}`;
    responseUrl = url.toString();
    form.hidden = true;
    resultPanel.hidden = false;
    card.dataset.state = 'sent';
    setStep('send');
    feedback.textContent = '';
    manualLink.hidden = true;
    resultHeading.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  } catch (cause) {
    showFieldError(cause instanceof Error ? cause.message : '暂时无法生成回信');
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = '完成并生成回信';
  }
});

shareButton.addEventListener('click', async () => {
  if (!responseUrl) return;
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: '我回答好了', text: '我回答好了。这封回信需要用“仍在”打开。', url: responseUrl });
      return;
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
    }
  }
  await copyResponse();
});

copyButton.addEventListener('click', () => {
  void copyResponse();
});

editButton.addEventListener('click', () => {
  resultPanel.hidden = true;
  form.hidden = false;
  card.dataset.state = 'fill';
  setStep('fill');
  responseUrl = '';
  feedback.textContent = '';
  manualLink.hidden = true;
  manualLink.textContent = '';
  form.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  form.querySelector('input, textarea')?.focus({ preventScroll: true });
});

function renderForm(request) {
  if (request.v === 2) {
    renderSchemaForm(request);
    return;
  }
  // v1 旧链接兼容路径：字段渲染保持冻结。
  const sections = [];
  if (request.f.includes('name')) sections.push(inputSection('field-name', '姓名', '<input class="text-input" id="field-name" name="name" maxlength="40" autocomplete="name" />'));
  if (request.f.includes('nickname')) sections.push(inputSection('field-nickname', '昵称', '<input class="text-input" id="field-nickname" name="nickname" maxlength="30" />'));
  if (request.f.includes('bio')) sections.push(inputSection('field-bio', '个人简介', '<textarea class="text-input" id="field-bio" name="bio" maxlength="500" rows="4"></textarea>'));
  if (request.f.includes('gender')) sections.push(groupSection('性别', optionGrid('gender', [['female', '女'], ['male', '男'], ['other', '其他'], ['', '暂不填写']], 'gender-grid', '性别')));
  if (request.f.includes('birthday')) sections.push(groupSection('生日', `<div class="birthday-fields" role="group" aria-label="生日">${optionGrid('calendar', [['solar', '公历'], ['lunar', '农历']], 'calendar-toggle', '历法')}<div class="birthday-grid"><input class="number-input" name="year" type="number" inputmode="numeric" min="1900" max="2200" placeholder="年" aria-label="出生年份" /><input class="number-input" name="month" type="number" inputmode="numeric" min="1" max="12" placeholder="月" aria-label="出生月份" /><input class="number-input" name="day" type="number" inputmode="numeric" min="1" max="31" placeholder="日" aria-label="出生日期" /></div><label class="leap-row" data-leap-row hidden><input name="isLeapMonth" type="checkbox" />这是农历闰月</label></div>`));
  if (request.f.includes('mbti')) sections.push(groupSection('MBTI', optionGrid('mbti', [['', '暂不填写'], ...MBTI_TYPES.map((value) => [value, value])], 'mbti-grid', 'MBTI')));
  if (request.f.includes('customTags')) sections.push(groupSection('关于你的描述', `${renderTags(request.tags)}<div class="tag-create"><label for="new-custom-tag-input">添加自己的描述</label><div class="tag-create-row"><input class="text-input" id="new-custom-tag-input" data-new-custom-tag-input maxlength="24" placeholder="例如：喜欢远足" aria-describedby="custom-tag-limit" /><button class="tag-add-button" type="button" data-add-custom-tag>添加</button></div><div class="custom-tag-list" data-new-custom-tags></div><small id="custom-tag-limit">最多添加 20 个，每个不超过 24 个字</small><p class="tag-error" data-tag-error role="alert"></p></div>`));
  if (request.f.includes('contacts')) sections.push(repeatSection('contacts', '联系方式', MAX_CONTACTS, `<input class="text-input" data-repeat-field="type" data-repeat-label="类型" maxlength="${MAX_CONTACT_TYPE_LENGTH}" placeholder="类型，如微信" /><input class="text-input" data-repeat-field="value" data-repeat-label="内容" maxlength="${MAX_CONTACT_VALUE_LENGTH}" placeholder="号码或账号" />`, 'repeat-row-fields--contacts'));
  if (request.f.includes('customFields')) sections.push(repeatSection('customFields', '自定义资料', MAX_CUSTOM_FIELDS, `<input class="text-input" data-repeat-field="key" data-repeat-label="名称" maxlength="${MAX_CUSTOM_FIELD_KEY_LENGTH}" placeholder="名称，如喜欢的咖啡" /><textarea class="text-input repeat-textarea" data-repeat-field="value" data-repeat-label="内容" maxlength="${MAX_CUSTOM_FIELD_VALUE_LENGTH}" rows="2" placeholder="内容"></textarea>`, 'repeat-row-fields--custom'));
  if (request.f.includes('importantDates')) sections.push(repeatSection('importantDates', '重要日期', MAX_IMPORTANT_DATES, `<input class="text-input" data-repeat-field="name" data-repeat-label="名称" maxlength="${MAX_IMPORTANT_DATE_NAME_LENGTH}" placeholder="例如：相识纪念日" /><input class="text-input" data-repeat-field="date" data-repeat-label="日期" type="date" /><input class="text-input repeat-date-note" data-repeat-field="note" data-repeat-label="备注" maxlength="${MAX_IMPORTANT_DATE_NOTE_LENGTH}" placeholder="补充说明（可选）" />`, 'repeat-row-fields--dates', '只补充日期，不会开启提醒。'));
  fieldsRoot.innerHTML = sections.join('');
  form.querySelectorAll('input[name="calendar"]').forEach((input) => input.addEventListener('change', () => {
    const leapRow = form.querySelector('[data-leap-row]');
    if (leapRow) leapRow.hidden = input.value !== 'lunar';
  }));
  setupCustomTagInput();
  setupRepeaters();
}

function inputSection(id, label, content) { return `<section class="form-section"><label class="form-label" for="${id}">${escapeHtml(label)}</label>${content}</section>`; }
function groupSection(label, content) { return `<section class="form-section"><span class="form-label">${escapeHtml(label)}</span>${content}</section>`; }
function repeatSection(field, label, max, fields, className, note = '') {
  return `<section class="form-section" data-repeater="${field}" data-repeat-name="${escapeHtml(label)}" data-repeat-max="${max}"><span class="form-label">${escapeHtml(label)}</span><div class="repeat-list" data-repeat-list><div class="repeat-row" data-repeat-row><div class="repeat-row-head"><span class="repeat-row-title" data-repeat-title></span><button class="repeat-remove" type="button" data-repeat-remove hidden>&times;</button></div><div class="repeat-row-fields ${className}">${fields}</div></div></div><div class="repeat-actions"><button class="repeat-add" type="button" data-repeat-add>添加${escapeHtml(label)}</button><span class="repeat-hint">最多 ${max} 个</span></div>${note ? `<p class="repeat-note">${escapeHtml(note)}</p>` : ''}</section>`;
}
function optionGrid(name, options, className = '', label = '') { return `<div class="option-grid ${className}" role="radiogroup"${label ? ` aria-label="${escapeHtml(label)}"` : ''}>${options.map(([value, optionLabel]) => `<label class="option-chip"><input type="radio" name="${name}" value="${escapeHtml(value)}" /><span>${escapeHtml(optionLabel)}</span></label>`).join('')}</div>`; }

function renderTags(tags) {
  const groups = new Map();
  for (const tag of tags) {
    const key = tag.group || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tag);
  }
  if (!groups.size) return '';
  return [...groups.entries()].map(([group, options], index) => {
    const type = group ? 'radio' : 'checkbox';
    const name = group ? `tag-${encodeURIComponent(group)}` : 'customTags';
    const labelId = `tag-group-label-${index}`;
    return `<div class="tag-group" role="${group ? 'radiogroup' : 'group'}" aria-labelledby="${labelId}"><div class="tag-group-head"><span class="tag-group-title" id="${labelId}">${escapeHtml(group || '更多描述')}</span><span class="tag-group-mode">${group ? '选一项' : '可多选'}</span></div><div class="tag-options">${options.map((option) => `<label class="tag-option"><input type="${type}" name="${name}" value="${option.id}" data-custom-tag /><span>${escapeHtml(option.label)}</span></label>`).join('')}</div></div>`;
  }).join('');
}

function setupCustomTagInput() {
  const input = form.querySelector('[data-new-custom-tag-input]');
  const addButton = form.querySelector('[data-add-custom-tag]');
  const list = form.querySelector('[data-new-custom-tags]');
  const error = form.querySelector('[data-tag-error]');
  if (!input || !addButton || !list) return;
  const clearError = () => { if (error) error.textContent = ''; };
  const showError = (message) => { if (error) error.textContent = message; else showFieldError(message); };
  const add = () => {
    const value = input.value.trim();
    if (!value) return;
    if (value.length > 24) return showError('每个新标签不超过 24 个字');
    const inputs = [...list.querySelectorAll('input')];
    if (inputs.length >= 20) return showError('最多添加 20 个新标签');
    const existing = inputs.map((item) => item.value.toLocaleLowerCase());
    if (existing.includes(value.toLocaleLowerCase())) {
      return showError('这个描述已经添加过了');
    }
    clearError();
    clearFieldError();
    const chip = document.createElement('span');
    chip.className = 'custom-tag-chip';
    chip.innerHTML = `<input type="hidden" name="newCustomTags" value="${escapeHtml(value)}" /><span>${escapeHtml(value)}</span><button type="button" aria-label="删除${escapeHtml(value)}" data-remove-custom-tag>&times;</button>`;
    list.append(chip);
    input.value = '';
    chip.querySelector('[data-remove-custom-tag]').addEventListener('click', () => { chip.remove(); input.focus(); });
  };
  addButton.addEventListener('click', add);
  input.addEventListener('input', clearError);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      add();
    }
  });
}

function setupRepeaters() {
  form.querySelectorAll('[data-repeater]').forEach((repeater) => {
    const list = repeater.querySelector('[data-repeat-list]');
    const addButton = repeater.querySelector('[data-repeat-add]');
    const firstRow = list?.querySelector('[data-repeat-row]');
    if (!list || !addButton || !firstRow) return;
    const name = repeater.dataset.repeatName || '';
    const max = Number(repeater.dataset.repeatMax) || 1;
    const template = firstRow.cloneNode(true);
    template.querySelectorAll('input, textarea').forEach((input) => { input.value = ''; });
    const rows = () => [...list.querySelectorAll('[data-repeat-row]')];
    const update = () => {
      const current = rows();
      current.forEach((row, index) => {
        const title = row.querySelector('[data-repeat-title]');
        if (title) title.textContent = `${name} ${index + 1}`;
        row.querySelectorAll('[data-repeat-field]').forEach((input) => {
          input.setAttribute('aria-label', `${name} ${index + 1} ${input.dataset.repeatLabel || input.dataset.repeatField || ''}`.trim());
        });
        const remove = row.querySelector('[data-repeat-remove]');
        if (remove) {
          remove.hidden = current.length === 1;
          remove.setAttribute('aria-label', `删除第 ${index + 1} 个${name}`);
        }
      });
      addButton.disabled = current.length >= max;
    };
    addButton.addEventListener('click', () => {
      if (rows().length >= max) return;
      const row = template.cloneNode(true);
      list.append(row);
      update();
      row.querySelector('input, textarea')?.focus();
    });
    list.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const remove = event.target.closest('[data-repeat-remove]');
      const row = remove?.closest('[data-repeat-row]');
      if (!row || rows().length <= 1) return;
      row.remove();
      update();
      addButton.focus();
    });
    repeater.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
    });
    update();
  });
}

function collectAnswers(request) {
  if (request.v === 2) return collectSchemaAnswers(request);
  // v1 旧链接兼容路径：字段采集保持冻结。
  const data = new FormData(form);
  const answers = {};
  if (request.f.includes('name')) {
    const name = String(data.get('name') || '').trim();
    if (name) answers.name = name;
  }
  if (request.f.includes('nickname')) {
    const nickname = String(data.get('nickname') || '').trim();
    if (nickname) answers.nickname = nickname;
  }
  if (request.f.includes('bio')) {
    const bio = String(data.get('bio') || '').trim();
    if (bio) answers.bio = bio;
  }
  if (request.f.includes('gender')) {
    const gender = data.get('gender');
    if (gender === 'female' || gender === 'male' || gender === 'other') answers.gender = gender;
  }
  if (request.f.includes('birthday')) {
    const raw = [data.get('year'), data.get('month'), data.get('day')].map((value) => String(value || '').trim());
    if (raw.some(Boolean) && !raw.every(Boolean)) throw new Error('请完整填写生日的年、月、日');
    if (raw.every(Boolean)) {
      const calendar = data.get('calendar') === 'lunar' ? 'lunar' : 'solar';
      const [year, month, day] = raw.map(Number);
      validateBirthday(calendar, year, month, day);
      answers.birthday = { calendar, year, month, day, isLeapMonth: calendar === 'lunar' && Boolean(data.get('isLeapMonth')) };
    }
  }
  if (request.f.includes('mbti')) {
    const mbti = String(data.get('mbti') || '');
    if (mbti) answers.mbti = mbti;
  }
  if (request.f.includes('customTags')) {
    const selected = [...form.querySelectorAll('[data-custom-tag]:checked')].map((element) => element.value);
    if (selected.length) answers.customTags = selected;
    const names = [...form.querySelectorAll('input[name="newCustomTags"]')].map((item) => item.value.trim()).filter(Boolean);
    const pendingName = String(form.querySelector('[data-new-custom-tag-input]')?.value || '').trim();
    if (pendingName) names.push(pendingName);
    if (names.length > 20 || names.some((item) => item.length > 24)) throw new Error('新标签最多 20 个，每个不超过 24 个字');
    const uniqueNames = [...new Map(names.map((item) => [item.toLocaleLowerCase(), item])).values()];
    if (uniqueNames.length) answers.newCustomTags = uniqueNames;
  }
  if (request.f.includes('contacts')) {
    const contacts = [];
    for (const row of repeatRows('contacts')) {
      const type = repeatRowValue(row, 'type');
      const value = repeatRowValue(row, 'value');
      if (!type && !value) continue;
      if (!type || !value) throw new Error('联系方式的类型和内容需要一起填写');
      if (type.length > MAX_CONTACT_TYPE_LENGTH || value.length > MAX_CONTACT_VALUE_LENGTH) throw new Error('联系方式内容过长');
      contacts.push({ type, value });
    }
    if (contacts.length > MAX_CONTACTS) throw new Error(`最多填写 ${MAX_CONTACTS} 个联系方式`);
    if (new Set(contacts.map((item) => `${item.type}\u0000${item.value}`)).size !== contacts.length) throw new Error('联系方式不能重复');
    if (contacts.length) answers.contacts = contacts;
  }
  if (request.f.includes('customFields')) {
    const fields = [];
    for (const row of repeatRows('customFields')) {
      const key = repeatRowValue(row, 'key');
      const value = repeatRowValue(row, 'value');
      if (!key && !value) continue;
      if (!key || !value) throw new Error('自定义资料的名称和内容需要一起填写');
      if (key.length > MAX_CUSTOM_FIELD_KEY_LENGTH || value.length > MAX_CUSTOM_FIELD_VALUE_LENGTH) throw new Error(`自定义资料名称最多 ${MAX_CUSTOM_FIELD_KEY_LENGTH} 字，内容最多 ${MAX_CUSTOM_FIELD_VALUE_LENGTH} 字`);
      fields.push({ key, value });
    }
    if (fields.length > MAX_CUSTOM_FIELDS) throw new Error(`最多填写 ${MAX_CUSTOM_FIELDS} 个自定义资料`);
    if (new Set(fields.map((item) => item.key)).size !== fields.length) throw new Error('自定义资料的名称不能重复');
    if (fields.length) answers.customFields = fields;
  }
  if (request.f.includes('importantDates')) {
    const dates = [];
    for (const row of repeatRows('importantDates')) {
      const name = repeatRowValue(row, 'name');
      const date = repeatRowValue(row, 'date');
      const note = repeatRowValue(row, 'note');
      if (!name && !date && !note) continue;
      if (!name || !date) throw new Error('重要日期的名称和日期需要一起填写');
      if (name.length > MAX_IMPORTANT_DATE_NAME_LENGTH || note.length > MAX_IMPORTANT_DATE_NOTE_LENGTH) throw new Error(`重要日期名称最多 ${MAX_IMPORTANT_DATE_NAME_LENGTH} 字，备注最多 ${MAX_IMPORTANT_DATE_NOTE_LENGTH} 字`);
      validateImportantDate(date);
      dates.push(note ? { name, date, note } : { name, date });
    }
    if (dates.length > MAX_IMPORTANT_DATES) throw new Error(`最多填写 ${MAX_IMPORTANT_DATES} 个重要日期`);
    if (new Set(dates.map((item) => `${item.name}\u0000${item.date}`)).size !== dates.length) throw new Error('重要日期不能重复');
    if (dates.length) answers.importantDates = dates;
  }
  return answers;
}

function repeatRows(field) { return [...form.querySelectorAll(`[data-repeater="${field}"] [data-repeat-row]`)]; }
function repeatRowValue(row, field) { return String(row.querySelector(`[data-repeat-field="${field}"]`)?.value || '').trim(); }

// v2 表单只由 App 下发的规则驱动：网页负责按 type 渲染、采集和校验，不认识具体人物字段。
function renderSchemaForm(request) {
  fieldsRoot.innerHTML = request.fields.map(renderSchemaField).join('');
  setupSchemaFields(request.fields);
}

function renderSchemaField(field) {
  switch (field.type) {
    case 'text':
    case 'longText':
      return renderSchemaTextField(field);
    case 'date':
      return renderSchemaDateField(field);
    case 'choice':
      return renderSchemaChoiceField(field);
    case 'birthday':
      return renderSchemaBirthdayField(field);
    case 'tags':
      return renderSchemaTagsField(field);
    case 'list':
      return renderSchemaListField(field);
    default:
      throw new Error('不支持的字段类型');
  }
}

function schemaFieldId(field) { return `schema-${field.key}`; }

function schemaSection(field, content, labelFor = '') {
  const label = escapeHtml(field.label);
  const heading = labelFor
    ? `<label class="form-label" for="${labelFor}">${label}</label>`
    : `<span class="form-label" id="${schemaFieldId(field)}-label">${label}</span>`;
  const description = field.description ? `<p class="field-description">${escapeHtml(field.description)}</p>` : '';
  return `<section class="form-section" data-schema-field="${escapeHtml(field.key)}">${heading}${description}${content}</section>`;
}

function renderSchemaTextField(field) {
  const id = schemaFieldId(field);
  const placeholder = field.placeholder ? ` placeholder="${escapeHtml(field.placeholder)}"` : '';
  const attributes = `class="text-input" id="${id}" data-schema-input maxlength="${field.maxLength}"${placeholder}`;
  const control = field.type === 'text' ? `<input ${attributes} />` : `<textarea ${attributes} rows="4"></textarea>`;
  return schemaSection(field, control, id);
}

function renderSchemaDateField(field) {
  const id = schemaFieldId(field);
  return schemaSection(field, `<input class="text-input" id="${id}" type="date" data-schema-date />`, id);
}

function renderSchemaChoiceField(field) {
  const multiple = Boolean(field.multiple);
  const name = `schema-choice-${field.key}`;
  const options = field.options.map((option) => `<label class="option-chip"><input type="${multiple ? 'checkbox' : 'radio'}" name="${name}" value="${escapeHtml(option.id)}" data-schema-choice /><span>${escapeHtml(option.label)}</span></label>`).join('');
  return schemaSection(field, `<div class="option-grid schema-choice-grid" role="${multiple ? 'group' : 'radiogroup'}" aria-labelledby="${schemaFieldId(field)}-label">${options}</div>`);
}

function renderSchemaBirthdayField(field) {
  const id = schemaFieldId(field);
  const name = `schema-birthday-${field.key}`;
  return schemaSection(field, `<div class="birthday-fields" role="group" aria-labelledby="${id}-label" data-schema-birthday><div class="calendar-toggle option-grid" role="radiogroup" aria-label="历法"><label class="option-chip"><input type="radio" name="${name}" value="solar" checked data-schema-birthday-calendar /><span>公历</span></label><label class="option-chip"><input type="radio" name="${name}" value="lunar" data-schema-birthday-calendar /><span>农历</span></label></div><div class="birthday-grid"><input class="number-input" data-schema-birthday-part="year" type="number" inputmode="numeric" min="1900" max="2200" placeholder="年" aria-label="出生年份" /><input class="number-input" data-schema-birthday-part="month" type="number" inputmode="numeric" min="1" max="12" placeholder="月" aria-label="出生月份" /><input class="number-input" data-schema-birthday-part="day" type="number" inputmode="numeric" min="1" max="31" placeholder="日" aria-label="出生日期" /></div><label class="leap-row" data-schema-leap hidden><input type="checkbox" data-schema-birthday-part="isLeapMonth" />这是农历闰月</label></div>`);
}

function renderSchemaTagsField(field) {
  const id = schemaFieldId(field);
  const groups = field.groups.map((group, index) => {
    const type = group.multiple ? 'checkbox' : 'radio';
    const name = `schema-tag-${field.key}-${index}`;
    const labelId = `${id}-group-${index}`;
    return `<div class="tag-group" role="${group.multiple ? 'group' : 'radiogroup'}" aria-labelledby="${labelId}"><div class="tag-group-head"><span class="tag-group-title" id="${labelId}">${escapeHtml(group.label)}</span><span class="tag-group-mode">${group.multiple ? '可多选' : '选一项'}</span></div><div class="tag-options">${group.options.map((option) => `<label class="tag-option"><input type="${type}" name="${name}" value="${escapeHtml(option.id)}" data-schema-tag /><span>${escapeHtml(option.label)}</span></label>`).join('')}</div></div>`;
  }).join('');
  const custom = field.custom
    ? `<div class="tag-create" data-schema-tag-create><label for="${id}-custom">${escapeHtml(field.custom.label)}</label><div class="tag-create-row"><input class="text-input" id="${id}-custom" data-schema-tag-input maxlength="${field.custom.maxLength}"${field.custom.placeholder ? ` placeholder="${escapeHtml(field.custom.placeholder)}"` : ''} aria-describedby="${id}-limit" /><button class="tag-add-button" type="button" data-schema-tag-add>添加</button></div><div class="custom-tag-list" data-schema-tags></div><small id="${id}-limit">最多添加 ${field.custom.maxItems} 个，每个不超过 ${field.custom.maxLength} 个字</small><p class="tag-error" data-schema-tag-error role="alert"></p></div>`
    : '';
  return schemaSection(field, `<div class="schema-tags">${groups}${custom}</div>`);
}

function renderSchemaListField(field) {
  return schemaSection(field, `<div class="schema-list"><div class="repeat-list" data-schema-list-rows>${renderSchemaListItemRow(field)}</div><div class="repeat-actions"><button class="repeat-add" type="button" data-schema-list-add>添加${escapeHtml(field.label)}</button><span class="repeat-hint">最多 ${field.maxItems} 个</span></div></div>`);
}

function renderSchemaListItemRow(field) {
  const controls = field.itemFields.map((item) => {
    const full = item.span === 2 ? ' schema-repeat-field-full' : '';
    if (item.type === 'text') return `<input class="text-input${full}" data-schema-item="${escapeHtml(item.key)}" maxlength="${item.maxLength}"${item.placeholder ? ` placeholder="${escapeHtml(item.placeholder)}"` : ''} />`;
    if (item.type === 'longText') return `<textarea class="text-input repeat-textarea${full}" data-schema-item="${escapeHtml(item.key)}" maxlength="${item.maxLength}" rows="2"${item.placeholder ? ` placeholder="${escapeHtml(item.placeholder)}"` : ''}></textarea>`;
    return `<input class="text-input${full}" data-schema-item="${escapeHtml(item.key)}" type="date" />`;
  }).join('');
  return `<div class="repeat-row" data-schema-list-row><div class="repeat-row-head"><span class="repeat-row-title" data-schema-row-title></span><button class="repeat-remove" type="button" data-schema-remove-row hidden>&times;</button></div><div class="schema-repeat-row-fields">${controls}</div></div>`;
}

function setupSchemaFields(fields) {
  fields.forEach((field) => {
    if (field.type !== 'birthday' && field.type !== 'tags' && field.type !== 'list') return;
    const section = form.querySelector(`[data-schema-field="${field.key}"]`);
    if (!section) return;
    if (field.type === 'birthday') setupSchemaBirthday(section);
    else if (field.type === 'tags' && field.custom) setupSchemaTagField(section, field);
    else if (field.type === 'list') setupSchemaListField(section, field);
  });
}

function setupSchemaBirthday(section) {
  const update = () => {
    const checked = section.querySelector('[data-schema-birthday-calendar]:checked');
    const leap = section.querySelector('[data-schema-leap]');
    if (leap) leap.hidden = !checked || checked.value !== 'lunar';
  };
  section.querySelectorAll('[data-schema-birthday-calendar]').forEach((input) => input.addEventListener('change', update));
  update();
}

function setupSchemaTagField(section, field) {
  const input = section.querySelector('[data-schema-tag-input]');
  const addButton = section.querySelector('[data-schema-tag-add]');
  const list = section.querySelector('[data-schema-tags]');
  const error = section.querySelector('[data-schema-tag-error]');
  if (!input || !addButton || !list || !field.custom) return;
  const custom = field.custom;
  const clearError = () => { if (error) error.textContent = ''; };
  const showError = (message) => { if (error) error.textContent = message; else showFieldError(message); };
  const add = () => {
    const value = input.value.trim();
    if (!value) return;
    if (value.length > custom.maxLength) return showError(`每个不超过 ${custom.maxLength} 个字`);
    const inputs = [...list.querySelectorAll('[data-schema-new-tag]')];
    if (inputs.length >= custom.maxItems) return showError(`最多添加 ${custom.maxItems} 个`);
    const existing = inputs.map((item) => String(item.value).toLocaleLowerCase());
    if (existing.includes(value.toLocaleLowerCase())) return showError('这个描述已经添加过了');
    clearError();
    clearFieldError();
    const chip = document.createElement('span');
    chip.className = 'custom-tag-chip';
    chip.innerHTML = `<input type="hidden" data-schema-new-tag value="${escapeHtml(value)}" /><span>${escapeHtml(value)}</span><button type="button" aria-label="删除${escapeHtml(value)}" data-schema-remove-tag>&times;</button>`;
    list.append(chip);
    input.value = '';
    chip.querySelector('[data-schema-remove-tag]').addEventListener('click', () => { chip.remove(); input.focus(); });
  };
  addButton.addEventListener('click', add);
  input.addEventListener('input', clearError);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      add();
    }
  });
}

function setupSchemaListField(section, field) {
  const list = section.querySelector('[data-schema-list-rows]');
  const addButton = section.querySelector('[data-schema-list-add]');
  const firstRow = list?.querySelector('[data-schema-list-row]');
  if (!list || !addButton || !firstRow) return;
  const template = firstRow.cloneNode(true);
  template.querySelectorAll('input, textarea').forEach((input) => { input.value = ''; });
  const rows = () => [...list.querySelectorAll('[data-schema-list-row]')];
  const update = () => {
    const current = rows();
    current.forEach((row, index) => {
      const title = row.querySelector('[data-schema-row-title]');
      if (title) title.textContent = `${field.label} ${index + 1}`;
      field.itemFields.forEach((item) => {
        const control = row.querySelector(`[data-schema-item="${item.key}"]`);
        if (control) control.setAttribute('aria-label', `${field.label} ${index + 1} ${item.label}`);
      });
      const remove = row.querySelector('[data-schema-remove-row]');
      if (remove) {
        remove.hidden = current.length === 1;
        remove.setAttribute('aria-label', `删除第 ${index + 1} 个${field.label}`);
      }
    });
    addButton.disabled = current.length >= field.maxItems;
  };
  addButton.addEventListener('click', () => {
    if (rows().length >= field.maxItems) return;
    const row = template.cloneNode(true);
    list.append(row);
    update();
    row.querySelector('input, textarea')?.focus();
  });
  list.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const remove = event.target.closest('[data-schema-remove-row]');
    const row = remove?.closest('[data-schema-list-row]');
    if (!row || rows().length <= 1) return;
    row.remove();
    update();
    addButton.focus();
  });
  section.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
  });
  update();
}

function collectSchemaAnswers(request) {
  const answers = {};
  for (const field of request.fields) {
    const section = form.querySelector(`[data-schema-field="${field.key}"]`);
    if (!section) throw new Error('表单内容缺失，请刷新后重试');
    if (field.type === 'text' || field.type === 'longText') {
      const value = String(section.querySelector('[data-schema-input]')?.value || '').trim();
      if (!value) continue;
      if (value.length > field.maxLength) throw new Error(`${field.label}内容过长`);
      answers[field.key] = value;
      continue;
    }
    if (field.type === 'date') {
      const value = String(section.querySelector('[data-schema-date]')?.value || '').trim();
      if (!value) continue;
      if (!validSchemaDate(value)) throw new Error(`${field.label}日期无效`);
      answers[field.key] = value;
      continue;
    }
    if (field.type === 'choice') {
      const values = [...section.querySelectorAll('[data-schema-choice]:checked')].map((input) => input.value).filter(Boolean);
      if (!values.length) continue;
      answers[field.key] = field.multiple ? values : values[0];
      continue;
    }
    if (field.type === 'birthday') {
      const raw = ['year', 'month', 'day'].map((part) => String(section.querySelector(`[data-schema-birthday-part="${part}"]`)?.value || '').trim());
      if (raw.some(Boolean) && !raw.every(Boolean)) throw new Error(`请完整填写${field.label}的年、月、日`);
      if (raw.every(Boolean)) {
        const calendar = section.querySelector('[data-schema-birthday-calendar]:checked')?.value === 'lunar' ? 'lunar' : 'solar';
        const [year, month, day] = raw.map(Number);
        validateBirthday(calendar, year, month, day);
        answers[field.key] = { calendar, year, month, day, isLeapMonth: calendar === 'lunar' && Boolean(section.querySelector('[data-schema-birthday-part="isLeapMonth"]')?.checked) };
      }
      continue;
    }
    if (field.type === 'tags') {
      const selected = [...section.querySelectorAll('[data-schema-tag]:checked')].map((input) => input.value);
      if (selected.length) answers[field.key] = selected;
      if (!field.custom || !field.newKey) continue;
      const names = [...section.querySelectorAll('[data-schema-new-tag]')].map((input) => String(input.value || '').trim()).filter(Boolean);
      const pending = String(section.querySelector('[data-schema-tag-input]')?.value || '').trim();
      if (pending) names.push(pending);
      if (names.length > field.custom.maxItems || names.some((name) => name.length > field.custom.maxLength)) throw new Error(`最多添加 ${field.custom.maxItems} 个，每个不超过 ${field.custom.maxLength} 个字`);
      const uniqueNames = [...new Map(names.map((name) => [name.toLocaleLowerCase(), name])).values()];
      if (uniqueNames.length) answers[field.newKey] = uniqueNames;
      continue;
    }
    if (field.type === 'list') {
      const items = [];
      const rows = [...section.querySelectorAll('[data-schema-list-row]')];
      rows.forEach((row, rowIndex) => {
        const item = {};
        let filled = false;
        for (const itemField of field.itemFields) {
          const value = String(row.querySelector(`[data-schema-item="${itemField.key}"]`)?.value || '').trim();
          if (value) filled = true;
          if (!value) continue;
          if ((itemField.type === 'text' || itemField.type === 'longText') && value.length > itemField.maxLength) throw new Error(`第 ${rowIndex + 1} 项的${itemField.label}过长`);
          if (itemField.type === 'date' && !validSchemaDate(value)) throw new Error(`第 ${rowIndex + 1} 项的${itemField.label}无效`);
          item[itemField.key] = value;
        }
        if (!filled) return;
        for (const itemField of field.itemFields) {
          if (itemField.required && item[itemField.key] === undefined) throw new Error(`请完整填写第 ${rowIndex + 1} 个${field.label}`);
        }
        items.push(item);
      });
      if (items.length > field.maxItems) throw new Error(`最多填写 ${field.maxItems} 个${field.label}`);
      if (field.uniqueBy?.length) {
        const seen = new Set();
        for (const item of items) {
          const key = field.uniqueBy.map((name) => item[name] ?? '').join('\u0000');
          if (seen.has(key)) throw new Error(`${field.label}不能重复`);
          seen.add(key);
        }
      }
      if (items.length) answers[field.key] = items;
      continue;
    }
    throw new Error('不支持的字段类型');
  }
  return answers;
}

function validSchemaDate(value) {
  const match = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1] ?? 2000);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function validateSchemaFields(fields) {
  if (!Array.isArray(fields) || !fields.length || fields.length > MAX_FORM_FIELDS) throw new Error('Invalid request');
  const keys = new Set();
  for (const field of fields) {
    validateSchemaField(field, false);
    if (keys.has(field.key)) throw new Error('Invalid request');
    keys.add(field.key);
  }
}

function validateSchemaField(field, item) {
  if (!isRecord(field) || typeof field.type !== 'string' || typeof field.key !== 'string' || !FIELD_KEY_PATTERN.test(field.key)) throw new Error('Invalid request');
  if (!solidSchemaText(field.label, 60) || !optionalSchemaText(field.description, 200)) throw new Error('Invalid request');
  if (item && field.required !== undefined && typeof field.required !== 'boolean') throw new Error('Invalid request');
  if (item && field.span !== undefined && field.span !== 1 && field.span !== 2) throw new Error('Invalid request');
  const itemKeys = item ? ['required', 'span'] : [];
  if (field.type === 'text' || field.type === 'longText') {
    if (!hasSchemaKeys(field, ['key', 'label', 'type', 'maxLength'], ['description', 'placeholder', ...itemKeys])) throw new Error('Invalid request');
    if (!Number.isInteger(field.maxLength) || field.maxLength < 1 || field.maxLength > MAX_SCHEMA_TEXT_LENGTH || !optionalSchemaText(field.placeholder, 100)) throw new Error('Invalid request');
    return;
  }
  if (field.type === 'date') {
    if (!hasSchemaKeys(field, ['key', 'label', 'type'], ['description', ...itemKeys])) throw new Error('Invalid request');
    return;
  }
  if (field.type === 'choice') {
    if (item || !hasSchemaKeys(field, ['key', 'label', 'type', 'options'], ['description', 'multiple'])) throw new Error('Invalid request');
    if (field.multiple !== undefined && typeof field.multiple !== 'boolean') throw new Error('Invalid request');
    validateSchemaOptions(field.options);
    return;
  }
  if (field.type === 'birthday') {
    if (item || !hasSchemaKeys(field, ['key', 'label', 'type'], ['description'])) throw new Error('Invalid request');
    return;
  }
  if (field.type === 'tags') {
    if (item || !hasSchemaKeys(field, ['key', 'label', 'type', 'groups'], ['description', 'newKey', 'custom'])) throw new Error('Invalid request');
    if (field.newKey !== undefined && (typeof field.newKey !== 'string' || !FIELD_KEY_PATTERN.test(field.newKey) || field.newKey === field.key)) throw new Error('Invalid request');
    if (field.custom !== undefined && field.newKey === undefined) throw new Error('Invalid request');
    if (field.custom !== undefined) validateSchemaTagCustom(field.custom);
    if (!Array.isArray(field.groups) || field.groups.length > MAX_SCHEMA_TAG_GROUPS) throw new Error('Invalid request');
    const ids = new Set();
    let optionCount = 0;
    for (const group of field.groups) {
      if (!isRecord(group) || !hasSchemaKeys(group, ['label', 'multiple', 'options'], []) || !solidSchemaText(group.label, 24) || typeof group.multiple !== 'boolean' || !Array.isArray(group.options) || !group.options.length) throw new Error('Invalid request');
      optionCount += group.options.length;
      for (const option of group.options) {
        if (!isRecord(option) || !hasSchemaKeys(option, ['id', 'label'], []) || typeof option.id !== 'string' || !TAG_OPTION_ID_PATTERN.test(option.id) || ids.has(option.id) || !solidSchemaText(option.label, 24)) throw new Error('Invalid request');
        ids.add(option.id);
      }
    }
    if (optionCount > MAX_SCHEMA_TAG_OPTIONS || (!field.groups.length && !field.custom)) throw new Error('Invalid request');
    return;
  }
  if (field.type === 'list') {
    if (item || !hasSchemaKeys(field, ['key', 'label', 'type', 'maxItems', 'itemFields'], ['description', 'uniqueBy'])) throw new Error('Invalid request');
    if (!Number.isInteger(field.maxItems) || field.maxItems < 1 || field.maxItems > MAX_SCHEMA_LIST_ITEMS) throw new Error('Invalid request');
    if (!Array.isArray(field.itemFields) || !field.itemFields.length || field.itemFields.length > MAX_SCHEMA_LIST_FIELDS) throw new Error('Invalid request');
    const itemKeys = new Set();
    for (const itemField of field.itemFields) {
      validateSchemaField(itemField, true);
      if (itemKeys.has(itemField.key)) throw new Error('Invalid request');
      itemKeys.add(itemField.key);
    }
    if (field.uniqueBy !== undefined) {
      if (!Array.isArray(field.uniqueBy) || !field.uniqueBy.length || field.uniqueBy.some((key) => typeof key !== 'string' || !itemKeys.has(key)) || new Set(field.uniqueBy).size !== field.uniqueBy.length) throw new Error('Invalid request');
    }
    return;
  }
  throw new Error('Invalid request');
}

function validateSchemaOptions(options) {
  if (!Array.isArray(options) || !options.length || options.length > MAX_SCHEMA_OPTIONS) throw new Error('Invalid request');
  const ids = new Set();
  for (const option of options) {
    if (!isRecord(option) || !hasSchemaKeys(option, ['id', 'label'], []) || typeof option.id !== 'string' || !OPTION_ID_PATTERN.test(option.id) || ids.has(option.id) || !solidSchemaText(option.label, 60)) throw new Error('Invalid request');
    ids.add(option.id);
  }
}

function validateSchemaTagCustom(custom) {
  if (!isRecord(custom) || !hasSchemaKeys(custom, ['label', 'maxItems', 'maxLength'], ['placeholder']) || !solidSchemaText(custom.label, 60) || !optionalSchemaText(custom.placeholder, 100)) throw new Error('Invalid request');
  if (!Number.isInteger(custom.maxItems) || custom.maxItems < 1 || custom.maxItems > MAX_SCHEMA_TAG_CUSTOM_ITEMS || !Number.isInteger(custom.maxLength) || custom.maxLength < 1 || custom.maxLength > MAX_SCHEMA_TAG_CUSTOM_LENGTH) throw new Error('Invalid request');
}

function hasSchemaKeys(value, required, optional) {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  return required.every((key) => keys.includes(key)) && keys.every((key) => required.includes(key) || optional.includes(key));
}

function solidSchemaText(value, maxLength) { return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength; }
function optionalSchemaText(value, maxLength) { return value === undefined || (typeof value === 'string' && value.length <= maxLength); }

async function encryptResponse(request, plaintext) {
  const requesterPublicKey = await crypto.subtle.importKey('raw', asArrayBuffer(decodeBase64Url(request.pk)), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: requesterPublicKey }, ephemeral.privateKey, 256);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const info = aad(request.id);
  const material = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const aesKey = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: info, tagLength: 128 }, aesKey, plaintext);
  const publicKey = await crypto.subtle.exportKey('raw', ephemeral.publicKey);
  const envelope = { v: 1, id: request.id, epk: encodeBase64Url(new Uint8Array(publicKey)), salt: encodeBase64Url(salt), iv: encodeBase64Url(iv), data: encodeBase64Url(new Uint8Array(ciphertext)) };
  const code = `sa1.${encodeBase64Url(new TextEncoder().encode(JSON.stringify(envelope)))}`;
  if (code.length > 8192) throw new Error('回信内容超过允许大小');
  return code;
}

function parseInvitation(encoded) {
  const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decodeBase64Url(encoded)));
  if (!isRecord(value)) throw new Error('Invalid request');
  if (value.v === 2) {
    if (Object.keys(value).sort().join(',') !== 'exp,fields,id,pk,v' || !validRequestId(value.id) || !validIsoDate(value.exp) || typeof value.pk !== 'string') throw new Error('Invalid request');
    const publicKey = decodeBase64Url(value.pk);
    if (publicKey.byteLength !== 65 || publicKey[0] !== 4) throw new Error('Invalid public key');
    validateSchemaFields(value.fields);
    return value;
  }
  if (!isRecord(value) || Object.keys(value).sort().join(',') !== 'exp,f,id,pk,tags,v' || value.v !== 1 || !validRequestId(value.id) || !validIsoDate(value.exp) || typeof value.pk !== 'string' || !Array.isArray(value.f) || !value.f.length || value.f.length > ALLOWED_FIELDS.size || value.f.some((field) => !ALLOWED_FIELDS.has(field)) || new Set(value.f).size !== value.f.length || !Array.isArray(value.tags) || value.tags.length > 100) throw new Error('Invalid request');
  const publicKey = decodeBase64Url(value.pk);
  if (publicKey.byteLength !== 65 || publicKey[0] !== 4) throw new Error('Invalid public key');
  for (const tag of value.tags) if (!isRecord(tag) || Object.keys(tag).sort().join(',') !== 'group,id,label' || !/^[A-Za-z0-9_-]{8,64}$/.test(tag.id) || typeof tag.label !== 'string' || !tag.label.trim() || tag.label.length > 24 || (tag.group !== null && (typeof tag.group !== 'string' || !tag.group.trim() || tag.group.length > 24))) throw new Error('Invalid tags');
  return value;
}

function validateBirthday(calendar, year, month, day) {
  const currentYear = new Date().getFullYear();
  if (!Number.isInteger(year) || year < 1900 || year > currentYear || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(day) || day < 1 || day > (calendar === 'lunar' ? 30 : 31)) throw new Error('生日日期无效');
  if (calendar === 'solar') {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new Error('公历生日无效');
  }
}

function validateImportantDate(value) {
  const match = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error('重要日期格式无效');
  const year = Number(match[1] ?? 2000);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new Error('重要日期不存在');
}

function configureResultActions() {
  const canShare = typeof navigator.share === 'function';
  shareButton.textContent = canShare ? '发回给邀请人' : '复制回信链接';
  copyButton.hidden = !canShare;
}
function setStep(step) {
  progress.querySelectorAll('[data-step]').forEach((item) => {
    const current = item.dataset.step === step;
    item.classList.toggle('is-current', current);
    item.classList.toggle('is-done', step === 'send' && item.dataset.step === 'fill');
    if (current) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
  });
}
async function copyResponse() {
  if (!responseUrl) return;
  feedback.textContent = '';
  manualLink.hidden = true;
  manualLink.textContent = '';
  if (await copyText(responseUrl)) {
    feedback.textContent = '已复制。粘贴到和邀请人的聊天里发出去。';
    return;
  }
  feedback.textContent = '没能自动复制，请选中下面的链接手动复制。';
  manualLink.textContent = responseUrl;
  manualLink.hidden = false;
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(manualLink);
  selection.removeAllRanges();
  selection.addRange(range);
}
function showError(title, message) { statusPanel.classList.add('is-error'); statusPanel.querySelector('strong').textContent = title; statusPanel.querySelector('p').textContent = message; }
function showFieldError(message) { let node = form.querySelector('[data-field-error]'); if (!node) { node = document.createElement('p'); node.className = 'field-error'; node.dataset.fieldError = ''; node.setAttribute('role', 'alert'); form.insertBefore(node, submitButton); } node.textContent = message; }
function clearFieldError() { form.querySelector('[data-field-error]')?.remove(); }
async function copyText(value) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall back to a temporary selection when clipboard permission is unavailable.
  }
  const area = document.createElement('textarea');
  area.value = value;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  try {
    area.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
function aad(requestId) { return new TextEncoder().encode(`stillalive-profile-response:v1:${requestId}`); }
function asArrayBuffer(bytes) { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); }
function encodeBase64Url(bytes) { let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte); return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); }
function decodeBase64Url(value) { if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid encoding'); const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4)); return Uint8Array.from(binary, (character) => character.charCodeAt(0)); }
function escapeHtml(value) { return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;'); }
function isRecord(value) { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function validRequestId(value) { return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function validIsoDate(value) { return typeof value === 'string' && value.length >= 20 && value.length <= 40 && !Number.isNaN(Date.parse(value)); }
